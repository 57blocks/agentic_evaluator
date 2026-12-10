/**
 * Judging every pair is O(n²): twelve candidates on seven inputs was 462 pairs
 * and about 920 judge calls, most of a run's cost. `judge.pairing` lets a step
 * compare fewer pairs — each against a reference, a Swiss tournament, or a
 * knockout — and ranks the judge's standing with a Bradley-Terry fit, since
 * the candidates no longer meet the same opponents.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { bradleyTerryScores, type Verdict } from "../src/canon/bradley-terry.js";
import { judgeStandings } from "../src/canon/judge-standings.js";
import { bracketOrder, pairsPerInput, scheduleFor, staticPairs, type Match, type MatchResult, type Pairing, type Tournament } from "../src/canon/pairing.js";
import type { CandidateRates } from "../src/canon/rates.js";
import type { TrialRow } from "../src/canon/rows.js";
import { recommend } from "../src/canon/select.js";
import { buildGaps } from "../src/canon/write.js";
import { runPairing } from "../src/core/pairing-run.js";
import { planStep } from "../src/core/plan.js";
import { compileSpec, parseSpec } from "../src/spec/load-spec.js";
import type { Winner } from "../src/types.js";

const FIELD = Array.from({ length: 12 }, (_, i) => `m${String(i + 1).padStart(2, "0")}`);

/** Drive one input's schedule to the end; the earlier-listed candidate always wins. */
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

const key = (m: Match): string => [m.a, m.b].sort().join(" v ");

// ── how many pairs ───────────────────────────────────────────────────────────

test("twelve candidates: every pair is 66 a input, a reference or a knockout 11, four Swiss rounds 24", () => {
  assert.equal(pairsPerInput(undefined, 12), 66);
  assert.equal(pairsPerInput({ scheme: "all-pairs" }, 12), 66);
  assert.equal(pairsPerInput({ scheme: "reference", reference: "m01" }, 12), 11);
  assert.equal(pairsPerInput({ scheme: "knockout" }, 12), 11);
  assert.equal(pairsPerInput({ scheme: "swiss", rounds: 4 }, 12), 24);
  assert.equal(pairsPerInput({ scheme: "swiss", rounds: 4 }, 1), 0);
});

test("a reference scheme compares each other candidate with the reference once", () => {
  assert.deepEqual(staticPairs({ scheme: "reference", reference: "b" }, ["a", "b", "c"]), [
    ["a", "b"],
    ["c", "b"],
  ]);
  assert.deepEqual(staticPairs({ scheme: "reference", reference: "z" }, ["a", "b"]), []);
});

// ── Swiss ────────────────────────────────────────────────────────────────────

test("a Swiss tournament plays its rounds with no rematch, and the plan's count is what it plays", () => {
  const rounds = play({ scheme: "swiss", rounds: 4 }, FIELD);
  assert.equal(rounds.length, 4);
  for (const r of rounds) {
    assert.equal(r.length, 6);
    assert.equal(new Set(r.flatMap((m) => [m.a, m.b])).size, 12, "someone played twice in one round");
  }
  const all = rounds.flat().map(key);
  assert.equal(new Set(all).size, all.length, "a pair met twice");
  assert.equal(all.length, pairsPerInput({ scheme: "swiss", rounds: 4 }, 12));
  // Round one: top half against bottom half; round two pairs the winners.
  assert.deepEqual(rounds[0]![0], { input: "in", a: "m01", b: "m07" });
  assert.deepEqual(rounds[1]![0], { input: "in", a: "m01", b: "m02" });
});

test("an odd Swiss field gives each bye to someone who has not had one, and a bye is never a match", () => {
  const five = ["a", "b", "c", "d", "e"];
  const rounds = play({ scheme: "swiss", rounds: 4 }, five);
  assert.equal(rounds.length, 4);
  const sitting = rounds.map((r) => five.filter((c) => !r.some((m) => m.a === c || m.b === c)));
  for (const s of sitting) assert.equal(s.length, 1);
  assert.equal(new Set(sitting.flat()).size, 4, "a candidate had two byes");
});

// ── knockout ─────────────────────────────────────────────────────────────────

