/**
 * Spend nobody observed is a gap, not $0. An end-to-end arm whose command does
 * not report its usage, or whose trial timed out, was compared as if those
 * steps were free, so a `lowest-cost` chain could be adopted, or kept, on a
 * price that did not exist.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { armRates, decideValidation, pairCases, type E2eCase, type E2eStepResult } from "../src/canon/e2e.js";
import { cutShort, settledInBoth } from "../src/canon/e2e-lost.js";
import type { CostSource } from "../src/canon/types.js";
import { workflowArm, workflowGaps } from "../src/canon/workflow.js";
import { bufferIo } from "../src/cli/io.js";
import { main } from "../src/cli/index.js";
import { fmtFigure, fmtSpend } from "../src/report-format.js";
import { workflowVerdictLine } from "../src/report-model.js";

const dirs: string[] = [];
after(() => Promise.all(dirs.map((d) => fs.rm(d, { recursive: true, force: true }))));

type Spend = { usd: number; source?: CostSource; state?: E2eStepResult["completion_state"] };
const seen = (usd: number): Spend => ({ usd, source: "provider-reported" });
const unseen: Spend = { usd: 0, source: "none" };

/** One case per entry, each with one step per spend. A `provider_error` step loses its case. */
function cases(candidate: string, spends: readonly (readonly Spend[])[]): E2eCase[] {
  return spends.map((steps, i) => {
    const lost = steps.some((s) => s.state === "provider_error");
    return {
      input: `i${i}`, trial: 0, outcome: lost ? "undetermined" : "success", aborted: lost,
      steps: steps.map(({ usd, source, state = "success" }, k) => ({
        id: `s${k}`, candidate, completion_state: state, task_outcome: state === "success" ? "success" : "undetermined", outcome_reasons: [],
        cost_usd: usd, ...(source ? { cost_source: source } : {}), ms: 10, input_sha: "", output_sha: "",
        checks: state === "success" ? [{ evaluator: "c", version: "1", state: "pass" as const }] : [],
      })),
    };
  });
}
const times = (n: number, ...steps: Spend[]): Spend[][] => Array.from({ length: n }, () => steps);

function decide(p: E2eCase[], c: E2eCase[], over: { mode?: string; mmd?: number | null } = {}) {
  const arm = (kind: "proposed" | "control", of: E2eCase[]) => ({ arm_id: kind, kind, assignment: { s0: kind }, cases: of.length, rates: armRates(of) });
  const settled = settledInBoth(p, c);
  return decideValidation({
    mode: over.mode ?? "lowest-cost", mmd: over.mmd === undefined ? 0.01 : over.mmd,
    thresholds: { minimum_reliability: 0.9, minimum_required_check_pass_rate: 0.9 }, inputs: p.length,
    proposed: arm("proposed", p), control: arm("control", c), cut: cutShort(p, c, ["s0"]), pairs: pairCases(settled.proposed, settled.control), scores: null,
  });
}

test("an arm with unseen spend has a floor and no cost per success; a reported $0 and an older record keep theirs", () => {
  const partly = armRates(cases("a", [[seen(0.04)], [unseen]]));
  assert.equal(partly.cost_per_success, null);
  assert.equal(partly.cost_per_success_floor, 0.02);
  assert.deepEqual(partly.cost_unobserved, { steps: 1, of: 2, candidates: ["a"] });

  for (const free of [{ usd: 0, source: "estimated" as const }, { usd: 0 }]) {
    const rates = armRates(cases("rules", times(2, free)));
    assert.equal(rates.cost_per_success, 0);
    assert.equal("cost_unobserved" in rates || "cost_per_success_floor" in rates, false);
  }
});

