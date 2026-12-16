import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { listRuns, listSpecs, listTasks, loadRun, safeId } from "../src/demo/catalog.js";
import { workspaceAt } from "../src/core/workspace.js";
import { INSTALL_ROOT } from "../src/paths.js";
import { createDemoServer, listenDemo, underRoot } from "../src/demo/server.js";
import { demoPage } from "../src/demo/ui.js";
import { latestVerdict, runMeta, spendLabel } from "../src/demo/client/lib/format.js";
import { spendOf } from "../src/demo/spend.js";
import type { RunView, TaskView } from "../src/demo/catalog.js";
import { buildWorkflowRecord } from "../src/canon/workflow.js";
import { WORKFLOW_LEDGER_FIXTURE, workflowStepFixture } from "./helpers/workflow-fixture.js";

async function get(url: string): Promise<{ status: number; type: string; body: string }> {
  const res = await fetch(url);
  return { status: res.status, type: res.headers.get("content-type") ?? "", body: await res.text() };
}

test("safeId rejects traversal", () => {
  assert.equal(safeId("prd-w38"), true);
  assert.equal(safeId(".."), false);
  assert.equal(safeId("../fixtures"), false);
  assert.equal(safeId("a/b"), false);
  assert.equal(safeId(""), false);
});

test("underRoot stays inside the given directory", () => {
  const root = path.resolve("/tmp/eval-runs");
  assert.equal(underRoot(root, "abc/report.html"), path.join(root, "abc/report.html"));
  assert.equal(underRoot(root, "../package.json"), null);
  assert.equal(underRoot(root, "abc/../../etc/passwd"), null);
});

test("listSpecs surfaces independent workflow steps", async () => {
  const specs = await listSpecs();
  const paths = specs.map((s) => s.path);
  assert.ok(paths.includes("tasks/prd-w38/spec.yaml"));
  assert.ok(paths.includes("tasks/codegen-w38/spec.yaml"));
  const prd = specs.find((s) => s.path === "tasks/prd-w38/spec.yaml");
  assert.deepEqual(prd?.steps.map((s) => s.id), ["prd", "taskbreakdown", "codegen"]);
  assert.equal(prd?.steps[0].producer, "prompt");
  const codegen = specs.find((s) => s.path === "tasks/codegen-w38/spec.yaml");
  assert.deepEqual(codegen?.steps[0].requiredChecks, ["tsc-noemit"]);
});

test("loadRun reads a committed fixture and refuses escapes", async () => {
  assert.equal(await loadRun(".."), null);
  assert.equal(await loadRun("fixture:.."), null);
  assert.equal(await loadRun("fixture:legacy-smoke"), null);
  const view = await loadRun("fixture:prd-w38");
  assert.ok(view);
  assert.equal(view.sample, true);
  assert.equal(view.kind, "single");
  assert.equal(view.runName, "prd-w38");
  assert.equal(view.steps[0].id, "prd");
  assert.equal(view.steps[0].reportHref, "/artifact/fixture/prd-w38/report.html");
  assert.ok(view.steps[0].firmness === "firm" || view.steps[0].firmness === "directional" || view.steps[0].firmness === "needs-review");
});

test("loadRun reads a nested workflow directory", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "eval-demo-"));
  await fs.mkdir(path.join(tmp, "wf", "pass-step"), { recursive: true });
  await fs.writeFile(
    path.join(tmp, "wf", "workflow.json"),
    JSON.stringify({
      run_name: "smoke-workflow",
      handoff: false,
      steps: [{ id: "pass-step", dir: "pass-step", chosen: "fake-pass", firmness: "directional" }],
    }),
  );
  const view = await loadRun("wf", { runsRoot: tmp });
  assert.equal(view?.kind, "workflow");
  assert.equal(view?.handoff, false);
  assert.equal(view?.steps[0].id, "pass-step");
  assert.equal(view?.steps[0].chosen, "fake-pass");
});

test("a multi-step run that stopped before writing workflow.json still lists its finished steps", async () => {
  // Arrange — one finished step (a complete run dir), and no workflow.json:
  // the run was cut off (a usage limit) before its next step finished.
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "eval-demo-cut-"));
  await fs.cp(path.join(INSTALL_ROOT, "fixtures", "prd-w38"), path.join(tmp, "cut", "prd"), { recursive: true });
  await fs.mkdir(path.join(tmp, "cut", "taskbreakdown"), { recursive: true }); // started, never finished

  // Act
  const view = await loadRun("cut", { runsRoot: tmp });

  // Assert — listed, marked unfinished, and its spend is there to count.
  assert.equal(view?.kind, "workflow");
  assert.equal(view?.unfinished, true);
  assert.deepEqual(view?.steps.map((s) => s.dir), ["run/cut/prd"]);
  assert.notEqual(view?.totalUsd, undefined);
});

