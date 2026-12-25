import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DB_FILE = join(mkdtempSync(join(tmpdir(), "watch-test-")), "test.db"); // never the real data.db
const { findHits, kindOf, readGranicus, readAgendaCenter, readOnBase } = await import("./watch.js");

test("finds a janitorial award in council minutes", () => {
  const minutes = `3. Minutes of the Regular City Council Meeting on April 16th, 2024 Approved as written.
4. Award of Maintenance Services Agreement for Citywide Janitorial Maintenance Services for Central Park and Public Restrooms to Example Cleaning LLC
5. Award of Maintenance Services Agreement for Citywide Landscape Maintenance`;
  const hits = findHits(minutes);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, "Awarded");
  const motion = findHits(minutes + "\n\n1. Awarded the Maintenance Services Agreement for Citywide Janitorial Maintenance Services for Central Park and Public Restrooms to Example Cleaning LLC, in the not-to-exceed amount of $100,000 per year, subject to extension administratively for two additional one-year periods");
  assert.equal(motion.length, 1, "title and motion count once");
  assert.match(hits[0].text, /Example Cleaning/);
  assert.doesNotMatch(hits[0].text, /Landscape/);
});

test("finds a Mission Viejo item laid out as a title above Recommended Action", () => {
  const agenda = `[[page 3]]
8. 9. 10. Recommended Action: (1) Approve Third Amendment, County Agreement for road maintenance.
Annual Routine Landscape Maintenance - Contract Areas 9 & 10
Recommended Action: (1) Approve Fourth Amendment to the existing maintenance contract with Example Landscape.
Annual Routine Janitorial and Related Services at Various Park Sites and Facilities
Recommended Action: (1) Approve the Eleventh Amendment for the Annual Routine Janitorial and Related Services at Various Park Sites and Facilities contract to Example Services for the period of July 1, 2025 to June 30, 2027 in an amount not to exceed $300,000.00; and (2) authorize staff to issue a purchase order to Example Services.
Annual Routine Playground Inspections
Recommended Action: Approve something else.`;
  const hits = findHits(agenda);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, "Extended");
  assert.match(hits[0].text, /^Annual Routine Janitorial/);
  assert.doesNotMatch(hits[0].text, /Example Landscape|Playground/);
});

test("ignores agendas with nothing about cleaning", () => {
  assert.deepEqual(findHits("1. Warrants of May 21, 2024\n2. Payroll Summary Register\n3. Street sweeping services agreement"), []);
});

test("tells apart bids, extensions and awards", () => {
  assert.equal(kindOf("Authorize staff to issue a Request for Proposals for janitorial services"), "Going out to bid");
  assert.equal(kindOf("Approve the first one-year extension of the custodial services agreement"), "Extended");
  assert.equal(kindOf("Reject all bids for janitorial services"), "Bids rejected");
  assert.equal(kindOf("Award of janitorial services agreement to ABC Co."), "Awarded");
  assert.equal(kindOf("Approve a janitorial agreement, subject to extension administratively for two additional one-year periods"), "Awarded");
});

test("reads a Granicus feed and keeps only City Council meetings that happen", () => {
  const xml = `<item><title>5:00 p.m. Regular City Council Meeting - Jun 09, 2026</title><link>https://x.granicus.com/AgendaViewer.php?view_id=3&amp;clip_id=1</link></item>
<item><title>City Council Regular Meeting - Cancelled - Dec 16, 2026</title><link>https://x.granicus.com/a?2</link></item>
<item><title>View Restoration Committee - Dec 16, 2026</title><link>https://x.granicus.com/a?3</link></item>`;
  assert.deepEqual(readGranicus(xml), [{ title: "5:00 p.m. Regular City Council Meeting", url: "https://x.granicus.com/AgendaViewer.php?view_id=3&clip_id=1", date: "2026-06-09" }]);
});

test("reads an Agenda Center page", () => {
  const html = `<a href="/AgendaCenter/ViewFile/Agenda/_01052027-1106">x</a><a href="/AgendaCenter/ViewFile/Agenda/_01052027-1106">again</a>`;
  assert.deepEqual(readAgendaCenter(html, "https://city.org"), [{ title: "Agenda", url: "https://city.org/AgendaCenter/ViewFile/Agenda/_01052027-1106", date: "2027-01-05" }]);
});

test("reads OnBase and keeps only City Council agendas, not packets", () => {
  const html = `<a href="/OnBaseAgendaOnline/Documents/DownloadFile/City_Council_8682_Agenda_12_8_2026_5_00_00_PM.pdf?documentType=1&amp;meetingId=8682">a</a>
<a href="/OnBaseAgendaOnline/Documents/DownloadFile/City_Council_8682_Agenda_Packet_12_8_2026_5_00_00_PM.pdf?documentType=5&amp;meetingId=8682">p</a>
<a href="/OnBaseAgendaOnline/Documents/DownloadFile/Cultural_Arts_Committee_8783_Agenda_10_6_2026_6_00_00_PM.pdf?documentType=1&amp;meetingId=8783">c</a>`;
  assert.deepEqual(readOnBase(html, "https://mv.gov"), [{ title: "City Council", url: "https://mv.gov/OnBaseAgendaOnline/Documents/DownloadFileBytes/City_Council_8682_Agenda_12_8_2026_5_00_00_PM.pdf?documentType=1&meetingId=8682", date: "2026-12-08" }]);
});