test("a bracket keeps the top two seeds apart until the final", () => {
  assert.deepEqual(bracketOrder(4), [1, 4, 2, 3]);
  assert.deepEqual(bracketOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
});

test("a knockout of twelve plays eleven matches, the top seeds taking the byes", () => {
  const rounds = play({ scheme: "knockout" }, FIELD);
  assert.equal(rounds.flat().length, 11);
  assert.deepEqual(rounds.map((r) => r.length), [4, 4, 2, 1]);
  const first = new Set(rounds[0]!.flatMap((m) => [m.a, m.b]));
  for (const seed of ["m01", "m02", "m03", "m04"]) assert.equal(first.has(seed), false, `${seed} should have a bye`);
  assert.deepEqual(rounds[3]![0], { input: "in", a: "m01", b: "m02" });
});

test("a tied knockout match sends the higher seed through", () => {
  const rounds = play({ scheme: "knockout" }, ["a", "b", "c", "d"], () => "tie");
  assert.deepEqual(rounds.map((r) => r.map(key)), [["a v d", "b v c"], ["a v b"]]);
});

test("the lower seed goes through when the judge prefers it", () => {
  const rounds = play({ scheme: "knockout" }, ["a", "b", "c", "d"], (m) => (m.a === "a" ? "b" : "a"));
  assert.deepEqual(rounds.map((r) => r.map(key)), [["a v d", "b v c"], ["b v d"]]);
});

// ── Bradley-Terry ────────────────────────────────────────────────────────────

test("Bradley-Terry ranks a star around the reference by who beat it", () => {
  const verdicts: Verdict[] = [
    { a: "strong", b: "ref", winner: "a" },
    { a: "strong", b: "ref", winner: "a" },
    { a: "even", b: "ref", winner: "a" },
    { a: "even", b: "ref", winner: "b" },
    { a: "weak", b: "ref", winner: "b" },
    { a: "weak", b: "ref", winner: "b" },
  ];
  const s = bradleyTerryScores(verdicts);
  assert.ok(s.get("strong")! > s.get("even")!);
  assert.ok(s.get("even")! > s.get("weak")!);
  for (const v of s.values()) assert.ok(Number.isFinite(v) && v > 0 && v < 1);
});

test("Bradley-Terry credits a strong opponent: a win over the leader beats a win over the last", () => {
  // x and y are both 1–0; x's win was over the otherwise unbeaten top, y's over the winless bottom.
  const verdicts: Verdict[] = [
    { a: "top", b: "p", winner: "a" },
    { a: "top", b: "q", winner: "a" },
    { a: "x", b: "top", winner: "a" },
    { a: "y", b: "bottom", winner: "a" },
    { a: "p", b: "bottom", winner: "a" },
    { a: "q", b: "bottom", winner: "a" },
  ];
  const s = bradleyTerryScores(verdicts);
  assert.ok(s.get("x")! > s.get("y")!, "a win over the leader counted no more than one over the last");
});

test("judge standings carry the Bradley-Terry score beside the raw win rate", () => {
  const trials = [
    row("a", [{ vs: "ref", resolved: "win" }]),
    row("b", [{ vs: "ref", resolved: "loss" }]),
    row("ref", [{ vs: "a", resolved: "loss" }, { vs: "b", resolved: "win" }]),
  ];
  const [a, b, ref] = judgeStandings(trials);
  assert.ok(a!.bt_score! > ref!.bt_score! && ref!.bt_score! > b!.bt_score!);
  assert.equal(ref!.win_rate, 0.5);
});

// ── selection ────────────────────────────────────────────────────────────────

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
 * A Swiss-like record where the raw win rate misleads: `lucky` beat two
 * candidates that lost everything; `tested` beat the unbeaten-elsewhere
 * `champ` and lost only to it. Both are 2–1 raw.
 */
const SWISS_TRIALS: TrialRow[] = (() => {
  const duels: Array<[string, string, "win" | "loss", string]> = [
    ["lucky", "weak1", "win", "i1"],
    ["lucky", "weak2", "win", "i2"],
    ["lucky", "champ", "loss", "i3"],
    ["tested", "champ", "win", "i1"],
    ["tested", "champ", "loss", "i2"],
    ["tested", "weak1", "win", "i3"],
    ["champ", "weak2", "win", "i1"],
    ["champ", "weak1", "win", "i2"],
    ["weak1", "weak2", "win", "i3"],
  ];
  const flip = { win: "loss", loss: "win" } as const;
  const rows: TrialRow[] = [];
  for (const [x, y, r, input] of duels) {
    rows.push(row(x, [{ vs: y, resolved: r }], input));
    rows.push(row(y, [{ vs: x, resolved: flip[r] }], input));
  }
  return rows;
})();

const BASE = {
  operatingMode: "judge-preference",
  controlCandidate: null,
  requiredChecks: [] as string[],
  mmd: null,
  directionality: { directional: true, reasons: [] },
  candidates: ["lucky", "tested", "champ", "weak1", "weak2"].map(rates),
  judge: judgeStandings(SWISS_TRIALS),
  trials: SWISS_TRIALS,
};

test("under a partial pairing judge-preference ranks on Bradley-Terry, and says so", () => {
  const rec = recommend({ ...BASE, pairing: { scheme: "swiss", rounds: 2 } });
  assert.equal(rec.chosen, "champ");
  assert.match(rec.reasons.join(" "), /Bradley-Terry score \d+% .*Swiss tournament, 2 round/);
  const tested = rec.tradeoffs.find((t) => t.candidate === "tested")!.judge!;
  const lucky = rec.tradeoffs.find((t) => t.candidate === "lucky")!.judge!;
  assert.equal(tested.win_rate, lucky.win_rate, "the two have the same raw record");
  assert.ok(tested.bt_score! > lucky.bt_score!, "beating the champion counted no more than beating the weakest");
});

test("all-pairs (or no pairing) ranks exactly as before and records no Bradley-Terry score", () => {
  const rec = recommend({ ...BASE });
  assert.match(rec.reasons.join(" "), /highest judge preference: \d+–\d+–\d+ over/);
  assert.equal(rec.tradeoffs.some((t) => t.judge && "bt_score" in t.judge), false);
  assert.deepEqual(recommend({ ...BASE, pairing: { scheme: "all-pairs" } }).chosen, rec.chosen);
});

test("a pick and runner-up that never met are called out: the order between them is the fit's", () => {
  const trials = [
    row("a", [{ vs: "ref", resolved: "win" }]),
    row("b", [{ vs: "ref", resolved: "tie" }]),
    row("ref", [{ vs: "a", resolved: "loss" }, { vs: "b", resolved: "tie" }]),
  ];
  const rec = recommend({ ...BASE, candidates: ["a", "b", "ref"].map(rates), judge: judgeStandings(trials), trials, pairing: { scheme: "reference", reference: "ref" } });
  assert.equal(rec.chosen, "a");
  assert.match(rec.reasons.join(" "), /a and b were never compared directly \(each candidate against the reference ref\)/);
});

test("GAPS.md names a partial pairing and what it means for the ranking", () => {
  const gaps = buildGaps([], [], undefined, undefined, ["pairwise-swap"], [], undefined, [], undefined, undefined, { scheme: "knockout" });
  assert.match(gaps, /pairwise pairing: \*\*knockout, seeded per input\*\*/);
  assert.match(gaps, /higher seed/);
  assert.doesNotMatch(buildGaps([], [], undefined, undefined, ["pairwise-swap"]), /pairwise pairing/);
});

// ── the driver ───────────────────────────────────────────────────────────────

test("the driver plays a tournament round by round, each round seeing the last one's verdicts", async () => {
  const seen: Match[] = [];
  const run = await runPairing<Winner>({
    pairing: { scheme: "knockout" },
    candidates: ["a", "b", "c", "d", "e"],
    inputs: ["i1", "i2"],
    // e produced nothing on i2: it sits that knockout out.
    available: (c, input) => !(c === "e" && input === "i2"),
    limit: 3,
    judge: async (m) => {
      seen.push(m);
      return m.a < m.b ? "b" : "a"; // the later letter wins
    },
    winnerOf: (w) => w,
  });
  assert.deepEqual(run.missing, []);
  assert.equal(seen.filter((m) => m.input === "i1").length, 4);
  assert.equal(seen.filter((m) => m.input === "i2").length, 3);
  assert.equal(seen.some((m) => m.input === "i2" && (m.a === "e" || m.b === "e")), false);
  const final = seen.filter((m) => m.input === "i1").at(-1)!;
  assert.ok(final.a === "e" || final.b === "e", "the strongest did not reach the final");
});

test("a reference run records a pair whose side produced nothing as missing, as all-pairs always has", async () => {
  const run = await runPairing<Winner>({
    pairing: { scheme: "reference", reference: "ref" },
    candidates: ["a", "ref", "b"],
    inputs: ["i1"],
    available: (c) => c !== "b",
    limit: 2,
    judge: async () => "tie",
    winnerOf: (w) => w,
  });
  assert.deepEqual(run.judged.map((j) => key(j.match)), ["a v ref"]);
  assert.deepEqual(run.missing, [{ input: "i1", a: "b", b: "ref", reason: "no successful output from b" }]);
});

test("once nothing more may be judged, a tournament schedules no further round", async () => {
  let calls = 0;
  await runPairing<Winner>({
    pairing: { scheme: "swiss", rounds: 3 },
    candidates: ["a", "b", "c", "d"],
    inputs: ["i1"],
    available: () => true,
    limit: 2,
    judge: async () => {
      calls += 1;
      return "a";
    },
    winnerOf: (w) => w,
    proceed: () => calls < 2,
  });
  assert.equal(calls, 2, "a round was scheduled after the budget ran out");
});

// ── the spec ─────────────────────────────────────────────────────────────────

const CODEGEN = "tasks/codegen-w38/spec.yaml";
const TASK_ROOT = path.dirname(path.resolve(CODEGEN));
const compile = (text: string) => compileSpec(parseSpec(text, "x.yaml"), "x.yaml", "sha", TASK_ROOT);

async function withPairing(pairing: string, edit: (t: string) => string = (t) => t): Promise<string> {
  const text = edit(await fs.readFile(CODEGEN, "utf-8"));
  const anchor = "    methods: [pairwise-swap, absolute-1-5]\n";
  assert.ok(text.includes(anchor));
  return text.replace(anchor, `${anchor}    pairing: ${pairing}\n`);
}

test("a reference pairing defaults to the control candidate", async () => {
  const suite = compile(await withPairing("reference"));
  assert.deepEqual(suite.judgePairing, { scheme: "reference", reference: "sonnet-5" });
  assert.equal(planStep(suite).pairs, 3 * 2);
  assert.equal(planStep(suite).judgeCalls, 3 * 2 * 2);
});

test("a named reference must be one of the step's candidates; without one, a control is needed", async () => {
  assert.deepEqual(compile(await withPairing("{ scheme: reference, reference: kimi-k3 }")).judgePairing, { scheme: "reference", reference: "kimi-k3" });
  await assert.rejects(async () => compile(await withPairing("{ scheme: reference, reference: nobody }")), /reference "nobody" is not in step "codegen" candidate_ids/);
  await assert.rejects(async () => compile(await withPairing("reference", (t) => t.replace("  control_candidate: sonnet-5\n", ""))), /needs a reference candidate, or a workflow\.control_candidate/);
});

test("Swiss rounds default to log2 of the field and may not exceed n − 1", async () => {
  assert.deepEqual(compile(await withPairing("swiss")).judgePairing, { scheme: "swiss", rounds: 2 });
  assert.deepEqual(compile(await withPairing("{ scheme: swiss, rounds: 1 }")).judgePairing, { scheme: "swiss", rounds: 1 });
  // Inherited from evaluators.judge: capped for a smaller step. Declared by the step: refused.
  assert.deepEqual(compile(await withPairing("{ scheme: swiss, rounds: 3 }")).judgePairing, { scheme: "swiss", rounds: 2 });
  const own = await withPairing("swiss", (t) => t.replace("      required_checks: [tsc-noemit]\n", "      required_checks: [tsc-noemit]\n      judge:\n        pairing: { scheme: swiss, rounds: 3 }\n"));
  await assert.rejects(async () => compile(own), /step "codegen" judge\.pairing: 3 Swiss rounds for 3 candidates; at most 2/);
});

test("a key that belongs to another scheme is refused, and all-pairs compiles to nothing", async () => {
  await assert.rejects(async () => compile(await withPairing("{ scheme: knockout, rounds: 2 }")), /rounds belongs to scheme swiss, not knockout/);
  const suite = compile(await withPairing("all-pairs"));
  assert.equal(suite.judgePairing, undefined);
  assert.equal(planStep(suite).pairs, 3 * 3);
});

test("a step's own pairing wins over the judge's", async () => {
  const text = await withPairing("knockout", (t) => t.replace("      required_checks: [tsc-noemit]\n", "      required_checks: [tsc-noemit]\n      judge:\n        pairing: { scheme: swiss, rounds: 1 }\n"));
  assert.deepEqual(compile(text).judgePairing, { scheme: "swiss", rounds: 1 });
});

// ── a run's judging ──────────────────────────────────────────────────────────

/** A judge (over fetch) that prefers whichever output kimi-k3 wrote, and ties otherwise. */
async function withFakeJudge<T>(body: (calls: { n: number }) => Promise<T>): Promise<T> {
  const realFetch = globalThis.fetch;
  const savedKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "or-key";
  const calls = { n: 0 };
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    calls.n += 1;
    const req = JSON.parse(String(init?.body ?? "{}")) as { messages: Array<{ content: string }> };
    const prompt = req.messages.map((m) => m.content).join("\n");
    const first = /## Output A\n(\S+)/.exec(prompt)?.[1];
    const second = /## Output B\n(\S+)/.exec(prompt)?.[1];
    const winner = first === "kimi-k3" ? "A" : second === "kimi-k3" ? "B" : "tie";
    const content = JSON.stringify({ dimensions: {}, overall: { winner, reason: "r" } });
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.001 } }), { status: 200 });
  }) as typeof fetch;
  try {
    return await body(calls);
  } finally {
    globalThis.fetch = realFetch;
    if (savedKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = savedKey;
  }
}

