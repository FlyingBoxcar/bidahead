// Works out which state a bid is in. Many listings leave the place blank, so this also looks for clues in the text.
export const STATES = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico", GU: "Guam", VI: "Virgin Islands" };

// First three digits of a ZIP code, by state.
const ZIPS = "005-005 NY,006-007 PR,008-008 VI,009-009 PR,010-027 MA,028-029 RI,030-038 NH,039-049 ME,050-054 VT,055-055 MA,056-059 VT,060-062 CT,063-063 NY,064-069 CT,070-089 NJ,100-149 NY,150-196 PA,197-199 DE,200-200 DC,201-201 VA,202-205 DC,206-219 MD,220-246 VA,247-268 WV,270-289 NC,290-299 SC,300-319 GA,320-339 FL,341-349 FL,350-369 AL,370-385 TN,386-397 MS,398-399 GA,400-427 KY,430-459 OH,460-479 IN,480-499 MI,500-528 IA,530-549 WI,550-567 MN,570-577 SD,580-588 ND,590-599 MT,600-629 IL,630-658 MO,660-679 KS,680-693 NE,700-714 LA,716-729 AR,730-731 OK,733-733 TX,734-749 OK,750-799 TX,800-816 CO,820-831 WY,832-838 ID,840-847 UT,850-865 AZ,870-884 NM,885-885 TX,889-898 NV,900-961 CA,967-968 HI,969-969 GU,970-979 OR,980-994 WA,995-999 AK"
  .split(",").map((z) => { const [, from, to, state] = /(\d+)-(\d+) (\w+)/.exec(z); return { from: +from, to: +to, state }; });
export const stateOfZip = (zip) => (/^\d{5}/.test(zip ?? "") ? ZIPS.find((z) => +zip.slice(0, 3) >= z.from && +zip.slice(0, 3) <= z.to)?.state ?? "" : "");

const known = (code) => (Object.hasOwn(STATES, code) ? code : "");
function clues(text) {
  const found = new Set();
  for (const [, code] of text.matchAll(/[A-Za-z.], ?((?!(?:OR|IN|ME|HI|OK|ID)\b(?!\s*(?:$|[.,;:)(]|\d{5}|and\b)))[A-Z]{2})\b/g)) if (known(code)) found.add(code); // "Keene, NH", but not "this, OR that"
  for (const [, code, zip] of text.matchAll(/\b([A-Z]{2}),? (\d{5})\b/g)) if (known(code) && stateOfZip(zip) === code) found.add(code); // "IN 46545"
  let rest = text;
  for (const [code, name] of Object.entries(STATES).sort((a, b) => b[1].length - a[1].length)) { // longest first, so West Virginia isn't Virginia
    const word = new RegExp(`\\b${name}\\b(?!,? (?:D\\.?C|Headquarters|Street|St\\b|Ave|Blvd))`, "g");
    if (word.test(rest)) { found.add(code); rest = rest.replace(word, " "); }
  }
  return [...found];
}

// Gives back { states, city, sure }. "sure" is false when it came from the text and should be checked.
export function placeOf({ state, city, zip, country, title, text }) {
  if (country && country !== "USA") return { states: [], city: "", sure: true, abroad: true };
  if (known(state)) return { states: [state], city: city || "", sure: true };
  if (stateOfZip(zip)) return { states: [stateOfZip(zip)], city: city || "", sure: true };
  const facility = /\b([A-Z]{2})\d{3}\b/.exec(title)?.[1]; // the Army names buildings like IA058
  if (known(facility)) return { states: [facility], city: "", sure: false };
  const inTitle = clues(title);
  if (inTitle.length) return { states: inTitle, city: "", sure: false };
  return { states: clues(text), city: "", sure: false };
}
