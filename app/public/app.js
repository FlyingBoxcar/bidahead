const $ = (id) => document.getElementById(id);
const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
const rough = (n) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)} million` : n >= 1e4 ? `$${Math.round(n / 1e3)},000` : money(n));
const day = (text) => new Date(text.slice(0, 10) + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const title = (s) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(/&-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(Llc|Inc|Usa|Va|Dod|Jbsa|Faa|Tsa|Usda|Nps|Ft)\b/g, (w) => (w === "Inc" || w === "Ft" ? w : w.toUpperCase()))
  .replace(/, ([A-Z][a-z])\b/g, (m, code) => (data?.states[code.toUpperCase()] ? ", " + code.toUpperCase() : m)).replace(/ (Of|The|And|For|At|In|To)\b/g, (w) => w.toLowerCase()) : s);
const TRAITS = { small: "Small business (under $22 million a year)", sdv: "Certified as owned by a service-disabled veteran", vet: "Owned by a veteran", wosb: "Certified as owned by women (WOSB)", edw: "Certified EDWOSB", "8a": "In the SBA's 8(a) program", hub: "HUBZone certified", native: "Native American owned" };
const STAGES = { todo: "Not called yet", called: "Called", interested: "Interested", paying: "Paying", no: "Said no" };
let data, customers = [], editing = null;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter((c) => c !== null && c !== undefined && c !== "" && c !== false));
  return el;
}
async function api(method, path, body) {
  const res = await fetch(path, { method, headers: method === "GET" ? {} : { "Content-Type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) })
    .catch(() => { throw new Error("The app isn't running."); });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || "Something went wrong.");
  return out;
}
const outside = (href, textContent) => make("a", { href, textContent, target: "_blank", rel: "noopener noreferrer" });

// Dates are shown the way the listing gives them, in the office's own time zone.
function dueOf(bid) {
  const [, date, hour, minute, zone] = /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)(?::\d\d)?(Z|[+-]\d\d:\d\d)?/.exec(bid.dueText) ?? [null, bid.dueText, "12", "00", ""];
  const names = { "-05:00": "Eastern", "-06:00": "Central", "-07:00": "Mountain", "-08:00": "Pacific", "-09:00": "Alaska", "-10:00": "Hawaii", Z: "UTC" };
  return { date: day(date), time: `${+hour % 12 || 12}:${minute} ${+hour < 12 ? "AM" : "PM"}${zone ? " " + (names[zone] ?? "UTC" + zone) : ""}`, left: Math.floor((bid.due - Date.now()) / 864e5) };
}
const leftText = (n) => (n < 1 ? "less than a day left" : `${plural(n, "day")} left`);
const placeText = (b) => (b.states.length ? [title(b.city), b.states.map((s) => (b.city ? s : data.states[s])).join(", ")].filter(Boolean).join(", ") : "Place not listed");

// Whether a company can bid, from what's checked for them. Null means we can't tell.
function canBid(customer, who) {
  const has = (t) => customer.traits.includes(t);
  if (who.id === "any") return true;
  if (who.id === "other") return null;
  if (who.id === "small" || who.id === "native" || who.id === "8a") return has(who.id);
  if (who.id === "vet") return has("vet") || has("sdv");
  if (who.id === "wosb") return has("wosb") || has("edw");
  return has(who.id);
}

function bidCard(b) {
  const due = dueOf(b), kinds = { soon: "Not open yet", interest: "Asking who's interested, not a bid yet" };
  return make("article", { className: "card" },
    make("div", {}, make("h3", { textContent: b.title }), make("p", { className: "soft", textContent: [placeText(b), title(b.agency)].filter(Boolean).join(" · ") })),
    make("div", { className: "when" + (due.left < 7 ? " urgent" : "") }, make("strong", { textContent: `Due ${due.date}` }), make("p", { className: "soft", textContent: ` ${due.time}, ${leftText(due.left)}` })),
    make("div", { className: "tags wide" }, make("span", { className: "tag", textContent: "Who can bid: " + b.who.text }),
      kinds[b.kind] && make("span", { className: "tag check", textContent: kinds[b.kind] }),
      !b.placeSure && b.states.length ? make("span", { className: "tag check", textContent: "Check the place, it's our best guess" }) : null),
    make("div", { className: "wide" },
      b.facts.length || b.nearby ? make("ul", {}, ...b.facts.map((f) => make("li", { textContent: f })),
        b.nearby && make("li", { textContent: `Other cleaning contracts in ${data.states[b.states[0]]}: half are between ${rough(b.nearby.low)} and ${rough(b.nearby.high)} a year (${b.nearby.count} contracts). Buildings differ a lot in size, so don't price from this alone.` })) : null,
      b.text ? make("details", {}, make("summary", { textContent: "Read the description" }), make("p", { textContent: b.text + (b.text.length >= 3000 ? "..." : "") })) : null,
      make("p", { className: "links" }, outside(b.link, "Full listing and files"),
        b.contact.email && make("a", { href: `mailto:${encodeURIComponent(b.contact.email).replace("%40", "@")}?subject=${encodeURIComponent("Question about " + (b.number || b.title))}`, textContent: `Email ${title(b.contact.name) || "the office"}` }),
        b.number && make("span", { className: "soft", textContent: "Number " + b.number }))));
}
const biddersText = (c) => (c.bidders ? plural(c.bidders, "company").replace("companys", "companies") + " bid last time" : "");
function endingCard(c) {
  const left = Math.ceil((Date.parse(c.last) - Date.now()) / 864e5);
  return make("article", { className: "card" },
    make("div", {}, make("h3", { textContent: title(c.what).slice(0, 160) }), make("p", { className: "soft", textContent: [[title(c.city), c.state].filter(Boolean).join(", "), c.agency].filter(Boolean).join(" · ") })),
    make("div", { className: "when" }, make("strong", { textContent: `Ends ${day(c.last)}` }), make("p", { className: "soft", textContent: ` ${leftText(left)}` })),
    make("div", { className: "tags wide" }, c.perYear ? make("span", { className: "tag", textContent: `About ${money(c.perYear)} a year` }) : make("span", { className: "tag", textContent: `${money(c.total)} in total` }),
      c.bidders && make("span", { className: "tag", textContent: biddersText(c) }), c.setAside && make("span", { className: "tag", textContent: title(c.setAside) })),
    make("p", { className: "links wide" }, make("span", { textContent: `${title(c.company)} has it now` }), outside(c.link, "Contract details")));
}

