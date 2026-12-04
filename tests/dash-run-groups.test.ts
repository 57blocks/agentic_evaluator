/**
 * A task that was topped up and combined showed every run side by side: the
 * first run, each top-up, and the combined run that is the actual result —
 * and the combined run, dated like one of its parts, sat below the latest
 * top-up, which then read as the task's latest verdict. The parts now fold
 * under the run that combined them, and a combined run dates from when it
 * was combined.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadRun } from "../src/demo/catalog.js";
import type { RunView, TaskView } from "../src/demo/catalog.js";
import { workspaceAt } from "../src/core/workspace.js";
import { groupRuns } from "../src/demo/run-groups.js";
import { latestRun, latestVerdict } from "../src/demo/client/lib/format.js";
import { defaultComparison, previousRun } from "../src/demo/client/lib/runs.js";

const run = (id: string, startedAt: string, combinedFrom: string[] | null = null, chosen = id): RunView =>
  ({ id, startedAt, combinedFrom, task: "t", steps: [{ id: "s", chosen, firmness: "firm" }] }) as unknown as RunView;

const shape = (runs: RunView[]) => groupRuns(runs).map((g) => [g.run.id, g.parts.map((p) => p.id)]);

test("the runs a combined run was built from fold under it, newest first", () => {
  const runs = [run("topup-2", "2026-12-01T06"), run("all", "2026-12-01T09", ["first", "topup-1", "topup-2"]), run("topup-1", "2026-12-01T01"), run("first", "2026-11-30T06")];

  assert.deepEqual(shape(runs), [["all", ["topup-2", "topup-1", "first"]]]);
});

test("a run nobody combined stays in the list, in the order given", () => {
  const runs = [run("later", "2026-12-02T00"), run("all", "2026-12-01T09", ["first"]), run("first", "2026-11-30T06"), run("older", "2026-11-01T00")];

  assert.deepEqual(shape(runs), [["later", []], ["all", ["first"]], ["older", []]]);
});

test("a run combined twice folds under the later of the two", () => {
  const runs = [run("redecided", "2026-12-02T00", ["first"]), run("all", "2026-12-01T09", ["first"]), run("first", "2026-11-30T06")];

  assert.deepEqual(shape(runs), [["redecided", ["first"]], ["all", []]]);
});

test("a combined run that was itself combined folds, with its parts, under the outermost", () => {
  const runs = [run("outer", "2026-12-03T00", ["inner", "extra"]), run("extra", "2026-12-02T00"), run("inner", "2026-12-01T09", ["first"]), run("first", "2026-11-30T06")];

  assert.deepEqual(shape(runs), [["outer", ["extra", "inner", "first"]]]);
});

test("a combined run naming a run that is not listed, or itself, folds nothing for it", () => {
  const runs = [run("all", "2026-12-01T09", ["gone", "all"]), run("first", "2026-11-30T06")];

  assert.deepEqual(shape(runs), [["all", []], ["first", []]]);
});

test("two combined runs naming each other are both listed rather than both hidden", () => {
  const runs = [run("a", "2026-12-02T00", ["b"]), run("b", "2026-12-01T00", ["a"])];

  assert.deepEqual(shape(runs).map(([id]) => id).sort(), ["a", "b"]);
});

test("a task's latest verdict is the combined run's, not that of a part listed above it", () => {
  // The part sorts first here, as an undated combined run would leave it.
  const task = { runs: [run("topup", "2026-12-01T06", null, "partial-pick"), run("all", "2026-12-01T01", ["topup"], "final-pick")] } as unknown as TaskView;

  assert.equal(latestRun(task)?.id, "all");
  assert.deepEqual(latestVerdict(task), ["final-pick"]);
});

test("a combined run dates from when it was combined, not from the part its manifest was copied from", async () => {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "dash-combined-"));
  const id = "t-first-run-combined-2026-12-01T09-13-41-509Z";
  const dir = path.join(ws, "tasks", "t", "runs", id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "manifest.json"), JSON.stringify({ started_at: "2026-12-01T01:39:45.218Z", run_name: "t-first-run", step: { id: "s" } }));
  await fs.writeFile(path.join(dir, "summary.json"), JSON.stringify({ candidates: [] }));
  await fs.writeFile(path.join(dir, "combined-from.json"), JSON.stringify({ runs: ["t-first-run-2026-12-01T01-39-45-218Z"], trials: [] }));

  const view = await loadRun(id, { ws: await workspaceAt(ws) });

  assert.deepEqual(view?.combinedFrom, ["t-first-run-2026-12-01T01-39-45-218Z"]);
  assert.equal(view?.startedAt, "2026-12-01T09:13:41.509Z");
});

test("a combined run is compared with the run before its parts, not with one of them", () => {
  const combined = run("all", "2026-12-01T09", ["first", "topup"]);
  const runs = [combined, run("topup", "2026-12-01T06"), run("first", "2026-11-30T06"), run("older", "2026-11-01T00")];

  assert.equal(previousRun(runs, combined)?.id, "older");
  assert.equal(previousRun(runs, runs[1]!)?.id, "first", "a part still compares with the part before it");
  assert.equal(previousRun([combined, runs[1]!, runs[2]!], combined), null, "nothing came before its parts");
});

test("the comparison offered first is between the two latest results, parts left out", () => {
  const runs = [run("all", "2026-12-01T09", ["first", "topup"]), run("topup", "2026-12-01T06"), run("first", "2026-11-30T06"), run("older", "2026-11-01T00")];

  assert.deepEqual(defaultComparison(runs), { before: "older", after: "all" });
  assert.deepEqual(defaultComparison(runs.slice(0, 3)), { before: "topup", after: "all" }, "with one result, fall back to the list order");
  assert.deepEqual(defaultComparison([]), { before: "", after: "" });
});
