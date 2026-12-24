// Guesses what a cleaning job will sell for, learned from past jobs in jobs.json.
// Sizes and visits there were read from each job's files before looking at its price.
import { readFileSync } from "node:fs";

const { jobs, wages } = JSON.parse(readFileSync(new URL("jobs.json", import.meta.url)));
export { jobs };
export const PLACES = { office: "Office or other building", va: "VA clinic or hospital", forest: "Forest Service or farm lab", weather: "Weather or ocean office", interior: "Park, wildlife or land office" };
const KIND = { office: ["other", false], va: ["va", true], forest: ["farm", false], weather: ["weather", false], interior: ["interior", false] };
const USUAL_WAGE = 17, LOW = 0.62, HIGH = 1.73; // the middle 8 in 10 of its misses while learning on the first 96 jobs

const facts = (j) => {
  const size = Math.log(j.sqft / 8000);
  return [1, size, Math.log(j.visits / 3), size * size / 3, Math.log(j.wage / USUAL_WAGE), +(j.place === "va"), +(j.place === "weather"), +(j.place === "farm"), +(j.place === "interior"), +j.medical];
};
const times = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

// Weighted least squares with a small pull toward zero.
function solve(X, y, weight) {
  const n = X[0].length;
  const A = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) =>
    X.reduce((sum, r, q) => sum + weight[q] * r[i] * (j < n ? r[j] : y[q]), 0) + (i === j && i ? 1 : 0)));
  for (let i = 0; i < n; i++) {
    let best = i;
    for (let r = i; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[best][i])) best = r;
    [A[i], A[best]] = [A[best], A[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c <= n; c++) A[r][c] -= f * A[i][c]; }
  }
  return A.map((r, i) => r[n] / r[i]);
}
// Solves again and again, trusting the oddly priced jobs less each time.
export function learn(list) {
  const X = list.map(facts), y = list.map((j) => Math.log(j.perYear));
  let weight = y.map(() => 1), model;
  for (let turn = 0; turn < 12; turn++) {
    model = solve(X, y, weight);
    weight = X.map((r, i) => 0.25 / Math.max(0.25, Math.abs(y[i] - times(r, model))));
  }
  return model;
}
export const guess = (model, job) => Math.exp(times(facts(job), model));
export const range = (middle) => ({ low: middle * LOW, middle, high: middle * HIGH });

// How it did on jobs it hadn't learned from: two rounds, each learning only from the jobs before it.
export function exam() {
  const misses = [];
  let inside = 0;
  for (const [known, fresh] of [[["learned"], "test"], [["learned", "test"], "test2"]]) {
    const model = learn(jobs.filter((j) => known.includes(j.set)));
    for (const j of jobs.filter((j) => j.set === fresh)) {
      const r = range(guess(model, j));
      misses.push(Math.abs(r.middle - j.perYear) / j.perYear);
      if (j.perYear >= r.low && j.perYear <= r.high) inside++;
    }
  }
  return { count: misses.length, inside, miss: Math.round(misses.sort((a, b) => a - b)[misses.length >> 1] * 100) };
}

const model = learn(jobs), test = exam();
export function estimate({ sqft, visits, state, place, wage }) {
  const bad = (message) => { throw Object.assign(new Error(message), { code: 400 }); };
  if (!(sqft >= 1000 && sqft <= 60000)) bad("This only works for 1,000 to 60,000 square feet. It hasn't seen enough jobs outside that.");
  if (!(visits >= 1 && visits <= 7)) bad("Visits a week should be 1 to 7.");
  if (!Object.hasOwn(KIND, place)) bad("Pick a kind of place.");
  if (wage && !(wage >= 7 && wage <= 60)) bad("The wage should be between $7 and $60 an hour.");
  const job = { sqft, visits, wage: wage || wages[state] || USUAL_WAGE, place: KIND[place][0], medical: KIND[place][1] };
  const far = (j) => Math.abs(Math.log(j.sqft / sqft)) + Math.abs(Math.log(j.visits / visits)) + (j.state === state ? 0 : 0.15) + (j.place === job.place ? 0 : 0.3);
  return { ...range(guess(model, job)), wage: job.wage, wageFrom: wage ? "you" : wages[state] ? "state" : "usual", test, learnedFrom: jobs.length,
    similar: [...jobs].sort((a, b) => far(a) - far(b)).slice(0, 6) };
}