function localCard(j) {
  return make("article", { className: "card" },
    make("div", {}, make("h3", { textContent: j.city }), make("p", { className: "soft", textContent: j.what })),
    make("div", { className: "when" }, make("strong", { textContent: j.ends ? `${j.sure || !/guess/.test(j.check) ? "Ends" : "Likely ends"} ${day(j.ends)}` : "End date not known" })),
    make("div", { className: "tags wide" }, make("span", { className: "tag", textContent: j.perYear ? `About ${money(j.perYear)} a year` : j.price ?? "Price not known" }),
      j.bidders && make("span", { className: "tag", textContent: `${j.bidders} companies sent prices last time` }), !j.sure && make("span", { className: "tag check", textContent: j.check })),
    make("div", { className: "wide" }, j.extend && make("p", { className: "soft", textContent: j.extend }),
      make("p", { className: "links" }, make("span", { textContent: j.company ? `${j.company} has it` : "Winner not known" }), outside(j.link, "City paper"))));
}

// What the watcher found on city council agendas
function watchCard(h) {
  return make("article", { className: "card" },
    make("div", {}, make("h3", { textContent: h.city }), make("p", { className: "soft", textContent: h.date ? `Council meeting ${day(h.date)}` : "Council meeting" })),
    make("div", { className: "when" }, make("strong", { textContent: h.kind })),
    make("div", { className: "wide" }, make("p", { textContent: h.text }), make("p", { className: "links" }, outside(h.url, "Agenda"))));
}
function watchPart() {
  const { hits, cities, notYet, checked } = data.watch;
  return [make("h2", { textContent: "On city agendas" }),
    make("p", { className: "soft", textContent: `Checked once a day: ${cities.join(", ")}.${checked ? ` Last checked ${day(checked)}.` : " Not checked yet."} Not watched yet, so check by hand: ${Object.keys(notYet).join(", ")}.` }),
    ...(hits.length ? hits.map(watchCard) : [empty("Nothing about cleaning contracts on these agendas yet.")]),
    make("h2", { textContent: "Contracts" })];
}

