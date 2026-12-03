/**
 * Three things a chained run got wrong or could not do, found running a
 * four-step chain: its last line called the steps "independent", that line
 * left out what the end-to-end judge said, and `check-task` could only check
 * every step at once.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { formatEvent } from "../src/cli/print.js";
import { preflightTask } from "../src/core/preflight.js";

const done = { type: "run.done" as const, runId: "r", dir: "runs/r", steps: [{ id: "draft", chosen: "a" }, { id: "review", chosen: "b" }], totalUsd: 1.5, html: false };

test("the last line of a chained run says its steps are chained", () => {
  const [chained] = formatEvent({ ...done, chained: true });
  const [independent] = formatEvent(done);

  assert.match(chained!, /2 chained steps/);
  assert.match(independent!, /2 independent steps/);
});

test("the last line says what the end-to-end judge preferred, and that it does not decide", () => {
  const [line] = formatEvent({ ...done, chained: true, e2eJudge: { wins: { control: 0, proposed: 2, tie: 1 }, notJudged: 0 } });

  assert.match(line!, /end-to-end judge: combination 2, control 0, tie 1 \(informs, does not decide\)/);
});

test("the last line says when the end-to-end judge left cases unjudged", () => {
  const [line] = formatEvent({ ...done, chained: true, e2eJudge: { wins: { control: 1, proposed: 0, tie: 0 }, notJudged: 2 } });

  assert.match(line!, /combination 0, control 1, tie 0, 2 not judged/);
});

test("the last line of a run with no end-to-end judge does not mention one", () => {
  const [line] = formatEvent({ ...done, chained: true });

  assert.doesNotMatch(line!, /judge/);
});

async function chainTask(): Promise<string> {
  const sample = path.resolve(import.meta.dirname, "..", "examples", "tasks", "chain-offline");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "check-step-"));
  await fs.cp(sample, dir, { recursive: true, filter: (src) => !src.includes(`${path.sep}runs`) });
  return path.join(dir, "spec.yaml");
}

test("check-task on named steps checks those steps only, and not the chain", async () => {
  const spec = await chainTask();
  const all = await preflightTask(spec);
  const [first] = all.steps;

  const one = await preflightTask(spec, { steps: [first!.step] });

  assert.ok(all.steps.length > 1, "the sample has more than one step");
  assert.deepEqual(one.steps.map((s) => s.step), [first!.step]);
  assert.deepEqual(one.steps[0]!.findings.map((f) => f.code), first!.findings.map((f) => f.code));
});

test("check-task refuses a step the spec does not have, and names the ones it has", async () => {
  const spec = await chainTask();

  await assert.rejects(preflightTask(spec, { steps: ["nope"] }), /no step nope in .*\(steps: .+\)/);
});

test("check-task refuses an empty list of steps instead of checking nothing and passing", async () => {
  const spec = await chainTask();

  await assert.rejects(preflightTask(spec, { steps: [] }), /--step names no step \(steps: .+\)/);
});
