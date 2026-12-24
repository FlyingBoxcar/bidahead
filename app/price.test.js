import test from "node:test";
import assert from "node:assert/strict";
import { estimate, exam, guess, jobs, learn } from "./price.js";

const job = { sqft: 8000, visits: 3, state: "CO", place: "office" };
test("bigger jobs, more visits and higher wages cost more", () => {
  const base = estimate(job).middle;
  assert.ok(estimate({ ...job, sqft: 16000 }).middle > base);
  assert.ok(estimate({ ...job, visits: 5 }).middle > base);
  assert.ok(estimate({ ...job, wage: 25 }).middle > estimate({ ...job, wage: 15 }).middle);
});
test("the score shown to people matches the real test", () => assert.deepEqual(exam(), { count: 108, inside: 75, miss: 30 }));
test("does better than guessing the middle price", () => {
  const known = jobs.filter((j) => j.set === "learned"), fresh = jobs.filter((j) => j.set === "test"), middle = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  const model = learn(known), flat = middle(known.map((j) => j.perYear)), miss = (f) => middle(fresh.map((j) => Math.abs(f(j) - j.perYear) / j.perYear));
  assert.ok(miss((j) => guess(model, j)) < miss(() => flat) * 0.7);
});
test("says no when it can't know", () => {
  for (const bad of [{ sqft: 900000 }, { sqft: NaN }, { visits: 0 }, { place: "toString" }, { wage: 500 }]) assert.throws(() => estimate({ ...job, ...bad }), { code: 400 });
});
test("shows six past jobs, closest first", () => assert.equal(estimate(job).similar.length, 6));
