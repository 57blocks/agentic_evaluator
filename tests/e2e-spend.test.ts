/**
 * The end-to-end pass is part of what a chained run cost. `agenteval ls` and
 * the dashboard added up the steps only, so a task that had spent $189 was
 * listed at $119; and judging one step of a finished run again wiped the arms,
 * their verdict and their cost out of its record.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { E2eValidation } from "../src/canon/e2e.js";
import { buildWorkflowRecord, validationAfterJudging, workflowGaps, type WorkflowArm, type WorkflowRecord } from "../src/canon/workflow.js";
import { bufferIo } from "../src/cli/io.js";
import { main } from "../src/cli/index.js";
import { runSuite } from "../src/core/execute.js";
import { judgeRun } from "../src/core/judge-run.js";
import { workspaceAt } from "../src/core/workspace.js";
import { listTasks, loadRun } from "../src/demo/catalog.js";
import { spendLabel } from "../src/demo/client/lib/format.js";
import { e2eSpend } from "../src/e2e-spend.js";
import { INSTALL_ROOT } from "../src/paths.js";
import { loadWorkflowRecord, renderWorkflowReport } from "../src/report-workflow.js";
import { workflowStepFixture } from "./helpers/workflow-fixture.js";

const dirs: string[] = [];
after(() => Promise.all(dirs.map((d) => fs.rm(d, { recursive: true, force: true }))));
async function tempDir(): Promise<string> {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), "e2e-spend-"));
  dirs.push(d);
  return d;
}

const near = (actual: number | null | undefined, expected: number, message = "cost"): void =>
  assert.ok(actual != null && Math.abs(actual - expected) < 1e-6, `${message}: ${actual}, expected ${expected}`);
const writeJson = async (file: string, value: unknown): Promise<void> => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value));
};
const readRecord = async (root: string): Promise<WorkflowRecord> => JSON.parse(await fs.readFile(path.join(root, "workflow.json"), "utf-8")) as WorkflowRecord;

const arm = (kind: WorkflowArm["kind"], cost_usd: number): WorkflowArm => ({
  kind, candidate: "cand-a", assignment: { plan: "cand-a" }, chain: ["plan"], cases: 2, success: 1, failure: 1, undetermined: 0, cost_usd,
});
const recordWith = (e2eJudgingUsd: number): WorkflowRecord =>
  buildWorkflowRecord({ protocolVersion: "0.3", runId: "r", runName: "r", steps: [workflowStepFixture()], control: arm("control", 0.6), proposed: arm("proposed", 0.4), validation: null, e2eJudgingUsd });

test("the workflow ledger counts the judge on the deliveries, on its own line", () => {
  const { ledger } = recordWith(0.25);
  assert.equal(ledger.e2e_total, 1);
  assert.equal(ledger.e2e_judging, 0.25);
  assert.equal(ledger.total, 3.75 + 1 + 0.25);
  assert.match(renderWorkflowReport(recordWith(0.25), ""), /Judge on the arms&#39; deliveries|Judge on the arms' deliveries/);
  assert.doesNotMatch(renderWorkflowReport(recordWith(0), ""), /Judge on the arms/, "no line for a judge that did not run");
});

test("a record from before the judge was counted gets its cost from e2e-validation.json, once", async () => {
  const root = await tempDir();
  const { ledger, ...record } = recordWith(0);
  const { e2e_judging: _, ...older } = ledger;
  await writeJson(path.join(root, "workflow.json"), { ...record, ledger: older });
  await writeJson(path.join(root, "e2e-validation.json"), { judge: { cost_usd: 0.25 } });

  near(await e2eSpend(root, { ...record, ledger: older }), 1.25);
  near((await loadWorkflowRecord(root)).ledger.total, 5, "the report agrees");
  near(await e2eSpend(root, recordWith(0.25)), 1.25, "a ledger that has it is not added to again");
});

test("without a record the finished arms' files say what was spent, and a figure that is not a cost counts as none", async () => {
  const root = await tempDir();
  assert.equal(await e2eSpend(root, null), 0);
  await writeJson(path.join(root, "e2e-control", "e2e-control.json"), { totals: { cost_usd: 0.6 } });
  near(await e2eSpend(root, null), 0.6, "the second arm was cut off");
  await writeJson(path.join(root, "e2e-proposed", "e2e-proposed.json"), { totals: { cost_usd: "a lot" } });
  near(await e2eSpend(root, null), 0.6);
  assert.equal(await e2eSpend(root, { ledger: { e2e_total: -3 } }), 0);
  near(await e2eSpend(root, { e2e_control: { cost_usd: 0.6 }, e2e_proposed: null }), 0.6, "a record from before the ledger");
});

test("a run's total is its steps and its end-to-end pass, finished or cut off", async () => {
  // Arrange — one real step dir, under a run that finished and under one that did not.
  const root = await tempDir();
  for (const run of ["done", "cut"]) await fs.cp(path.join(INSTALL_ROOT, "fixtures", "prd-w38"), path.join(root, run, "plan"), { recursive: true });
  await writeJson(path.join(root, "done", "workflow.json"), recordWith(0.25));
  await writeJson(path.join(root, "cut", "e2e-control", "e2e-control.json"), { totals: { cost_usd: 0.6 } });

  // Act
  const [done, cut] = await Promise.all(["done", "cut"].map((id) => loadRun(id, { runsRoot: root })));

  // Assert
  const ofSteps = done!.steps[0]!.ledgerTotal!;
  near(done!.totalUsd, ofSteps + 1.25);
  near(done!.e2eUsd, 1.25);
  assert.equal(cut!.unfinished, true);
  near(cut!.totalUsd, ofSteps + 0.6);
});

/** The offline two-step chain, in a workspace of its own. */
async function chain(): Promise<{ ws: string; spec: string; root: () => Promise<string> }> {
  const ws = await tempDir();
  const task = path.join(ws, "tasks", "chain");
  await fs.cp(path.join(INSTALL_ROOT, "examples", "tasks", "chain-offline"), task, { recursive: true, filter: (src) => !src.includes(`${path.sep}runs`) });
  return { ws, spec: path.join(task, "spec.yaml"), root: async () => path.join(task, "runs", (await fs.readdir(path.join(task, "runs")))[0]!) };
}

