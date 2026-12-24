// Gets the public data. No accounts or keys needed for either one.
import { createReadStream } from "node:fs";

const SAM = "https://sam.gov/api/prod/fileextractservices/v1/api/download/Contract%20Opportunities/datagov/ContractOpportunitiesFullCSV.csv?privacy=Public";
const SPENDING = "https://api.usaspending.gov/api/v2";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Every open federal listing, as one big file (about 230 MB). Read as it arrives and never saved.
// The download is slow and sometimes drops, so it picks up where it left off.
async function* download(onProgress) {
  let at = 0, size = 0, tag = "", failures = 0;
  for (;;) {
    try {
      const stop = new AbortController();
      const res = await fetch(SAM, { signal: stop.signal, headers: at ? { Range: `bytes=${at}-` } : {} });
      if (!res.ok) throw new Error(`The bid list answered ${res.status}.`);
      if (at && (res.status !== 206 || res.headers.get("etag") !== tag)) throw Object.assign(new Error("The bid list changed during the download."), { fatal: true });
      if (!at) { size = Number(res.headers.get("content-length")); tag = res.headers.get("etag"); }
      const reader = res.body.getReader();
      for (;;) {
        const timer = setTimeout(() => stop.abort(), 60e3); // nothing for a minute means it's stuck
        const { done, value } = await reader.read().finally(() => clearTimeout(timer));
        if (done) break;
        at += value.length;
        failures = 0;
        onProgress?.(at, size);
        yield value;
      }
      if (!size || at >= size) return;
      throw new Error("The download stopped early.");
    } catch (err) {
      if (err.fatal || ++failures > 5) throw err;
      await wait(2000 * failures);
    }
  }
}

export async function* csvRows(chunks) {
  const decoder = new TextDecoder("windows-1252");
  let field = "", row = [], quoted = false, justClosed = false;
  for await (const chunk of chunks) {
    for (const c of decoder.decode(chunk, { stream: true })) {
      if (quoted) { if (c === '"') { quoted = false; justClosed = true; } else field += c; continue; }
      if (c === '"') { if (justClosed) field += '"'; quoted = true; }
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n") { row.push(field.replace(/\r$/, "")); yield row; row = []; field = ""; }
      else field += c;
      justClosed = false;
    }
  }
  if (field || row.length) { row.push(field); yield row; }
}

const NEEDED = ["NoticeId", "Title", "Sol#", "Type", "PostedDate", "ResponseDeadLine", "NaicsCode", "ClassificationCode", "SetASideCode", "PopState", "PopZip", "PopCountry", "Description", "Link"];
// Gives back the listings that pass the test, as objects. Set SAM_FILE to read a saved copy instead.
export async function listings(wanted, onProgress) {
  const found = [];
  let names, total = 0;
  for await (const row of csvRows(process.env.SAM_FILE ? createReadStream(process.env.SAM_FILE, { highWaterMark: 1 << 20 }) : download(onProgress))) {
    if (!names) {
      names = row;
      const missing = NEEDED.filter((n) => !names.includes(n));
      if (missing.length) throw new Error(`The bid list changed its columns. Missing: ${missing.join(", ")}`);
      continue;
    }
    if (row.length !== names.length) continue;
    total++;
    const o = Object.fromEntries(names.map((n, i) => [n, row[i]]));
    if (wanted(o)) found.push(o);
  }
  if (total < 5000) throw new Error(`The bid list looks broken: only ${total} listings.`); // so a bad file never wipes good data
  return found;
}

async function ask(path, body) {
  for (let tries = 1; ; tries++) {
    try {
      const res = await fetch(SPENDING + path, { signal: AbortSignal.timeout(60e3), method: body ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      if (!res.ok) throw Object.assign(new Error(`USAspending answered ${res.status}.`), { status: res.status });
      return await res.json();
    } catch (err) {
      if (tries >= 4 || (err.status >= 400 && err.status < 500 && err.status !== 429)) throw err;
      await wait(3000 * tries);
    }
  }
}

// Federal cleaning contracts in the US with any activity in the last year.
export async function contracts() {
  const day = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10), found = new Map();
  for (let page = 1; page <= 100; page++) {
    const out = await ask("/search/spending_by_award/", {
      filters: { award_type_codes: ["A", "B", "C", "D"], naics_codes: ["561720"], time_period: [{ start_date: day(365), end_date: day(0) }], place_of_performance_scope: "domestic" },
      fields: ["Award ID", "Recipient Name", "Award Amount", "Description", "Start Date", "End Date", "Awarding Sub Agency", "Primary Place of Performance", "Last Modified Date"],
      limit: 100, page, sort: "Award ID", order: "asc",
    });
    for (const r of out.results) found.set(r.generated_internal_id, r);
    if (!out.page_metadata.hasNext) break;
  }
  return [...found.values()];
}
export const contractDetail = (id) => ask(`/awards/${encodeURIComponent(id)}/`);
