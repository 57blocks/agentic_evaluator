/**
 * `judge.votes`: each pair judged several times, the majority deciding, every
 * vote on record, and the report saying how steady the judge was.
 */

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import type { EvaluationRow } from "../src/canon/rows.js";
import { judgeStability, stabilityLine, tally } from "../src/canon/votes.js";
import { bufferIo } from "../src/cli/io.js";
import { EXIT } from "../src/cli/exit-codes.js";
import { main } from "../src/cli/index.js";
import type { JudgedPair } from "../src/judge.js";
import type { Winner } from "../src/types.js";
import { fakeJudge, judgedTask, run, type Verdict } from "./helpers/judged-task.js";

/* ── the tally ───────────────────────────────────────────────────────────── */

const vote = (overall: Winner, clarity: Winner = overall, reason: string = overall): JudgedPair => ({
  inputSlug: "app", a: "ann", b: "bob",
  dimensions: { clarity: { forward: clarity, reverse: clarity, resolved: clarity, reason } },
  overall: { forward: overall, reverse: overall, resolved: overall, reason },
  usage: { calls: 2, costUsd: 0.5, retryCostUsd: 0, costSource: "provider-reported", ms: 10 },
  verdictKey: "k",
});

test("a side wins with more than half of the declared votes; anything less is a tie", () => {
  const of = (...w: Winner[]): Winner => tally(w.map((x) => vote(x)), 3).overall.resolved;

  assert.equal(of("a", "tie", "a"), "a");
  assert.equal(of("b", "b", "a"), "b");
  assert.equal(of("a", "tie", "tie"), "tie");
  assert.equal(of("a", "b", "tie"), "tie");
  assert.equal(of("a", "a"), "a", "two of three declared is a majority, whatever the lost one would have said");
  assert.equal(of("a"), "tie", "one of three declared is not");
});

test("each dimension has its own majority, and the reason is from a vote that reached it", () => {
  const t = tally([vote("tie", "b", "first"), vote("a", "b", "second"), vote("a", "a", "third")], 3);

  assert.equal(t.overall.resolved, "a");
  assert.equal(t.overall.reason, "second");
  assert.equal(t.dimensions.clarity!.resolved, "b");
  assert.equal(t.dimensions.clarity!.reason, "first");
});

test("the verdict costs what its votes did, a lost vote included, and one vote is left as it was", () => {
  const lost = { calls: 3, costUsd: 0.1, retryCostUsd: 0.2, costSource: "provider-reported" as const, ms: 5 };
  const t = tally([vote("a"), vote("a")], 3, [lost]);

  assert.equal(t.usage.calls, 7);
  assert.equal(t.usage.costUsd, 1);
  assert.ok(Math.abs(t.usage.retryCostUsd - 0.3) < 1e-9);
  const only = vote("b");
  assert.equal(tally([only], 1), only);
});

test("no pair judged, nothing to say about the judge", () => {
  assert.equal(stabilityLine(judgeStability([])), null);
});

/* ── through the CLI ─────────────────────────────────────────────────────── */

/** ann beats bob every time; ann beats cat but for one tie; bob and cat each win at least once. */
const SCRIPT: Record<string, string[]> = { "ann bob": ["ann", "ann", "ann"], "ann cat": ["ann", "tie", "ann"], "bob cat": ["bob", "cat", "bob"] };
const scripted: Verdict = (pair, nth) => SCRIPT[pair]![nth % 3]!;

async function votingTask(t: TestContext, votes: number, verdict: Verdict = scripted) {
  const judge = await fakeJudge(t, verdict);
  const task = await judgedTask(t, judge.url);
  const setVotes = async (n: number): Promise<void> => {
    const spec = path.join(task.dir, "spec.yaml");
    const yaml = (await fs.readFile(spec, "utf-8")).replace(/ {4}votes: \d+\n/, "");
    await fs.writeFile(spec, yaml.replace("    rubric_file:", `    votes: ${n}\n    rubric_file:`));
  };
  await setVotes(votes);
  return { ...task, judge, setVotes };
}

const pairs = (rows: readonly EvaluationRow[]): Array<[string, unknown, Winner[] | undefined]> =>
  rows.flatMap((r) => (r.subject.kind === "pair" ? [[`${r.subject.a} ${r.subject.b}`, r.overall, r.votes?.map((v) => v.overall.resolved)] as [string, unknown, Winner[] | undefined] ] : []));