async function judgeWith(pairing: string) {
  const { judgeAll } = await import("../src/core/evaluate.js");
  const { BudgetGuard } = await import("../src/canon/budget.js");
  const suite = { ...compile(await withPairing(pairing)), dimensions: [] };
  const records = suite.inputs.flatMap((input) =>
    suite.candidates.map((c) => ({ candidate: c, inputSlug: input, trial: 0, text: `${c} on ${input}`, promptTokens: 1, completionTokens: 1, costUsd: 0, ms: 1, status: "ok" as const })),
  );
  return judgeAll(suite, "rubric", records, 2, () => undefined, new BudgetGuard(), () => undefined);
}

test("a run's judging with a reference compares only against it: 2 pairs, 4 calls an input instead of 3 and 6", async () => {
  await withFakeJudge(async (calls) => {
    const judged = await judgeWith("reference");
    assert.equal(judged.judgements.length, 3 * 2);
    assert.equal(calls.n, 3 * 2 * 2);
    assert.ok(judged.judgements.every((j) => j.b === "sonnet-5"));
    assert.deepEqual(judged.skipped, []);
  });
});

test("a run's knockout sends the judge's favourite through every match to the title", async () => {
  await withFakeJudge(async () => {
    const judged = await judgeWith("knockout");
    assert.equal(judged.judgements.length, 3 * 2);
    for (const input of ["code-utils", "code-component", "code-schema"]) {
      const mine = judged.judgements.filter((j) => j.inputSlug === input);
      assert.equal(mine.length, 2);
      const final = mine.at(-1)!;
      assert.ok(final.a === "kimi-k3" || final.b === "kimi-k3", `kimi-k3 did not reach the final on ${input}`);
      for (const j of mine.filter((x) => x.a === "kimi-k3" || x.b === "kimi-k3")) assert.equal(j.overall.resolved, j.a === "kimi-k3" ? "a" : "b");
    }
  });
});

