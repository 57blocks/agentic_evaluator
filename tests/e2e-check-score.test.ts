/**
 * Two end-to-end arms that both "succeeded" can have delivered very different
 * things: a check that passes once the app comes up passes 6 of 37 held-out
 * tests as readily as 45 of 46. In highest-assurance, arms level on
 * reliability are told apart by the score the chain's last check reported,
 * the way a step's candidates are (check-score.test.ts).
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { bufferIo } from "../src/cli/io.js";
import { EXIT } from "../src/cli/exit-codes.js";
import { main } from "../src/cli/index.js";
import { armRates, decideValidation, pairCases, type E2eCase, type E2eValidation, type ValidationArm } from "../src/canon/e2e.js";
import { pairScores } from "../src/canon/e2e-score.js";
import { e2eScoreLine } from "../src/report-format.js";
import { workflowVerdictLine } from "../src/report-model.js";
import type { EvaluationResult } from "../src/canon/types.js";

interface Graded { state?: EvaluationResult["state"]; score?: number; trial?: number; cost?: number; stoppedAt?: "plan" }

/** A plan → build chain; `stoppedAt: "plan"` never reached the build. */
function caseOf(input: string, g: Graded): E2eCase {
  const state = g.state ?? "pass";
  const step = (id: string, checks: EvaluationResult[], ok: boolean) => ({
    id, candidate: "c", completion_state: "success" as const, task_outcome: ok ? ("success" as const) : ("failure" as const),
    outcome_reasons: [], cost_usd: (g.cost ?? 1) / 2, ms: 10, input_sha: "a", output_sha: "b", checks,
  });
  const plan = step("plan", [{ evaluator: "plan-gates", version: "1", state: g.stoppedAt ? "fail" : "pass", score: 1 }], !g.stoppedAt);
  const build = step("build", [{ evaluator: "build-tests", version: "1", state, ...(g.score === undefined ? {} : { score: g.score }) }], state === "pass");
  const ok = !g.stoppedAt && state === "pass";
  return { input, trial: g.trial ?? 0, steps: g.stoppedAt ? [plan] : [plan, build], outcome: ok ? "success" : "failure", aborted: g.stoppedAt !== undefined };
}

const cases = (scores: ReadonlyArray<number | undefined>, over: Graded = {}): E2eCase[] => scores.map((score, i) => caseOf(`i${i}`, { ...over, score }));
const arm = (kind: "proposed" | "control", of: E2eCase[]): ValidationArm => ({ arm_id: kind, kind, assignment: { plan: kind, build: kind }, cases: of.length, rates: armRates(of) });

function decide(proposed: E2eCase[], control: E2eCase[], over: Partial<Parameters<typeof decideValidation>[0]> = {}): E2eValidation {
  return decideValidation({
    mode: "highest-assurance",
    mmd: null,
    thresholds: { minimum_reliability: null, minimum_required_check_pass_rate: null },
    inputs: new Set(proposed.map((c) => c.input)).size,
    proposed: arm("proposed", proposed),
    control: arm("control", control),
    pairs: pairCases(proposed, control),
    scores: pairScores(proposed, control, "build"),
    ...over,
  });
}

