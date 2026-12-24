// Turns a government listing into something a cleaning company can read in a few seconds.
import { placeOf } from "./places.js";

export const tidy = (s) => (s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/ ¿ /g, " – ").replace(/¿/g, "'").replace(/([a-z])\.([A-Z][a-z])/g, "$1. $2").replace(/\s+/g, " ").trim();

// Set-aside codes: who is allowed to bid. https://sam.gov lists them all.
const WHO = [
  [/^(SBA|SBP)$/, "small", "Small businesses"],
  [/^(SDVOSB)/, "sdv", "Small businesses owned by a service-disabled veteran"],
  [/^(VSA|VSS)$/, "vet", "Small businesses owned by a veteran"],
  [/^(8A|8AN)$/, "8a", "Companies in the SBA's 8(a) program"],
  [/^(HZC|HZS)$/, "hub", "HUBZone-certified small businesses"],
  [/^EDWOSB/, "edw", "Small businesses owned by women who meet income limits (EDWOSB)"],
  [/^WOSB/, "wosb", "Small businesses owned by women (WOSB)"],
  [/^(ISBEE|IEE|BICiv)$/, "native", "Native American owned businesses"],
  [/^NONE$/, "any", "Any company"],
];
export function whoCanBid(code, name) {
  if (!code) return { id: "any", text: "No limit listed" };
  const found = WHO.find(([test]) => test.test(code ?? ""));
  return found ? { id: found[1], text: found[2] } : { id: "other", text: tidy(name) || "Check the listing" };
}

const KIND = { "Solicitation": "open", "Combined Synopsis/Solicitation": "open", "Presolicitation": "soon", "Sources Sought": "interest" };

const CLEANING = /janitor|custodia|clean|housekeep|sanit|maid|restroom/i;
const NOT_CLEANING = /rodent|pest control|lawn|grounds? maint|snow removal|elevator/i;
export const isCleaning = (o) => (o.NaicsCode.startsWith("561720") || /^S201/.test(o.ClassificationCode))
  && !(NOT_CLEANING.test(o.Title) && !CLEANING.test(o.Title));

// "S201--JWC Janitorial Service" to "JWC Janitorial Service"
function titleOf(o, text) {
  const title = tidy(o.Title).replace(/^[A-Z]\d{0,3}\s?--\s?/, "").replace(/^\d{4,} - /, "");
  if (title.length >= 8 && !/^The purpose of/i.test(title)) return title;
  return text.split(/(?<=[.!?]) /)[0].slice(0, 110) || title;
}

// Short facts worth knowing before opening the listing. Only says what the text says.
function factsOf(text) {
  const facts = [];
  const years = /\b(one|two|three|four|five|six)\s*(?:\(\d\))?,?\s*(?:(?:one|1|12|twelve)\s*(?:\(\d+\))?[- ]*(?:year|month)s?,?[- ]*)?option(?:al)? (?:year|period)/i.exec(text);
  if (years) {
    const n = ["one", "two", "three", "four", "five", "six"].indexOf(years[1].toLowerCase()) + 1;
    facts.push(`Could be renewed: it mentions ${n} extra option ${n === 1 ? "period" : "periods"}, often a year each.`);
  }
  const visit = /(no |not )?[^.]{0,60}\b(site visit|pre-?(bid|quotation|quote|proposal)[a-z/ -]* (conference|meeting)|walk-?through)/i.exec(text);
  if (visit) {
    const from = Math.max(text.lastIndexOf(". ", visit.index + visit[0].length) + 2, visit.index), part = text.slice(from, from + 170).replace(/^\S*[a-z]\S* /, (w) => (from > 0 && /\S/.test(text[from - 1]) ? "" : w));
    facts.push(`About a site visit: "${part.trim()}${from + 170 < text.length ? "..." : ""}"`);
  }
  if (/\bamend(ed|ment)/i.test(text)) facts.push("It has been changed since it was first posted. Use the newest files.");
  if (/sole source|notice of intent/i.test(text.slice(0, 1500))) facts.push("Mentions a sole source, which can mean they already picked a company. Check before you spend time on it.");
  return facts;
}

export function readBid(o) {
  const kind = KIND[o.Type], text = tidy(o.Description), due = Date.parse(o.ResponseDeadLine);
  if (!kind || !due || !isCleaning(o)) return null;
  const place = placeOf({ state: o.PopState, city: tidy(o.PopCity), zip: o.PopZip, country: o.PopCountry, title: tidy(o.Title), text });
  if (place.abroad) return null;
  return {
    id: o.NoticeId, number: o["Sol#"] || "", title: titleOf(o, text), kind, due, dueText: o.ResponseDeadLine, posted: o.PostedDate.slice(0, 10),
    states: place.states, city: place.city, placeSure: place.sure, who: whoCanBid(o.SetASideCode, o.SetASide),
    agency: tidy(o["Sub-Tier"] || o["Department/Ind.Agency"]), office: tidy(o.Office),
    contact: { name: tidy(o.PrimaryContactFullname), email: tidy(o.PrimaryContactEmail), phone: tidy(o.PrimaryContactPhone) },
    link: /^https:\/\/sam\.gov\//.test(o.Link) ? o.Link : `https://sam.gov/workspace/contract/opp/${o.NoticeId}/view`,
    facts: factsOf(text), text: text.slice(0, 3000),
  };
}

// The same bid is listed again each time it changes. Keeps the newest one.
export function newest(list) {
  const kept = new Map();
  for (const o of [...list].sort((a, b) => a.PostedDate.localeCompare(b.PostedDate))) kept.set(o["Sol#"] || o.NoticeId, o);
  return [...kept.values()];
}

// ---------- Contracts already won, from USAspending ----------

const YEAR = 365.25 * 864e5;
export function readContract(found, detail) {
  const l = detail.latest_transaction_contract_data ?? {}, period = detail.period_of_performance ?? {}, place = found["Primary Place of Performance"] ?? {};
  const start = (period.start_date ?? found["Start Date"] ?? "").slice(0, 10), end = (period.end_date ?? found["End Date"] ?? "").slice(0, 10);
  const last = [(period.potential_end_date ?? "").slice(0, 10), end].sort().at(-1); // if every option year is used
  const total = Math.max(detail.base_and_all_options ?? 0, detail.total_obligation ?? 0), length = (Date.parse(last) - Date.parse(start) + 864e5) / YEAR;
  return {
    id: found.generated_internal_id, number: found["Award ID"], company: tidy(found["Recipient Name"]), what: tidy(detail.description ?? found.Description),
    state: place.state_code ?? "", city: tidy(place.city_name), zip: place.zip5 ?? "", agency: tidy(found["Awarding Sub Agency"]),
    start, end, last, total, paid: detail.total_obligation ?? 0,
    perYear: total > 0 && length >= .45 ? Math.round(total / Math.max(length, 1)) : null, // shorter ones are often one-time jobs
    bidders: Number(l.number_of_offers_received) || null,
    // Not worth chasing: given to one company without a contest, or kept for nonprofits under the AbilityOne program.
    solicitation: (l.solicitation_identifier ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""), // the bid it came from
    closed: /not competed|not available/i.test(l.extent_competed_description ?? ""),
    order: !/_-NONE-_-NONE-$/.test(found.generated_internal_id),
    setAside: tidy(l.type_set_aside_description).replace(/^NO SET ASIDE USED\.?$/i, ""),
    link: `https://www.usaspending.gov/award/${encodeURIComponent(found.generated_internal_id)}`,
  };
}
