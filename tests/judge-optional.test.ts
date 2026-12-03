/**
 * A spec whose steps are decided by checks alone had to declare a judge model
 * and a rubric file that nothing would ever call or read. `evaluators.judge`
 * may now be left out; a spec that leaves it out and still asks for judging is
 * refused, and so is `agenteval judge` on its runs.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { compileSpec, parseSpec } from "../src/spec/load-spec.js";
import { judgeRun } from "../src/core/judge-run.js";
import { readRubric } from "../src/paths.js";
import { judgeLabel } from "../src/report-model.js";
import { NO_JUDGE } from "../src/types.js";
import type { judgePair } from "../src/judge.js";

const CODEGEN = "tasks/codegen-w38/spec.yaml";
const TASK_ROOT = path.dirname(path.resolve(CODEGEN));
const JUDGE_BLOCK = /  judge:\n    model: [^\n]+\n    provider_route: [^\n]+\n    rubric_file: [^\n]+\n    methods: [^\n]+\n/;

async function withoutJudge(edit: (text: string) => string = (t) => t): Promise<string> {
  const original = await fs.readFile(CODEGEN, "utf-8");
  assert.match(original, JUDGE_BLOCK, "the sample spec declares the judge block this test removes");
  return edit(original.replace(JUDGE_BLOCK, ""));
}

const compile = (text: string) => compileSpec(parseSpec(text, "x.yaml"), "x.yaml", "sha", TASK_ROOT);

test("a spec with no judge compiles to a step that judges nothing", async () => {
  const suite = compile(await withoutJudge());

  assert.equal(suite.judge, NO_JUDGE);
  assert.deepEqual(suite.judgeMethods, []);
  assert.equal(suite.rubricFile, "");
  assert.equal(suite.judgeEndpoint, undefined);
});

test("a step picked by the judge's preference needs a declared judge", async () => {
  const text = await withoutJudge((t) => t.replace("operating_mode: lowest-cost", "operating_mode: judge-preference"));

  assert.throws(() => compile(text), /evaluators\.judge is not declared.*step "codegen".*judge-preference/s);
});

test("a step that names judging methods needs a declared judge", async () => {
  const text = await withoutJudge((t) => t.replace("      required_checks: [tsc-noemit]\n", "      required_checks: [tsc-noemit]\n      judge:\n        methods: [pairwise-swap]\n"));

  assert.throws(() => compile(text), /evaluators\.judge is not declared.*step "codegen"/s);
});

test("a step with no judge has no rubric to read", async () => {
  const suite = compile(await withoutJudge());

  assert.equal(await readRubric(suite), "");
});

test("a report names the absence of a judge instead of an empty model", () => {
  assert.equal(judgeLabel({ model: NO_JUDGE }, "e3b0c44298fc1c14"), "none (this step is decided by its checks)");
  assert.equal(judgeLabel({ model: "google/gemini-3.1-pro-preview" }, "0123456789abcdef"), "google/gemini-3.1-pro-preview · rubric 01234567");
});

test("judging a recorded run of a spec with no judge is refused before any call", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "no-judge-"));
  await fs.cp(TASK_ROOT, dir, { recursive: true, filter: (src) => !src.includes(`${path.sep}runs`) });
  await fs.writeFile(path.join(dir, "spec.yaml"), await withoutJudge());
  await fs.mkdir(path.join(dir, "runs", "run-1"), { recursive: true });
  const called = { n: 0 };
  const judge = (async () => {
    called.n += 1;
    throw new Error("must not be reached");
  }) as unknown as typeof judgePair;

  await assert.rejects(judgeRun(path.join(dir, "spec.yaml"), "run-1", { steps: ["codegen"], judge }), /evaluators\.judge is not declared/);
  assert.equal(called.n, 0);
});