const here = () => $("state").value;
const inState = (b) => !here() || b.states.includes(here());
const empty = (text) => make("p", { className: "card", textContent: text });
const boxes = (...list) => $("summary").replaceChildren(...list.map(([big, small]) => make("div", {}, make("strong", { textContent: big }), make("span", { className: "soft", textContent: small }))));

const PAGES = {
  bids() {
    const list = data.bids.filter(inState), unplaced = here() ? data.bids.filter((b) => !b.states.length) : [];
    $("title").textContent = "Open bids";
    $("about").textContent = `${plural(list.length, "federal cleaning job")} you can look at now${here() ? " in " + data.states[here()] : ""}, soonest due first.`;
    $("list").replaceChildren(...(list.length ? list.map(bidCard) : [empty(data.bids.length ? `Nothing open in ${data.states[here()]} right now. Look at Ending soon for what may come next.` : "No bids yet. They show up here once the first check is done.")]),
      ...(unplaced.length ? [make("h2", { textContent: "Place not listed, so check these too" }), ...unplaced.map(bidCard)] : []));
  },
  local() {
    const { jobs, none, checked } = data.local, soon = jobs.filter((j) => j.sure && j.ends && j.ends <= "2027-06-30");
    $("title").textContent = "Orange County city contracts";
    $("about").textContent = `Who cleans city buildings near Aliso Viejo, what they're paid and when it ends. Read from city papers on ${day(checked)}.`;
    boxes([String(soon.length), "confirmed to end by June 30, 2027"], [rough(soon.reduce((sum, j) => sum + j.perYear, 0)), "a year, all together"]);
    $("list").replaceChildren(...watchPart(), ...jobs.map(localCard), make("p", { className: "soft", textContent: `Nothing found yet for ${none.join(", ")}. A contract ending doesn't mean it will go out to bid, because cities often add more years. Call the city's purchasing office to ask.` }));
  },
  ending() {
    const list = data.ending.filter((c) => !here() || c.state === here());
    $("title").textContent = "Ending soon";
    $("about").textContent = "Cleaning contracts that run out in the next 12 months. Many get bid on again, often a few months before they end, but not all of them.";
    $("list").replaceChildren(...(list.length ? list.slice(0, 100).map(endingCard) : [empty("None found here yet.")]),
      ...(list.length > 100 ? [make("p", { className: "soft", textContent: `Showing the first 100 of ${list.length}. Pick a state to see fewer.` })] : []));
  },
  async prices() {
    $("title").textContent = "Past prices";
    $("about").textContent = "What the government agreed to pay for cleaning, with every extra year counted.";
    const asked = here(), out = await api("GET", "/api/prices?state=" + encodeURIComponent(asked));
    if (page() !== "prices" || asked !== here()) return;
    if (out.summary) boxes([money(out.summary.middle), "a year is the middle price"], [`${rough(out.summary.low)} to ${rough(out.summary.high)}`, "a year for the middle half"], ...(out.bidders ? [[String(out.bidders), "companies bid on a typical one"]] : []));
    $("list").replaceChildren(out.list.length ? make("div", { className: "scroll" }, make("table", {},
      make("thead", {}, make("tr", {}, ...["Job", "Who won", "Started"].map((t) => make("th", { textContent: t })), make("th", { className: "num", textContent: "Bidders" }), make("th", { className: "num", textContent: "A year" }))),
      make("tbody", {}, ...out.list.map((c) => make("tr", {}, make("td", {}, outside(c.link, title(c.what).slice(0, 90)), make("div", { className: "soft", textContent: [title(c.city), c.state].filter(Boolean).join(", ") })),
        make("td", { textContent: title(c.company) }), make("td", { textContent: day(c.start) }), make("td", { className: "num", textContent: c.bidders ?? "–" }), make("td", { className: "num", textContent: money(c.perYear) })))))) : empty("None found here yet."),
    ...(out.total > out.list.length ? [make("p", { className: "soft", textContent: `Showing the newest ${out.list.length} of ${out.total.toLocaleString("en-US")}. The boxes on top count all of them.` })] : []));
  },
  price() {
    $("title").textContent = "What to bid";
    $("about").textContent = "Type in the job's details to see about what it should sell for.";
    const field = (name, text, props = {}) => make("label", { textContent: text }, make("input", { name, inputMode: "decimal", autocomplete: "off", value: pricing[name] ?? "", ...props }));
    const pick = (name, text, options) => { const s = make("select", { name }, ...options.map(([id, label]) => new Option(label, id))); s.value = pricing[name] ?? options[0][0]; return make("label", { textContent: text }, s); };
    const answer = make("div", { id: "answer" }), error = make("p", { className: "error", hidden: true });
    error.setAttribute("role", "alert");
    answer.setAttribute("aria-live", "polite");
    const form = make("form", { className: "card ask", noValidate: true },
      field("sqft", "Square feet to clean", { placeholder: "8,000" }), field("visits", "Visits a week", { placeholder: "3" }),
      pick("place", "Kind of place", Object.entries(data.places)), field("wage", "Janitor wage in the listing (optional)", { placeholder: "$ an hour" }),
      field("hours", "Work hours each visit, all workers (optional)", { placeholder: "2.5" }), field("cost", "What an hour of work costs you (optional)", { placeholder: "$ with taxes and benefits" }),
      error, make("div", { className: "buttons" }, make("button", { textContent: "Show the price" })));
    form.onsubmit = async (e) => {
      e.preventDefault();
      pricing = Object.fromEntries(new FormData(form));
      const n = (k) => Number(String(pricing[k]).replace(/[$,\s]/g, "")), asked = here();
      error.hidden = true;
      try {
        if (pricing.wage && !n("wage")) throw new Error("The wage should be a number.");
        if (["hours", "cost"].some((k) => pricing[k] && !(n(k) > 0))) throw new Error("Hours and cost should be numbers above 0.");
        const out = await api("GET", "/api/estimate?" + new URLSearchParams({ sqft: n("sqft"), visits: n("visits"), wage: n("wage") || "", place: pricing.place, state: asked }));
        if (!form.isConnected) return;
        answer.replaceChildren(...priceAnswer(out, n("hours") * n("cost") * n("visits") * 52));
      } catch (err) { answer.replaceChildren(); error.textContent = err.message; error.hidden = false; }
    };
    $("list").replaceChildren(form, answer);
    if (pricing.sqft && pricing.visits) form.requestSubmit();
  },
  async customers() {
    const count = (s) => customers.filter((c) => c.stage === s).length, reached = customers.length - count("todo");
    $("title").textContent = "Customers";
    $("about").textContent = "Cleaning companies to call. Goal: call 20 and get 2 to pay.";
    boxes([`${reached} of 20`, "called"], [String(count("interested")), "interested"], [`${count("paying")} of 2`, "paying"]);
    $("list").replaceChildren(...(customers.length ? customers.map(customerCard) : [empty("Nobody here yet. Add a company that cleans offices or buildings, not only houses.")]));
    const asked = here(), winners = (await api("GET", "/api/winners?state=" + encodeURIComponent(asked))).filter((w) => !customers.some((c) => c.name.toUpperCase() === w.company.toUpperCase()));
    if (page() !== "customers" || asked !== here() || !winners.length) return;
    $("list").querySelector("#winners")?.remove();
    $("list").append(make("section", { id: "winners" }, make("h2", { textContent: "Good ones to call" }),
      make("p", { className: "soft", textContent: `These companies already win government cleaning jobs${asked ? " in " + data.states[asked] : ""}. Phone numbers aren't in the public data, so look them up.` }),
      ...winners.slice(0, 15).map((w) => make("div", { className: "row" }, make("div", {}, make("strong", { textContent: title(w.company) }),
        make("p", { className: "soft", textContent: `${plural(w.wins, "contract")} in ${w.states.length > 6 ? `${w.states.length} states` : w.states.join(", ")}` })),
        outside("https://www.google.com/search?q=" + encodeURIComponent(w.company + " cleaning phone"), "Look up"),
        make("button", { className: "plain", textContent: "Add", onclick: () => edit({ id: crypto.randomUUID(), name: title(w.company), person: "", phone: "", email: "", notes: "", stage: "todo", added: Date.now(), states: w.states.length === 1 ? w.states : asked ? [asked] : [], traits: w.traits }, true) })))));
  },
};

