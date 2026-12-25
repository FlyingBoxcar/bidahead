// Checks city council agendas for cleaning contracts: awards, extensions and new bids.
// Runs once a day while the app is on, or by hand with `npm run watch`.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { db, info, setInfo } from "./update.js";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const FIRST_LOOK_DAYS = 120; // how far back to look the first time
const PER_CITY = 15; // most new agendas read per city per run, so one run never downloads too much

db.exec(`CREATE TABLE IF NOT EXISTS watch_seen (url TEXT PRIMARY KEY, city TEXT NOT NULL, checked TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS watch_hits (id TEXT PRIMARY KEY, city TEXT NOT NULL, meeting TEXT NOT NULL, date TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, url TEXT NOT NULL, found TEXT NOT NULL)`);

const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const localDay = (ms = Date.now()) => new Date(ms).toLocaleDateString("en-CA"); // YYYY-MM-DD on this computer
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// ---------- Reading each kind of agenda site ----------

// Granicus feeds, like lagunabeachcity.granicus.com. Titles end in "- Dec 02, 2026".
export function readGranicus(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const title = decode(/<title>([\s\S]*?)<\/title>/.exec(item)?.[1] ?? "").trim();
    const url = decode(/<link>([\s\S]*?)<\/link>/.exec(item)?.[1] ?? "").trim();
    const d = /- (\w{3}) (\d{1,2}), (\d{4})\s*$/.exec(title);
    return { title: title.replace(/\s*-\s*\w{3} \d{1,2}, \d{4}\s*$/, ""), url, date: d ? iso(d[3], MONTHS[d[1].toLowerCase()], d[2]) : null };
  }).filter((m) => m.url && /city council/i.test(m.title) && !/cancel/i.test(m.title));
}

// CivicPlus Agenda Centers, like cityoflagunaniguel.org/AgendaCenter. Links look like /AgendaCenter/ViewFile/Agenda/_01052027-1106.
export function readAgendaCenter(html, origin) {
  const seen = new Set();
  return [...html.matchAll(/href="(\/AgendaCenter\/ViewFile\/Agenda\/_(\d{2})(\d{2})(\d{4})-\d+)"/g)].flatMap(([, path, m, d, y]) => {
    if (seen.has(path)) return [];
    seen.add(path);
    return [{ title: "Agenda", url: origin + path, date: iso(y, m, d) }];
  });
}

// OnBase Agenda Online, like dms.missionviejo.gov. Only City Council agendas.
export function readOnBase(html, origin) {
  const seen = new Set();
  return [...html.matchAll(/href="(\/OnBaseAgendaOnline\/Documents\/DownloadFile\/City_Council_\d+_Agenda_(\d{1,2})_(\d{1,2})_(\d{4})_[^"]*?documentType=1[^"]*)"/g)].flatMap(([, path, m, d, y]) => {
    const url = origin + decode(path).replace("/DownloadFile/", "/DownloadFileBytes/"); // the plain link opens a loading page, not the file
    if (seen.has(url)) return [];
    seen.add(url);
    return [{ title: "City Council", url, date: iso(y, m, d) }];
  });
}

export const CITIES = [
  { city: "Mission Viejo", list: "https://dms.missionviejo.gov/OnBaseAgendaOnline/", read: (t) => readOnBase(t, "https://dms.missionviejo.gov") },
  { city: "Laguna Niguel", list: "https://www.cityoflagunaniguel.org/AgendaCenter", read: (t) => readAgendaCenter(t, "https://www.cityoflagunaniguel.org") },
  { city: "Aliso Viejo", list: "https://alisoviejoca.granicus.com/ViewPublisherRSS.php?view_id=3&mode=agendas", read: readGranicus },
];
// Not watched yet, and why. Check these by hand for now.
export const NOT_YET = {
  "Laguna Beach": "its council agendas stopped showing up in its feed after June 2026",
  Irvine: "its online agendas moved to a records system with no list to read",
  "Laguna Hills": "its agenda page loads its list in a way the watcher can't read yet",
  "Laguna Woods": "its agenda page loads its list in a way the watcher can't read yet",
  "Lake Forest": "no agenda list found yet",
  "San Juan Capistrano": "its meetings page moved",
  "Dana Point": "its website blocks automatic checks",
};

// ---------- Finding cleaning contracts in an agenda ----------

const CLEANING = /\b(janitorial|custodial|cleaning services?|restroom (?:cleaning|maintenance)|facility cleaning)\b/i;
export function kindOf(text) {
  if (/^\W*(?:\d{1,2}|[A-Z])?\.?\s*award/i.test(text)) return "Awarded"; // an award item, even if it says it can be extended later
  text = text.replace(/subject to (?:administrative )?extension|(?:extension )?(?:administratively )?for (?:two|three|\d) additional one-year periods/gi, "");
  if (/\b(reject(?:ed|ion)? (?:all )?(?:bids|proposals))\b/i.test(text)) return "Bids rejected";
  if (/\b(request for (?:proposals|bids|qualifications)|RFP|invitation (?:for|to) bid|notice inviting bids|authoriz\w* (?:staff )?to (?:advertise|solicit)|authoriz\w* (?:staff )?to issue (?:a |an )?(?:request|RFP|invitation|notice))\b/i.test(text)) return "Going out to bid";
  if (/\bamendment\b[^.]{0,250}\bfor the period\b/i.test(text)) return "Extended"; // a new term added to the same contract
  if (/\b(extend|extension|renew|renewal|option (?:year|term))\b/i.test(text)) return "Extended";
  if (/\b(amend\w*|change order|increase)\b/i.test(text)) return "Changed";
  if (/\b(award\w*|enter into)\b|\bapprov\w*\b[^.]{0,80}\bagreement\b/i.test(text)) return "Awarded";
  return "Mentioned";
}

