/**
 * `judge.pairing` beyond its own modules: what the selector, a real run, its
 * files, the report, the end-of-run summary, `combine` and `agenteval judge`
 * do with a pairing that is not every pair — and that all-pairs still behaves
 * exactly as before. tests/pairing.test.ts covers the schedules and the fit
 * themselves.
 *
 * Mutation testing found every test of the feature in that one file, and none
 * of the wiring protected: a selector ranking on the raw rate, a run dropping
 * its cut, a report computing the score from another source all passed. These
 * close that.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { BudgetGuard } from "../src/canon/budget.js";
import { bradleyTerryScores } from "../src/canon/bradley-terry.js";
import { judgeStandings } from "../src/canon/judge-standings.js";
import { pairsPerInput, scheduleFor, seedOrder, type Match, type MatchResult, type Pairing, type Tournament } from "../src/canon/pairing.js";
import type { CandidateRates } from "../src/canon/rates.js";
import type { TrialRow } from "../src/canon/rows.js";
import { recommend, recommendFromCanon } from "../src/canon/select.js";
import { runPairing } from "../src/core/pairing-run.js";
import type { RunEvent } from "../src/core/events.js";
import type { Winner } from "../src/types.js";

// ── fixtures ─────────────────────────────────────────────────────────────────

function row(candidate: string, pairwise: Array<{ vs: string; resolved: "win" | "loss" | "tie" }>, input = "case-1"): TrialRow {
  return {
    candidate,
    trial: 0,
    input,
    completion_state: "success",
    task_outcome: "undetermined",
    judge: { pairwise, absolute_overall: null, absolute_dimensions: null },
  } as unknown as TrialRow;
}

/** Both sides' rows for each duel. */
function duels(list: Array<[string, string, "win" | "loss" | "tie", string]>): TrialRow[] {
  const flip = { win: "loss", loss: "win", tie: "tie" } as const;
  return list.flatMap(([x, y, r, i]) => [row(x, [{ vs: y, resolved: r }], i), row(y, [{ vs: x, resolved: flip[r] }], i)]);
}

function rates(candidate: string): CandidateRates {
  const r = (n: number, d: number) => ({ value: d > 0 ? n / d : null, numerator: n, denominator: d });
  return {
    candidate,
    valid_attempts: 1,
    classified: 0,
    task_success_rate: r(0, 0),
    reliability: r(0, 1),
    evaluation_coverage: r(0, 1),
    required_check_pass_rate: r(0, 0),
    completion_states: { success: 1, refusal: 0, timeout: 0, malformed: 0, cancelled: 0, provider_error: 0 },
    outcomes: { success: 0, failure: 0, undetermined: 1 },
    check_states: { pass: 0, fail: 0, not_evaluated: 0, evaluator_error: 0 },
    generation_cost_per_success: null,
    p50_ms: 1000,
    p95_ms: 2000,
  };
}

/**
 * Raw win rate and Bradley-Terry disagree here: `lucky` and `tested` are both
 * 2–1, but `tested` beat the strong `champ` while `lucky` beat two who lost
 * everything.
 */
const SWISS = duels([
  ["lucky", "weak1", "win", "i1"],
  ["lucky", "weak2", "win", "i2"],
  ["lucky", "champ", "loss", "i3"],
  ["tested", "champ", "win", "i1"],
  ["tested", "champ", "loss", "i2"],
  ["tested", "weak1", "win", "i3"],
  ["champ", "weak2", "win", "i1"],
  ["champ", "weak1", "win", "i2"],
  ["weak1", "weak2", "win", "i3"],
]);

const BASE = {
  operatingMode: "judge-preference",
  controlCandidate: null,
  requiredChecks: [] as string[],
  mmd: null,
  directionality: { directional: true, reasons: [] },
  judge: judgeStandings(SWISS),
  trials: SWISS,
};

const key = (m: Match): string => [m.a, m.b].sort().join(" v ");

