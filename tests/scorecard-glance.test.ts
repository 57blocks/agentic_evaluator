import assert from "node:assert/strict";
import { test } from "node:test";

import type { CandidateRates } from "../src/canon/rates.js";
import type { TrialRow } from "../src/canon/rows.js";
import { glanceLines, renderScorecard, scorecardSlices } from "../src/report-scorecard.js";

const trial = (candidate: string, input: string, state: "pass" | "fail"): TrialRow =>
  ({ candidate, input, trial: 0, checks: { c: { state } }, cost: { source: "estimated" } }) as unknown as TrialRow;

const TRIALS = ["a", "b"].flatMap((c) => ["x", "y"].map((i) => trial(c, i, "pass")));
const rates = (candidate: string, score: number | null, cost: number | null, p50: number | null): CandidateRates =>
  ({ candidate, required_check_score: score, generation_cost_per_success: cost, p50_ms: p50, p95_ms: p50 }) as unknown as CandidateRates;

test("the glance says where candidates are level and orders them where they are not", () => {
  // Arrange - level on the check and its score, apart on the judge and on cost.
  const all = scorecardSlices(null, TRIALS, ["a", "b"])[0]!;
  const r = [rates("a", 0.99, 5, 1000), rates("b", 0.99, 2, 900)];
  const judge = { a: { winRate: 75, comparisons: 4 }, b: { winRate: 25, comparisons: 4 } };

  // Act
  const lines = glanceLines(all, r, ["a", "b"], judge);

  // Assert
  assert.match(lines[0]!, /Required check<\/b>: 2\/2 for every candidate/);
  assert.match(lines[1]!, /Check score<\/b>: 99% for every candidate/);
  assert.match(lines[2]!, /pairwise win rate<\/b>: a 75%, b 25% of 4 comparisons each/);
  assert.match(lines[3]!, /cost per success<\/b>: b \$2\.0000, a \$5\.0000: the dearest costs 2\.5× the cheapest/);
  assert.match(lines[4]!, /Median time<\/b>: b .*, a /);
});

test("the glance leaves out what was not observed: no judge line without comparisons, no score line unless every candidate has one", () => {
  const all = scorecardSlices(null, TRIALS, ["a", "b"])[0]!;
  const lines = glanceLines(all, [rates("a", 0.9, null, null), rates("b", null, null, null)], ["a", "b"], { a: { winRate: null, comparisons: 0 } });

  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /Required check/);
});

test("the scorecard table gains a score and a judge column only when there is something to put in them", () => {
  const judge = { a: { winRate: 75, comparisons: 4 }, b: { winRate: 25, comparisons: 4 } };
  const withBoth = renderScorecard(null, TRIALS, [rates("a", 0.99, 5, 1000), rates("b", 0.98, 2, 900)], ["a", "b"], null, judge);
  const withNeither = renderScorecard(null, TRIALS, [rates("a", null, 5, 1000), rates("b", null, 2, 900)], ["a", "b"], null);

  assert.match(withBoth, /At a glance/);
  assert.match(withBoth, />Check score<\/th>/);
  assert.match(withBoth, /Judge's pairwise win rate<\/th>/);
  assert.doesNotMatch(withNeither, />Check score<\/th>/);
  assert.doesNotMatch(withNeither, /Judge's pairwise win rate<\/th>/);
});