// The agenda items that are about cleaning, each cut down to its own paragraph.
export function findHits(text) {
  const clean = text.replace(/\[\[page \d+\]\]/g, "\n").replace(/[ \t]+/g, " ");
  // Items start after a blank line, at a number like "4. ", or (Mission Viejo) at a title line just above "Recommended Action:".
  const parts = clean.split(/\n\s*\n|\n(?=\s*(?:\d{1,2}|[A-Z])\.\s+[A-Z])|\n(?=[^\n]+\n\s*Recommended Action:)/);
  const hits = [];
  for (const part of parts) {
    const one = part.replace(/\s+/g, " ").trim();
    if (!CLEANING.test(one) || one.length < 25) continue;
    const short = one.length > 700 ? one.slice(0, 700).replace(/\s\S*$/, "") + "…" : one;
    // The same item often shows up twice, as its title and then as the motion. Keep it once.
    const words = (t) => new Set(t.toLowerCase().match(/[a-z]{4,}/g) ?? []);
    const mine = words(one), twin = hits.find((h) => { const theirs = words(h.text); return [...mine].filter((w) => theirs.has(w)).length > 0.6 * Math.min(mine.size, theirs.size); });
    if (!twin) hits.push({ kind: kindOf(one), text: short });
  }
  return hits;
}

// ---------- Downloading ----------

async function get(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(60e3) });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).hostname}`);
  return res;
}

const TOOL = fileURLToPath(new URL("tools/pdftext", import.meta.url));
function pdfText(bytes) {
  if (!existsSync(TOOL)) execFileSync("swiftc", ["-O", fileURLToPath(new URL("tools/pdftext.swift", import.meta.url)), "-o", TOOL], { stdio: "ignore" });
  const dir = mkdtempSync(join(tmpdir(), "watch-"));
  try {
    writeFileSync(join(dir, "a.pdf"), bytes);
    return execFileSync(TOOL, [join(dir, "a.pdf")], { maxBuffer: 64e6, encoding: "utf8" });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export async function textOf(url) {
  const res = await get(url), bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.subarray(0, 5).toString() === "%PDF-") return pdfText(bytes);
  // Some agendas are web pages, and some web pages just link to the PDF.
  const html = bytes.toString("utf8"), pdf = /href="([^"]+\.pdf[^"]*)"/i.exec(html)?.[1];
  const page = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<(br|p|div|li|tr|h\d)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ");
  if (CLEANING.test(page) || !pdf) return decode(page);
  return textOf(new URL(decode(pdf), res.url).href);
}

// ---------- One run ----------

export async function watch(log = console.log) {
  const today = localDay(), since = localDay(Date.now() - FIRST_LOOK_DAYS * 864e5);
  const seen = db.prepare("SELECT 1 FROM watch_seen WHERE url = ?"), mark = db.prepare("INSERT OR IGNORE INTO watch_seen VALUES (?, ?, ?)");
  const save = db.prepare("INSERT OR IGNORE INTO watch_hits VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const found = [], problems = [];
  for (const { city, list, read } of CITIES) {
    let meetings;
    try { meetings = read(await (await get(list)).text()); } catch (err) { problems.push(`${city}: couldn't get the agenda list (${err.message})`); continue; }
    if (!meetings.length) problems.push(`${city}: the agenda list was empty. The site may have changed.`);
    const fresh = meetings.filter((m) => (!m.date || m.date >= since) && !seen.get(m.url)).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, PER_CITY);
    for (const m of fresh) {
      try {
        for (const hit of findHits(await textOf(m.url))) {
          const id = `${m.url}#${hit.text.slice(0, 80)}`;
          if (save.run(id, city, m.title, m.date, hit.kind, hit.text, m.url, today).changes) found.push({ city, date: m.date, ...hit, url: m.url });
        }
        mark.run(m.url, city, today);
      } catch (err) { problems.push(`${city} ${m.date ?? ""}: couldn't read an agenda (${err.message})`); }
    }
    log(`${city}: checked ${fresh.length} new ${fresh.length === 1 ? "agenda" : "agendas"}`);
  }
  setInfo("watchChecked", today);
  return { found, problems };
}

export const hits = () => db.prepare("SELECT city, meeting, date, kind, text, url, found FROM watch_hits ORDER BY date DESC, city").all();

// Once a day while the app is on.
export function watchDaily() {
  if (info("watchChecked") === localDay()) return;
  watch(() => {}).then(({ found }) => { if (found.length) console.log(`Watcher: ${found.length} new cleaning ${found.length === 1 ? "item" : "items"} on city agendas.`); })
    .catch((err) => console.warn("Watcher didn't finish:", err.message));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { found, problems } = await watch();
  console.log(found.length ? `\nNew cleaning items on city agendas: ${found.length}` : "\nNothing new about cleaning contracts.");
  for (const h of found) console.log(`\n${h.city}, ${h.date ?? "date unknown"}: ${h.kind}\n  ${h.text}\n  ${h.url}`);
  if (problems.length) console.log("\nProblems:\n- " + problems.join("\n- "));
  console.log("\nNot watched yet: " + Object.entries(NOT_YET).map(([c, why]) => `${c} (${why})`).join("; "));
}
