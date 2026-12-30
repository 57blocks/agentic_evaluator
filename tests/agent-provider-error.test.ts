/**
 * An agent whose provider refused it (a usage limit, an outage) did not fail
 * the task: the trial is a provider error, not graded, not counted against
 * the candidate, and generated again on --reuse. Before this, the agent's
 * few-second exit read as its own failure, an empty review passed every
 * clean item, and a run burned through every remaining trial.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { classifyCompletion } from "../src/canon/states.js";
import { runSuite } from "../src/core/execute.js";
import type { TrialRow } from "../src/canon/rows.js";

const LIMITED = path.resolve("tests/fixtures/agent-traces/claude-code-usage-limit.jsonl");
const FINISHED = path.resolve("tests/fixtures/agent-traces/claude-code-read.jsonl");

test("an agent stopped by its provider is a provider error, even when it exited non-zero or left files", () => {
  const v = classifyCompletion({ finishReason: "exit 1", agentEnded: "provider_error", agentProviderError: "HTTP 429: limit" });
  assert.equal(v.state, "provider_error");
  assert.match(v.reason, /HTTP 429: limit/);
  assert.equal(classifyCompletion({ finishReason: "stop", agentEnded: "provider_error" }).state, "provider_error");
  // Any other ending is classified as before.
  assert.equal(classifyCompletion({ finishReason: "exit 1", agentEnded: "finished" }).state, "malformed");
  assert.equal(classifyCompletion({ finishReason: "stop", agentEnded: "finished" }).state, "success");
});

/** An ATIF wrapper's trace that ended this way. */
const atif = (extra: object) => JSON.stringify({ schema_version: "ATIF-v1.6", agent: { name: "x" }, steps: [{ step_id: 1, source: "agent", message: "ok" }], extra });

/**
 * custom-check with one agent: it leaves the release notes the check wants, and the trace `switchTo` names.
 * An ATIF agent also reports what it spent, and exits 1 when its trace says it did not finish, as a wrapper would.
 */
async function tracedTask(format: "claude-code" | "atif" = "claude-code"): Promise<{ spec: string; task: string; switchTo: (file: string) => Promise<void> }> {
  const sample = path.resolve(import.meta.dirname, "..", "examples", "tasks", "custom-check");
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "agent-provider-error-"));
  const task = path.join(ws, "tasks", "traced");
  await fs.cp(sample, task, { recursive: true, filter: (src) => !src.includes(`${path.sep}runs`) });
  const pointer = path.join(ws, "which-trace.txt");
  const kept = format === "atif" ? ".eval-trace.json" : ".eval-trace.jsonl";
  const wrapper = `fs.writeFileSync('.eval-usage.json', '{"cost_usd":0.5,"prompt_tokens":900,"completion_tokens":9}'); process.exitCode = JSON.parse(fs.readFileSync('.eval-trace.json', 'utf8')).extra.ended === 'finished' ? 0 : 1;`;
  const agent = `const fs = require('fs'); fs.copyFileSync(fs.readFileSync(${JSON.stringify(pointer)}, 'utf8').trim(), '${kept}'); fs.writeFileSync('RELEASE_NOTES.md', '## Breaking changes\\n- one\\n'); ${format === "atif" ? wrapper : ""}`;
  const spec = path.join(task, "spec.yaml");
  let yaml = await fs.readFile(spec, "utf-8");
  yaml = yaml.replace(/candidates:[\s\S]*?\nevaluators:/, `candidates:\n  - id: agent\n    adapter: agent-cli\n    cli:\n      argv: [${JSON.stringify(process.execPath)}, -e, ${JSON.stringify(agent)}]\n      trace: ${format}\n${format === "atif" ? "      reports_usage: true\n" : ""}\nevaluators:`);
  yaml = yaml.replace("candidate_ids: [careful, sloppy]", "candidate_ids: [agent]").replace("control_candidate: careful", "control_candidate: agent");
  await fs.writeFile(spec, yaml);
  return { spec, task, switchTo: (file) => fs.writeFile(pointer, file) };
}

const rowsOf = async (dir: string): Promise<TrialRow[]> =>
  (await fs.readFile(path.join(dir, "scores.jsonl"), "utf-8")).trim().split("\n").map((l) => JSON.parse(l) as TrialRow);

async function withReuse<T>(fn: () => Promise<T>): Promise<T> {
  const saved = process.env.EVAL_REUSE;
  process.env.EVAL_REUSE = "1";
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.EVAL_REUSE;
    else process.env.EVAL_REUSE = saved;
  }
}