test("the demo opens a run written with the current workflow record", async () => {
  // Arrange — the record run.ts writes today, not the hand-rolled shape.
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "eval-demo-record-"));
  await fs.mkdir(path.join(tmp, "wf", "plan"), { recursive: true });
  const record = buildWorkflowRecord({
    protocolVersion: "0.3",
    runId: "wf",
    runName: "chain",
    steps: [workflowStepFixture()],
    control: {
      kind: "control",
      candidate: "cand-a",
      assignment: { plan: "cand-a" },
      chain: ["plan"],
      cases: 2,
      success: 1,
      failure: 1,
      undetermined: 0,
      cost_usd: 0.2,
    },
    proposed: null,
    validation: null,
  });
  await fs.writeFile(path.join(tmp, "wf", "workflow.json"), JSON.stringify(record));

  // Act
  const view = await loadRun("wf", { runsRoot: tmp });

  // Assert — the catalog reads the arm fields its UI renders.
  assert.equal(view?.kind, "workflow");
  assert.equal(view?.handoff, true);
  assert.equal(view?.e2e?.candidate, "cand-a");
  assert.deepEqual(view?.e2e?.chain, ["plan"]);
  assert.equal(view?.steps[0].chosen, "cand-a");
  assert.equal(record.ledger.total, WORKFLOW_LEDGER_FIXTURE.total + 0.2);
});

test("the served page mounts the bundled client", async () => {
  const html = await demoPage();

  assert.match(html, /id="root"/);
  assert.match(html, /<script[^>]+type="module"/);
});

test("demo server serves the page, catalog, fixture report, and blocks traversal", async () => {
  const server: http.Server = createDemoServer();
  const origin = await listenDemo(server, 0);
  try {
    const home = await get(origin + "/");
    assert.equal(home.status, 200);
    assert.match(home.type, /text\/html/);
    assert.match(home.body, /<title>Agentic Evaluator<\/title>/);

    const catalog = await get(origin + "/api/catalog");
    assert.equal(catalog.status, 200);
    const data = JSON.parse(catalog.body) as { specs: Array<{ path: string }>; runs: Array<{ id: string; sample?: boolean }> };
    assert.ok(data.specs.some((s) => s.path === "tasks/prd-w38/spec.yaml"));
    assert.ok(data.runs.some((r) => r.id === "fixture:prd-w38" && r.sample));

    const report = await get(origin + "/artifact/fixture/prd-w38/report.html");
    assert.equal(report.status, 200);
    assert.match(report.type, /text\/html/);

    const blocked = await get(origin + "/artifact/run/" + encodeURIComponent("../package.json"));
    assert.equal(blocked.status, 403);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test("listRuns leads with the featured fixture, then real runs, then synthetic ones", async () => {
  const runs = await listRuns();

  assert.equal(runs[0].id, "fixture:codegen-w38");
  assert.equal(runs[0].synthetic, false);

  const firstSynthetic = runs.findIndex((r) => r.synthetic);
  const lastReal = runs.map((r) => r.synthetic).lastIndexOf(false);
  if (firstSynthetic >= 0) assert.ok(firstSynthetic > lastReal - 1);
});

test("a run whose every candidate is a fake stand-in is marked synthetic", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "eval-demo-synth-"));
  await fs.mkdir(path.join(tmp, "wf", "pass-step"), { recursive: true });
  await fs.writeFile(
    path.join(tmp, "wf", "workflow.json"),
    JSON.stringify({
      run_name: "smoke-workflow",
      steps: [{ id: "pass-step", dir: "pass-step", chosen: "fake-pass", firmness: "directional" }],
    }),
  );

  const view = await loadRun("wf", { runsRoot: tmp });

  assert.equal(view?.synthetic, true);
});

test("a run with real model candidates is not synthetic and carries its total cost", async () => {
  const view = await loadRun("fixture:codegen-w38");

  assert.equal(view?.synthetic, false);
  assert.ok((view?.totalUsd ?? 0) > 0);
});

test("the nav labels a step with no eligible candidate as needing human review", () => {
  const run = {
    id: "r", task: "t", kind: "single", runName: "r", startedAt: "2026-09-21T00:00:00Z",
    handoff: false, sample: false, synthetic: false, totalUsd: 0.5,
    steps: [{ id: "s", dir: "", chosen: null, firmness: "needs-review", eligible: [],
              gated: [], operatingMode: null, ledgerTotal: null, reportHref: null }],
  } as unknown as RunView;

  assert.match(runMeta(run), /no recommendation/i);
});

test("a task row states its spend against budget and calls out an overrun", () => {
  const base = {
    name: "t", specPath: "tasks/t/spec.yaml", runName: "t", steps: [], files: [], definition: { spec: null, steps: [], other: [] }, runs: [],
    plan: { steps: [], budgetUsd: null, chain: null },
  };

  const over = spendLabel({ ...base, budgetUsd: 3, spentUsd: 3.96, runs: [{ totalUsd: 3.96 }] } as unknown as TaskView);
  assert.equal(over?.over, true);
  assert.match(over?.text ?? "", /over budget/);

  const under = spendLabel({ ...base, budgetUsd: 3, spentUsd: 1.5, runs: [{ totalUsd: 1.5 }] } as unknown as TaskView);
  assert.equal(under?.over, false);
  assert.doesNotMatch(under?.text ?? "", /over budget/);

  // Never run: no spend line at all, rather than a misleading $0.
  assert.equal(spendLabel({ ...base, budgetUsd: 3, spentUsd: null } as TaskView), null);
});