function scrambled(m: Match): Winner {
  let h = 0;
  for (const ch of `${m.a}|${m.b}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (["a", "b", "tie"] as const)[h % 3]!;
}

function play(pairing: Tournament, present: readonly string[], decide: (m: Match) => Winner = (m) => (present.indexOf(m.a) < present.indexOf(m.b) ? "a" : "b")): Match[][] {
  const s = scheduleFor(pairing, "in", present);
  const rounds: Match[][] = [];
  let previous: MatchResult[] = [];
  for (;;) {
    const matches = s.next(previous);
    if (matches.length === 0) return rounds;
    rounds.push(matches);
    previous = matches.map((m) => ({ ...m, winner: decide(m) }));
  }
}

// ── selection ────────────────────────────────────────────────────────────────

test("all-pairs judge-preference still ranks on the raw win rate, a tie counting as a loss", () => {
  // t is 2–2–0, r is 1–0–3: half-ties would put r ahead; the raw rule keeps t.
  const trials = duels([
    ["p", "q", "tie", "i0"], ["p", "r", "tie", "i0"], ["q", "r", "tie", "i0"], ["p", "s", "win", "i0"], ["q", "s", "win", "i0"],
    ["r", "s", "tie", "i0"], ["p", "t", "loss", "i0"], ["q", "t", "loss", "i0"], ["r", "t", "win", "i0"], ["s", "t", "win", "i0"],
  ]);
  const rec = recommend({ ...BASE, candidates: ["p", "q", "r", "s", "t"].map(rates), judge: judgeStandings(trials), trials });
  assert.equal(rec.chosen, "t");
});

test("a partial pairing ranks equal raw records on Bradley-Terry, before an absolute score that points the other way", () => {
  // The absolute tie-break favours lucky (5 against 1): only the fit, ranked first, picks tested.
  const scored = SWISS.map((t) => (t.candidate === "lucky" || t.candidate === "tested" ? { ...t, judge: { ...t.judge, absolute_overall: t.candidate === "lucky" ? 5 : 1 } } : t));
  for (const absoluteDiscriminates of [true, false]) {
    const rec = recommend({ ...BASE, absoluteDiscriminates, candidates: ["lucky", "tested"].map(rates), judge: judgeStandings(scored), trials: scored, pairing: { scheme: "swiss", rounds: 2 } });
    assert.equal(rec.chosen, "tested");
  }
  // And without a partial pairing the raw tie is broken by that absolute score.
  const raw = recommend({ ...BASE, candidates: ["lucky", "tested"].map(rates), judge: judgeStandings(scored), trials: scored });
  assert.equal(raw.chosen, "lucky");
});

test("every eligible candidate the judge never compared is named once, the pick and runner-up included", () => {
  const trials = [...duels([["x", "y", "win", "i1"]]), row("a", [], "i1"), row("b", [], "i1"), row("c", [], "i1")].map((t) =>
    ["a", "b", "c"].includes(t.candidate) ? { ...t, judge: { ...t.judge, pairwise: null, absolute_overall: t.candidate === "a" ? 5 : t.candidate === "b" ? 4 : 3 } } : t,
  );
  const rec = recommend({ ...BASE, candidates: ["a", "b", "c"].map(rates), judge: judgeStandings(trials), trials, pairing: { scheme: "swiss", rounds: 2 } });
  const reasons = rec.reasons.join(" | ");
  assert.match(reasons, /a, b, c are eligible but were never compared by the judge/);
  assert.equal((reasons.match(/\ba\b[^|]*never compared by the judge/g) ?? []).length, 1);
  assert.doesNotMatch(reasons, /a has no judge verdict/);
});

test("highest-assurance breaks a tie on the checks with Bradley-Terry under a partial pairing, and names it", () => {
  const passed = (c: string): CandidateRates => {
    const one = { value: 1, numerator: 1, denominator: 1 };
    return { ...rates(c), classified: 1, reliability: one, task_success_rate: one, required_check_pass_rate: one, outcomes: { success: 1, failure: 0, undetermined: 0 }, check_states: { pass: 1, fail: 0, not_evaluated: 0, evaluator_error: 0 } };
  };
  const rec = recommend({ ...BASE, operatingMode: "highest-assurance", requiredChecks: ["tsc"], candidates: ["lucky", "tested"].map(passed), pairing: { scheme: "swiss", rounds: 2 } });
  assert.equal(rec.chosen, "tested");
  assert.match(rec.reasons.join(" "), /judge's Bradley-Terry score \(tested/);
});

test("all-pairs never says two candidates were never compared directly", () => {
  const trials = duels([["a", "c", "win", "i1"], ["b", "c", "win", "i1"]]);
  const rec = recommend({ ...BASE, candidates: ["a", "b", "c"].map(rates), judge: judgeStandings(trials), trials });
  assert.doesNotMatch(rec.reasons.join(" "), /never compared directly|no chain of judge verdicts/);
});

test("candidates linked through the reference are not called unlinked", () => {
  const trials = duels([["a", "ref", "win", "i1"], ["b", "ref", "tie", "i1"]]);
  const rec = recommend({ ...BASE, candidates: ["a", "b", "ref"].map(rates), judge: judgeStandings(trials), trials, pairing: { scheme: "reference", reference: "ref" } });
  assert.equal(rec.chosen, "a");
  assert.doesNotMatch(rec.reasons.join(" "), /no chain of judge verdicts/);
});

test("recommendFromCanon reads the pairing from the manifest and the cut from the summary", () => {
  const manifest = { operating_mode: "judge-preference", control_candidate: null, minimum_meaningful_difference: null, evaluators: { required_checks: [] }, judge: { pairing: { scheme: "swiss", rounds: 2 } as Pairing } };
  const summary = { candidates: ["lucky", "tested", "champ", "weak1", "weak2"].map(rates), directionality: { directional: true, reasons: [] }, pairing_cut: [{ input: "i1", rounds_played: 1 }] };
  const reasons = recommendFromCanon(manifest, summary, SWISS).reasons.join(" ");
  assert.match(reasons, /Bradley-Terry score/);
  assert.match(reasons, /cut short on 1 input/);
});

// ── the fit and the standings ────────────────────────────────────────────────

test("a single tie is an even fit, and standings count each verdict once", () => {
  const s = bradleyTerryScores([{ a: "x", b: "y", winner: "tie" }]);
  assert.equal(s.get("x"), 0.5);
  assert.equal(s.get("y"), 0.5);
  const st = judgeStandings(duels([["x", "y", "win", "i1"]]));
  assert.equal(st.find((c) => c.candidate === "x")!.bt_score, bradleyTerryScores([{ a: "x", b: "y", winner: "a" }]).get("x"));
});

// ── schedules ────────────────────────────────────────────────────────────────

test("Swiss pair counts cap rounds at n − 1 and leave the odd one out", () => {
  assert.equal(pairsPerInput({ scheme: "swiss", rounds: 4 }, 3), 2);
  assert.equal(pairsPerInput({ scheme: "swiss", rounds: 2 }, 5), 4);
  assert.equal(play({ scheme: "swiss", rounds: 5 }, ["a", "b", "c"]).length, 2);
});

const swissRoundTwo = (results: Record<string, Winner | null>): string[] => {
  const s = scheduleFor({ scheme: "swiss", rounds: 2 }, "in", ["a", "b", "c", "d", "e"]);
  const r1 = s.next([]);
  return s.next(r1.map((m) => ({ ...m, winner: results[m.a + m.b] ?? null }))).map(key).sort();
};

test("Swiss scores a tie half and a bye one point, and later byes go to the lowest without one", () => {
  // Round one: a v c, b v d, e has the bye.
  assert.deepEqual(swissRoundTwo({ ac: "b", bd: "tie" }), ["b v c", "d v e"]);
  assert.deepEqual(swissRoundTwo({ ac: "tie", bd: "tie" }), ["a v e", "b v c"]);
});

test("Swiss round two pairs by points, not by seed", () => {
  const s = scheduleFor({ scheme: "swiss", rounds: 2 }, "in", ["a", "b", "c", "d", "e", "f"]);
  const r1 = s.next([]);
  assert.deepEqual(r1.map(key), ["a v d", "b v e", "c v f"]);
  const w: Record<string, Winner> = { ad: "b", be: "a", cf: "b" };
  assert.deepEqual(s.next(r1.map((m) => ({ ...m, winner: w[m.a + m.b]! }))).map(key).sort(), ["a v f", "b v d", "c v e"]);
});

test("a long Swiss tournament with forced rematches pairs as before (snapshot)", () => {
  const field = Array.from({ length: 7 }, (_, i) => `c${i}`);
  assert.deepEqual(play({ scheme: "swiss", rounds: 6 }, field, scrambled).at(-1)!.map(key).sort(), ["c0 v c1", "c4 v c6"]);
});

// ── the driver ───────────────────────────────────────────────────────────────

test("a run seeds a knockout by seedOrder on each input", async () => {
  const seen: Match[] = [];
  await runPairing<Winner>({ pairing: { scheme: "knockout" }, candidates: ["a", "b", "c", "d"], inputs: ["i1"], available: () => true, limit: 1, judge: async (m) => (seen.push(m), "a"), winnerOf: (w) => w });
  const s = seedOrder("i1", ["a", "b", "c", "d"]);
  assert.deepEqual(seen.slice(0, 2).map(key), [[s[0], s[3]].sort().join(" v "), [s[1], s[2]].sort().join(" v ")]);
});

test("a run's Swiss rounds are exactly the schedule's, driven round by round", async () => {
  const field = ["c0", "c1", "c2", "c3", "c4", "c5"];
  const seen: Match[] = [];
  await runPairing<Winner>({ pairing: { scheme: "swiss", rounds: 5 }, candidates: field, inputs: ["in"], available: () => true, limit: 1, judge: async (m) => (seen.push(m), scrambled(m)), winnerOf: (w) => w });
  assert.deepEqual(seen.map(key), play({ scheme: "swiss", rounds: 5 }, seedOrder("in", field), scrambled).flat().map(key));
});

test("a cut counts only rounds in which the judge gave a verdict", async () => {
  let calls = 0;
  const run = await runPairing<Winner | null>({
    pairing: { scheme: "swiss", rounds: 3 },
    candidates: ["a", "b", "c", "d"],
    inputs: ["i1", "i2"],
    available: () => true,
    limit: 1,
    judge: async (m) => (calls++, m.input === "i2" ? null : "a"),
    winnerOf: (w) => w,
    proceed: () => calls < 4,
  });
  assert.deepEqual(run.cut, [{ input: "i1", rounds_played: 1 }, { input: "i2", rounds_played: 0 }]);
});

test("a Swiss round-one bye never rests a candidate on the only input it has", async () => {
  const absent: Record<string, string[]> = { i0: ["D"], i1: ["D"], i2: ["D"], i3: ["C"] };
  const seen: Match[] = [];
  await runPairing<Winner>({ pairing: { scheme: "swiss", rounds: 1 }, candidates: ["A", "B", "C", "D"], inputs: ["i0", "i1", "i2", "i3"], available: (c, i) => !absent[i]!.includes(c), limit: 1, judge: async (m) => (seen.push(m), "a"), winnerOf: (w) => w });
  assert.ok(seen.some((m) => m.a === "D" || m.b === "D"), "D was rested on i3, the only input it has");
});

test("a reference with no output on an input leaves every pair there missing", async () => {
  const run = await runPairing<Winner>({ pairing: { scheme: "reference", reference: "ref" }, candidates: ["a", "ref"], inputs: ["i1"], available: (c) => c !== "ref", limit: 1, judge: async () => "a", winnerOf: (w) => w });
  assert.deepEqual(run.missing, [{ input: "i1", a: "a", b: "ref", reason: "no successful output from ref" }]);
});

test("marking the budget stopped does nothing while money is left", () => {
  const b = new BudgetGuard(1);
  b.markStopped();
  assert.equal(b.stoppedEarly, false);
});

// ── a real run, end to end ───────────────────────────────────────────────────

const SMOKE = path.resolve("tasks/smoke-local");
/** A command candidate that writes its own id into its answer, so the stub judge can tell them apart. */
const AGENT = `import fs from "node:fs";
const id = process.argv[process.argv.indexOf("--id") + 1];
fs.writeFileSync("utils.ts", "// CANDIDATE:" + id + "\\nexport const x = 1;\\n");
fs.writeFileSync(".eval-usage.json", JSON.stringify({ cost_usd: 0 }));
console.log("CANDIDATE:" + id);
`;
const CANDIDATES = ["c0", "c1", "c2", "c3", "c4"];

/** A task of five command candidates on two inputs, judged pairwise only; c0 is strongest, c4 weakest. */
async function workspace(pairing: unknown, extra: (spec: Record<string, any>) => void = () => {}): Promise<string> {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "pairing-ws-"));
  const task = path.join(ws, "tasks", "t");
  await fs.cp(SMOKE, task, { recursive: true, filter: (src) => !src.includes(`${path.sep}runs`) });
  await fs.writeFile(path.join(task, "agents", "id.mjs"), AGENT);
  const text = await fs.readFile(path.join(task, "inputs", "code-utils.txt"), "utf-8");
  await fs.writeFile(path.join(task, "inputs", "code-utils-2.txt"), `${text}\n(second)\n`);
  const specPath = path.join(task, "spec.yaml");
  const spec = YAML.parse(await fs.readFile(specPath, "utf-8"));
  spec.candidates = CANDIDATES.map((id) => ({ id, adapter: "agent-cli", cli: { argv: ["node", "agents/id.mjs", "--id", id], reports_usage: true } }));
  spec.workflow.control_candidate = "c0";
  Object.assign(spec.workflow.steps[0], {
    candidate_ids: CANDIDATES,
    test_set: { id: "t", inputs: ["code-utils", "code-utils-2"] },
    required_checks: [],
    operating_mode: "judge-preference",
    eligibility: { minimum_reliability: 0 },
  });
  delete spec.workflow.steps[0].success_criteria;
  spec.evaluators.judge.methods = ["pairwise-swap"];
  if (pairing !== undefined) spec.evaluators.judge.pairing = pairing;
  delete spec.budget_usd;
  spec.execution = { ...spec.execution, trials_per_case: 1, concurrency: 1 };
  extra(spec);
  await fs.writeFile(specPath, YAML.stringify(spec));
  return specPath;
}

/** Runs `body` with a judge (over fetch) that prefers the lower-numbered candidate, at $0.01 a call. */
async function withJudge<T>(body: (calls: { n: number }) => Promise<T>): Promise<T> {
  const realFetch = globalThis.fetch;
  const savedKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "or-key";
  const calls = { n: 0 };
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    calls.n += 1;
    const req = JSON.parse(String(init?.body ?? "{}")) as { messages: Array<{ content: unknown }> };
    const prompt = req.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    const [a, b] = [...prompt.matchAll(/CANDIDATE:c(\d)/g)].map((m) => Number(m[1]));
    const winner = a === undefined || b === undefined || a === b ? "tie" : a < b ? "A" : "B";
    const content = JSON.stringify({ dimensions: {}, overall: { winner, reason: "r" } });
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.01 } }), { status: 200 });
  }) as typeof fetch;
  try {
    return await body(calls);
  } finally {
    globalThis.fetch = realFetch;
    if (savedKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = savedKey;
  }
}

const read = async <T>(...parts: string[]): Promise<T> => JSON.parse(await fs.readFile(path.join(...parts), "utf-8")) as T;
const runsOf = (spec: string): Promise<string[]> => fs.readdir(path.join(path.dirname(spec), "runs")).then((d) => d.sort());

test("a knockout run records its scheme, ranks on the fit, and says so in every artifact", async () => {
  const spec = await workspace("knockout");
  const events: RunEvent[] = [];
  const { runSuite } = await import("../src/core/execute.js");
  const { formatEvent } = await import("../src/cli/print.js");
  await withJudge(async (calls) => {
    await runSuite(spec, true, { yes: true, onEvent: (e) => events.push(e) });
    assert.equal(calls.n, 2 * 4 * 2, "a knockout of five plays four matches an input, two calls each");
  });
  const [run] = await runsOf(spec);
  const dir = path.join(path.dirname(spec), "runs", run!);
  const manifest = await read<{ judge: { pairing?: Pairing } }>(dir, "manifest.json");
  assert.deepEqual(manifest.judge.pairing, { scheme: "knockout" });
  const rec = await read<{ chosen: string; reasons: string[]; tradeoffs: Array<{ candidate: string; judge?: { bt_score?: number | null } }> }>(dir, "recommendation.json");
  assert.equal(rec.chosen, "c0");
  assert.ok(rec.tradeoffs.every((t) => t.judge && typeof t.judge.bt_score === "number"), "the decision trace lacks the score it ranked on");
  assert.match(rec.reasons.join(" "), /Bradley-Terry score/);
  assert.match(await fs.readFile(path.join(dir, "GAPS.md"), "utf-8"), /pairwise pairing: \*\*knockout, seeded per input\*\*/);
  assert.match(await fs.readFile(path.join(dir, "report.html"), "utf-8"), /Judge score \(Bradley-Terry\)/);

  const { loadReportModel } = await import("../src/report-model.js");
  const model = (await loadReportModel(dir)) as unknown as { candidates: Array<{ id: string; winRate: number | null }>; judgePairing: string | null };
  assert.ok(model.judgePairing);
  // The page's judge column is the score the pick was ranked on, as recommendation.json recorded it.
  const ranked = new Map(rec.tradeoffs.map((t) => [t.candidate, t.judge!.bt_score! * 100]));
  for (const c of model.candidates) assert.ok(Math.abs(c.winRate! - ranked.get(c.id)!) < 1e-9, `${c.id}: page ${c.winRate} vs pick ${ranked.get(c.id)}`);

  const done = events.find((e) => e.type === "step.done")!;
  assert.match(formatEvent(done).join("\n"), /judge \(BT\)/);
});

test("an all-pairs run writes nothing new: no scheme, no fit, no pairing line", async () => {
  const spec = await workspace(undefined);
  const { runSuite } = await import("../src/core/execute.js");
  await withJudge(async (calls) => {
    await runSuite(spec, true, { yes: true });
    assert.equal(calls.n, 2 * 10 * 2);
  });
  const [run] = await runsOf(spec);
  const dir = path.join(path.dirname(spec), "runs", run!);
  const manifest = await read<{ judge: Record<string, unknown> }>(dir, "manifest.json");
  assert.equal("pairing" in manifest.judge, false);
  const rec = await read<{ tradeoffs: Array<{ judge?: Record<string, unknown> }>; reasons: string[] }>(dir, "recommendation.json");
  assert.ok(rec.tradeoffs.every((t) => !t.judge || !("bt_score" in t.judge)));
  assert.doesNotMatch(rec.reasons.join(" "), /Bradley-Terry/);
  const gaps = await fs.readFile(path.join(dir, "GAPS.md"), "utf-8");
  assert.doesNotMatch(gaps, /pairwise pairing|cut short/);
  assert.doesNotMatch(await fs.readFile(path.join(dir, "report.html"), "utf-8"), /Bradley-Terry/);
  const summary = await read<{ pairing_cut?: unknown; budget: { stopped_early: boolean } }>(dir, "summary.json");
  assert.equal(summary.pairing_cut, undefined);
  assert.equal(summary.budget.stopped_early, false);
});

test("a budget that ends a knockout mid-way records the cut and the stop", async () => {
  // A knockout of five gives three seeds a bye: round one is one match an
  // input, two calls each, $0.04 in all. The limit is spent exactly there.
  const spec = await workspace("knockout", (s) => (s.budget_usd = 0.04));
  const { runSuite } = await import("../src/core/execute.js");
  await withJudge(async () => {
    await runSuite(spec, false, { yes: true });
  });
  const [run] = await runsOf(spec);
  const dir = path.join(path.dirname(spec), "runs", run!);
  const summary = await read<{ pairing_cut?: Array<{ input: string; rounds_played: number }>; budget: { stopped_early: boolean } }>(dir, "summary.json");
  assert.deepEqual(summary.pairing_cut, [{ input: "code-utils", rounds_played: 1 }, { input: "code-utils-2", rounds_played: 1 }]);
  assert.equal(summary.budget.stopped_early, true);
  assert.match(await fs.readFile(path.join(dir, "GAPS.md"), "utf-8"), /cut short/);
  const rec = await read<{ reasons: string[] }>(dir, "recommendation.json");
  assert.match(rec.reasons.join(" "), /cut short on \d+ input/);
  // Combined on its own, the run keeps its cut, and the combined pick still says so.
  const { combineRuns } = await import("../src/core/combine.js");
  const combined = await combineRuns(spec, [run!]);
  assert.deepEqual((await read<{ pairing_cut?: unknown }>(combined.dir, "summary.json")).pairing_cut, summary.pairing_cut);
  assert.match((await read<{ reasons: string[] }>(combined.dir, "recommendation.json")).reasons.join(" "), /cut short on 2 input/);
});

test("combine is partial only while a partial run's verdicts survive", async () => {
  const { runSuite } = await import("../src/core/execute.js");
  const { combineRuns } = await import("../src/core/combine.js");
  const spec = await workspace("knockout");
  await withJudge(async () => {
    await runSuite(spec, false, { yes: true });
    await new Promise((r) => setTimeout(r, 20));
    // The same task again, all-pairs: every trial, and so every verdict, is superseded.
    const text = await fs.readFile(spec, "utf-8");
    await fs.writeFile(spec, text.replace(/\n\s*pairing: knockout\n/, "\n"));
    await runSuite(spec, false, { yes: true });
  });
  const [knock, all] = await runsOf(spec);
  const judgeOf = async (dir: string) => (await read<{ judge: Record<string, unknown> }>(dir, "manifest.json")).judge;
  const superseded = await combineRuns(spec, [knock!, all!]);
  assert.equal("pairing" in (await judgeOf(superseded.dir)), false, "a knockout whose verdicts were all replaced still marked the combined run partial");
  await new Promise((r) => setTimeout(r, 20));
  const kept = await combineRuns(spec, [all!, knock!]);
  assert.deepEqual((await judgeOf(kept.dir)).pairing, { scheme: "knockout" });
});

test("agenteval judge re-judges a run under the spec's pairing and records it", async () => {
  const { runSuite } = await import("../src/core/execute.js");
  const { judgeRun } = await import("../src/core/judge-run.js");
  const spec = await workspace(undefined);
  await withJudge(async (calls) => {
    await runSuite(spec, false, { yes: true });
    const text = await fs.readFile(spec, "utf-8");
    await fs.writeFile(spec, text.replace("    methods:\n      - pairwise-swap\n", "    methods:\n      - pairwise-swap\n    pairing: knockout\n"));
    const before = calls.n;
    const [run] = await runsOf(spec);
    const result = await judgeRun(spec, run!, {});
    assert.equal(result.steps[0]!.pairs, 2 * 4);
    assert.equal(calls.n - before, 2 * 4 * 2);
    const dir = path.join(path.dirname(spec), "runs", run!);
    assert.deepEqual((await read<{ judge: { pairing?: Pairing } }>(dir, "manifest.json")).judge.pairing, { scheme: "knockout" });
    assert.match(await fs.readFile(path.join(dir, "GAPS.md"), "utf-8"), /compared 8 pair\(s\) \(knockout, seeded per input\)/);
  });
});

test("a cancel during a tournament stops its rounds: a cut, not a round of skipped rows", async () => {
  const { judgeAll } = await import("../src/core/evaluate.js");
  const { loadSpec } = await import("../src/spec/load-spec.js");
  const spec = await workspace("knockout");
  const suite = { ...(await loadSpec(spec)), dimensions: [] };
  const records = suite.inputs.flatMap((input) => suite.candidates.map((c) => ({ candidate: c, inputSlug: input, trial: 0, text: `CANDIDATE:${c}`, promptTokens: 1, completionTokens: 1, costUsd: 0, ms: 1, status: "ok" as const })));
  const controller = new AbortController();
  await withJudge(async () => {
    // Round one is one match an input; cancel as the first is dispatched.
    const judged = await judgeAll(suite, "rubric", records, 1, () => undefined, new BudgetGuard(), (e) => {
      if (e.type === "judge") controller.abort();
    }, undefined, controller.signal);
    assert.equal(judged.judgements.length, 1);
    assert.deepEqual(judged.skipped.map((x) => x.reason), ["run cancelled before this pair was judged"], "only round one's other match is skipped");
    assert.equal(judged.cut.length, 2, "both inputs had rounds left");
  });
});