let pricing = {};
const near = (n) => { const step = n < 20000 ? 100 : n < 100000 ? 500 : 1000; return money(Math.round(n / step) * step); };
function priceAnswer(out, labor) {
  const advice = !labor ? "" : labor > out.high ? "Your workers alone cost more than this job usually sells for. Skip it, or check your hours."
    : labor > out.middle ? "Your workers alone cost more than the middle price, so you'd have to bid high to make money." : `At the middle price you'd have about ${near(out.middle - labor)} left for supplies, insurance and profit.`;
  return [
    make("div", { className: "summary" }, make("div", {}, make("strong", { textContent: `${near(out.low)} to ${near(out.high)}` }), make("span", { className: "soft", textContent: "a year is the likely range" })),
      make("div", {}, make("strong", { textContent: near(out.middle) }), make("span", { className: "soft", textContent: "a year is the middle guess" })),
      labor ? make("div", {}, make("strong", { textContent: near(labor) }), make("span", { className: "soft", textContent: "a year for your workers" })) : null),
    advice && make("p", { className: "note", textContent: advice }),
    make("p", { className: "soft", textContent: `How good is it? We tested it on ${out.test.count} past jobs it had never seen. ${out.test.inside} of them sold inside the range, and the middle guess was usually about ${out.test.miss}% off. Use it to check your own number, not to replace it. It used a wage of $${out.wage.toFixed(2)} an hour${out.wageFrom === "you" ? "" : out.wageFrom === "state" ? ", which is typical for the state" : ". Pick a state or type the wage for a better guess"}.` }),
    make("h2", { textContent: "Past jobs most like it" }),
    make("div", { className: "scroll" }, make("table", {},
      make("thead", {}, make("tr", {}, ...["Job", "Who won"].map((t) => make("th", { textContent: t })), ...["Square feet", "Visits a week", "Bidders", "A year"].map((t) => make("th", { className: "num", textContent: t })))),
      make("tbody", {}, ...out.similar.map((j) => make("tr", {}, make("td", {}, outside(j.link, title(j.title).slice(0, 90)), make("div", { className: "soft", textContent: [title(j.city), j.state].filter(Boolean).join(", ") })),
        make("td", { textContent: title(j.company) }), ...[Math.round(j.sqft).toLocaleString("en-US"), +j.visits.toFixed(1), j.bidders ?? "–", money(j.perYear)].map((t) => make("td", { className: "num", textContent: t }))))))),
  ].filter(Boolean);
}

