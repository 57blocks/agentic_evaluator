/**
 * The check-error halt: a required check that cannot grade trial after trial
 * (its program gone, or crashing) stops the run instead of paying for
 * generations nobody can score. Only a verdict (pass or fail) resets it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ProviderErrorHalt, haltGap } from "../src/canon/halt.js";
import { runSuite } from "../src/core/execute.js";
import type { RunEvent } from "../src/core/events.js";

test("consecutive check errors halt the run; a pass or a fail resets the streak", () => {
  // Arrange
  const halt = new ProviderErrorHalt(10, 10, 3);

  // Act - two errors, a verdict, then three errors.
  halt.recordCheck("evaluator_error");
  halt.recordCheck("evaluator_error");
  halt.recordCheck("fail");
  halt.recordCheck("evaluator_error");
  halt.recordCheck("evaluator_error");
  const beforeThird = halt.tripped;
  halt.recordCheck("evaluator_error");

  // Assert
  assert.equal(beforeThird, false, "a fail is a verdict: it reset the streak");
  assert.equal(halt.tripped, true);
  assert.equal(halt.trippedBy, "evaluator_errors");
  assert.equal(halt.allows("generation"), false);
  assert.equal(halt.state().longest_evaluator_error_run, 3);
  assert.match(haltGap(halt.state())!, /check errors halted the run.*3 consecutive trials.*limit 3.*run --reuse/);
});

test("trials with no verdict either way neither count nor reset the check-error streak", () => {
  // Arrange
  const halt = new ProviderErrorHalt(10, 10, 3);

  // Act - a timeout has no check state; not_evaluated is no verdict.
  halt.recordCheck("evaluator_error");
  halt.recordCheck(undefined);
  halt.recordCheck("evaluator_error");
  halt.recordCheck("not_evaluated");
  halt.recordCheck("evaluator_error");

  // Assert
  assert.equal(halt.tripped, true);
});

test("check errors never trip the provider-error or timeout halts, and answered calls never reset the check streak", () => {
  // Arrange
  const halt = new ProviderErrorHalt(2, 2, 3);

  // Act - every call answered, every check broken.
  halt.record("success", { candidate: "a" });
  halt.recordCheck("evaluator_error");
  halt.record("success", { candidate: "b" });
  halt.recordCheck("evaluator_error");
  const afterTwo = halt.tripped;
  halt.record("success", { candidate: "a" });
  halt.recordCheck("evaluator_error");

  // Assert
  assert.equal(afterTwo, false, "the provider-error limit of 2 is not the check limit");
  assert.equal(halt.trippedBy, "evaluator_errors");
});

test("a null check-error limit turns that halt off", () => {
  const halt = new ProviderErrorHalt(10, 10, null);
  for (let i = 0; i < 50; i += 1) halt.recordCheck("evaluator_error");
  assert.equal(halt.tripped, false);
  assert.equal(halt.state().max_consecutive_evaluator_errors, null);
});

const SAMPLE = path.resolve(import.meta.dirname, "..", "examples", "tasks", "custom-check");
const AGENT = "require('fs').writeFileSync('out.txt', 'done');";

/** custom-check with one agent, six trials one at a time, and a check that breaks while AE_TEST_CHECK_BROKEN=1. */
async function brokenCheckTask(): Promise<string> {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "check-error-halt-"));
  const task = path.join(ws, "tasks", "halting");
  await fs.cp(SAMPLE, task, { recursive: true, filter: (src) => !src.includes(`${path.sep}runs`) });
  const spec = path.join(task, "spec.yaml");
  let yaml = await fs.readFile(spec, "utf-8");
  const agent = `  - id: writer\n    adapter: agent-cli\n    cli:\n      argv: [${JSON.stringify(process.execPath)}, -e, ${JSON.stringify(AGENT)}]`;
  yaml = yaml.replace(/candidates:[\s\S]*?\nevaluators:/, `candidates:\n${agent}\nevaluators:`);
  yaml = yaml.replace("candidate_ids: [careful, sloppy]", "candidate_ids: [writer]").replace("control_candidate: careful", "control_candidate: writer");
  yaml = yaml.replace("argv: [node, checks/release-notes.mjs]", `argv: [${JSON.stringify(process.execPath)}, checks/gate.cjs]`).replace("version_files: [checks/release-notes.mjs]", "version_files: [checks/gate.cjs]");
  yaml = yaml.replace("  trials_per_case: 1\n  concurrency: 2\n", "  trials_per_case: 6\n  concurrency: 1\n  max_consecutive_evaluator_errors: 3\n");
  await fs.writeFile(spec, yaml);
  await fs.writeFile(
    path.join(task, "checks", "gate.cjs"),
    "if (process.env.AE_TEST_CHECK_BROKEN === '1') process.exit(2);\nprocess.exit(require('fs').existsSync('out.txt') ? 0 : 1);\n",
  );
  await fs.rm(path.join(task, "references"), { recursive: true, force: true });
  await fs.mkdir(path.join(task, "references", "changelog"), { recursive: true });
  await fs.writeFile(path.join(task, "references", "changelog", "out.txt"), "done");
  return spec;
}

async function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const trialsOf = (events: RunEvent[]) => events.filter((e): e is Extract<RunEvent, { type: "trial" }> => e.type === "trial");

test("a run halts once its check fails to grade three trials in a row, and --reuse grades them and runs the rest", async () => {
  // Arrange
  const spec = await brokenCheckTask();
  const first: RunEvent[] = [];

  // Act - the check is broken for the whole first run.
  await withEnv({ AE_TEST_CHECK_BROKEN: "1" }, () => runSuite(spec, false, { yes: true, onEvent: (e) => first.push(e) }));

  // Assert - three generations, then nothing new started.
  const ran = trialsOf(first).filter((t) => t.state !== "skipped");
  const skipped = trialsOf(first).filter((t) => t.state === "skipped");
  assert.equal(ran.length, 3);
  assert.ok(ran.every((t) => t.check === "evaluator_error"));
  assert.equal(skipped.length, 3);
  assert.ok(skipped.every((t) => t.skipReason === "check-errors"));
  const halted = first.find((e): e is Extract<RunEvent, { type: "run.halted" }> => e.type === "run.halted");
  assert.equal(halted?.reason, "evaluator_errors");
  const runs = path.join(path.dirname(spec), "runs");
  const [run] = await fs.readdir(runs);
  assert.match(await fs.readFile(path.join(runs, run, "GAPS.md"), "utf-8"), /check errors halted the run/);

  // Act - the check works again.
  const second: RunEvent[] = [];
  await withEnv({ EVAL_REUSE: "1" }, () => runSuite(spec, false, { yes: true, onEvent: (e) => second.push(e) }));

  // Assert - the three are reused and graded again; the three never started now run.
  const trials = trialsOf(second);
  assert.equal(trials.filter((t) => t.reusedFrom && t.check === "pass").length, 3);
  assert.equal(trials.filter((t) => !t.reusedFrom && t.state !== "skipped").length, 3);
  assert.ok(!second.some((e) => e.type === "run.halted"));
});