test("the budget is a cap per run, so runs that each stay under it are not an overrun together", () => {
  // Arrange - three runs, each under the $70 cap, summing well past it.
  const run = (totalUsd: number) => ({ totalUsd }) as RunView;
  const task = {
    name: "t", specPath: "tasks/t/spec.yaml", runName: "t", steps: [], files: [], definition: { spec: null, steps: [], other: [] },
    plan: { steps: [], budgetUsd: 70, chain: null },
    budgetUsd: 70, runs: [run(64.05), run(65.28), run(38.64)], spentUsd: 167.97,
  } as unknown as TaskView;

  // Act
  const spend = spendLabel(task);

  // Assert
  assert.equal(spend?.over, false);
  assert.equal(spend?.text, "$167.97 over 3 runs · cap $70 per run");
});

test("a combined or re-decided run is not new spend: it neither adds to the task's total nor counts as an overrun", () => {
  // Arrange - two real runs, and a combined run built from them (nothing generated or judged).
  const real = (totalUsd: number) => ({ totalUsd, combinedFrom: null }) as unknown as RunView;
  const combined = { totalUsd: 212.38, combinedFrom: ["r1", "r2"] } as unknown as RunView;
  const runs = [combined, real(101.94), real(110.44)];
  const task = {
    name: "t", specPath: "tasks/t/spec.yaml", runName: "t", steps: [], files: [], definition: { spec: null, steps: [], other: [] },
    plan: { steps: [], budgetUsd: 200, chain: null },
    budgetUsd: 200, runs, spentUsd: spendOf(runs),
  } as unknown as TaskView;

  // Act
  const spend = spendLabel(task);

  // Assert
  assert.equal(spendOf(runs), 212.38);
  assert.equal(spend?.over, false, "the combined run's total was read as an overrun");
  assert.equal(spend?.text, "$212.38 over 2 runs · cap $200 per run · 1 combined run not counted");
});

test("spendOf is unknown, not zero, when only combined runs exist", () => {
  assert.equal(spendOf([{ totalUsd: 50, combinedFrom: ["a", "b"] } as unknown as RunView]), null);
});

test("a task that has never run says so rather than rendering blank", () => {
  const task = {
    name: "smoke-e2e-control", specPath: "tasks/smoke-e2e-control/spec.yaml",
    runName: "smoke-e2e-control", budgetUsd: 1, spentUsd: null, steps: [], files: [], definition: { spec: null, steps: [], other: [] }, runs: [],
  } as unknown as TaskView;

  assert.equal(latestVerdict(task), null);
});

test("one spec that fails to load is reported as broken, and the other tasks still list", async () => {
  // Arrange - a workspace with a runnable task and one whose spec is invalid.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "eval-broken-"));
  await fs.cp(path.join(INSTALL_ROOT, "tasks", "smoke-local"), path.join(root, "tasks", "smoke-local"), {
    recursive: true,
    filter: (s) => !s.includes(`${path.sep}runs`),
  });
  await fs.mkdir(path.join(root, "tasks", "bad"), { recursive: true });
  await fs.writeFile(path.join(root, "tasks", "bad", "spec.yaml"), 'protocol_version: "9.9"\nrun_name: bad\n');

  // Act
  const { tasks, broken } = await listTasks({ ws: workspaceAt(root) });

  // Assert
  assert.deepEqual(tasks.map((t) => t.name), ["smoke-local"]);
  assert.deepEqual(broken.map((b) => [b.task, b.path]), [["bad", "tasks/bad/spec.yaml"]]);
  assert.match(broken[0].error, /protocol_version/);
});

test("the runs of a task with no spec.yaml are listed as unfiled, not dropped", async () => {
  // Arrange - a task whose specs carry other names, with one finished workflow run.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "eval-nospec-"));
  const run = path.join(root, "tasks", "per-input", "runs", "per-input-a-2026-01-01T00-00-00-000Z");
  await fs.mkdir(path.join(run, "only-step"), { recursive: true });
  await fs.writeFile(path.join(root, "tasks", "per-input", "a.yaml"), "run_name: per-input-a\n");
  await fs.writeFile(
    path.join(run, "workflow.json"),
    JSON.stringify({ run_name: "per-input-a", steps: [{ id: "only-step", dir: "only-step", chosen: "m", firmness: "directional" }] }),
  );

  // Act
  const { tasks, unfiled } = await listTasks({ ws: workspaceAt(root) });

  // Assert
  assert.deepEqual(tasks.map((t) => t.name), []);
  assert.ok(unfiled.some((r) => r.id === "per-input-a-2026-01-01T00-00-00-000Z"));
});
