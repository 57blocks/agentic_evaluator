/**
 * What a run says when the provider, or a stop, takes trials away: never that
 * the candidate did badly. A two-step chain of local commands, each leaving
 * the trace Claude Code leaves, one of which can be told to be refused.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli/index.js";
import { bufferIo } from "../src/cli/io.js";
import { EXIT } from "../src/cli/exit-codes.js";

interface Behaviour {
  /** Trials the provider refuses, as "who/step/input/chained" patterns. */
  refuse?: string[];
  /** Trials that hang after they said how they ended. */
  hang?: string[];
}

const AGENT = `import fs from "node:fs";
const who = process.argv[2];
const b = JSON.parse(fs.readFileSync(new URL("./behave.json", import.meta.url), "utf-8"));
const me = [who, process.env.EVAL_STEP, process.env.EVAL_INPUT, process.env.EVAL_CHAINED].join("/");
const hit = (list) => (list ?? []).some((p) => new RegExp("^" + p + "$").test(me));
const refused = hit(b.refuse);
const end = refused
  ? { type: "result", subtype: "success", is_error: true, terminal_reason: "api_error", api_error_status: 429, result: "You've hit your 5-hour limit", modelUsage: {} }
  : { type: "result", subtype: "success", is_error: false, terminal_reason: "completed", result: "done", modelUsage: {} };
fs.writeFileSync(".eval-trace.jsonl", [{ type: "system", subtype: "init", model: "claude-x" }, end].map((e) => JSON.stringify(e)).join("\\n"));
fs.writeFileSync(".eval-usage.json", JSON.stringify({ cost_usd: who === "cheap" ? 1 : 2 }));
fs.writeFileSync(process.env.EVAL_STEP + ".txt", refused ? "" : "good");
if (hit(b.hang)) setTimeout(() => {}, 60_000);
else process.exit(refused ? 1 : 0);
`;

const CHECK = `import fs from "node:fs";
const step = JSON.parse(fs.readFileSync("meta.json", "utf-8")).step;
process.exit(fs.readFileSync(step + ".txt", "utf-8") === "good" ? 0 : 1);
`;

const step = (id: string, inputs: string[], gate: number, seconds: number, extra = ""): string => `
    - id: ${id}
      version: "1"${extra}
      test_set: { id: t, inputs: [${inputs.join(", ")}] }
      candidate_ids: [cheap, dear]
      required_checks: [good]
      judged_dimensions: []
      success_criteria: { mandatory_checks: all }
      operating_mode: lowest-cost
      eligibility: { minimum_reliability: ${gate}, minimum_required_check_pass_rate: ${gate} }
      maximum_completion_time_seconds: ${seconds}`;

const dirs: string[] = [];
after(() => Promise.all(dirs.map((d) => fs.rm(d, { recursive: true, force: true }))));

async function workspace(o: { inputs: number; gate?: number; budget?: number; seconds?: number; chained?: boolean; behave?: Behaviour }) {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "lost-"));
  dirs.push(ws);
  const task = path.join(ws, "tasks", "t");
  const inputs = Array.from({ length: o.inputs }, (_, i) => `i${i + 1}`);
  const { gate = 0.9, seconds = 30 } = o;
  for (const d of ["agents", "checks", "inputs"]) await fs.mkdir(path.join(task, d), { recursive: true });
  await Promise.all(inputs.map((i) => fs.writeFile(path.join(task, "inputs", `${i}.txt`), i)));
  await fs.writeFile(path.join(task, "agents", "agent.mjs"), AGENT);
  await fs.writeFile(path.join(task, "checks", "good.mjs"), CHECK);
  const behave = (b: Behaviour) => fs.writeFile(path.join(task, "agents", "behave.json"), JSON.stringify(b));
  await behave(o.behave ?? {});
  const candidate = (id: string) => `
  - id: ${id}
    adapter: agent-cli
    cli: { argv: [node, agents/agent.mjs, ${id}], reports_usage: true, trace: claude-code }`;
  await fs.writeFile(path.join(task, "spec.yaml"), `protocol_version: "0.3"
run_name: lost-trials
budget_usd: ${o.budget ?? 1000}
workflow:
  control_candidate: dear
  steps:${step("draft", inputs, gate, seconds)}${o.chained === false ? "" : step("review", inputs, gate, seconds, "\n      input_from: draft\n      handoff: workdir")}
candidates:${candidate("cheap")}${candidate("dear")}
evaluators:
  required_checks:
    good: { kind: command, argv: [node, checks/good.mjs], version_files: [checks/good.mjs], timeout_seconds: 30 }
execution:
  trials_per_case: 1
  concurrency: 4
  minimum_meaningful_difference: 0.5
x-harness:
  producer: codegen
`);
  const run = async (...flags: string[]) => {
    const saved = process.env.EVAL_REUSE;
    const io = bufferIo();
    try {
      const code = await main(["run", "t", "--yes", "--workspace", ws, ...flags], io);
      const runs = (await fs.readdir(path.join(task, "runs"))).sort();
      const dir = path.join(task, "runs", runs.at(-1)!);
      const read = (f: string) => fs.readFile(path.join(dir, f), "utf-8");
      return { code, out: io.stdout, read };
    } finally {
      if (saved === undefined) delete process.env.EVAL_REUSE;
      else process.env.EVAL_REUSE = saved;
    }
  };
  return { run, behave };
}

const rowsOf = (jsonl: string) => jsonl.trim().split("\n").map((l) => JSON.parse(l));

test("a chain with every answer in adopts the cheaper combination, firm, and exits 0", async () => {
  const { run } = await workspace({ inputs: 6 });
  const r = await run();
  const v = JSON.parse(await r.read("e2e-validation.json"));
  assert.deepEqual([v.verdict, v.firmness, v.lost, r.code], ["adopt-combination", "firm", undefined, EXIT.ok]);
});