// ── review fixes ─────────────────────────────────────────────────────────────

test("a step that runs no pairwise judging ignores an inherited reference it lacks, but not a mistake in the declaration", async () => {
  const absoluteOnly = (pairing: string, edit: (t: string) => string = (t) => t) =>
    edit((fsSync.readFileSync(CODEGEN, "utf-8") as string).replace("    methods: [pairwise-swap, absolute-1-5]\n", `    methods: [absolute-1-5]\n    pairing: ${pairing}\n`));
  const lacks = absoluteOnly("{ scheme: reference, reference: kimi-k3 }", (t) => t.replace("candidate_ids: [sonnet-5, deepseek-v4-pro, kimi-k3]", "candidate_ids: [sonnet-5, deepseek-v4-pro]"));
  const suite = compile(lacks);
  assert.equal(suite.judgePairing, undefined);
  assert.equal(planStep(suite).pairs, 0);
  assert.throws(() => compile(absoluteOnly("{ scheme: reference, reference: nobody }")), /reference "nobody" is not in step "codegen"/);
  assert.throws(() => compile(absoluteOnly("{ scheme: knockout, rounds: 2 }")), /rounds belongs to scheme swiss/);
});

/** A deterministic, uneven judge: who wins depends on the pair, not the seed. */
function scrambled(m: Match): Winner {
  let h = 0;
  for (const ch of `${m.a}|${m.b}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (["a", "b", "tie"] as const)[h % 3]!;
}

test("a Swiss tournament never judges a pair twice, however many rounds it plays", () => {
  for (const n of [6, 9, 12, 24]) {
    const field = Array.from({ length: n }, (_, i) => `c${i}`);
    const rounds = play({ scheme: "swiss", rounds: n - 1 }, field, scrambled);
    const all = rounds.flat().map(key);
    assert.equal(new Set(all).size, all.length, `a pair met twice with ${n} candidates`);
    assert.ok(all.length <= pairsPerInput({ scheme: "swiss", rounds: n - 1 }, n));
  }
});

test("the Swiss pairing finds the fewest rematches, and none when a clean pairing exists", async () => {
  const { fewestRematches } = await import("../src/canon/pairing.js");
  const met = new Set(["a|b", "c|d"]);
  const haveMet = (x: string, y: string): boolean => met.has(`${x}|${y}`) || met.has(`${y}|${x}`);
  assert.deepEqual(fewestRematches(["a", "b", "c", "d"], haveMet), [["a", "c"], ["b", "d"]]);
  // a has met everyone: one rematch is unavoidable, and only one is made.
  const metAll = new Set(["a|b", "a|c", "a|d"]);
  const pairs = fewestRematches(["a", "b", "c", "d"], (x, y) => metAll.has(`${x}|${y}`) || metAll.has(`${y}|${x}`));
  assert.equal(pairs.filter(([x, y]) => metAll.has(`${x}|${y}`) || metAll.has(`${y}|${x}`)).length, 1);
});

test("a tournament stopped with rounds left says which inputs and how far they got", async () => {
  let calls = 0;
  const run = await runPairing<Winner>({
    pairing: { scheme: "knockout" },
    candidates: ["a", "b", "c", "d"],
    inputs: ["i1", "i2"],
    available: () => true,
    limit: 4,
    judge: async () => {
      calls += 1;
      return "a";
    },
    winnerOf: (w) => w,
    proceed: () => calls < 4,
  });
  assert.equal(calls, 4);
  assert.deepEqual(run.cut, [{ input: "i1", rounds_played: 1 }, { input: "i2", rounds_played: 1 }]);
  const gaps = buildGaps([], [], undefined, undefined, ["pairwise-swap"], [], undefined, [], undefined, undefined, { scheme: "knockout" }, run.cut);
  assert.match(gaps, /tournament \*\*cut short\*\* on 2 input\(s\): i1 after 1 round\(s\), i2 after 1 round\(s\)/);
});

test("a tournament that finished is not reported as cut", async () => {
  const run = await runPairing<Winner>({
    pairing: { scheme: "knockout" },
    candidates: ["a", "b"],
    inputs: ["i1"],
    available: () => true,
    limit: 1,
    judge: async () => "a",
    winnerOf: (w) => w,
    proceed: () => false,
  });
  assert.deepEqual(run.cut, []);
});

test("a combined run with any partial source is ranked as partial", async () => {
  const { combinedJudge } = await import("../src/core/combine.js");
  const judge = (pairing?: Pairing) => ({ model: "j", provider_route: "openrouter", methods: ["pairwise-swap"], ...(pairing ? { pairing } : {}) });
  const source = (pairing?: Pairing) => ({ manifest: { judge: judge(pairing) } }) as unknown as Parameters<typeof combinedJudge>[0][number];
  assert.deepEqual(combinedJudge([source({ scheme: "swiss", rounds: 2 }), source()]).pairing, { scheme: "swiss", rounds: 2 });
  assert.deepEqual(combinedJudge([source({ scheme: "swiss", rounds: 2 }), source({ scheme: "knockout" })]).pairing, { scheme: "knockout" });
  assert.equal("pairing" in combinedJudge([source(), source({ scheme: "all-pairs" })]), false);
});

// ── second review ────────────────────────────────────────────────────────────

test("two identical records get exactly the same Bradley-Terry score, whatever order the verdicts came in", () => {
  const opp = ["o1", "o2", "o3", "o4", "o5"];
  const orders: Verdict[][] = [
    [...opp.map((o): Verdict => ({ a: "X", b: o, winner: "a" })), ...opp.map((o): Verdict => ({ a: o, b: "Y", winner: "b" }))],
    [{ a: "o1", b: "o2", winner: "tie" }, ...opp.map((o): Verdict => ({ a: "X", b: o, winner: "a" })), ...opp.map((o): Verdict => ({ a: "Y", b: o, winner: "a" }))],
  ];
  for (const v of orders) {
    const s = bradleyTerryScores(v);
    assert.equal(s.get("X"), s.get("Y"));
  }
});

test("a run without the reference judges nothing, plans nothing, and records why", async () => {
  const run = await runPairing<Winner>({
    pairing: { scheme: "reference", reference: "ref" },
    candidates: ["a", "b"],
    inputs: ["i1"],
    available: () => true,
    limit: 1,
    judge: async () => "a",
    winnerOf: (w) => w,
  });
  assert.equal(run.judged.length, 0);
  assert.deepEqual(run.missing.map((m) => `${m.a} v ${m.b}: ${m.reason}`), [
    "a v ref: the reference ref is not a candidate in this run",
    "b v ref: the reference ref is not a candidate in this run",
  ]);
  const suite = compile(await withPairing("reference"));
  assert.equal(planStep({ ...suite, candidates: suite.candidates.filter((c) => c !== "sonnet-5") }).pairs, 0);
});

test("an odd Swiss field's first bye moves across inputs, so one round still judges everyone somewhere", async () => {
  const seen: Match[] = [];
  await runPairing<Winner>({
    pairing: { scheme: "swiss", rounds: 1 },
    candidates: ["a", "b", "c"],
    inputs: ["i0", "i1", "i2"],
    available: () => true,
    limit: 1,
    judge: async (m) => (seen.push(m), "a"),
    winnerOf: (w) => w,
  });
  const byes = ["i0", "i1", "i2"].map((input) => ["a", "b", "c"].find((c) => !seen.some((m) => m.input === input && (m.a === c || m.b === c))));
  assert.deepEqual(byes, ["c", "b", "a"]);
});

test("tournament seeding is shuffled per input, the same way every time", async () => {
  const { seedOrder } = await import("../src/canon/pairing.js");
  const field = FIELD;
  const orders = ["code-utils", "code-component", "code-schema", "i4", "i5"].map((i) => seedOrder(i, field).join(","));
  assert.ok(new Set(orders).size > 1, "every input got the same seeding");
  assert.equal(seedOrder("code-utils", field).join(","), orders[0], "not deterministic");
  for (const o of orders) assert.deepEqual(o.split(",").sort(), [...field].sort());
});

test("once the budget is spent, the next tournament round is not scheduled at all", async () => {
  const { BudgetGuard } = await import("../src/canon/budget.js");
  const budget = new BudgetGuard(1);
  budget.add(1);
  assert.equal(budget.exhausted, true);
  assert.equal(budget.stoppedEarly, false, "reading exhaustion refused nothing");
});

// ── third review ─────────────────────────────────────────────────────────────

test("a perfectly consistent judge still gets a converged, finite fit, and the top of a knockout in order", () => {
  const field = Array.from({ length: 8 }, (_, i) => `k${i}`);
  const verdicts: Verdict[] = [];
  for (let i = 0; i < 30; i++) {
    for (const round of play({ scheme: "knockout" }, field)) for (const m of round) verdicts.push({ a: m.a, b: m.b, winner: "a" });
  }
  const s = bradleyTerryScores(verdicts);
  for (const v of s.values()) assert.ok(Number.isFinite(v) && v > 0 && v < 1);
  const order = [...s].sort((x, y) => y[1] - x[1]).map(([c]) => c);
  assert.deepEqual(order.slice(0, 2), ["k0", "k1"], "champion, then finalist");
  // Converged: the same data in another order gives the same scores.
  const again = bradleyTerryScores([...verdicts].reverse());
  for (const [c, v] of s) assert.equal(again.get(c), v);
});

test("a knockout reads a result whose sides came back swapped", () => {
  const s = scheduleFor({ scheme: "knockout" }, "in", ["s1", "s2", "s3", "s4"]);
  const first = s.next([]);
  assert.deepEqual(first.map(key), ["s1 v s4", "s2 v s3"]);
  // Sides swapped, and the lower seed of each match won.
  const final = s.next(first.map((m) => ({ input: m.input, a: m.b, b: m.a, winner: "a" as const })));
  assert.deepEqual(final.map(key), ["s3 v s4"]);
});

test("a pairing a step without pairwise-swap could use is kept for agenteval judge, and kept out of its plan", async () => {
  const text = (await fs.readFile(CODEGEN, "utf-8")).replace("    methods: [pairwise-swap, absolute-1-5]\n", "    methods: [absolute-1-5]\n    pairing: knockout\n");
  const suite = compile(text);
  assert.deepEqual(suite.judgePairing, { scheme: "knockout" });
  assert.equal(planStep(suite).pairs, 0);
  assert.equal(planStep(suite).pairing, undefined);
});

test("a step of two candidates compares its one pair under any scheme: it is all-pairs", async () => {
  const two = (t: string) => t.replace("candidate_ids: [sonnet-5, deepseek-v4-pro, kimi-k3]", "candidate_ids: [sonnet-5, deepseek-v4-pro]");
  for (const scheme of ["reference", "knockout", "swiss"]) assert.equal(compile(await withPairing(scheme, two)).judgePairing, undefined);
});

test("a combined run is partial only if a partial source still contributes a verdict", async () => {
  const { combinedJudge } = await import("../src/core/combine.js");
  const source = (pairing?: Pairing) =>
    ({ manifest: { judge: { model: "j", provider_route: "openrouter", methods: ["pairwise-swap"], ...(pairing ? { pairing } : {}) } } }) as unknown as Parameters<typeof combinedJudge>[0][number];
  const sources = [source({ scheme: "swiss", rounds: 3 }), source()];
  assert.equal("pairing" in combinedJudge(sources, new Set([1])), false, "the Swiss source's verdicts were all superseded");
  assert.deepEqual(combinedJudge(sources, new Set([0, 1])).pairing, { scheme: "swiss", rounds: 3 });
});

test("a tournament the budget ends marks the run stopped, and counts only rounds that judged something", async () => {
  const { judgeAll } = await import("../src/core/evaluate.js");
  const { BudgetGuard } = await import("../src/canon/budget.js");
  await withFakeJudge(async (calls) => {
    const suite = { ...compile(await withPairing("knockout")), dimensions: [], inputs: ["code-utils"] };
    const records = suite.candidates.map((c) => ({ candidate: c, inputSlug: "code-utils", trial: 0, text: `${c} on code-utils`, promptTokens: 1, completionTokens: 1, costUsd: 0, ms: 1, status: "ok" as const }));
    // Two calls (one match) spend exactly the limit.
    const budget = new BudgetGuard(0.002);
    const judged = await judgeAll(suite, "rubric", records, 1, () => undefined, budget, () => undefined);
    assert.equal(calls.n, 2);
    assert.equal(budget.stoppedEarly, true, "the cut left no budget trace");
    assert.deepEqual(judged.cut, [{ input: "code-utils", rounds_played: 1 }]);
  });
});

test("when the fit does not separate a pick and runner-up that never met, the reason names the tie-break", () => {
  const trials = [
    row("a", [{ vs: "b", resolved: "win" }], "i1"),
    row("b", [{ vs: "a", resolved: "loss" }], "i1"),
    row("c", [{ vs: "d", resolved: "win" }], "i1"),
    row("d", [{ vs: "c", resolved: "loss" }], "i1"),
  ];
  const rec = recommend({ ...BASE, candidates: ["a", "b", "c", "d"].map(rates), judge: judgeStandings(trials), trials, pairing: { scheme: "swiss", rounds: 1 } });
  assert.match(rec.reasons.join(" "), /never compared directly .* and the Bradley-Terry fit does not separate them/);
});

test("the end-of-run summary adds the Bradley-Terry score beside raw duels under a partial pairing", async () => {
  const { summaryLines } = await import("../src/cli/summary.js");
  const trials = [
    row("r", [{ vs: "a", resolved: "loss" }, { vs: "b", resolved: "win" }]),
    row("a", [{ vs: "r", resolved: "win" }]),
    row("b", [{ vs: "r", resolved: "loss" }]),
  ].map((t) => ({ ...t, checks: {}, cost: { generation: 0, source: "provider-reported" }, ms: 1000 }) as unknown as TrialRow);
  const base = { step: "s", candidates: ["r", "a", "b"], trials, chosen: "a", firmness: "directional", gated: [], ledgerTotal: 0, ledgerSource: "provider-reported" };
  const partial = summaryLines({ ...base, pairing: { scheme: "reference", reference: "r" } }).join("\n");
  assert.match(partial, /judge \(BT\)/);
  assert.doesNotMatch(summaryLines(base).join("\n"), /judge \(BT\)/);
});

// ── fourth review ────────────────────────────────────────────────────────────

test("an all-pairs run whose last call spends the budget exactly is not marked stopped: nothing was left", async () => {
  const { judgeAll } = await import("../src/core/evaluate.js");
  const { BudgetGuard } = await import("../src/canon/budget.js");
  await withFakeJudge(async (calls) => {
    const suite = { ...compile((await fs.readFile(CODEGEN, "utf-8"))), dimensions: [], inputs: ["code-utils"] };
    const records = suite.candidates.map((c) => ({ candidate: c, inputSlug: "code-utils", trial: 0, text: `${c} on code-utils`, promptTokens: 1, completionTokens: 1, costUsd: 0, ms: 1, status: "ok" as const }));
    const budget = new BudgetGuard(0.006); // 3 pairs × 2 calls × $0.001
    const judged = await judgeAll(suite, "rubric", records, 1, () => undefined, budget, () => undefined);
    assert.equal(calls.n, 6);
    assert.equal(judged.judgements.length, 3);
    assert.equal(budget.stoppedEarly, false);
    assert.deepEqual(judged.cut, []);
  });
});

test("the fit converges on sparse, lopsided data where a full Newton step would cycle", () => {
  const spec = "c3-c4 641;c2-c0 2;c5-c3 18;c1-c4 3;c1-c2 165;c4-c0 365;c0-c2 19;c1-c3 534";
  const v: Verdict[] = [];
  for (const part of spec.split(";")) {
    const [pair, count] = part.split(" ");
    const [a, b] = pair!.split("-");
    for (let i = 0; i < Number(count); i++) v.push({ a: a!, b: b!, winner: "b" });
  }
  const s = bradleyTerryScores(v);
  // Checked against an independent gradient-ascent fit of the same objective.
  const expected: Record<string, number> = { c3: 0.385, c4: 0.601, c2: 0.961, c0: 0.836, c5: 0.206, c1: 0.01 };
  for (const [c, x] of Object.entries(expected)) assert.ok(Math.abs(s.get(c)! - x) < 0.002, `${c}: ${s.get(c)} vs ${x}`);
});

test("a step --candidate narrows to two is all-pairs, unless it dropped the reference", async () => {
  const { narrowPairing } = await import("../src/core/execute.js");
  const suite = compile(await withPairing("knockout"));
  assert.equal(narrowPairing({ ...suite, candidates: ["sonnet-5", "kimi-k3"] }).judgePairing, undefined);
  assert.deepEqual(narrowPairing({ ...suite, candidates: suite.candidates }).judgePairing, { scheme: "knockout" });
  const ref = { ...compile(await withPairing("reference")), candidates: ["deepseek-v4-pro", "kimi-k3"] };
  assert.deepEqual(narrowPairing(ref).judgePairing, { scheme: "reference", reference: "sonnet-5" });
});

test("under a partial pairing, the reasons name an eligible candidate the judge never saw, a cut, and groups never linked", () => {
  const trials = [
    row("a", [{ vs: "b", resolved: "win" }], "i1"),
    row("b", [{ vs: "a", resolved: "loss" }], "i1"),
    row("c", [{ vs: "d", resolved: "win" }, { vs: "d", resolved: "win" }], "i1"),
    row("d", [{ vs: "c", resolved: "loss" }, { vs: "c", resolved: "loss" }], "i1"),
    row("e", [], "i1"),
  ];
  const rec = recommend({
    ...BASE,
    candidates: ["a", "b", "c", "d", "e"].map(rates),
    judge: judgeStandings(trials),
    trials,
    pairing: { scheme: "knockout" },
    pairingCut: [{ input: "i1", rounds_played: 1 }],
  });
  const reasons = rec.reasons.join(" ");
  assert.match(reasons, /cut short on 1 input/);
  assert.match(reasons, /e is eligible but was never compared by the judge/);
  assert.match(reasons, /no chain of judge verdicts links c with a|no chain of judge verdicts links a with c/);
  const plain = recommend({ ...BASE, candidates: ["a", "b", "c", "d", "e"].map(rates), judge: judgeStandings(trials), trials });
  assert.doesNotMatch(plain.reasons.join(" "), /never compared by the judge|no chain of judge verdicts|cut short/, "all-pairs reasons changed");
});

// ── fifth review ─────────────────────────────────────────────────────────────

test("the fit's scores depend only on the set of verdicts, not their order", () => {
  let x = 9;
  const r = (): number => ((x = (x * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const W = ["a", "b", "tie"] as const;
  for (let t = 0; t < 200; t++) {
    const n = 2 + Math.floor(r() * 39);
    const ps = Array.from({ length: n }, (_, i) => `p${i}`);
    const v: Verdict[] = Array.from({ length: 1 + Math.floor(r() * 3000) }, () => {
      const i = Math.floor(r() * n);
      let j = Math.floor(r() * n);
      if (i === j) j = (i + 1) % n;
      return { a: ps[i]!, b: ps[j]!, winner: W[Math.floor(r() * 3)]! };
    });
    const s = bradleyTerryScores(v);
    const back = bradleyTerryScores([...v].reverse());
    for (const [c, y] of s) assert.equal(back.get(c), y, `dataset ${t}, ${c}`);
  }
});

test("the Swiss round-one bye spreads across inputs even when outputs are missing", async () => {
  const missing: Record<string, string[]> = { in0: ["C"], in1: ["B", "D"], in2: [] };
  const seen: Match[] = [];
  await runPairing<Winner>({
    pairing: { scheme: "swiss", rounds: 1 },
    candidates: ["A", "B", "C", "D", "E"],
    inputs: ["in0", "in1", "in2"],
    available: (c, i) => !missing[i]!.includes(c),
    limit: 1,
    judge: async (m) => (seen.push(m), "a"),
    winnerOf: (w) => w,
  });
  const judged = new Set(seen.flatMap((m) => [m.a, m.b]));
  assert.deepEqual(["A", "B", "C", "D", "E"].filter((c) => !judged.has(c)), []);
});

test("a combine keeps a source's cut only where that source's verdicts survive", async () => {
  const { combinedCut } = await import("../src/core/combine.js");
  const src = (cut?: Array<{ input: string; rounds_played: number }>) =>
    ({ summary: cut ? { pairing_cut: cut } : {} }) as unknown as Parameters<typeof combinedCut>[0][number];
  const sources = [src([{ input: "i1", rounds_played: 1 }, { input: "i2", rounds_played: 2 }]), src()];
  // Source 0 still owns i1's verdicts; source 1 judged i2 again.
  assert.deepEqual(combinedCut(sources, new Map([[0, new Set(["i1"])], [1, new Set(["i2"])]])), [{ input: "i1", rounds_played: 1 }]);
});

test("the judge's role is worded by mode, scorecard and whether pairs were compared", async () => {
  const { judgeColumnNote, judgeRole, absoluteRole } = await import("../src/report-copy.js");
  const ctx = (operatingMode: string | null, over: Partial<{ scorecard: boolean; pairwise: boolean; pairing: Pairing }> = {}) => ({ operatingMode, scorecard: false, pairwise: true, ...over });
  assert.match(judgeRole(ctx("judge-preference", { pairing: { scheme: "swiss", rounds: 4 } })), /Bradley-Terry score decides the pick/);
  assert.match(judgeRole(ctx("judge-preference")), /pairwise wins, a tie counting as none/);
  assert.match(judgeRole(ctx("judge-preference", { pairwise: false })), /mean 1–5 score/);
  assert.match(judgeRole(ctx("judge-preference", { scorecard: true })), /scorecard: it picks no candidate/);
  assert.match(judgeRole(ctx("highest-assurance")), /only breaks ties/);
  assert.match(judgeRole(ctx("highest-assurance", { pairwise: false })), /do not affect the recommendation/);
  assert.match(judgeRole(ctx("lowest-cost")), /do not affect the recommendation/);
  assert.match(absoluteRole(ctx("judge-preference", { pairwise: false })), /ranked on their mean/);
  assert.match(judgeColumnNote(ctx("judge-preference", { pairing: { scheme: "swiss", rounds: 4 } })), /^The judge compared candidates in a 4-round Swiss tournament, not every pair, .*Bradley-Terry/);
  assert.match(judgeColumnNote(ctx("lowest-cost", { pairwise: false })), /^No pairs were compared/);
});

test("the plan line says a tournament's pair count is a ceiling", async () => {
  const { formatEvent } = await import("../src/cli/print.js");
  const line = (pairing: string) => withPairing(pairing).then((t) => formatEvent({ type: "step.planned", plan: planStep(compile(t)) } as never).join("\n"));
  assert.match(await line("knockout"), /pairwise up to 6 pairs, knockout/);
  assert.match(await line("reference"), /pairwise 6 pairs, each candidate against/);
  assert.match(await line("all-pairs"), /pairwise 9 pairs \(18 judge calls/);
});
