/**
 * Where the end-to-end chains stopped: every case that did not succeed is
 * counted once, at the step that decided it, under the reason recorded there.
 * The counts must add up to the arm's own failures and undetermined cases, or
 * the page would contradict its totals.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chainBreakLine, chainBreakRows, chainBreaks, type ChainBreak } from "../src/canon/chain-breaks.js";
import { decideE2eOutcome, type E2eCase, type E2eStepResult } from "../src/canon/e2e.js";
import { decideTaskOutcome } from "../src/canon/success.js";
import type { CompletionState, EvaluationResult } from "../src/canon/types.js";
import { buildWorkflowRecord, workflowArm, type WorkflowArm } from "../src/canon/workflow.js";
import { loadWorkflowRecord, renderWorkflowReport } from "../src/report-workflow.js";
import { workflowStepFixture } from "./helpers/workflow-fixture.js";

const CHAIN = ["extract", "decide", "deadline"];

/** One step as a run records it: the outcome comes from the real success rule. */
function ran(id: string, state: EvaluationResult["state"] | null, over: { reason?: string; evidence?: string; score?: number; completion?: CompletionState } = {}): E2eStepResult {
  const { completion = "success", ...said } = over;
  const checks: EvaluationResult[] = state === null ? [] : [{ evaluator: "flow-check", version: "1", state, ...said }];
  const decided = decideTaskOutcome({ criteria: { mandatory_checks: "all" }, requiredChecks: ["flow-check"], completion, checks });
  return {
    id, candidate: `${id}-model`, completion_state: completion, task_outcome: decided.outcome, outcome_reasons: decided.reasons,
    cost_usd: 0.1, ms: 10, input_sha: "a", output_sha: "b", checks,
  };
}

const caseOf = (input: string, trial: number, ...steps: E2eStepResult[]): E2eCase =>
  ({ input, trial, steps, outcome: decideE2eOutcome(steps.map((s) => s.task_outcome)), aborted: steps.length < CHAIN.length });

const passed = (input: string, trial = 0, score?: number): E2eCase =>
  caseOf(input, trial, ran("extract", "pass"), ran("decide", "pass"), ran("deadline", "pass", score === undefined ? {} : { score }));
const failedAtDecide = (input: string, trial: number, reason?: string): E2eCase =>
  caseOf(input, trial, ran("extract", "pass"), ran("decide", "fail", { ...(reason ? { reason } : {}), evidence: `evidence for ${input}` }));

function armOf(cases: E2eCase[], kind: WorkflowArm["kind"] = "control"): WorkflowArm & { breaks: ChainBreak[] } {
  const count = (o: E2eCase["outcome"]): number => cases.filter((c) => c.outcome === o).length;
  const arm = workflowArm(kind, {
    assignment: { extract: "extract-model", decide: "decide-model", deadline: "deadline-model" }, chain: CHAIN, cases,
    totals: { cases: cases.length, success: count("success"), failure: count("failure"), undetermined: count("undetermined"), cost_usd: 1 },
  });
  assert.ok(arm.breaks, "a recorded arm always says where it stopped");
  return { ...arm, breaks: arm.breaks };
}

const recordOf = (control: WorkflowArm | null, proposed: WorkflowArm | null = null) =>
  buildWorkflowRecord({ protocolVersion: "0.3", runId: "r-1", runName: "chain", steps: [workflowStepFixture()], control, proposed, validation: null });

const MIXED: E2eCase[] = [
  passed("a"),
  failedAtDecide("b", 0, "next_action: got reopening, want appeal"),
  failedAtDecide("c", 0, "correctable: got conditional, want no"),
  failedAtDecide("c", 1, "correctable: got conditional, want no"),
  failedAtDecide("d", 0, "correctable: got conditional, want no"),
  caseOf("e", 0, ran("extract", null, { completion: "timeout" })),
  caseOf("f", 0, ran("extract", "pass"), ran("decide", null, { completion: "provider_error" })),
];

test("cases are grouped by step and reason, in chain order, the most frequent reason first", () => {
  const breaks = chainBreaks(CHAIN, MIXED);

  assert.deepEqual(breaks.map((b) => [b.step, b.outcome, b.what, b.cases, b.inputs]), [
    ["extract", "failure", "candidate completion state is timeout", 1, 1],
    ["decide", "failure", "correctable: got conditional, want no", 3, 2],
    ["decide", "failure", "next_action: got reopening, want appeal", 1, 1],
    ["decide", "undetermined", "completion state provider_error is not the candidate's doing", 1, 1],
  ]);
  assert.equal(breaks[1]!.candidate, "decide-model");
  assert.deepEqual(breaks[1]!.example, { input: "c", trial: 0, evidence: "evidence for c" });
});

