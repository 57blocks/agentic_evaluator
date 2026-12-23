/**
 * `--reuse` keeps the judge's answers as well as the candidates'.
 *
 * It used to buy every verdict again on trials it had just reused. Across the
 * recorded runs, 163 questions were put to the same judge 575 times: $88 for
 * repeats, 6% of which came back different and could move a recommendation on
 * unchanged evidence.
 *
 * The task here is the shape that paid most: an agent that leaves files, a
 * starting fixture, and `judge.show` choosing what the judge reads.
 */

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { EvaluationRow } from "../src/canon/rows.js";
import { bufferIo } from "../src/cli/io.js";
import { EXIT } from "../src/cli/exit-codes.js";
import { main } from "../src/cli/index.js";

const AXIS = { winner: "A", reason: "Output A names the owner in notes.md; Output B does not." };
const SCORE = { score: 4, reason: "notes.md lists every change." };

/** A judge that always prefers the first output shown (so every pair is a tie after the swap) and counts its calls. */
async function fakeJudge(t: TestContext): Promise<{ url: string; calls: () => number; breakDown: (on: boolean) => void }> {
  let calls = 0;
  let broken = false;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      calls += 1;
      const pair = body.includes("comparing two outputs");
      const content = broken ? "I would rather not say." : JSON.stringify(pair ? { dimensions: { clarity: AXIS }, overall: AXIS } : { dimensions: { clarity: SCORE }, overall: SCORE });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "x", model: "judge-1", choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 100 } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, calls: () => calls, breakDown: (on) => { broken = on; } };
}

const AGENT = `import fs from "node:fs";
fs.mkdirSync("out/b", { recursive: true });
fs.writeFileSync("out/notes.md", "notes by " + process.argv[2] + "\\n");
fs.writeFileSync("out/Zed.md", "last\\n");
fs.writeFileSync("out/b/a.md", "nested\\n");
fs.writeFileSync("build.log", String(Date.now()));
fs.writeFileSync(".eval-usage.json", JSON.stringify({ cost_usd: 0 }));
console.log("done");
`;

async function workspace(t: TestContext, judgeUrl: string): Promise<{ ws: string; dir: string }> {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "eval-reuse-verdicts-"));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  const dir = path.join(ws, "tasks", "notes");
  const files: Record<string, string> = {
    "inputs/app.txt": "write the notes\n",
    "fixture/app/out/README.md": "already here, shown, and left alone\n",
    "agent.mjs": AGENT,
    "check.mjs": 'console.log(JSON.stringify({ evidence: "ok" }));\n',
    "rubric.md": "Prefer the clearer notes.\n",
    "spec.yaml": `protocol_version: "0.3"
run_name: notes
budget_usd: 5
workflow:
  control_candidate: ann
  steps:
    - id: write
      version: "1"
      test_set: { id: notes, inputs: [app], fixture_dir: fixture }
      candidate_ids: [ann, bob, cat]
      required_checks: [present]
      judged_dimensions: [clarity]
      success_criteria: { mandatory_checks: all }
      operating_mode: highest-assurance
      eligibility: { minimum_reliability: 1.0, minimum_required_check_pass_rate: 1.0 }
      maximum_completion_time_seconds: 30
candidates:
${["ann", "bob", "cat"].map((id) => `  - id: ${id}\n    adapter: agent-cli\n    cli: { argv: [node, agent.mjs, ${id}], reports_usage: true }\n`).join("")}
evaluators:
  required_checks:
    present: { kind: command, argv: [node, check.mjs], version_files: [check.mjs], timeout_seconds: 30 }
  judge:
    model: judge-1
    provider_route: openai-compatible
    base_url: ${judgeUrl}
    api_key_env: FAKE_JUDGE_KEY
    price: { input: 1, output: 1 }
    rubric_file: rubric.md
    show: ["out/**"]
    methods: [pairwise-swap, absolute-1-5]
execution:
  trials_per_case: 1
x-harness:
  producer: codegen
`,
  };
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), content);
  }
  process.env.FAKE_JUDGE_KEY = "k";
  return { ws, dir };
}

interface Ran { name: string; stdout: string; rows: EvaluationRow[]; gaps: string; judging: number; chosen: string | null }

async function run(ws: string, dir: string, ...flags: string[]): Promise<Ran> {
  const runs = path.join(dir, "runs");
  const before = new Set(await fs.readdir(runs).catch(() => []));
  const io = bufferIo();
  try {
    assert.equal(await main(["run", "notes", "--yes", "--workspace", ws, ...flags], io), EXIT.ok, io.stderr);
  } finally {
    delete process.env.EVAL_REUSE;
    delete process.env.EVAL_REUSE_FROM;
  }
  const name = (await fs.readdir(runs)).find((n) => !before.has(n))!;
  const read = (f: string): Promise<string> => fs.readFile(path.join(runs, name, f), "utf-8");
  const rows = (await read("evaluations.jsonl")).trim().split("\n").map((l) => JSON.parse(l) as EvaluationRow).filter((e) => e.verdict_key !== undefined);
  return {
    name, stdout: io.stdout, rows, gaps: await read("GAPS.md"),
    judging: (JSON.parse(await read("ledger.json")) as { judging: number }).judging,
    chosen: (JSON.parse(await read("recommendation.json")) as { chosen: string | null }).chosen,
  };
}

/** A row without what says which run it belongs to. */
const verdictOf = ({ run: _run, reused_from: _from, ...rest }: EvaluationRow): unknown => rest;

test("a reused run asks the judge nothing and records the same verdicts, from the run that paid for them", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await workspace(t, judge.url);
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
  const { ws, dir } = await workspace(t, judge.url);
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
  const { ws, dir } = await workspace(t, judge.url);
  await run(ws, dir);

  await run(ws, dir);
  assert.equal(judge.calls(), 18);
  await run(ws, dir, "--reuse-from", "some-other-run");
  assert.equal(judge.calls(), 27);
});

test("a judge that failed gave no verdict to reuse: the pair is asked again", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await workspace(t, judge.url);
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
  const { ws, dir } = await workspace(t, judge.url);
  const first = await run(ws, dir);

  assert.equal(await main(["judge", "notes", first.name, "--workspace", ws], bufferIo()), EXIT.ok);
  assert.equal(judge.calls(), 9 + 6, "three pairs in both orders, asked afresh");

  await run(ws, dir, "--reuse");
  assert.equal(judge.calls(), 15);
});
