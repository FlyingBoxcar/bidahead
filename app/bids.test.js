import test from "node:test";
import assert from "node:assert/strict";
import { placeOf, stateOfZip } from "./places.js";
import { readBid, readContract, newest, whoCanBid, isCleaning } from "./bids.js";
import { csvRows } from "./sources.js";

const place = (o) => placeOf({ title: "", text: "", ...o }).states;
const listing = { NoticeId: "1", Title: "S201--Office Janitorial Services", "Sol#": "A1", Type: "Solicitation", PostedDate: "2026-12-01 08:00:00", ResponseDeadLine: "2027-01-04T13:00:00-05:00", NaicsCode: "561720", ClassificationCode: "S201", SetASideCode: "SBA", PopState: "VT", Link: "javascript:alert(1)", Description: "Clean the office." };

test("places", () => {
  assert.deepEqual(place({ state: "CO" }), ["CO"]);
  assert.deepEqual(place({ zip: "58504" }), ["ND"]);
  assert.deepEqual(place({ title: "Custodial Services for IA058" }), ["IA"]);
  assert.deepEqual(place({ title: "Restrooms, Townshend, VT" }), ["VT"]);
  assert.deepEqual(place({ title: "Cleaning in West Virginia" }), ["WV"]);
  assert.deepEqual(place({ text: "ALL VENDORS MUST HAVE AN ACTIVE REGISTRATION IN SAM.GOV, OR ELSE" }), []);
  assert.equal(placeOf({ country: "ITA", title: "", text: "" }).abroad, true);
  assert.equal(stateOfZip("00501"), "NY");
  assert.equal(stateOfZip(""), "");
});
test("who can bid", () => {
  assert.equal(whoCanBid("SBA").id, "small");
  assert.equal(whoCanBid("SDVOSBC").id, "sdv");
  assert.equal(whoCanBid("EDWOSB").id, "edw");
  assert.equal(whoCanBid("").id, "any");
  assert.equal(whoCanBid("XYZ", "Something new").id, "other"); // never guesses that anyone can bid
});
test("reads a listing", () => {
  const b = readBid(listing);
  assert.equal(b.title, "Office Janitorial Services");
  assert.equal(b.due, Date.parse("2027-01-04T18:00:00Z"));
  assert.ok(b.link.startsWith("https://sam.gov/"));
  assert.equal(readBid({ ...listing, Type: "Award Notice" }), null);
  assert.equal(readBid({ ...listing, ResponseDeadLine: "" }), null);
  assert.equal(readBid({ ...listing, PopCountry: "ESP" }), null);
  const facts = (Description) => readBid({ ...listing, Description }).facts.join(" ");
  assert.match(facts("a one (1) year base and four (4) one (1) year option periods."), /mentions 4 extra/);
  assert.match(facts("one (1) Base Period and four (4) 12-month option periods"), /mentions 4 extra/);
  assert.equal(facts("Clean the office."), "");
});
test("keeps the newest version, and only cleaning", () => {
  assert.equal(newest([{ ...listing, NoticeId: "2", PostedDate: "2026-12-09" }, listing])[0].NoticeId, "2");
  assert.equal(isCleaning({ ...listing, Title: "Rodent-Control Services" }), false);
  assert.equal(isCleaning({ ...listing, NaicsCode: "236220", ClassificationCode: "Z1" }), false);
});
test("yearly price counts every option year", () => {
  const c = readContract({ generated_internal_id: "CONT_AWD_X_1_-NONE-_-NONE-" }, { base_and_all_options: 500000, total_obligation: 100000,
    period_of_performance: { start_date: "2026-01-01", end_date: "2026-12-31", potential_end_date: "2030-12-31 00:00:00" }, latest_transaction_contract_data: { number_of_offers_received: "12", extent_competed_description: "NOT COMPETED" } });
  assert.ok(Math.abs(c.perYear - 100000) < 200);
  assert.deepEqual([c.last, c.bidders, c.closed, c.order], ["2030-12-31", 12, true, false]);
});
test("reads quotes, commas and new lines in the file", async () => {
  const rows = [];
  for await (const r of csvRows((async function* () { yield Buffer.from('a,b\n"x, ""y"'); yield Buffer.from('"\nz","2"\n'); })())) rows.push(r);
  assert.deepEqual(rows, [["a", "b"], ['x, "y"\nz', "2"]]);
});