const prefers = (winnerOf: (a: string, b: string) => "a" | "b") =>
  (async (p: { inputSlug: string; a: string; b: string }) => {
    const w = winnerOf(p.a, p.b);
    return { inputSlug: p.inputSlug, a: p.a, b: p.b, overall: { forward: w, reverse: w, resolved: w, reason: "" }, dimensions: {}, usage: { calls: 2, costUsd: 0.01, retryCostUsd: 0, costSource: "reported", ms: 1 } };
  }) as never;

test("judging a step again keeps the arms, their verdict and what they cost; ls and the budget label count them", async () => {
  // Arrange — the offline agents are free, so the arms are given a price.
  const { ws, spec, root: rootOf } = await chain();
  await runSuite(spec, false, { yes: true, onEvent: () => {} });
  const root = await rootOf();
  const ran = await readRecord(root);
  assert.ok(ran.e2e_control && ran.e2e_validation, "the chain ran end to end");
  await writeJson(path.join(root, "workflow.json"), { ...ran, e2e_control: { ...ran.e2e_control, cost_usd: 70 }, ledger: { ...ran.ledger, e2e_total: 70, total: ran.ledger.steps_total + 70 } });

  // Act
  await judgeRun(spec, path.basename(root), { steps: ["draft"], judge: prefers(() => "a") });

  // Assert
  const after = await readRecord(root);
  assert.equal(after.handoff, true);
  assert.equal(after.e2e_control?.success, ran.e2e_control.success);
  assert.equal(after.e2e_validation?.verdict, ran.e2e_validation.verdict);
  near(after.ledger.e2e_total, 70);
  near(after.ledger.total, after.ledger.steps_total + 70);

  const { tasks } = await listTasks({ ws: workspaceAt(ws) });
  near(tasks[0]!.spentUsd, after.ledger.total);
  assert.match(spendLabel({ ...tasks[0]!, budgetUsd: 50 })!.text, /over/i, "arms that broke the budget show as an overrun");
  const io = bufferIo();
  await main(["ls", "--workspace", ws], io);
  assert.match(io.stdout, new RegExp(`spent \\$${after.ledger.total.toFixed(4).replace(".", "\\.")}`));
});

test("a verdict kept after a pick moved says so, whatever the arms ran on, and only while it is so", () => {
  const picks = (plan: string | null, build: string | null) => [{ id: "plan", chosen: plan }, { id: "build", chosen: build }, { id: "aside", chosen: null }];
  const recorded = (assignment: Record<string, string> | null, steps: ReturnType<typeof picks>) => ({
    e2e_validation: { verdict: "keep-control", firmness: "directional", assignment, reasons: ["as decided"] } as unknown as E2eValidation,
    e2e_control: { ...arm("control", 1), chain: ["plan", "build"] },
    steps,
  });

  const ran = recorded({ plan: "x", build: "y" }, picks("x", "y"));
  assert.deepEqual(validationAfterJudging(ran, picks("x", "y"))?.reasons, ["as decided"]);
  assert.deepEqual(validationAfterJudging(ran, [...picks("x", "y").slice(0, 2), { id: "aside", chosen: "z" }])?.reasons, ["as decided"], "a step outside the chain is not in the verdict");

  const moved = validationAfterJudging(ran, picks("x", null))!;
  assert.equal(moved.verdict, "keep-control", "what the arms showed is not decided again");
  assert.match(moved.reasons[0]!, /build picked y then and nobody now/);
  assert.match(workflowGaps([], moved), /end-to-end verdict out of date/);

  // Judged once more: the record's own picks are the moved ones by now.
  const again = { ...ran, e2e_validation: moved, steps: picks("x", null) };
  assert.equal(validationAfterJudging(again, picks("x", null))!.reasons.length, 2, "still out of date, still one note");
  const back = validationAfterJudging(again, picks("x", "y"))!;
  assert.deepEqual(back.reasons, ["as decided"], "none once the picks are back");
  assert.equal(back.picks_when_run, undefined);

  // No second arm ran, so the verdict names no combination: a step had no pick, or the picks were the control.
  const nobody = validationAfterJudging(recorded(null, picks("x", null)), picks("x", "y"))!;
  assert.match(nobody.reasons[0]!, /build picked nobody then and y now/);
  const wasControl = validationAfterJudging(recorded(null, picks("x", "x")), picks("x", "y"))!;
  assert.match(wasControl.reasons[0]!, /build picked x then and y now/);
  assert.equal(validationAfterJudging({ ...ran, e2e_validation: null }, picks("x", "y")), null);
});