test("an arm whose spend nobody saw does not win on cost, whichever arm it is", () => {
  const priced = cases("priced", times(12, seen(0.05)));
  const silent = cases("silent", times(12, unseen));

  const combination = decide(silent, priced);
  assert.deepEqual([combination.verdict, combination.firmness, combination.cause], ["not-validated", "needs-review", undefined]);
  assert.match(combination.reasons[0]!, /the combination's is unknown and the control's \$0\.0500/);
  assert.match(combination.reasons[0]!, /the combination's spend was not observed on 12 of 12 step run\(s\) \(silent\)/);

  const control = decide(priced, silent);
  assert.equal(control.verdict, "not-validated", "the control is not cheaper for having said nothing");
  assert.match(control.reasons[0]!, /the control's spend was not observed/);
  assert.equal(decide(priced, silent, { mmd: null }).verdict, "not-validated");

  // One unseen step among many leaves a bound worth reading, though the cheaper arm cannot win on it.
  const oneUnseen = decide(cases("a", [...times(11, seen(0.012)), [unseen]]), cases("b", times(12, seen(0.05))));
  assert.equal(oneUnseen.verdict, "not-validated");
  assert.match(oneUnseen.reasons[0]!, /the combination's is at least \$0\.0110 and the control's \$0\.0500 \(the combination's spend was not observed on 1 of 12/);
  assert.equal(oneUnseen.deltas?.proposed, null);
  assert.ok(Math.abs(oneUnseen.deltas!.floors!.proposed! - 0.011) < 1e-9);
  assert.equal(oneUnseen.deltas?.floors?.control, undefined);
});

test("it loses when what was seen is already too dear, however much the rest came to", () => {
  const dear = [...times(11, seen(0.5)), [unseen]];
  const cheap = times(12, seen(0.05));

  const kept = decide(cases("a", dear), cases("b", cheap));
  assert.deepEqual([kept.verdict, kept.cause], ["keep-control", "below-mmd"]);
  assert.match(kept.reasons[0]!, /at least \$0\.4583 per success and the control \$0\.0500/);

  const adopted = decide(cases("a", cheap), cases("b", dear));
  assert.equal(adopted.verdict, "adopt-combination");
  assert.match(adopted.reasons[0]!, /the control at least \$0\.4583/);

  // The bound decides at the declared difference itself: a saving of exactly that much counts.
  assert.equal(decide(cases("a", times(12, seen(0.25))), cases("b", [...times(11, seen(0.75)), [unseen]]), { mmd: 0.4375 }).verdict, "adopt-combination");
  assert.equal(decide(cases("a", times(12, seen(0.25))), cases("b", [...times(11, seen(0.75)), [unseen]]), { mmd: 0.5 }).verdict, "not-validated");
});

test("a mode that does not decide on cost, and a case left out of the comparison, are not touched", () => {
  const silent = cases("a", times(12, unseen));
  const priced = cases("b", times(12, seen(0.05)));
  assert.notEqual(decide(silent, priced, { mode: "highest-assurance" }).verdict, "not-validated");

  // The one unseen step is on a case the provider refused, which neither arm is compared on.
  const refused = [...times(11, seen(0.01)), [{ usd: 0, source: "none" as const, state: "provider_error" as const }]];
  const compared = decide(cases("a", refused), priced);
  assert.equal(compared.verdict, "adopt-combination");
  const open = { ...compared, verdict: "not-validated" as const, cost_unobserved: { proposed: { steps: 1, of: 12, candidates: ["a"] }, control: null } };
  assert.doesNotMatch(workflowVerdictLine(open), /compared on cost/, "cost is not why such a run is open");
});

test("the arm's cost reads as a bound, or as unobserved, never as $0", () => {
  assert.equal(fmtSpend(0.07, true), "$0.0700");
  assert.equal(fmtSpend(0.07, false), "≥$0.0700");
  assert.equal(fmtSpend(0, false), "unobserved");
  assert.equal(fmtSpend(0, true), "$0.0000");
  assert.deepEqual([fmtFigure(0.05, 1), fmtFigure(null, 0.02), fmtFigure(null, 0), fmtFigure(null)], ["0.0500", "≥0.0200", "—", "—"]);
  const of = cases("a", [[seen(0.04)], [unseen]]);
  const source = { assignment: { s0: "a" }, chain: ["s0"], cases: of, totals: { cases: 2, success: 2, failure: 0, undetermined: 0, cost_usd: 0.04 } };
  assert.deepEqual(workflowArm("control", source).cost_unobserved, { steps: 1, of: 2, candidates: ["a"] });
});

const AGENT = `import fs from "node:fs";
const cost = process.argv[2];
fs.writeFileSync("answer.txt", "good");
if (cost !== "silent") fs.writeFileSync(".eval-usage.json", JSON.stringify({ cost_usd: Number(cost) }));
`;

/** A two-step chain whose control does not say what it spends. */
async function chain(control: string): Promise<{ out: string; read: (f: string) => Promise<string> }> {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "e2e-cost-"));
  dirs.push(ws);
  const task = path.join(ws, "tasks", "t");
  for (const d of ["agents", "checks", "inputs"]) await fs.mkdir(path.join(task, d), { recursive: true });
  await fs.writeFile(path.join(task, "agents", "agent.mjs"), AGENT);
  await fs.writeFile(path.join(task, "checks", "good.mjs"), `import fs from "node:fs";\nprocess.exit(fs.existsSync("answer.txt") ? 0 : 1);\n`);
  await Promise.all(["i1", "i2"].map((i) => fs.writeFile(path.join(task, "inputs", `${i}.txt`), i)));
  const step = (id: string, extra = "") => `
    - id: ${id}
      version: "1"${extra}
      test_set: { id: v1, inputs: [i1, i2] }
      candidate_ids: [priced, other]
      required_checks: [good]
      judged_dimensions: []
      success_criteria: { mandatory_checks: all }
      operating_mode: lowest-cost
      eligibility: { minimum_reliability: 0.5, minimum_required_check_pass_rate: 0.5 }
      maximum_completion_time_seconds: 30`;
  const candidate = (id: string, cost: string) => `
  - { id: ${id}, adapter: agent-cli, cli: { argv: [node, agents/agent.mjs, "${cost}"], reports_usage: ${cost !== "silent"} } }`;
  await fs.writeFile(path.join(task, "spec.yaml"), `protocol_version: "0.3"
run_name: unseen
budget_usd: 1000
workflow:
  control_candidate: other
  steps:${step("draft")}${step("review", "\n      input_from: draft\n      handoff: workdir")}
candidates:${candidate("priced", "0.05")}${candidate("other", control)}
evaluators:
  required_checks:
    good: { kind: command, argv: [node, checks/good.mjs], version_files: [checks/good.mjs], timeout_seconds: 30 }
execution: { trials_per_case: 1, concurrency: 4, minimum_meaningful_difference: 0.01 }
x-harness: { producer: codegen }
`);
  const io = bufferIo();
  await main(["run", "t", "--yes", "--html", "--workspace", ws], io);
  const [run] = await fs.readdir(path.join(task, "runs"));
  return { out: io.stdout, read: (f) => fs.readFile(path.join(task, "runs", run!, f), "utf-8") };
}

test("a chain run against a control that does not report its spend says so everywhere, and concludes nothing on cost", async () => {
  const [silent, dear] = await Promise.all([chain("silent"), chain("0.5")]);

  const v = JSON.parse(await silent.read("e2e-validation.json"));
  assert.deepEqual([v.verdict, v.rule_version], ["not-validated", "e2e-validate-v4"]);
  assert.deepEqual(v.cost_unobserved, { proposed: null, control: { steps: 4, of: 4, candidates: ["other"] } });
  const { e2e_control, e2e_proposed } = JSON.parse(await silent.read("workflow.json"));
  assert.equal(e2e_control.cost_unobserved.steps, 4);
  assert.equal("cost_unobserved" in e2e_proposed, false);
  assert.match(await silent.read("GAPS.md"), /end-to-end cost not observed\*\*: the control's spend was not observed on 4 of 4 step run\(s\) \(other\)/);
  assert.match(await silent.read("report.html"), /<td class="cand">control<\/td>.*<td class="num">unobserved<\/td><\/tr>/);
  assert.equal(workflowVerdictLine(v), "The arms are compared on cost, and the control's spend was not observed on 4 of 4 step run(s) (other). This run is not enough to conclude on the combination.");
  assert.match(silent.out, /the arms cannot be compared on cost per success/);

  const priced = JSON.parse(await dear.read("e2e-validation.json"));
  assert.equal(priced.verdict, "adopt-combination", "the same chain, once the control says it costs $0.50 a step");
  assert.equal("cost_unobserved" in priced, false);
  assert.doesNotMatch(await dear.read("GAPS.md"), /end-to-end cost not observed/);
  assert.match(workflowGaps([], v), /a lower bound/);
});
