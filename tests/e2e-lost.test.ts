import { test } from "node:test";
import assert from "node:assert/strict";
import { armRates, decideValidation, isLost, pairCases, type E2eCase, type ValidationThresholds } from "../src/canon/e2e.js";
import { cutShort, lostIn, lostSummary, settledInBoth } from "../src/canon/e2e-lost.js";
import { unansweredInputs } from "../src/canon/unanswered.js";
import type { CompletionState, TaskOutcome } from "../src/canon/types.js";

type End = "ok" | "bad" | "refused" | "unstarted" | "ungraded";
const CHAIN = ["draft", "build"];
const LAST: Record<End, { completion: CompletionState; outcome: TaskOutcome; check?: "pass" | "fail" | "evaluator_error" }> = {
  ok: { completion: "success", outcome: "success", check: "pass" },
  bad: { completion: "success", outcome: "failure", check: "fail" },
  refused: { completion: "provider_error", outcome: "undetermined" },
  unstarted: { completion: "cancelled", outcome: "undetermined" },
  ungraded: { completion: "success", outcome: "undetermined", check: "evaluator_error" },
};

/** A two-step case whose first step passed; its last ended as told. */
function caseOf(input: string, end: End, cost = 1): E2eCase {
  const at = (id: string, e: End): E2eCase["steps"][number] => {
    const { completion, outcome, check } = LAST[e];
    return { id, candidate: "c", completion_state: completion, task_outcome: outcome, outcome_reasons: [], cost_usd: cost, ms: 10, input_sha: "", output_sha: "", checks: check ? [{ evaluator: "k", version: "1", state: check }] : [] };
  };
  return { input, trial: 0, steps: [at("draft", "ok"), at("build", end)], outcome: LAST[end].outcome, aborted: end !== "ok" };
}
const arm = (ends: End[], cost = 1): E2eCase[] => ends.map((e, i) => caseOf(`i${i}`, e, cost));
const many = (n: number, end: End): End[] => Array.from({ length: n }, () => end);

function decide(proposed: E2eCase[], control: E2eCase[], thresholds: ValidationThresholds = { minimum_reliability: 0.9, minimum_required_check_pass_rate: null }) {
  const settled = settledInBoth(proposed, control);
  const side = (kind: "proposed" | "control", cases: E2eCase[]) => ({ arm_id: kind, kind, assignment: {}, cases: cases.length, rates: armRates(cases) });
  return decideValidation({
    mode: "lowest-cost", mmd: 0.5, thresholds, inputs: proposed.length,
    control: side("control", control), proposed: side("proposed", proposed),
    cut: cutShort(proposed, control, CHAIN), pairs: pairCases(settled.proposed, settled.control),
  });
}

test("a lost case leaves reliability; a failure and an ungraded case stay in it", () => {
  assert.deepEqual(armRates(arm(["ok", "ok", "refused", "unstarted"])).reliability, { value: 1, numerator: 2, denominator: 2 });
  assert.deepEqual(armRates(arm(["ok", "bad", "ungraded"])).reliability, { value: 1 / 3, numerator: 1, denominator: 3 });
  assert.equal(isLost(caseOf("a", "ungraded")), false);
  assert.deepEqual(lostIn(arm(["ok", "refused", "unstarted", "unstarted"])), { cases: 4, lost: 3, no_answer: 1, not_started: 2 });
});

test("nothing lost: the verdict is decided as before", () => {
  assert.equal(cutShort(arm(many(12, "ok")), arm(many(12, "ok"), 2), CHAIN), null);
  const v = decide(arm(many(12, "ok")), arm(many(12, "ok"), 2));
  assert.deepEqual([v.verdict, v.firmness], ["adopt-combination", "firm"]);
});

test("an outage in the control does not hand the combination the win", () => {
  const v = decide(arm(many(12, "ok"), 2), arm([...many(6, "ok"), ...many(6, "refused")]));
  assert.deepEqual([v.verdict, v.firmness], ["not-validated", "needs-review"]);
  assert.match(v.reasons[0]!, /the control has no result on 6 of 12 case\(s\).*whether the control would pass/);
});

test("an arm that fails the gates whatever its lost cases had done has failed them", () => {
  // Even with the lost case a success, 10 of 12 is under 0.9.
  const v = decide(arm([...many(9, "ok"), "bad", "bad", "refused"]), arm(many(12, "ok"), 2));
  assert.deepEqual([v.verdict, v.cause, v.firmness], ["keep-control", "proposed-fails-gates", "directional"]);
  assert.match(v.reasons.at(-1)!, /has no result on 1 of 12/);
});

test("an arm that passes the gates whatever its lost cases had done is compared on the rest", () => {
  const v = decide(arm([...many(29, "ok"), "refused"]), arm(many(30, "ok"), 2));
  assert.deepEqual([v.verdict, v.firmness, v.deltas?.paired?.compared], ["adopt-combination", "directional", 29]);
});

test("both arms failing the gates for certain is still said, and no case settled in both decides nothing", () => {
  assert.match(decide(arm([...many(5, "bad"), "refused"]), arm(many(6, "bad"))).reasons[0]!, /neither arm passes/);
  const noGates = { minimum_reliability: null, minimum_required_check_pass_rate: null };
  const v = decide(arm(["ok", "refused"]), arm(["refused", "ok"]), noGates);
  assert.equal(v.verdict, "not-validated");
  assert.match(v.reasons[0]!, /no case has a result in both/);
});

test("the check pass rate is held to the same bounds", () => {
  const checksOnly = { minimum_reliability: null, minimum_required_check_pass_rate: 1 };
  assert.equal(decide(arm([...many(5, "ok"), "refused"]), arm(many(6, "ok"), 2), checksOnly).verdict, "not-validated");
});

test("what was lost, in one phrase", () => {
  const none = lostIn(arm(["ok"]));
  assert.equal(lostSummary({ proposed: none, control: none }), null);
  assert.equal(
    lostSummary({ proposed: lostIn(arm(["ok", "refused", "unstarted"])), control: none }),
    "the combination has no result on 2 of 3 case(s) (1 got no answer from the provider, 1 not finished before the run stopped)",
  );
});

test("an input counts as unanswered only when none of the candidate's trials there got through", () => {
  const row = (candidate: string, input: string, completion_state: CompletionState) => ({ candidate, input, completion_state });
  const rows = [row("a", "x", "provider_error"), row("a", "x", "success"), row("a", "y", "provider_error"), row("b", "x", "timeout"), row("b", "y", "success")];
  assert.deepEqual(unansweredInputs(rows), [{ candidate: "a", unanswered: 1 }]);
  assert.deepEqual(unansweredInputs([row("a", "x", "cancelled")]), [], "a cancel is not the provider's silence, and says so itself");
});