test("the counts add up to the arm's failures and undetermined cases, steps with no check record included", () => {
  const arm = armOf(MIXED);
  const total = (outcome: ChainBreak["outcome"]): number => arm.breaks.filter((b) => b.outcome === outcome).reduce((n, b) => n + b.cases, 0);

  assert.equal(total("failure"), arm.failure);
  assert.equal(total("undetermined"), arm.undetermined);
  assert.equal(arm.final_checks!.some((k) => k.input === "e"), false, "the timed-out case left no check, and is still counted");
});

test("a case that failed is counted where it failed, not at an earlier check that errored", () => {
  const errored = ran("extract", "evaluator_error", { reason: "check exited with 2" });
  const failed = caseOf("a", 0, errored, ran("decide", "fail", { reason: "wrong answer" }));
  const unsettled = caseOf("b", 0, errored, ran("decide", "pass"), ran("deadline", "pass"));

  const breaks = chainBreaks(CHAIN, [failed, unsettled]);

  assert.deepEqual(breaks.map((b) => [b.step, b.outcome, b.what]), [
    ["extract", "undetermined", "flow-check: evaluator_error (check exited with 2)"],
    ["decide", "failure", "wrong answer"],
  ]);
});

test("a check that gave no reason is grouped by its verdict, never by its evidence", () => {
  const breaks = chainBreaks(CHAIN, [failedAtDecide("a", 0), failedAtDecide("b", 0)]);
  assert.deepEqual(breaks.map((b) => [b.what, b.cases]), [["flow-check: fail", 2]]);
});

test("the summary line says how many got through and where the rest stopped", () => {
  assert.equal(
    chainBreakLine(armOf(MIXED)),
    "1 of 7 cases passed every step; 1 failed at extract, 4 failed at decide, 1 could not be determined at decide.",
  );
  assert.equal(chainBreakLine(armOf([passed("a"), passed("b")])), "2 of 2 cases passed every step.");
});

test("passing every step is not a full score: 6 of 37 tests is said, and never rounded up to 100%", () => {
  assert.equal(chainBreakLine(armOf([passed("a", 0, 6 / 37)])), "1 of 1 case passed every step, scoring 16.2% on deadline's check.");
  assert.match(chainBreakLine(armOf([passed("a", 0, 1), passed("b", 0, 0.9999)])), /scoring 99\.9% on deadline's check on average/);
  assert.match(chainBreakLine(armOf([passed("a", 0, 108 / 113)])), /scoring 95\.6% /, "rounded as the end-to-end verdict rounds it");
  assert.equal(chainBreakLine(armOf([passed("a", 0, 1)])), "1 of 1 case passed every step.");
  assert.equal(chainBreakLine(armOf([passed("a", 0, 0.5), passed("b")])), "2 of 2 cases passed every step.", "a mean over some of the cases is not the arm's");
});

test("reasons past the limit are summed, so the table still adds up", () => {
  const cases = Array.from({ length: 9 }, (_, i) => failedAtDecide(`i${i}`, 0, `reason ${i}`));
  const rows = chainBreakRows(chainBreaks(CHAIN, cases), 5);

  assert.equal(rows.length, 6);
  assert.deepEqual([rows[5]!.what, rows[5]!.cases, rows[5]!.inputs, rows[5]!.example], ["4 other reasons", 4, null, null]);
  assert.equal(rows.reduce((n, r) => n + r.cases, 0), 9);
  assert.equal(chainBreakRows(chainBreaks(CHAIN, cases.slice(0, 6)), 5).length, 6, "one reason over the limit is shown, not summed");
});

test("the page shows where each arm stopped, and escapes what a check printed", () => {
  const html = renderWorkflowReport(recordOf(armOf([failedAtDecide("a", 0, "got <b>x</b>")]), armOf([passed("a")], "proposed")), "");

  assert.match(html, /Where the chains stopped/);
  assert.match(html, /<b>control<\/b>: 0 of 1 case passed every step; 1 failed at decide\./);
  assert.match(html, /<b>proposed<\/b>: 1 of 1 case passed every step\./);
  assert.match(html, /got &lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(renderWorkflowReport(recordOf(null), ""), /Where the chains stopped/, "independent steps have no chain");
});

test("a run recorded before this gets it from the arm's own file; without that file the page says nothing", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "chain-breaks-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const { breaks: _b, ...old } = armOf(MIXED);
  await fs.writeFile(path.join(root, "workflow.json"), JSON.stringify(recordOf(old, { ...old, kind: "proposed" })));
  await fs.mkdir(path.join(root, "e2e-control"));
  await fs.writeFile(path.join(root, "e2e-control", "e2e-control.json"), JSON.stringify({ chain: CHAIN, cases: MIXED }));

  const record = await loadWorkflowRecord(root);

  assert.deepEqual(record.e2e_control?.breaks, chainBreaks(CHAIN, MIXED));
  assert.equal(record.e2e_proposed?.breaks, undefined);
  const html = renderWorkflowReport(record, "");
  assert.match(html, /<b>control<\/b>: 1 of 7/);
  assert.doesNotMatch(html, /<b>proposed<\/b>/, "not known is not shown as nothing stopped");
});