test("a trial whose agent hit its provider's limit is a provider error: not graded, undetermined, and run again on --reuse", async () => {
  // Arrange — the agent leaves a passing deliverable, but its trace says the provider refused it.
  const { spec, switchTo } = await tracedTask();
  await switchTo(LIMITED);

  // Act
  const first = await runSuite(spec, false, { yes: true, onEvent: () => {} });

  // Assert — the files it left are not graded as an answer.
  const [row] = await rowsOf(first!.dir);
  assert.equal(row!.completion_state, "provider_error");
  assert.equal(row!.task_outcome, "undetermined");
  assert.deepEqual(Object.values(row!.checks).map((c) => c.state), ["not_evaluated"], "an answer that never came is not passed or failed");
  assert.equal(row!.agent?.ended, "provider_error");
  assert.match(row!.error ?? "", /HTTP 429/);

  // The provider is back: --reuse runs the trial again instead of keeping the refusal.
  await switchTo(FINISHED);
  const events: { reusedFrom?: string; state: string }[] = [];
  const again = await withReuse(() => runSuite(spec, false, { yes: true, onEvent: (e) => { if (e.type === "trial") events.push(e); } }));
  const [second] = await rowsOf(again!.dir);
  assert.equal(second!.completion_state, "success");
  assert.equal(second!.reused_from, null, "generated again, not reused");
  assert.ok(["pass", "fail"].includes(Object.values(second!.checks)[0]!.state), "and this time its answer is graded");
  assert.ok(events.every((e) => e.reusedFrom === undefined));
});

test("a row an older harness recorded as completed is not reused when the trace it kept says the provider refused", async () => {
  // Arrange — a first run, then its row rewritten as the harness before this fix would have left it.
  const { spec, switchTo } = await tracedTask();
  await switchTo(LIMITED);
  const first = await runSuite(spec, false, { yes: true, onEvent: () => {} });
  const file = path.join(first!.dir, "scores.jsonl");
  const [row] = await rowsOf(first!.dir);
  const check = Object.keys(row!.checks)[0]!;
  const asRecordedBefore = {
    ...row!, completion_state: "success", task_outcome: "success", legacy_status: "ok", error: null,
    agent: { ...row!.agent!, ended: "finished" },
    checks: { [check]: { ...row!.checks[check]!, state: "pass" } },
  };
  await fs.writeFile(file, `${JSON.stringify(asRecordedBefore)}\n`);
  // The run's journal holds the same trial, and is the second place a reuse looks.
  const journal = path.join(first!.dir, "trials.partial.jsonl");
  const [entry] = (await fs.readFile(journal, "utf-8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  const { error: _error, ...kept } = entry!;
  await fs.writeFile(journal, `${JSON.stringify({ ...kept, status: "ok", completionState: "success", checkState: "pass", checkPassed: true, agent: { ...(entry!.agent as object), ended: "finished" } })}\n`);

  // Act
  await switchTo(FINISHED);
  const again = await withReuse(() => runSuite(spec, false, { yes: true, onEvent: () => {} }));

  // Assert
  const [second] = await rowsOf(again!.dir);
  assert.equal(second!.reused_from, null, "the kept trace is read again, and the trial is not taken as done");
  assert.equal(second!.completion_state, "success");
});

test("a trace the earlier run found too large to read is read before its trial is reused", async () => {
  // Arrange — a refused run, then its row as a harness with a smaller size cap left it: no agent, only an error.
  const { spec, switchTo } = await tracedTask();
  await switchTo(LIMITED);
  const first = await runSuite(spec, false, { yes: true, onEvent: () => {} });
  const [row] = await rowsOf(first!.dir);
  const { agent: _agent, error: _error, ...kept } = row!;
  const check = Object.keys(row!.checks)[0]!;
  const asRecordedBefore = {
    ...kept, completion_state: "success", task_outcome: "success", legacy_status: "ok", error: null,
    agent_error: ".eval-trace.jsonl is 3000000 bytes, over 2097152; not read as claude-code",
    checks: { [check]: { ...row!.checks[check]!, state: "pass" } },
  };
  await fs.writeFile(path.join(first!.dir, "scores.jsonl"), `${JSON.stringify(asRecordedBefore)}\n`);

  // Act
  await switchTo(FINISHED);
  const again = await withReuse(() => runSuite(spec, false, { yes: true, onEvent: () => {} }));

  // Assert
  const [second] = await rowsOf(again!.dir);
  assert.equal(second!.reused_from, null, "the refusal is found, and the trial runs again");
});

test("a wrapper of another agent says so in its ATIF trace, and the trial is treated the same", async () => {
  // Arrange — the provider failed it after it had spent something, and the wrapper exited 1.
  const { spec, task, switchTo } = await tracedTask("atif");
  const [failed, finished] = [path.join(task, "failed.json"), path.join(task, "finished.json")];
  await fs.writeFile(failed, atif({ ended: "provider_error", provider_error: "HTTP 503: overloaded" }));
  await fs.writeFile(finished, atif({ ended: "finished" }));
  await switchTo(failed);

  // Act
  const first = await runSuite(spec, false, { yes: true, onEvent: () => {} });

  // Assert — with an exit code alone this would be the agent's own failure, and kept by --reuse.
  const [row] = await rowsOf(first!.dir);
  assert.equal(row!.completion_state, "provider_error");
  assert.equal(row!.task_outcome, "undetermined");
  assert.deepEqual(Object.values(row!.checks).map((c) => c.state), ["not_evaluated"]);
  assert.match(row!.error ?? "", /HTTP 503: overloaded/);
  assert.equal(row!.cost.generation, 0.5, "what it had spent is still counted");

  await switchTo(finished);
  const again = await withReuse(() => runSuite(spec, false, { yes: true, onEvent: () => {} }));
  const [second] = await rowsOf(again!.dir);
  assert.equal(second!.completion_state, "success");
  assert.equal(second!.reused_from, null, "generated again, not reused");
});
