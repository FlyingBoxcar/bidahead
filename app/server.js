import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { db, info, status, update } from "./update.js";
import { STATES } from "./places.js";
import { estimate, PLACES } from "./price.js";
import { CITIES, hits, NOT_YET, watchDaily } from "./watch.js";

const PORT = Number(process.env.PORT) || 4400, HOST = "127.0.0.1"; // only this computer
db.exec("CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
const neat = (what) => what.replace(/^(EO|E\.O\.)\s*-?\s*14398\s*-?\s*/i, "").replace(/\s*-{4,}.*$/, "").trim() || what; // drops office codes
const localFile = new URL("local.json", import.meta.url); // read by hand from city papers, kept private
const local = existsSync(localFile) ? JSON.parse(readFileSync(localFile)) : { area: "", checked: "", jobs: [], none: [] };
const all = (table) => db.prepare(`SELECT data FROM ${table}`).all().map((r) => JSON.parse(r.data));
const fail = (code, message) => Object.assign(new Error(message), { code });
const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

// Contracts a cleaning company could really compete for.
const fair = (c) => !c.closed && /_-NONE-_-NONE-$/.test(c.id); // the rest are work handed out under a bigger contract
function middle(list) {
  const prices = list.map((c) => c.perYear).filter(Boolean).sort((a, b) => a - b), at = (part) => prices[Math.round((prices.length - 1) * part)];
  return prices.length < 3 ? null : { count: prices.length, low: at(.25), middle: at(.5), high: at(.75) };
}
function getData() {
  const contracts = all("contracts").filter(fair).map((c) => ({ ...c, what: neat(c.what) }));
  const byState = Map.groupBy(contracts, (c) => c.state);
  const bids = all("bids").filter((b) => b.due > Date.now()).sort((a, b) => a.due - b.due)
    .map((b) => ({ ...b, nearby: b.states.length === 1 ? middle(byState.get(b.states[0]) ?? []) : null }));
  const ending = contracts.filter((c) => c.last >= today() && c.last <= inDays(365) && c.total >= 2500).sort((a, b) => a.last.localeCompare(b.last));
  const watch = { hits: hits(), cities: CITIES.map((c) => c.city), notYet: NOT_YET, checked: info("watchChecked") };
  return { states: STATES, places: PLACES, local, watch, bids, ending, updated: Number(info("bidsUpdated")) || null, status };
}
function getPrices(state) {
  const list = all("contracts").filter((c) => fair(c) && c.perYear && (!state || c.state === state)).sort((a, b) => b.start.localeCompare(a.start));
  const bidders = list.map((c) => c.bidders).filter(Boolean).sort((a, b) => a - b);
  return { summary: middle(list), bidders: bidders.length < 3 ? null : bidders[Math.floor(bidders.length / 2)], total: list.length, list: list.slice(0, 200).map((c) => ({ ...c, what: neat(c.what) })) };
}

// Companies that already win these jobs, so they clearly bid on government work. Good ones to call first.
function getWinners(state) {
  const groups = Map.groupBy(all("contracts").filter((c) => fair(c) && c.bidders > 1), (c) => c.company.toUpperCase().replace(/[.,]/g, ""));
  return [...groups.values()].map((list) => ({ company: list[0].company, wins: list.length, states: [...new Set(list.map((c) => c.state))].sort(), total: list.reduce((sum, c) => sum + (c.perYear ?? 0), 0),
    traits: ["small", ...(list.some((c) => /SERVICE DISABLED/.test(c.setAside)) ? ["sdv"] : []), ...(list.some((c) => /8A/.test(c.setAside)) ? ["8a"] : []), ...(list.some((c) => /HUBZONE/.test(c.setAside)) ? ["hub"] : []),
      ...(list.some((c) => /^WOMEN OWNED/.test(c.setAside)) ? ["wosb"] : []), ...(list.some((c) => /^ECONOMICALLY/.test(c.setAside)) ? ["edw"] : [])].filter((t) => t !== "small" || list.some((c) => c.setAside)) }))
    .filter((w) => !state || w.states.includes(state)).sort((a, b) => (a.wins > 20) - (b.wins > 20) || b.wins - a.wins || b.total - a.total).slice(0, 30); // the giants last: they likely have their own way to find bids
}

const STAGES = ["todo", "called", "interested", "paying", "no"], TRAITS = ["small", "sdv", "vet", "8a", "hub", "wosb", "edw", "native"];
function cleanCustomer(id, c) {
  const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const pick = (v, allowed) => (Array.isArray(v) ? [...new Set(v)].filter((x) => allowed.includes(x)) : []);
  if (!text(c.name, 80)) throw fail(400, "Type the company's name.");
  return { id, name: text(c.name, 80), person: text(c.person, 60), email: text(c.email, 200), phone: text(c.phone, 40), notes: text(c.notes, 2000),
    states: pick(c.states, Object.keys(STATES)), traits: pick(c.traits, TRAITS), stage: STAGES.includes(c.stage) ? c.stage : "todo", added: Number(c.added) || Date.now() };
}

const FILES = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/style.css": ["style.css", "text/css"] };
const server = createServer(async (req, res) => {
  const send = (code, body, type = "application/json") => {
    res.writeHead(code, { "Content-Type": type + "; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
  };
  try {
    // Stops other websites from reaching this app through the browser.
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) throw fail(403, "Open this at localhost.");
    const url = new URL(req.url, "http://localhost"), file = FILES[url.pathname], id = /^\/api\/customers\/([\w-]{1,64})$/.exec(url.pathname)?.[1];
    if (req.method === "GET" && file) return send(200, await readFile(fileURLToPath(new URL("public/" + file[0], import.meta.url))), file[1]);
    if (req.method === "GET" && url.pathname === "/api/data") return send(200, getData());
    if (req.method === "GET" && url.pathname === "/api/status") return send(200, { ...status, updated: Number(info("bidsUpdated")) || null });
    if (req.method === "GET" && url.pathname === "/api/prices") return send(200, getPrices(url.searchParams.get("state") ?? ""));
    if (req.method === "GET" && url.pathname === "/api/estimate") {
      const q = Object.fromEntries(url.searchParams);
      return send(200, estimate({ sqft: Number(q.sqft), visits: Number(q.visits), wage: Number(q.wage || 0), state: q.state ?? "", place: q.place ?? "" }));
    }
    if (req.method === "GET" && url.pathname === "/api/winners") return send(200, getWinners(url.searchParams.get("state") ?? ""));
    if (req.method === "GET" && url.pathname === "/api/customers") return send(200, all("customers").sort((a, b) => b.added - a.added));
    if (req.method === "GET") throw fail(404, "Not found.");
    if (req.headers["content-type"] !== "application/json") throw fail(415, "Bad request.");
    let body = "";
    for await (const part of req) if ((body += part).length > 20000) throw fail(413, "That's too long.");
    if (req.method === "POST" && url.pathname === "/api/update") { update(true); return send(200, {}); }
    if (req.method === "PUT" && id) {
      let input;
      try { input = JSON.parse(body); } catch { throw fail(400, "Bad request."); }
      const customer = cleanCustomer(id, input ?? {});
      db.prepare("INSERT OR REPLACE INTO customers VALUES (?, ?)").run(id, JSON.stringify(customer));
      return send(200, customer);
    }
    if (req.method === "DELETE" && id) { db.prepare("DELETE FROM customers WHERE id = ?").run(id); return send(200, {}); }
    throw fail(404, "Not found.");
  } catch (err) {
    if (!err.code || typeof err.code !== "number") console.error(err);
    send(typeof err.code === "number" ? err.code : 500, { error: typeof err.code === "number" ? err.message : "Something went wrong." });
  }
});
server.listen(PORT, HOST, () => console.log(`Cleaning Bids is at http://localhost:${PORT}`));
if (!process.env.NO_UPDATE) { update(); watchDaily(); setInterval(() => { update(); watchDaily(); }, 3600e3).unref(); }