test("three votes a pair: the majority is the verdict, every vote is kept, and the report says how steady the judge was", async (t) => {
  const { ws, dir, judge } = await votingTask(t, 3);
  const plan = bufferIo();
  assert.equal(await main(["plan", "notes", "--workspace", ws], plan), EXIT.ok);
  assert.match(plan.stdout, /3 pairs × 3 votes \(18 judge calls/);

  const r = await run(ws, dir, "--html");

  assert.equal(judge.calls(), 18 + 3, "six calls a pair, and one grade an output");
  assert.deepEqual(pairs(r.rows).sort(), [
    ["ann bob", "a", ["a", "a", "a"]],
    ["ann cat", "a", ["a", "tie", "a"]],
    ["bob cat", "a", ["a", "b", "a"]],
  ]);
  const said = /same overall answer every time on 1 of 3 pair\(s\); 1 moved between a win and a tie, 1 named both candidates/;
  assert.match(r.gaps, said);
  const html = await fs.readFile(path.join(dir, "runs", r.name, "report.html"), "utf-8");
  assert.match(html, said);
  assert.match(html, /votes: bob, cat, bob/);
  assert.doesNotMatch(html, /6 calls \(incl\. retries\)/, "six calls are three votes, not retries");
});

test("raising the votes asks only for the missing ones, and the next reuse asks for none", async (t) => {
  const { ws, dir, judge, setVotes } = await votingTask(t, 1);
  const first = await run(ws, dir);
  assert.equal(judge.calls(), 9);
  assert.equal(first.rows.some((r) => r.votes), false, "one vote is the plain verdict");
  assert.match(first.gaps, /Each pair was judged once/);

  await setVotes(3);
  const more = await run(ws, dir, "--reuse");
  assert.equal(judge.calls(), 9 + 12);
  assert.deepEqual(pairs(more.rows).find(([p]) => p === "bob cat"), ["bob cat", "a", ["a", "b", "a"]]);
  const row = more.rows.find((r) => r.votes)!;
  assert.deepEqual(row.votes!.map((v) => v.reused_from !== undefined), [true, false, false]);
  assert.equal(row.reused_from, undefined, "the verdict is this run's: it asked for two of the three");
  assert.match(more.gaps, /3 more kept the votes already cast/);

  const again = await run(ws, dir, "--reuse");
  assert.equal(judge.calls(), 21);
  assert.ok(again.rows.filter((r) => r.subject.kind === "pair").every((r) => r.reused_from?.endsWith(more.name)));
  assert.ok(again.rows.filter((r) => r.subject.kind === "trial").every((r) => r.reused_from?.endsWith(first.name)), "a grade comes from the run that asked for it, not from a copy");
  assert.deepEqual(pairs(again.rows), pairs(more.rows));
});

test("a vote lost to a failing judge leaves the others standing, and --reuse asks for it again", async (t) => {
  let failing = true;
  const { ws, dir, judge } = await votingTask(t, 3, (pair, nth) => (failing && pair === "ann bob" && nth === 2 ? null : scripted(pair, nth)));

  const first = await run(ws, dir);
  assert.deepEqual(pairs(first.rows).find(([p]) => p === "ann bob"), ["ann bob", "a", ["a", "a"]]);
  assert.match(first.gaps, /1 pair\(s\) got fewer votes than declared/);

  failing = false;
  const before = judge.calls();
  const again = await run(ws, dir, "--reuse");
  assert.equal(judge.calls() - before, 2, "the one missing vote, in both orders");
  assert.deepEqual(pairs(again.rows).find(([p]) => p === "ann bob"), ["ann bob", "a", ["a", "a", "a"]]);
});

test("agenteval judge votes too", async (t) => {
  const { ws, dir, judge, setVotes } = await votingTask(t, 1);
  const first = await run(ws, dir);
  await setVotes(3);

  assert.equal(await main(["judge", "notes", first.name, "--workspace", ws], bufferIo()), EXIT.ok);

  assert.equal(judge.calls(), 9 + 18);
  const out = path.join(dir, "runs", first.name);
  const rows = (await fs.readFile(path.join(out, "evaluations.jsonl"), "utf-8")).trim().split("\n").map((l) => JSON.parse(l) as EvaluationRow);
  assert.ok(pairs(rows).every(([, , votes]) => votes?.length === 3));
  assert.equal((JSON.parse(await fs.readFile(path.join(out, "manifest.json"), "utf-8")) as { judge: { votes?: number } }).judge.votes, 3);
});

test("an even number of votes is refused before anything runs", async (t) => {
  const { ws, judge } = await votingTask(t, 2);
  const io = bufferIo();

  await assert.rejects(main(["run", "notes", "--yes", "--workspace", ws], io).then((code) => { if (code !== EXIT.ok) throw new Error(io.stderr); }), /votes/);
  assert.equal(judge.calls(), 0);
});
