/**
 * `--reuse` keeps the judge's answers as well as the candidates'.
 *
 * It used to buy every verdict again on trials it had just reused. Across the
 * recorded runs, 163 questions were put to the same judge 575 times: $88 for
 * repeats, and 16 of the questions got more than one answer, which could move
 * a recommendation on unchanged evidence.
 *
 * The task here is the shape that paid most: an agent that leaves files, a
 * starting fixture, and `judge.show` choosing what the judge reads.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import type { EvaluationRow } from "../src/canon/rows.js";
import { bufferIo } from "../src/cli/io.js";
import { EXIT } from "../src/cli/exit-codes.js";
import { main } from "../src/cli/index.js";
import { fakeJudge, judgedTask, run } from "./helpers/judged-task.js";

/** A row without what says which run it belongs to. */
const verdictOf = ({ run: _run, reused_from: _from, ...rest }: EvaluationRow): unknown => rest;

test("a reused run asks the judge nothing and records the same verdicts, from the run that paid for them", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  const first = await run(ws, dir);
  const paid = judge.calls();
  assert.equal(paid, 3 * 2 + 3, "three pairs in both orders, three grades");
  assert.equal(first.rows.length, 6);
  assert.ok(first.rows.every((r) => r.reused_from === undefined));

  const again = await run(ws, dir, "--reuse");

  assert.equal(judge.calls(), paid, "the judge was asked again");
  assert.deepEqual(again.rows.map(verdictOf), first.rows.map(verdictOf));
  assert.ok(again.rows.every((r) => r.reused_from?.endsWith(first.name)));
  assert.equal(again.chosen, first.chosen);
  assert.equal(again.judging, first.judging, "the ledger says what the evidence cost, as for a reused trial");
  assert.match(again.stdout, /reuse {2}judge ann vs bob · app {2}← /);
  assert.match(again.gaps, /judge verdicts: 6 of 6 were taken from earlier runs/);
  assert.doesNotMatch(first.gaps, /judge verdicts:/);

  // And from the reused run in its turn.
  await run(ws, dir, "--reuse-from", again.name);
  assert.equal(judge.calls(), paid);
});

test("a changed question is asked again: the rubric, one output, or the judge's settings", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  await run(ws, dir);
  const since = (() => { let last = judge.calls(); return () => { const n = judge.calls() - last; last = judge.calls(); return n; }; })();
  const edit = async (file: string, from: string, to: string): Promise<void> => {
    const at = path.join(dir, file);
    const text = await fs.readFile(at, "utf-8");
    assert.ok(text.includes(from));
    await fs.writeFile(at, text.replace(from, to));
  };

  await edit("spec.yaml", "argv: [node, agent.mjs, cat]", "argv: [node, agent.mjs, catherine]");
  await run(ws, dir, "--reuse");
  assert.equal(since(), 2 * 2 + 1, "only the changed candidate's two pairs and its grade");

  await edit("rubric.md", "clearer", "shorter");
  await run(ws, dir, "--reuse");
  assert.equal(since(), 9, "another rubric is another question");

  await edit("spec.yaml", "    rubric_file:", "    generation_settings: { max_tokens: 9000 }\n    rubric_file:");
  await run(ws, dir, "--reuse");
  assert.equal(since(), 9, "a judge with more room to answer is asked again");
});

test("nothing is reused without --reuse, nor from a run --reuse-from does not name", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  await run(ws, dir);

  await run(ws, dir);
  assert.equal(judge.calls(), 18);
  await run(ws, dir, "--reuse-from", "some-other-run");
  assert.equal(judge.calls(), 27);
});

test("a judge that failed gave no verdict to reuse: the pair is asked again", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  judge.breakDown(true);
  const first = await run(ws, dir);
  assert.equal(first.rows.length, 0, "nothing usable was recorded");
  judge.breakDown(false);
  const before = judge.calls();

  const again = await run(ws, dir, "--reuse");

  assert.equal(judge.calls() - before, 9);
  assert.equal(again.rows.length, 6);
});

test("agenteval judge asks again, and what it records is what the next --reuse takes", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  const first = await run(ws, dir);

  assert.equal(await main(["judge", "notes", first.name, "--workspace", ws], bufferIo()), EXIT.ok);
  assert.equal(judge.calls(), 9 + 6, "three pairs in both orders, asked afresh");

  const next = await run(ws, dir, "--reuse");
  assert.equal(judge.calls(), 15);

  // The copy in `next` is newer than the run judged again, and must not bring the old verdict back.
  judge.answer(() => "tie");
  assert.equal(await main(["judge", "notes", first.name, "--workspace", ws], bufferIo()), EXIT.ok);
  const last = await run(ws, dir, "--reuse");
  assert.equal(judge.calls(), 21);
  const reasons = (r: typeof next): unknown[] => r.rows.filter((e) => e.subject.kind === "pair").map((e) => e.evidence);
  assert.notDeepEqual(reasons(last), reasons(next));
  assert.ok(last.rows.filter((e) => e.subject.kind === "pair").every((e) => e.reused_from?.endsWith(first.name)));
});

test("a trial is judged on what the agent left, not on what the check made of it", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  const first = await run(ws, dir);
  const again = await run(ws, dir, "--reuse");
  const text = (r: typeof first): Promise<string> => fs.readFile(path.join(dir, "runs", r.name, "raw", "ann__app__t0.txt"), "utf-8");

  assert.equal(await text(again), await text(first));
  assert.match(await text(first), /file:out\/Zed\.md\nlast/);
  assert.doesNotMatch(await text(first), /held-out|graded|already here/);
});

test("a show changed since the run is applied to the kept files, and the pairs are asked again", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  await run(ws, dir);
  const spec = path.join(dir, "spec.yaml");
  await fs.writeFile(spec, (await fs.readFile(spec, "utf-8")).replace('show: ["out/**"]', "show: [out/notes.md]"));

  const again = await run(ws, dir, "--reuse");

  assert.equal(judge.calls(), 18);
  assert.equal(await fs.readFile(path.join(dir, "runs", again.name, "raw", "ann__app__t0.txt"), "utf-8"), "```file:out/notes.md\nnotes by ann\n\n```");
  await run(ws, dir, "--reuse");
  assert.equal(judge.calls(), 18);
});
