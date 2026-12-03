/**
 * A reused agent trial is judged on the files it left, read through the
 * step's current `judge.show` — not on the text recorded when it ran, which
 * a narrower `show` declared since would leave as the whole work tree.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { reusedJudgeText } from "../src/core/generate.js";
import type { Suite } from "../src/types.js";

const TRIAL = { candidate: "agent", inputSlug: "demo", trial: 0 };

async function runWithKeptFiles(files: Record<string, string>): Promise<string> {
  const run = await fs.mkdtemp(path.join(os.tmpdir(), "eval-reuse-text-"));
  const kept = path.join(run, "checks", "agent__demo__t0");
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(kept, rel)), { recursive: true });
    await fs.writeFile(path.join(kept, rel), content, "utf-8");
  }
  return run;
}

const suite = (over: Partial<Suite>): Suite => ({ step: "specify", taskRoot: os.tmpdir(), ...over }) as unknown as Suite;

test("a reused trial's judge text is its kept files read through the current show", async () => {
  const run = await runWithKeptFiles({ "specs/001/spec.md": "the spec", "pnpm-lock.yaml": "a very long lockfile" });

  const text = await reusedJudgeText(suite({ judgeShow: ["specs/**/spec.md"] }), run, TRIAL);

  assert.match(text ?? "", /file:specs\/001\/spec\.md\nthe spec/);
  assert.doesNotMatch(text ?? "", /lockfile/);
  await fs.rm(run, { recursive: true, force: true });
});

test("the recorded text stands when no show is declared, no files were kept, or none match", async () => {
  const run = await runWithKeptFiles({ "notes.txt": "x" });
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), "eval-reuse-text-"));

  assert.equal(await reusedJudgeText(suite({}), run, TRIAL), null);
  assert.equal(await reusedJudgeText(suite({ judgeShow: ["specs/**"] }), empty, TRIAL), null);
  assert.equal(await reusedJudgeText(suite({ judgeShow: ["specs/**"] }), run, TRIAL), null);
  await fs.rm(run, { recursive: true, force: true });
  await fs.rm(empty, { recursive: true, force: true });
});
