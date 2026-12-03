/**
 * Two things an end-to-end run must leave readable: what graded each chain's
 * end product (score and evidence, not only pass or fail), and why the control
 * was kept when it was.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { armRates, decideValidation, type E2eCase, type E2eValidation, type ValidationArm } from "../src/canon/e2e.js";
import { workflowArm } from "../src/canon/workflow.js";
import { e2eVerdictFindings } from "../src/core/preflight.js";
import { workflowVerdictLine } from "../src/report-model.js";
import type { EvaluationResult } from "../src/canon/types.js";
import type { Suite } from "../src/types.js";

const THRESHOLDS = { minimum_reliability: 1, minimum_required_check_pass_rate: 1 };

function caseOf(input: string, cost: number, check: EvaluationResult, steps: string[] = ["draft", "build"]): E2eCase {
  const passed = check.state === "pass";
  return {
    input,
    trial: 0,
    steps: steps.map((id, i) => ({
      id,
      candidate: "c",
      completion_state: "success",
      task_outcome: i === steps.length - 1 && !passed ? "failure" : "success",
      outcome_reasons: [],
      cost_usd: cost / steps.length,
      ms: 10,
      input_sha: "a",
      output_sha: "b",
      checks: i === steps.length - 1 ? [check] : [{ evaluator: "draft-check", version: "1", state: "pass" }],
    })),
    outcome: passed ? "success" : "failure",
    aborted: false,
  };
}

const PASS: EvaluationResult = { evaluator: "build-tests", version: "1", state: "pass", score: 1, evidence: "held-out 24/24" };

function arm(kind: "proposed" | "control", cases: E2eCase[]): ValidationArm {
  return { arm_id: kind, kind, assignment: { draft: kind, build: kind }, cases: cases.length, rates: armRates(cases) };
}

const twelve = (cost: number, check: EvaluationResult = PASS): E2eCase[] => Array.from({ length: 12 }, (_, i) => caseOf(`i${i}`, cost, check));

function decide(over: Partial<Parameters<typeof decideValidation>[0]> = {}): E2eValidation {
  return decideValidation({
    mode: "lowest-cost",
    mmd: 0.5,
    thresholds: THRESHOLDS,
    inputs: 12,
    control: arm("control", twelve(2)),
    proposed: arm("proposed", twelve(1)),
    ...over,
  });
}

test("an arm in the workflow record keeps each case's final check with its score and evidence", () => {
  const cases = [caseOf("demo", 1, PASS), caseOf("other", 1, { evaluator: "build-tests", version: "1", state: "fail", score: 0.5, evidence: "held-out 12/24", reason: "ui failed" })];
  const totals = { cases: 2, success: 1, failure: 1, undetermined: 0, cost_usd: 2 };

  const got = workflowArm("control", { assignment: { draft: "c", build: "c" }, chain: ["draft", "build"], cases, totals }, "c");

  assert.deepEqual(got.final_checks, [
    { input: "demo", trial: 0, step: "build", evaluator: "build-tests", state: "pass", score: 1, evidence: "held-out 24/24" },
    { input: "other", trial: 0, step: "build", evaluator: "build-tests", state: "fail", score: 0.5, evidence: "held-out 12/24", reason: "ui failed" },
  ]);
  assert.equal(got.candidate, "c");
  assert.equal(got.cases, 2);
});

test("a case that stopped early reports the step it stopped at", () => {
  const stopped = caseOf("demo", 1, { evaluator: "draft-check", version: "1", state: "fail", evidence: "no draft" }, ["draft"]);

  const got = workflowArm("proposed", { assignment: { draft: "c", build: "c" }, chain: ["draft", "build"], cases: [stopped], totals: { cases: 1, success: 0, failure: 1, undetermined: 0, cost_usd: 1 } });

  assert.equal(got.final_checks?.[0]?.step, "draft");
  assert.equal(got.final_checks?.[0]?.evidence, "no draft");
});

test("the arms keep the evidence of the check that graded each step", async () => {
  const { maybeRunE2eValidation } = await import("../src/run.js");
  const { loadWorkflow } = await import("../src/spec/load-spec.js");
  const suites = await loadWorkflow("tasks/smoke-e2e-validation/spec.yaml");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "eval-e2e-evidence-"));

  const arms = await maybeRunE2eValidation({ suites, root, runId: "e2e-evidence-test", chosenByStep: { draft: "fake-pass", review: "fake-pass" }, emit: () => {} });

  // The control writes broken TypeScript: its record must say what tsc said, not only "fail".
  const failed = arms?.control?.cases[0]?.steps.at(-1)?.checks[0];
  assert.equal(failed?.state, "fail");
  assert.ok((failed?.evidence ?? "").length > 0, "the failing check's output is kept");
  const written = JSON.parse(await fs.readFile(path.join(root, "e2e-control.json"), "utf-8"));
  assert.equal(written.cases[0].steps.at(-1).checks[0].evidence, failed?.evidence);
  await fs.rm(root, { recursive: true, force: true });
});

test("keep-control names its cause", () => {
  assert.equal(decide({ mmd: null }).cause, "no-mmd");
  assert.equal(decide({ mmd: 5 }).cause, "below-mmd");
  assert.equal(decide({ proposed: null, blockedReason: "the proposed combination is the single-model control (c); no second arm was run" }).cause, "same-as-control");
  const failing = twelve(1, { evaluator: "build-tests", version: "1", state: "fail" });
  assert.equal(decide({ proposed: arm("proposed", failing) }).cause, "proposed-fails-gates");
  assert.equal(decide({ mode: "highest-assurance" }).cause, "not-better");
  assert.equal(decide().verdict, "adopt-combination");
  assert.equal(decide().cause, undefined);
});

test("the verdict line says why the control was kept, and never cites a difference nobody declared", () => {
  const noMmd = workflowVerdictLine(decide({ mmd: null }));
  assert.match(noMmd, /could not conclude/);
  assert.match(noMmd, /execution\.minimum_meaningful_difference/);
  assert.match(noMmd, /combination \$1\.00, control \$2\.00/);
  assert.match(noMmd, /each step's pick still stands/);
  assert.doesNotMatch(noMmd, /did not beat/);

  assert.match(workflowVerdictLine(decide({ mmd: 5 })), /did not beat the single-model control by the declared minimum meaningful difference/);
  assert.match(workflowVerdictLine(decide({ proposed: null, blockedReason: "same" })), /no second chain to compare/);
  assert.match(workflowVerdictLine(decide({ proposed: arm("proposed", twelve(1, { evaluator: "build-tests", version: "1", state: "fail" })) })), /fails the workflow's eligibility gates/);
  assert.match(workflowVerdictLine(decide({ mode: "highest-assurance" })), /not more reliable/);
});

test("a verdict recorded before the cause was kept is told in its own words", () => {
  const { cause: _cause, ...old } = decide({ mmd: null });

  const line = workflowVerdictLine(old);

  assert.match(line, /^The control is kept: .*no minimum meaningful difference was predeclared/);
});

const step = (over: Partial<Suite>): Suite => ({ step: "s", operatingMode: "lowest-cost", controlCandidate: "c", mmd: null, ...over }) as unknown as Suite;

test("check-task warns when the paid comparison can only keep the control", () => {
  const [finding] = e2eVerdictFindings([step({}), step({ step: "t" })]);
  assert.equal(finding?.severity, "warning");
  assert.equal(finding?.code, "e2e.no-mmd");
  assert.match(finding?.message ?? "", /execution\.minimum_meaningful_difference/);

  assert.deepEqual(e2eVerdictFindings([step({ mmd: 0.2 })]), [], "a declared difference can conclude");
  assert.deepEqual(e2eVerdictFindings([step({ operatingMode: "highest-assurance" })]), [], "reliability is compared without one");
  assert.deepEqual(e2eVerdictFindings([step({ controlCandidate: undefined })]), [], "no control, no arms");
});