function customerCard(c) {
  const stage = make("select", {}, ...Object.entries(STAGES).map(([id, text]) => new Option(text, id, false, id === c.stage)));
  stage.setAttribute("aria-label", `How it's going with ${c.name}`);
  stage.onchange = () => attempt(() => saveCustomer({ ...c, stage: stage.value }));
  const button = (text, onclick, className = "link") => make("button", { className, textContent: text, onclick });
  const fits = fitting(c);
  return make("article", { className: "card" },
    make("div", {}, make("h3", { textContent: c.name }), make("p", { className: "soft", textContent: [c.person, c.states.map((s) => data.states[s]).join(", ")].filter(Boolean).join(" · ") })),
    make("div", { className: "when" }, stage),
    make("div", { className: "wide" }, c.notes ? make("p", { textContent: c.notes }) : null,
      make("p", { className: "soft", textContent: `${plural(fits.bids.length, "open bid")} and ${plural(fits.ending.length, "contract")} ending soon fit them.` }),
      make("p", { className: "links" }, button("Write their email", () => writeEmail(c), ""), c.phone && make("a", { href: "tel:" + c.phone.replace(/[^\d+]/g, ""), textContent: c.phone }), c.email && make("span", { textContent: c.email }), button("Edit", () => edit(c)),
        button("Delete", () => confirm(`Delete ${c.name}?`) && attempt(async () => { await api("DELETE", "/api/customers/" + c.id); customers = customers.filter((o) => o.id !== c.id); draw(); })))));
}
async function attempt(job) { try { await job(); } catch (err) { alert(err.message); } }
async function saveCustomer(c) {
  const saved = await api("PUT", "/api/customers/" + c.id, c), at = customers.findIndex((o) => o.id === c.id);
  if (at < 0) customers.unshift(saved); else customers[at] = saved;
  draw();
}