test("arms level on reliability: the higher check score adopts the combination (45/46 against 6/37)", () => {
  const v = decide(cases([45 / 46]), cases([6 / 37]));

  assert.equal(v.rule_version, "e2e-validate-v2");
  assert.equal(v.verdict, "adopt-combination");
  assert.equal(v.firmness, "directional", "one input settles nothing");
  assert.equal(v.deltas?.metric, "check_score");
  assert.equal(v.deltas?.proposed, 45 / 46);
  assert.equal(v.deltas?.paired?.both_success, 1, "the success counts are kept beside it");
  assert.match(v.reasons[0]!, /level on reliability \(1 versus 1\).*scores higher on build's check \(97\.8% versus 16\.2%\)/);
});

test("arms level on reliability: a lower check score keeps the control and says so (108/113 against 111/113)", () => {
  const v = decide(cases([108 / 113]), cases([111 / 113]));

  assert.equal(v.verdict, "keep-control");
  assert.equal(v.cause, "not-better");
  assert.match(v.reasons[0]!, /does not score higher on build's check \(95\.6% versus 98\.2%\)/);
  assert.match(workflowVerdictLine(v), /did not score higher on the chain's last check \(combination 95\.6%, control 98\.2%\)/);
});

test("the same score in both arms keeps the control", () => {
  const v = decide(cases([84 / 86]), cases([84 / 86]));
  assert.equal(v.verdict, "keep-control");
  assert.equal(v.cause, "not-better");
});

test("reliability still comes first: a better score never makes up for more failed chains", () => {
  const v = decide([caseOf("a", { state: "fail", score: 0.9 }), caseOf("b", { score: 1 })], cases([0.2, 0.2]).map((c, i) => ({ ...c, input: i === 0 ? "a" : "b" })));

  assert.equal(v.verdict, "keep-control");
  assert.equal(v.deltas?.metric, "reliability");
});

test("firm on the score takes a sign test over inputs, not a gap in the means", () => {
  const twelve = (score: number) => Array.from({ length: 12 }, () => score);
  const firm = decide(cases(twelve(0.9)), cases(twelve(0.6)), { mmd: 0.05 });
  assert.equal(firm.verdict, "adopt-combination");
  assert.equal(firm.firmness, "firm");
  assert.match(workflowVerdictLine(firm), /scored higher.*can be adopted/);

  // One input carries the whole gap: a large difference in the mean, one input for it.
  const oneInput = decide(cases([1, ...twelve(0.6).slice(1)]), cases([0, ...twelve(0.6).slice(1)]), { mmd: 0.05 });
  assert.equal(oneInput.verdict, "adopt-combination");
  assert.equal(oneInput.firmness, "directional");
  assert.match(workflowVerdictLine(oneInput), /too little evidence/);
});

test("repeated trials of one input are one vote", () => {
  const trials = (score: number): E2eCase[] => Array.from({ length: 8 }, (_, trial) => caseOf("only", { score, trial }));
  const s = pairScores(trials(0.9), trials(0.5), "build");
  assert.equal(s?.compared, 8);
  assert.equal(s?.inputs_proposed_better, 1);
  assert.equal(s?.p_value, 1);
});

test("a declared minimum meaningful difference is a share: a smaller gap counts as level on either tier", () => {
  const near = decide(cases([0.98]), cases([0.96]), { mmd: 0.05 });
  assert.equal(near.verdict, "keep-control");
  assert.equal(near.cause, "below-mmd");
  assert.match(workflowVerdictLine(near), /below the declared minimum meaningful difference/);

  assert.equal(decide(cases([0.98]), cases([0.93]), { mmd: 0.05 }).verdict, "adopt-combination", "a gap of exactly the difference counts");

  // Reliability 20/20 against 19/20 with no score: a gain, but not one the spec counts.
  const unscored = Array.from({ length: 20 }, () => undefined);
  const oneLost = [...cases(unscored.slice(1)).map((c, i) => ({ ...c, input: `i${i + 1}` })), caseOf("i0", { state: "fail" })];
  const gain = decide(cases(unscored), oneLost, { mmd: 0.1 });
  assert.equal(gain.cause, "below-mmd");
  assert.match(gain.reasons[0]!, /gain in reliability \(1 versus 0\.95\) is below/);
  assert.equal(decide(cases(unscored), oneLost).verdict, "adopt-combination", "undeclared, any gap counts, as before");
});

test("a case without a score in both arms keeps the score from deciding", () => {
  // Each arm lost one case, so they are level; the combination's loss never reached the build.
  const proposed = [caseOf("a", { stoppedAt: "plan" }), caseOf("b", { score: 1 })];
  const control = [caseOf("a", { score: 1 }), caseOf("b", { state: "fail", score: 0.1 })];
  const v = decide(proposed, control);

  assert.equal(v.verdict, "keep-control");
  assert.equal(v.deltas?.metric, "reliability");
  assert.match(v.reasons.join(" "), /the check score was not used: 1 of 2 case\(s\)/);
  assert.equal(v.deltas?.scores?.left_out, 1);
});

test("a check that reports no score decides as it did before", () => {
  const v = decide(cases([undefined, undefined]), cases([undefined, undefined]));
  assert.equal(pairScores(cases([undefined]), cases([undefined]), "build"), null);
  assert.equal(v.verdict, "keep-control");
  assert.equal(v.deltas?.metric, "reliability");
  assert.equal(v.deltas !== null && "scores" in v.deltas, false);
});

test("a cheaper combination that delivers less is adopted on cost, and the lower score is said", () => {
  const proposed = cases([0.4, 0.4], { cost: 1 });
  const control = cases([0.9, 0.9], { cost: 3 });
  const v = decide(proposed, control, { mode: "lowest-cost", mmd: 0.5 });

  assert.equal(v.verdict, "adopt-combination");
  assert.equal(v.deltas?.metric, "cost_per_success");
  assert.match(v.reasons.join(" "), /scores lower on build's check \(40\.0% versus 90\.0%.*lowest-cost does not rank on that score/);
  assert.doesNotMatch(decide(control, proposed, { mode: "lowest-cost", mmd: 0.5 }).reasons.join(" "), /scores lower/);
});

test("both report pages spell the score line the same way", () => {
  const line = e2eScoreLine(pairScores(cases([0.5, 1]), cases([1, 1]), "build") ?? undefined);
  assert.equal(line, "Score on build's check: combination 75.0%, control 100.0%, over 2 cases. By input, the combination scored higher on 0, lower on 1, the same on 1 (sign test p 1.000).");
  assert.equal(e2eScoreLine(undefined), "");
});

const STEP = (id: string, from = ""): string => `    - id: ${id}
      version: "1"
${from}      test_set: { id: apps, inputs: [app] }
      candidate_ids: [thin, thorough]
      required_checks: [held-out]
      judged_dimensions: []
      success_criteria: { mandatory_checks: all }
      operating_mode: highest-assurance
      eligibility: { minimum_reliability: 1.0, minimum_required_check_pass_rate: 1.0 }
      maximum_completion_time_seconds: 30
`;

/** Two candidates whose work always passes the check: one gets 6 of 37 tests right, the other 36. */
async function scoredChain(): Promise<string> {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "eval-e2e-score-"));
  const dir = path.join(ws, "tasks", "scored-chain");
  await fs.mkdir(path.join(dir, "inputs"), { recursive: true });
  await fs.writeFile(path.join(dir, "inputs", "app.txt"), "build the app\n");
  await fs.writeFile(path.join(dir, "agent.mjs"), 'import fs from "node:fs";\nfs.writeFileSync("built.txt", process.argv[2]);\nfs.writeFileSync(".eval-usage.json", JSON.stringify({ cost_usd: 0 }));\nconsole.log("built");\n');
  await fs.writeFile(path.join(dir, "check.mjs"), 'import fs from "node:fs";\nconst n = Number(fs.readFileSync("built.txt", "utf8"));\nconsole.log(JSON.stringify({ evidence: `held-out ${n}/37`, score: n / 37 }));\n');
  const candidate = (id: string, n: number): string => `  - id: ${id}\n    adapter: agent-cli\n    cli: { argv: [node, agent.mjs, "${n}"], version_files: [agent.mjs], reports_usage: true }\n`;
  await fs.writeFile(path.join(dir, "spec.yaml"), `protocol_version: "0.3"
run_name: scored-chain
budget_usd: 1
workflow:
  control_candidate: thin
  steps:
${STEP("plan")}${STEP("build", "      input_from: plan\n")}
candidates:
${candidate("thin", 6)}${candidate("thorough", 36)}
evaluators:
  required_checks:
    held-out: { kind: command, argv: [node, check.mjs], version_files: [check.mjs], timeout_seconds: 30 }
execution:
  trials_per_case: 1
x-harness:
  producer: codegen
`);
  return ws;
}

test("a run carries the last check's score from the arms to the verdict and the report", async () => {
  // Arrange
  const ws = await scoredChain();
  const io = bufferIo();

  // Act
  const code = await main(["run", "scored-chain", "--yes", "--html", "--workspace", ws], io);

  // Assert
  assert.equal(code, EXIT.ok, io.stderr);
  const runs = path.join(ws, "tasks", "scored-chain", "runs");
  const run = path.join(runs, (await fs.readdir(runs))[0]!);
  const v = JSON.parse(await fs.readFile(path.join(run, "e2e-validation.json"), "utf-8")) as E2eValidation;
  assert.equal(v.verdict, "adopt-combination");
  assert.equal(v.deltas?.metric, "check_score");
  assert.deepEqual([v.deltas?.scores?.step, v.deltas?.scores?.compared, v.deltas?.scores?.left_out], ["build", 1, 0]);
  assert.match(io.stdout, /e2e validation: adopt-combination \(directional\).*scores higher on build's check \(97\.3% versus 16\.2%\)/);
  const html = await fs.readFile(path.join(run, "report.html"), "utf-8");
  assert.match(html, /combination 97\.3%, control 16\.2%, over 1 case\./);
  await fs.rm(ws, { recursive: true, force: true });
});
