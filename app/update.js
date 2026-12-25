// Gets new bids and contracts and saves them in data.db. Runs by itself once a day while the app is on.
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { listings, contracts, contractDetail } from "./sources.js";
import { isCleaning, readBid, readContract, newest } from "./bids.js";

export const db = new DatabaseSync(process.env.DB_FILE || fileURLToPath(new URL("data.db", import.meta.url)));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS bids (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS contracts (id TEXT PRIMARY KEY, modified TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS winners (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS info (name TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
export const info = (name) => db.prepare("SELECT value FROM info WHERE name = ?").get(name)?.value ?? null;
export const setInfo = (name, value) => db.prepare("INSERT OR REPLACE INTO info VALUES (?, ?)").run(name, String(value));
export const status = { busy: false, message: "", problem: "" };

async function updateBids() {
  status.message = "Getting open bids";
  const found = await listings((o) => isCleaning(o) && (!o.PopCountry || o.PopCountry === "USA"),
    (at, size) => { status.message = `Getting open bids: ${size ? Math.floor(at / size * 100) : 0}%`; });
  const bids = newest(found).map(readBid).filter(Boolean);
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM bids");
    for (const b of bids) db.prepare("INSERT OR REPLACE INTO bids VALUES (?, ?)").run(b.id, JSON.stringify(b));
    // Winners drop off the government's list after a while, so these are kept for good.
    for (const o of found.filter((o) => o.Type === "Award Notice")) db.prepare("INSERT OR REPLACE INTO winners VALUES (?, ?)").run(o.NoticeId,
      JSON.stringify({ number: o["Sol#"], title: o.Title, company: o.Awardee, price: Number(o["Award$"]) || null, date: o.AwardDate, city: o.PopCity, state: o.PopState, link: o.Link }));
    setInfo("bidsUpdated", Date.now());
    db.exec("COMMIT");
  } catch (err) { db.exec("ROLLBACK"); throw err; }
}

async function updateContracts() {
  status.message = "Getting past contracts";
  const list = await contracts(), have = new Map(db.prepare("SELECT id, modified FROM contracts").all().map((c) => [c.id, c.modified]));
  const todo = list.filter((c) => have.get(c.generated_internal_id) !== String(c["Last Modified Date"]));
  let done = 0, failed = 0;
  // A few at a time, to go easy on their server. Each one is saved right away, so stopping halfway loses nothing.
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let c; (c = todo.pop());) {
      try {
        const contract = readContract(c, await contractDetail(c.generated_internal_id));
        db.prepare("INSERT OR REPLACE INTO contracts VALUES (?, ?, ?)").run(contract.id, String(c["Last Modified Date"]), JSON.stringify(contract));
      } catch (err) { if (++failed > 50) throw err; }
      status.message = `Getting past contracts: ${++done} of ${done + todo.length}`;
    }
  }));
  if (!failed) setInfo("contractsUpdated", Date.now());
  return { found: list.length, done, failed };
}

const DAY = 20 * 3600e3; // a bit under a day, so it doesn't drift later and later
const old = (name) => Date.now() - Number(info(name) ?? 0) > DAY;
export async function update(force = false) {
  if (status.busy) return;
  status.busy = true;
  const problems = [];
  for (const [name, job, title] of [["bidsUpdated", updateBids, "Bids"], ["contractsUpdated", updateContracts, "Past contracts"]]) {
    if (!force && !old(name)) continue;
    try { const out = await job(); if (out) console.log(title, out); } catch (err) { console.error(title, err); problems.push(`${title} didn't update. Showing what was saved before.`); }
  }
  Object.assign(status, { busy: false, message: "", problem: problems.join(" ") });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const show = setInterval(() => console.log(status.message), 15e3);
  await update(process.argv.includes("--force"));
  clearInterval(show);
  console.log(status.problem || "Up to date.");
}