function edit(c, isNew = !c) {
  editing = c;
  const f = $("form");
  f.reset();
  $("formError").hidden = true;
  $("editTitle").textContent = isNew ? "Add a company" : "Edit " + c.name;
  for (const k of ["name", "person", "phone", "email", "notes"]) f.elements[k].value = c?.[k] ?? "";
  f.elements.state.value = c ? c.states[0] ?? "" : here();
  for (const box of $("traits").querySelectorAll("input")) box.checked = c ? c.traits.includes(box.value) : box.value === "small";
  $("edit").showModal();
}
$("form").onsubmit = async (e) => {
  e.preventDefault();
  const f = $("form").elements, traits = [...$("traits").querySelectorAll("input:checked")].map((b) => b.value);
  const c = { ...(editing ?? { id: crypto.randomUUID(), stage: "todo", added: Date.now() }), traits, states: f.state.value ? [f.state.value] : [] };
  for (const k of ["name", "person", "phone", "email", "notes"]) c[k] = f[k].value;
  try { await saveCustomer(c); $("edit").close(); } catch (err) { $("formError").textContent = err.message; $("formError").hidden = false; }
};

// Bids they're allowed to go for, in their state, with at least 4 days left to answer.
function fitting(c) {
  const near = (states) => !c.states.length || states.some((s) => c.states.includes(s));
  return { bids: data.bids.filter((b) => b.kind === "open" && near(b.states) && b.states.length && canBid(c, b.who) && b.due - Date.now() > 4 * 864e5), ending: data.ending.filter((e) => near([e.state])) };
}
function writeEmail(c) {
  const { bids, ending } = fitting(c), where = c.states.length ? data.states[c.states[0]] : "the US", line = (...parts) => parts.filter(Boolean).join("\n");
  const write = () => {
    const parts = [`Hi ${c.person.split(" ")[0] || "there"},`,
      bids.length ? `I find government cleaning jobs and send them to cleaning companies. ${bids.length === 1 ? "This one is" : "These are"} open in ${where} right now:`
        : `I find government cleaning jobs and send them to cleaning companies. Nothing that fits you is open in ${where} today${ending.length ? ", but these contracts run out soon and may be bid on again" : ""}${ending.length ? ":" : "."}`,
      ...bids.slice(0, 5).map((b) => { const due = dueOf(b); return line(b.title, `Where: ${placeText(b)}${b.placeSure ? "" : " (check the listing)"}`, `Due: ${due.date}, ${due.time}`, `Who can bid: ${b.who.text}`, b.link); }),
      bids.length && ending.length ? "These contracts run out soon and may be bid on again:" : "",
      ...ending.slice(0, 3).map((e) => line(title(e.what).slice(0, 110), `Where: ${[title(e.city), e.state].filter(Boolean).join(", ")}`, `Ends: ${day(e.last)}`, e.perYear ? `Pays about ${money(e.perYear)} a year now` : "", e.bidders ? biddersText(e) : "")),
      "Please check the full listing before you bid, since dates and rules can change. You also need a free SAM.gov registration to bid on federal jobs.",
      "Would it help to get these every week? If not, just say so and I won't email again.", $("myName").value.trim()];
    $("message").value = parts.filter(Boolean).join("\n\n");
    link();
  };
  const link = () => { $("open").href = `mailto:${encodeURIComponent(c.email).replace("%40", "@")}?subject=${encodeURIComponent($("subject").value)}&body=${encodeURIComponent($("message").value)}`; };
  $("emailFor").textContent = c.name;
  $("emailNote").textContent = "Read it over before you send it.";
  $("subject").value = bids.length ? `${plural(bids.length, "open cleaning job")} in ${where}` : `Government cleaning jobs in ${where}`;
  $("myName").value = localStorage.getItem("my-name") ?? "";
  $("myName").oninput = () => { localStorage.setItem("my-name", $("myName").value); write(); };
  $("subject").oninput = $("message").oninput = link;
  $("copy").onclick = async () => { try { await navigator.clipboard.writeText($("message").value); $("emailNote").textContent = "Copied. Paste it into your email."; } catch { $("message").select(); $("emailNote").textContent = "Press Cmd+C to copy it."; } };
  write();
  $("email").showModal();
}
for (const b of document.querySelectorAll("[data-close]")) b.onclick = () => b.closest("dialog").close();

