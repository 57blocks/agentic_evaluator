/**
 * `plan` says what a run is likely to cost, from the task's earlier runs. The
 * figure has to be the arithmetic it claims to be, and what nothing on record
 * can price has to be named, never passed off as $0.
 */

import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { estimateCost, estimateLines, type CostHistory, type EstimatedCandidate, type EstimatedStep, type PastTrial } from "../src/canon/cost-estimate.js";
import { bufferIo } from "../src/cli/io.js";
import { main } from "../src/cli/index.js";
import { commandReportsSpend, estimateRun, loadCostHistory } from "../src/core/cost-history.js";
import { e2eVerdictFindings } from "../src/core/preflight.js";
import { resetCatalog } from "../src/pricing.js";
import { loadWorkflow } from "../src/spec/load-spec.js";
import type { Suite } from "../src/types.js";

const dirs: string[] = [];
const realFetch = globalThis.fetch;
after(() => Promise.all(dirs.map((d) => fs.rm(d, { recursive: true, force: true }))));
afterEach(() => {
  globalThis.fetch = realFetch;
  resetCatalog();
});

const near = (actual: number, expected: number, what = "cost"): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, expected ${expected}`);
const api = (id: string, price?: EstimatedCandidate["price"]): EstimatedCandidate => ({ id, model: `m/${id}`, reportsSpend: true, ...(price ? { price } : {}) });
const step = (candidates: EstimatedCandidate[], over: Partial<EstimatedStep> = {}): EstimatedStep => ({ step: "draft", candidates, inputs: ["i1", "i2"], trials: 2, judging: [], ...over });
const past = (id: string, input: string, usd: number | null, over: Partial<PastTrial> = {}): PastTrial => ({ step: "draft", candidate: id, model: `m/${id}`, input, usd, tokens: { prompt: 1000, completion: 500 }, ...over });
const history = (over: Partial<CostHistory>): CostHistory => ({ runs: 1, trials: [], armTrials: [], verdicts: [], deliveries: [], ...over });
const times = <T>(n: number, x: T): T[] => Array.from({ length: n }, () => x);

test("a candidate costs what it cost before, input by input, and its mean on an input it never saw", () => {
  const h = history({ trials: [...times(3, past("a", "i1", 0.1)), ...times(3, past("a", "i2", 0.3))] });
  near(estimateCost([step([api("a")])], null, h).usd, 2 * 0.1 + 2 * 0.3);
  near(estimateCost([step([api("a")], { inputs: ["i1", "new"] })], null, h).usd, 2 * 0.1 + 2 * 0.2);
  // The same id on another model, or on another step, is not its history.
  assert.deepEqual(estimateCost([step([{ ...api("a"), model: "m/other" }])], null, h).unknown, ["a on draft (it has not run on this step before)"]);
  assert.equal(estimateCost([step([api("a")], { step: "review" })], null, h).unknown.length, 1);
});

test("what cannot be priced is named and makes the figure a lower bound; a free candidate is $0", () => {
  const h = history({ trials: [...times(5, past("a", "i1", 0.1)), ...times(5, past("free", "i1", 0)), ...times(5, past("unseen", "i1", null))] });
  const e = estimateCost([step([api("a"), api("free"), api("unseen"), { ...api("silent"), reportsSpend: false }], { judging: [{ kind: "pairwise", judge: "m/judge", verdicts: 6 }] })], null, h);
  near(e.usd, 0.4);
  assert.deepEqual(e.unknown, [
    "unseen on draft (what its earlier trials spent was not observed)",
    "silent on draft (its command does not report what it spends)",
    "the judge m/judge on draft (6 pairwise verdicts; it has not judged this step before)",
  ]);
  const [head, ...rest] = estimateLines(e, { budgetUsd: 10, reuse: false });
  assert.match(head!, /^expected cost at least \$0\.40 \(likely \$0\.28 to \$0\.60, plus what is not included\)$/);
  assert.match(rest.join("\n"), /not included: unseen on draft/);
});

test("a model that never ran on the step borrows the others' tokens, and is called a rough guess", () => {
  const h = history({ trials: [...times(5, past("a", "i1", 0.1)), ...times(5, past("b", "i1", 0.1, { tokens: { prompt: 3000, completion: 1500 } }))] });
  const e = estimateCost([step([api("new", { input: 1, output: 10 })])], null, h);
  near(e.usd, (4 * (2000 * 1 + 1000 * 10)) / 1e6);
  assert.deepEqual([e.borrowed, e.thin, e.unknown], [["new on draft"], [], []]);
  assert.match(estimateLines(e, { budgetUsd: null, reuse: false }).join("\n"), /a rough guess for new on draft: never ran there/);
  assert.ok(e.high / e.usd > 5 && e.low / e.usd < 0.3, "and its range is wide");
});

test("few earlier trials widen the range and are said; the judge is priced per verdict on the same step and model", () => {
  const h = history({
    trials: times(2, past("a", "i1", 0.1)),
    verdicts: [...times(5, { step: "draft", kind: "pairwise" as const, judge: "m/judge", usd: 0.02 }), { step: "draft", kind: "pairwise", judge: "m/older-judge", usd: 9 }],
  });
  const e = estimateCost([step([api("a")], { judging: [{ kind: "pairwise", judge: "m/judge", verdicts: 10 }] })], null, h);
  near(e.usd, 0.4 + 0.2);
  near(e.high, 0.4 * 3 + 0.2 * 1.5);
  assert.deepEqual(e.thin, ["a on draft"]);
});

test("a chain adds the control, a second arm anywhere from not run to its dearest, and its judge", () => {
  const s = step([api("a"), api("b")], { trials: 1 });
  const h = history({
    trials: [...times(5, past("a", "i1", 0.1)), ...times(5, past("b", "i1", 0.5))],
    armTrials: times(5, past("a", "i1", 0.2)), // dearer in a chain than on its own
    deliveries: times(5, { judge: "m/judge", usd: 0.03 }),
  });
  const e = estimateCost([s], { steps: [s], control: "a", judged: { judge: "m/judge", cases: 2 } }, h);
  near(e.steps[0]!.usd, 2 * 0.1 + 2 * 0.5);
  near(e.e2e!.usd, 0.4 + (0.4 + 1) / 2 + 0.06, "control, the middle of the candidates, the judge");
  near(e.e2e!.low, 0.4 * 0.7, "the picks may be the control, and then no second arm runs");
  near(e.e2e!.high, (0.4 + 1 + 0.06) * 1.5);
});

test("the budget is weighed against the range, and not at all when results may be reused", () => {
  const e = estimateCost([step([api("a")])], null, history({ trials: times(5, past("a", "i1", 5)) })); // $20, $14 to $30
  const said = (budgetUsd: number | null, reuse = false): string => estimateLines(e, { budgetUsd, reuse }).join("\n");
  assert.match(said(13), /likely to stop at its \$13 budget/);
  assert.match(said(15), /may reach its \$15 budget/, "the low end still fits");
  assert.match(said(25), /may reach its \$25 budget/);
  assert.doesNotMatch(said(40), /budget/);
  const wide = { ...e, high: 500 };
  assert.doesNotMatch(estimateLines(wide, { budgetUsd: 40, reuse: false }).join("\n"), /budget/, "a chain's dearest possible arm is no reason to warn");
  assert.match(said(15, true), /^expected cost about \$20 \(likely \$14 to \$30\), if nothing is reused/);
  assert.doesNotMatch(said(15, true), /budget/);
});

test("a command says what it spends by declaring it, or in a trace that totals it", () => {
  assert.equal(commandReportsSpend({}), false);
  assert.equal(commandReportsSpend({ reports_usage: false }), false);
  assert.equal(commandReportsSpend({ reports_usage: "tokens" }), true);
  assert.equal(commandReportsSpend({ trace: "claude-code" }), true);
  assert.equal(commandReportsSpend({ trace: "atif" }), false);
});

test("history counts a copied trial once, keeps an unseen cost unseen, and survives a broken row", async () => {
  const root = await tempDir();
  const row = (over: object): string => JSON.stringify({ step: "draft", candidate: "a", model_ref: "m/a", input: "i1", trial_hash: "h1", ms: 10, completion_state: "success", cost: { generation: 0.1, retry: 0.02, source: "estimated" }, tokens: { prompt: 1, completion: 2 }, ...over });
  const write = async (run: string, lines: string[]): Promise<void> => {
    await fs.mkdir(path.join(root, run), { recursive: true });
    await fs.writeFile(path.join(root, run, "manifest.json"), JSON.stringify({ step: { id: "draft" }, candidates: { a: { model: "m/a" } }, judge: { model: "m/judge" } }));
    await fs.writeFile(path.join(root, run, "scores.jsonl"), lines.join("\n"));
  };
  await write("r1", [row({}), row({ trial_hash: "h2", cost: { generation: 0, source: "none" } }), row({ trial_hash: "h3", completion_state: "provider_error" }), '{"step":"dra']);
  await write("r2", [row({ reused_from: "runs/r1" }), row({ trial_hash: "h4", cost: { generation: "a lot", source: "estimated" } })]);
  await fs.mkdir(path.join(root, "not-a-run"));

  const h = await loadCostHistory(root);
  assert.deepEqual(h.trials.map((t) => (t.usd === null ? null : t.usd.toFixed(2))).sort(), ["0.12", null, null], "a figure that is not a number is not $0 either");
  assert.deepEqual((await loadCostHistory(path.join(root, "nowhere"))).trials, []);
});

test("an estimate that cannot be worked out is unknown, and stops neither plan nor a run", async () => {
  const { ws, say } = await chain("0.5");
  const broken = path.join(ws, "tasks", "t", "runs", "old-2026-01-01T00-00-00-000Z");
  await fs.mkdir(broken, { recursive: true });
  await fs.writeFile(path.join(broken, "manifest.json"), JSON.stringify({ step: { id: "draft" }, candidates: { cheap: { cli: {} }, dear: null } })); // `cli` without argv
  await fs.writeFile(path.join(broken, "scores.jsonl"), "null\n42\n[]\n");
  assert.match(await say("plan", "t"), /expected cost unknown: no earlier run/);
  assert.match(await say("run", "t", "--yes", "--plain"), /e2e validation/, "the run goes ahead");

  assert.equal(await estimateRun([{} as Suite]), null);
  assert.match(estimateLines(null, { budgetUsd: 5, reuse: false })[0]!, /earlier runs could not be read; it stops at its \$5 budget/);
});

async function tempDir(): Promise<string> {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), "cost-estimate-"));
  dirs.push(d);
  return d;
}

const AGENT = `import fs from "node:fs";
const cost = process.argv[2];
fs.writeFileSync("answer.txt", "good");
if (cost !== "silent") fs.writeFileSync(".eval-usage.json", JSON.stringify({ cost_usd: Number(cost) }));
`;

/** A two-step chain of local commands with fixed prices: \`cheap\` against the control. */
async function chain(control: string): Promise<{ ws: string; spec: string; say: (...args: string[]) => Promise<string> }> {
  const ws = await tempDir();
  const task = path.join(ws, "tasks", "t");
  for (const d of ["agents", "checks", "inputs"]) await fs.mkdir(path.join(task, d), { recursive: true });
  await fs.writeFile(path.join(task, "agents", "agent.mjs"), AGENT);
  await fs.writeFile(path.join(task, "checks", "good.mjs"), `import fs from "node:fs";\nprocess.exit(fs.existsSync("answer.txt") ? 0 : 1);\n`);
  await Promise.all(["i1", "i2", "i3"].map((i) => fs.writeFile(path.join(task, "inputs", `${i}.txt`), i)));
  const one = (id: string, extra = "") => `
    - id: ${id}
      version: "1"${extra}
      test_set: { id: v1, inputs: [i1, i2, i3] }
      candidate_ids: [cheap, dear]
      required_checks: [good]
      judged_dimensions: []
      success_criteria: { mandatory_checks: all }
      operating_mode: lowest-cost
      eligibility: { minimum_reliability: 0.5, minimum_required_check_pass_rate: 0.5 }
      maximum_completion_time_seconds: 30`;
  const candidate = (id: string, cost: string) => `
  - { id: ${id}, adapter: agent-cli, cli: { argv: [node, agents/agent.mjs, "${cost}"], reports_usage: ${cost !== "silent"} } }`;
  const spec = path.join(task, "spec.yaml");
  await fs.writeFile(spec, `protocol_version: "0.3"