test("one refused step in the combination's chains leaves the verdict open, not lost by the combination", async () => {
  const { run } = await workspace({ inputs: 6, behave: { refuse: ["cheap/review/i6/1"] } });
  const r = await run();
  const v = JSON.parse(await r.read("e2e-validation.json"));
  assert.equal(v.verdict, "not-validated");
  assert.equal(v.firmness, "needs-review");
  assert.deepEqual(v.lost.proposed, { cases: 6, lost: 1, no_answer: 1, not_started: 0 });
  assert.match(v.reasons[0], /the combination has no result on 1 of 6 case\(s\) \(1 got no answer from the provider\), and whether the combination would pass/);
  assert.equal(r.code, EXIT.partial);
  assert.match(await r.read("GAPS.md"), /end-to-end cases without a result.*1 of 6/);
  assert.match(r.out, /1 cut short by the provider/);
  const arm = JSON.parse(await r.read("e2e-proposed/e2e-proposed.json"));
  const refused = arm.cases.find((c: { input: string }) => c.input === "i6").steps[1];
  assert.equal(refused.completion_state, "provider_error");
  assert.deepEqual(refused.checks, [], "what a refused agent left is not graded");
  assert.match(refused.outcome_reasons[0], /HTTP 429: You've hit your 5-hour limit/);
});

test("where the lost case cannot change the gates, the rest is compared, and never called firm", async () => {
  const { run } = await workspace({ inputs: 6, gate: 0.5, behave: { refuse: ["cheap/review/i6/1"] } });
  const r = await run();
  const v = JSON.parse(await r.read("e2e-validation.json"));
  assert.deepEqual([v.verdict, v.firmness], ["adopt-combination", "directional"]);
  assert.equal(v.deltas.paired.compared, 5);
  assert.deepEqual([v.deltas.proposed, v.deltas.control], [2, 4], "cost per success over the cases both arms settled");
  assert.match(v.reasons.at(-1), /those cases are left out of the comparison/);
  assert.equal(r.code, EXIT.partial);
});

test("a spending limit reached in the arms is announced, exits 3 and decides nothing", async () => {
  // Steps: 12 trials at $1 and 12 at $2. The control's chains: $24. That leaves $5 for the combination's $12.
  const { run } = await workspace({ inputs: 6, budget: 65 });
  const r = await run();
  const v = JSON.parse(await r.read("e2e-validation.json"));
  assert.equal(v.verdict, "not-validated");
  assert.equal(v.lost.control.lost, 0);
  assert.equal(v.lost.proposed.not_started, v.lost.proposed.lost);
  assert.ok(v.lost.proposed.lost > 0);
  assert.equal(r.code, EXIT.partial);
  assert.match(r.out, /budget limit \$65\.00 reached/);
  assert.match(await r.read("GAPS.md"), /budget limit reached/);
  const record = JSON.parse(await r.read("workflow.json"));
  assert.ok(record.e2e_proposed.breaks.some((b: { what: string }) => /the spending limit was reached/.test(b.what)));
});

test("a chain step that fails still counts toward the spending limit", async () => {
  // Steps spend $12. The control's first chain: $2, then $2 on a step that times out, which reaches the limit.
  const { run } = await workspace({ inputs: 2, budget: 15, seconds: 2, behave: { hang: ["dear/review/.*/1"] } });
  const r = await run();
  const arm = JSON.parse(await r.read("e2e-control.json"));
  assert.deepEqual(arm.cases.map((c: { steps: { completion_state: string }[] }) => c.steps.map((s) => s.completion_state)), [["success", "timeout"], ["cancelled"]]);
  assert.equal(r.code, EXIT.partial);
});

test("a refused agent's trial is not graded, does not count against it, and is generated again by --reuse", async () => {
  const { run, behave } = await workspace({ inputs: 3, chained: false, behave: { refuse: ["cheap/draft/i[12]/0"] } });
  const first = await run();
  const rows = rowsOf(await first.read("scores.jsonl")).filter((r) => r.candidate === "cheap");
  assert.deepEqual(rows.map((r) => [r.input, r.completion_state, r.task_outcome]).sort(), [
    ["i1", "provider_error", "undetermined"],
    ["i2", "provider_error", "undetermined"],
    ["i3", "success", "success"],
  ]);
  const cheap = JSON.parse(await first.read("summary.json")).candidates.find((c: { candidate: string }) => c.candidate === "cheap");
  assert.deepEqual(cheap.reliability, { value: 1, numerator: 1, denominator: 1 });
  assert.equal(first.code, EXIT.partial, "two of its three inputs have no answer");
  assert.match(first.out, /no answer from the provider for cheap on 2 of 3 input\(s\)/);
  assert.match(first.out, /provider_error cheap · i1 · t0: the agent's provider refused or failed it \(HTTP 429/);

  await behave({});
  const second = await run("--reuse");
  const again = rowsOf(await second.read("scores.jsonl"));
  assert.equal(again.filter((r) => r.reused_from).length, 4);
  assert.ok(again.every((r) => r.task_outcome === "success"));
  assert.equal(second.code, EXIT.ok);
});

test("an agent refused and then hanging until its time limit is the provider's failure, not a timeout", async () => {
  const { run } = await workspace({ inputs: 1, chained: false, seconds: 2, behave: { refuse: ["cheap/.*"], hang: ["cheap/.*", "dear/.*"] } });
  const rows = rowsOf(await (await run()).read("scores.jsonl"));
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.candidate, r.completion_state])), { cheap: "provider_error", dear: "timeout" });
});