const page = () => (Object.hasOwn(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : "bids");
function draw() {
  for (const a of document.querySelectorAll("nav a")) if (a.hash === "#" + page()) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  $("add").hidden = page() !== "customers";
  $("state").hidden = page() === "local";
  $("summary").replaceChildren();
  Promise.resolve(PAGES[page()]()).catch((err) => $("list").replaceChildren(empty(err.message)));
}
function showStatus(s) {
  $("note").hidden = !s.busy && !s.problem;
  $("note").textContent = s.busy ? `${s.message || "Checking for updates"}. This can take 10 to 20 minutes. You can keep using the app.` : s.problem;
  $("update").disabled = s.busy;
  $("updated").textContent = s.updated ? `Bids last checked ${new Date(s.updated).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.` : "";
}
async function load() { data = await api("GET", "/api/data"); showStatus({ ...data.status, updated: data.updated }); }
let wasBusy = false;
async function watch() {
  try {
    const s = await api("GET", "/api/status");
    if (wasBusy && (!s.busy || s.updated !== data.updated)) { await load(); if (!document.querySelector("dialog[open]")) draw(); }
    wasBusy = s.busy;
    showStatus(s);
  } catch {}
  setTimeout(watch, wasBusy ? 4000 : 60000);
}
$("update").onclick = () => attempt(async () => { await api("POST", "/api/update"); wasBusy = true; showStatus({ busy: true, updated: data.updated }); setTimeout(watch, 1500); });
$("add").onclick = () => edit(null);
$("state").onchange = () => { localStorage.setItem("state", here()); draw(); };
addEventListener("hashchange", () => { draw(); scrollTo(0, 0); });
$("traits").append(...Object.entries(TRAITS).map(([value, text]) => make("label", {}, make("input", { type: "checkbox", value }), text)));

Promise.all([load(), api("GET", "/api/customers")]).then(([, list]) => {
  customers = list;
  const states = Object.entries(data.states).sort((a, b) => a[1].localeCompare(b[1]));
  $("state").append(new Option("All states", ""), ...states.map(([code, name]) => new Option(name, code)));
  $("form").elements.state.append(new Option("Any state", ""), ...states.map(([code, name]) => new Option(name, code)));
  $("state").value = localStorage.getItem("state") ?? "";
  draw();
  wasBusy = data.status.busy;
  watch();
}).catch((err) => $("list").replaceChildren(empty(err.message)));