run_name: priced
budget_usd: 100
workflow:
  control_candidate: dear
  steps:${one("draft")}${one("review", "\n      input_from: draft\n      handoff: workdir")}
candidates:${candidate("cheap", "0.05")}${candidate("dear", control)}
evaluators:
  required_checks:
    good: { kind: command, argv: [node, checks/good.mjs], version_files: [checks/good.mjs], timeout_seconds: 30 }
execution: { trials_per_case: 2, concurrency: 4, minimum_meaningful_difference: 0.01 }
x-harness: { producer: codegen }
`);
  const say = async (...args: string[]): Promise<string> => {
    const io = bufferIo();
    await main([...args, "--workspace", ws], io);
    return io.stdout;
  };
  return { ws, spec, say };
}

test("plan says unknown before the first run, then what the same run cost; run without --yes says the same, and no price list is asked for", async () => {
  globalThis.fetch = (() => assert.fail("a task of local commands needs no price list")) as never;
  const { spec, say } = await chain("0.5");
  assert.match(await say("plan", "t"), /expected cost unknown: no earlier run of this task to go by; it stops at its \$100 budget/);

  await say("run", "t", "--yes", "--plain");
  const planned = await say("plan", "t");
  assert.equal(await say("run", "t"), planned, "one estimate, whichever command prints it");
  assert.match(planned, /draft \$3\.30 · review \$3\.30 · end to end \$9\.30/);

  const e = (await estimateRun(await loadWorkflow(spec)))!;
  near(e.steps[0]!.usd, 6 * 0.05 + 6 * 0.5);
  // The control arm at $0.50 a step, and a second arm midway between the two candidates.
  near(e.e2e!.usd, 12 * 0.5 + 12 * 0.275);
  const { estimate } = JSON.parse(await say("plan", "t", "--json"));
  near(estimate.usd, e.usd);

  // Steps picked on the command line are priced alone, without the arms.
  assert.match(await say("run", "t", "--step", "draft"), /expected cost about \$3\.30/);
});

test("a control that reports no spend is left out by name, and check-task warns before the arms are paid for", async () => {
  const { spec, say } = await chain("silent");
  await say("run", "t", "--yes", "--plain");
  const planned = await say("plan", "t");
  assert.match(planned, /expected cost at least \$/);
  assert.match(planned, /not included: dear on draft \(its command does not report what it spends\)/);

  // As a person would ask, and exactly once.
  assert.equal((await say("check-task", "t")).split("the control dear does not report what it spends (draft, review)").length, 2);
  const suites = await loadWorkflow(spec);
  assert.deepEqual(e2eVerdictFindings(suites).map((f) => f.code), ["e2e.control-unpriced"]);
  const reports = (s: Suite): Suite => ({ ...s, candidateDefs: { ...s.candidateDefs, dear: { ...s.candidateDefs!.dear!, cli: { ...s.candidateDefs!.dear!.cli!, reports_usage: true } } } });
  assert.deepEqual(e2eVerdictFindings(suites.map(reports)), []);
  assert.deepEqual(e2eVerdictFindings(suites.map((s) => ({ ...s, operatingMode: "highest-assurance" as const }))), [], "nothing is decided on cost there");
});

test("the price list is asked only for a model with no trials of its own on the step, and doing without it is not an error", async () => {
  const asked: string[] = [];
  const suite = { step: "draft", suiteId: "s", inputs: ["i1"], trials: 1, candidates: ["old", "new"], candidateDefs: { old: { id: "old", model: "m/old" }, new: { id: "new", model: "m/new" } }, judge: "m/judge", judgeMethods: [], taskRoot: "/nowhere" } as unknown as Suite;
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url));
    throw new Error("offline");
  }) as never;
  const none = (await estimateRun([suite], { history: history({}) }))!;
  assert.deepEqual([asked.length, none.unknown.length], [0, 2], "with nobody to borrow from, a price is no use");

  const h = history({ trials: times(5, past("old", "i1", 0.1)) });
  const offline = (await estimateRun([suite], { history: h }))!;
  assert.equal(asked.length, 1);
  await estimateRun([suite, { ...suite, step: "review", inputFrom: "draft", controlCandidate: "old" } as Suite], { history: { ...h, trials: [...h.trials, ...h.trials.map((t) => ({ ...t, step: "review" }))] } });
  assert.equal(asked.length, 2, "one wait for a whole chain, its arms included");
  assert.deepEqual(offline.unknown, ["new on draft (it has not run on this step before)"]);

  const silent = { ...suite, candidates: ["mute"], candidateDefs: { mute: { id: "mute", adapter: "agent-cli", cli: { argv: ["node", "x.mjs"] } } } } as unknown as Suite;
  const mute = await estimateRun([silent], { history: history({ trials: times(3, past("mute", "i1", null, { model: "cli:node" })) }) });
  assert.deepEqual(estimateLines(mute, { budgetUsd: null, reuse: false }), ["expected cost unknown: its earlier runs do not say", "not included: mute on draft (its command does not report what it spends)"]);

  resetCatalog(new Map([["m/new", { input: 1, output: 10 }]]));
  near((await estimateRun([suite], { history: h }))!.usd, 0.1 + (1000 + 5000) / 1e6);
});
