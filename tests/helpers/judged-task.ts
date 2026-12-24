/**
 * A judged task small enough to run through the CLI in a test: three agents
 * that leave files on top of a fixture, and a judge that is a local server,
 * so nothing is billed and its calls can be counted.
 */

import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { EvaluationRow } from "../../src/canon/rows.js";
import { bufferIo } from "../../src/cli/io.js";
import { EXIT } from "../../src/cli/exit-codes.js";
import { main } from "../../src/cli/index.js";

const axis = (winner: "A" | "B" | "tie"): object => ({ winner, reason: `Output ${winner} names the owner in notes.md.` });
const SCORE = { score: 4, reason: "notes.md lists every change." };

/** Whom the judge names on a pair's nth judging (0-based), given their names in alphabetical order; null is a reply with no verdict in it. */
export type Verdict = (pair: string, nth: number) => string | null;

/** Always the first output shown, so every pair is a tie after the swap. */
const FIRST_SHOWN: Verdict = () => "first";

/** Counts its calls. A pair is judged in two orders, so its nth judging is calls 2n and 2n+1 on it. */
export async function fakeJudge(t: TestContext, verdict: Verdict = FIRST_SHOWN): Promise<{ url: string; calls: () => number; breakDown: (on: boolean) => void; answer: (v: Verdict) => void }> {
  let calls = 0;
  let broken = false;
  let says = verdict;
  const seen = new Map<string, number>();
  const reply = (body: string): string => {
    if (broken) return "I would rather not say.";
    if (!body.includes("comparing two outputs")) return JSON.stringify({ dimensions: { clarity: SCORE }, overall: SCORE });
    const [first, second] = [...body.matchAll(/notes by (\w+)/g)].map((m) => m[1]!) as [string, string];
    const pair = [first, second].sort().join(" ");
    const nth = Math.floor((seen.get(pair) ?? 0) / 2);
    const named = says(pair, nth);
    if (named === null) return "I would rather not say.";
    seen.set(pair, (seen.get(pair) ?? 0) + 1);
    const winner = axis(named === "tie" ? "tie" : named === "first" || named === first ? "A" : "B");
    return JSON.stringify({ dimensions: { clarity: winner }, overall: winner });
  };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      calls += 1;
      const content = reply(body);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "x", model: "judge-1", choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 100 } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, calls: () => calls, breakDown: (on) => { broken = on; }, answer: (v) => { says = v; } };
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

export async function judgedTask(t: TestContext, judgeUrl: string): Promise<{ ws: string; dir: string }> {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "eval-reuse-verdicts-"));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  const dir = path.join(ws, "tasks", "notes");
  const files: Record<string, string> = {
    "inputs/app.txt": "write the notes\n",
    "fixture/app/out/README.md": "already here, shown, and left alone\n",
    "agent.mjs": AGENT,
    // Like a check that lays held-out tests into the tree: what is kept is no longer what the agent left.
    "check.mjs": 'import fs from "node:fs";\nfs.writeFileSync("out/Zed.md", "graded\\n");\nfs.writeFileSync("out/held-out.md", "a test\\n");\nconsole.log(JSON.stringify({ evidence: "ok" }));\n',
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

export interface Ran { name: string; stdout: string; rows: EvaluationRow[]; gaps: string; judging: number; chosen: string | null }

export async function run(ws: string, dir: string, ...flags: string[]): Promise<Ran> {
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
