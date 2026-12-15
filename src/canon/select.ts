/**
 * Eligibility gates and operating-mode selection (protocol §7 steps 8, 11; §12).
 *
 * Pure: reads rates + frozen thresholds, writes a recommendation. Never infers
 * success from a score, never lets a cheaper ineligible candidate win, never
 * calls a model. Re-running on the same summary + manifest is idempotent.
 */

import { judgeStandings, type JudgeStanding } from "./judge-standings.js";
import { describePairing, isCompleteDesign, type Pairing } from "./pairing.js";
import { judgeDiscrimination } from "./discrimination.js";
import { unevenSampleReason } from "./like-for-like.js";
import type { TrialRow } from "./rows.js";
import { allTrialsPassRate, directionality, type CandidateRates, type Directionality, type Rate } from "./rates.js";
import { clearsGate, fmtP, judgePairByInput, pairByInput, wilson, type PairedComparison } from "./stats.js";
import type { EligibilityDecl, EligibilityThresholds, OperatingMode } from "./types.js";

export const SELECT_RULE_VERSION = "select-v5" as const;

const MODES: readonly OperatingMode[] = [
  "lowest-cost",
  "fastest-within-cost-ceiling",
  "highest-assurance",
  "judge-preference",
];

/**
 * The one mode that ranks on model opinion instead of measured outcomes.
 * It exists so a step with no deterministic check can still produce a written
 * decision trace — never so that such a step can look decided.
 */
const JUDGE_MODE: OperatingMode = "judge-preference";

export interface RemovedCandidate {
  candidate: string;
  reason: string;
}

export interface RecommendFilter {
  id: string;
  description: string;
  removed: RemovedCandidate[];
  remaining: string[];
}

export interface CandidateTradeoff {
  candidate: string;
  eligible: boolean;
  /** Present only in judge-preference runs: what the ranking actually read. */
  judge?: { win_rate: number | null; wins: number; comparisons: number; absolute_mean: number | null; bt_score?: number | null };
  generation_cost_per_success: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  reliability: Rate;
  required_check_pass_rate: Rate;
  task_success_rate: Rate;
  all_trials_pass_rate: Rate;
}

/**
 * "scorecard": the step declared `decision: scorecard` — it reports every
 * candidate's results and picks none, so `chosen` is null by design, not
 * because nobody qualified.
 */
export type RecommendationFirmness = "firm" | "directional" | "needs-review" | "scorecard";

/**
 * Who came nearest when every candidate was gated out. Never adopted: `chosen`
 * stays null and the step still needs review. It tells the reader where to
 * start looking, ranked by required-check pass rate, then reliability, then
 * cost per success. A candidate removed only by the p95 or cost ceiling ranks
 * on those rates too, however far it is from the ceiling.
 */
export interface ClosestCandidate {
  candidate: string;
  reason: string;
  /** Why the gate that removed it did so (later gates skip a removed candidate). */
  gated_by: string[];
}

export interface Recommendation {
  rule_version: typeof SELECT_RULE_VERSION;
  operating_mode: string | null;
  control_candidate: string | null;
  eligibility: EligibilityThresholds;
  filters: RecommendFilter[];
  eligible: string[];
  tradeoffs: CandidateTradeoff[];
  chosen: string | null;
  compared_to_control: { beats_control: boolean | null; reason: string } | null;
  firmness: RecommendationFirmness;
  /** Why the recommendation is not firm; empty when it is. Also listed in `reasons`. */
  firmness_reasons: string[];
  /** The statistics firmness was decided on (stats.ts); null when nobody was chosen. */
  evidence: FirmnessEvidence | null;
  reasons: string[];
  /** Set only when the gates removed every candidate; null otherwise. */
  closest: ClosestCandidate | null;
}

/** A gated rate of the chosen candidate with its Wilson 95% interval. */
export interface GateInterval {
  gate: "required-check-pass-rate" | "reliability" | "all-trials-pass-rate";
  threshold: number;
  /** Counted per input when trials repeat inputs (see gateInterval). */
  successes: number;
  n: number;
  low: number;
  high: number;
}

export interface FirmnessEvidence {
  gates: GateInterval[];
  /**
   * The chosen candidate against the runner-up, by input: on task success in
   * highest-assurance, on the judge's pairwise verdicts in judge-preference.
   */
  versus_runner_up: PairedComparison | null;
}

export interface RecommendInput {
  operatingMode: string | null;
  controlCandidate: string | null;
  requiredChecks: readonly string[];
  eligibility?: EligibilityDecl | EligibilityThresholds | null;
  mmd: number | null;
  directionality: Directionality;
  candidates: CandidateRates[];
  /** Required by judge-preference; ignored by every other mode. */
  judge?: readonly JudgeStanding[];
  /** Trial rows: the paired comparison and per-input counts are read from them. */
  trials?: readonly TrialRow[];
  /**
   * False when the absolute grader gave every candidate the same score, so the
   * mean cannot rank anyone. Defaults to true for callers that never scored.
   */
  absoluteDiscriminates?: boolean;
  /**
   * How the judge picked its pairs (canon/pairing.ts); all-pairs when absent.
   * Under any other scheme candidates faced different opponents, so the judge's
   * standing is ranked on the Bradley-Terry score instead of the raw win rate.
   */
  pairing?: Pairing | null;
  /** Inputs whose tournament a budget stop, halt or cancel cut short (summary.json `pairing_cut`). */
  pairingCut?: ReadonlyArray<{ input: string; rounds_played: number }>;
}

/**
 * Why a pick and runner-up that never met are in that order: the fit when it
 * separated them, else whatever did (one of them was never judged, or the
 * tie-breaks: absolute score when it discriminates, then cost, then id order).
 */
function neverMet(chosen: string, runnerUp: string, pairing: Pairing, standings: readonly JudgeStanding[]): string {
  const of = (id: string): number | null => standings.find((s) => s.candidate === id)?.bt_score ?? null;
  const a = of(chosen);
  const b = of(runnerUp);
  const head = `${chosen} and ${runnerUp} were never compared directly (${describePairing(pairing)})`;
  if (a !== null && b !== null && a !== b) return `${head}: the ranking between them rests on the Bradley-Terry fit, not on a head-to-head verdict`;
  // Who has no verdict is listed once, by partialPairingGaps.
  if (a === null || b === null) return `${head}, and at least one of them has no judge verdict at all: the order between them is not the judge's`;
  return `${head}, and the Bradley-Terry fit does not separate them: the order between them comes from the tie-breaks (absolute score where it discriminates, then cost, then candidate order)`;
}

/**
 * Groups of candidates linked by some chain of judge verdicts. Two in
 * different groups were never compared, even indirectly: the fit orders them
 * by its prior alone. Happens when runs on different candidates are combined,
 * or a tournament is cut short.
 */
function verdictGroups(trials: readonly TrialRow[]): Map<string, number> {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)!)!);
      x = parent.get(x)!;
    }
    return x;
  };
  for (const t of trials) {
    for (const d of t.judge.pairwise ?? []) {
      for (const c of [t.candidate, d.vs]) if (!parent.has(c)) parent.set(c, c);
      parent.set(find(t.candidate), find(d.vs));
    }
  }
  const roots = new Map<string, number>();
  const out = new Map<string, number>();
  for (const c of parent.keys()) {
    const r = find(c);
    if (!roots.has(r)) roots.set(r, roots.size);
    out.set(c, roots.get(r)!);
  }
  return out;
}

/** What a partial pairing left the judge unable to say about the eligible field. */
function partialPairingGaps(
  chosen: string,
  runnerUp: string | undefined,
  eligible: readonly string[],
  standings: readonly JudgeStanding[],
  trials: readonly TrialRow[],
  pairingCut: ReadonlyArray<{ input: string; rounds_played: number }>,
): string[] {
  const out: string[] = [];
  if (pairingCut.length > 0) {
    out.push(`the judge's tournament was cut short on ${pairingCut.length} input(s) (budget, halt or cancel): later rounds were never played there, so the standing reflects only the rounds that were`);
  }
  const compared = new Set(standings.filter((s) => s.comparisons > 0).map((s) => s.candidate));
  const unjudged = eligible.filter((c) => !compared.has(c));
  if (unjudged.length > 0) {
    out.push(`${unjudged.join(", ")} ${unjudged.length === 1 ? "is" : "are"} eligible but ${unjudged.length === 1 ? "was" : "were"} never compared by the judge, so the ranking cannot place ${unjudged.length === 1 ? "it" : "them"}`);
  }
  const groups = verdictGroups(trials);
  if (runnerUp !== undefined && groups.has(chosen) && groups.has(runnerUp) && groups.get(chosen) !== groups.get(runnerUp)) {
    out.push(`no chain of judge verdicts links ${chosen} with ${runnerUp}: the order between them comes from the fit's prior, not from the judge`);
  }
  return out;
}

/**
 * The judge's ranking value: the raw rate when every pair was compared, the
 * Bradley-Terry score otherwise. `raw` picks which raw rate (judge-preference
 * counts a tie as a loss, highest-assurance as half), so all-pairs runs rank
 * exactly as they always did.
 */
function judgeValue(s: JudgeStanding | undefined, pairing: Pairing | null | undefined, raw: (s: JudgeStanding) => number | null): number | null {
  if (!s || s.comparisons === 0) return null;
  return isCompleteDesign(pairing) ? raw(s) : s.bt_score ?? null;
}

/** No gate applied: what a scorecard step freezes. */
export const NO_GATES: EligibilityThresholds = {
  minimum_reliability: null,
  minimum_required_check_pass_rate: null,
  minimum_all_trials_pass_rate: null,
  maximum_p95_ms: null,
  cost_ceiling_per_success_usd: null,
};

/** The gates a step applies: none on a scorecard step, the declared ones (with defaults) otherwise. */
export function stepEligibility(step: {
  decision?: "scorecard";
  requiredChecks?: readonly string[];
  eligibility?: EligibilityDecl | EligibilityThresholds | null;
}): EligibilityThresholds {
  return step.decision === "scorecard" ? { ...NO_GATES } : resolveEligibility(step.requiredChecks ?? [], step.eligibility);
}

export const SCORECARD_REASON = "scorecard: this step reports every candidate's results and picks none (decision: scorecard); no gate or operating mode was applied";

/**
 * A scorecard step's recommendation: nobody chosen, nobody gated, every
 * candidate's numbers kept in `tradeoffs` for whoever reads them.
 */
export function scorecardRecommendation(input: { operatingMode: string | null; controlCandidate: string | null; candidates: readonly CandidateRates[] }): Recommendation {
  return {
    rule_version: SELECT_RULE_VERSION,
    operating_mode: input.operatingMode,
    control_candidate: input.controlCandidate,
    eligibility: { ...NO_GATES },
    filters: [],
    eligible: input.candidates.map((c) => c.candidate),
    tradeoffs: input.candidates.map((c) => ({
      candidate: c.candidate,
      eligible: true,
      generation_cost_per_success: c.generation_cost_per_success,
      p50_ms: c.p50_ms,
      p95_ms: c.p95_ms,
      reliability: c.reliability,
      required_check_pass_rate: c.required_check_pass_rate,
      task_success_rate: c.task_success_rate,
      all_trials_pass_rate: passAllOf(c),
    })),
    chosen: null,
    compared_to_control: null,
    firmness: "scorecard",
    firmness_reasons: [],
    evidence: null,
    reasons: [SCORECARD_REASON],
    closest: null,
  };
}

/**
 * Omitted spec keys take defaults. Frozen `null` stays "not applied"
 * (`null ?? default` would wrongly resurrect a gate).
 */
export function resolveEligibility(
  requiredChecks: readonly string[],
  declared?: EligibilityDecl | EligibilityThresholds | null,
): EligibilityThresholds {
  const hasChecks = requiredChecks.length > 0;
  return {
    minimum_reliability: declaredOr(declared?.minimum_reliability, hasChecks ? 1 : null),
    minimum_required_check_pass_rate: declaredOr(
      declared?.minimum_required_check_pass_rate,
      hasChecks ? 1 : null,
    ),
    minimum_all_trials_pass_rate: declaredOr(declared?.minimum_all_trials_pass_rate, null),
    maximum_p95_ms: declaredOr(declared?.maximum_p95_ms, null),
    cost_ceiling_per_success_usd: declaredOr(declared?.cost_ceiling_per_success_usd, null),
  };
}

function declaredOr(value: number | null | undefined, fallback: number | null): number | null {
  return value === undefined ? fallback : value;
}

function fmtRate(rate: Rate): string {
  if (rate.value === null) return `undefined (${rate.numerator}/${rate.denominator})`;
  return `${rate.value.toFixed(3)} (${rate.numerator}/${rate.denominator})`;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Why a rate is undefined when no attempt could be attributed to the candidate. */
function infraOnly(c: CandidateRates, r: Rate): string | null {
  if (r.denominator > 0) return null;
  const infra = c.completion_states.provider_error + c.completion_states.cancelled;
  if (infra > 0) return `no attempt completed (${plural(infra, "infra error")})`;
  const ungraded = c.check_states.evaluator_error;
  if (ungraded > 0) return `no attempt could be graded (${plural(ungraded, "evaluator error")})`;
  return null;
}

function meetsMin(rate: Rate, min: number): boolean {
  return rate.value !== null && rate.value + 1e-12 >= min;
}

function rateSortValue(rate: Rate): number {
  return rate.value ?? -1;
}

function remainingOf(candidates: readonly CandidateRates[], removed: ReadonlySet<string>): string[] {
  return candidates.filter((c) => !removed.has(c.candidate)).map((c) => c.candidate);
}

function applyFilter(
  id: string,
  description: string,
  candidates: readonly CandidateRates[],
  already: ReadonlySet<string>,
  decide: (c: CandidateRates) => string | null,
): { filter: RecommendFilter; removed: Set<string> } {
  const removed = new Set(already);
  const newly: RemovedCandidate[] = [];
  for (const c of candidates) {
    if (removed.has(c.candidate)) continue;
    const reason = decide(c);
    if (reason) {
      removed.add(c.candidate);
      newly.push({ candidate: c.candidate, reason });
    }
  }
  return {
    filter: { id, description, removed: newly, remaining: remainingOf(candidates, removed) },
    removed,
  };
}

function byId(candidates: readonly CandidateRates[], id: string): CandidateRates | undefined {
  return candidates.find((c) => c.candidate === id);
}

function compareIds(a: string, b: string, control: string | null): number {
  if (control && a === control && b !== control) return -1;
  if (control && b === control && a !== control) return 1;
  return a.localeCompare(b);
}

function rankAscending<T extends { candidate: string }>(
  items: readonly T[],
  control: string | null,
  valueOf: (c: T) => number,
): T[] {
  return [...items].sort((a, b) => {
    const d = valueOf(a) - valueOf(b);
    return d !== 0 ? d : compareIds(a.candidate, b.candidate, control);
  });
}

function hasCost(
  c: CandidateRates,
): c is CandidateRates & { generation_cost_per_success: number } {
  return c.generation_cost_per_success !== null;
}

function hasP50(c: CandidateRates): c is CandidateRates & { p50_ms: number } {
  return c.p50_ms !== null;
}

function pickLowestCost(
  eligible: readonly CandidateRates[],
  control: string | null,
  mmd: number | null,
): Pick {
  const priced = eligible.filter(hasCost);
  const unpriced = eligible.filter((c) => !hasCost(c)).map((c) => c.candidate).sort();
  if (priced.length === 0) {
    return {
      chosen: null,
      reason: `no eligible candidate has a defined cost: cost per successful task is undefined for ${unpriced.join(", ")} (no success, or spend not observed — see GAPS.md)`,
    };
  }
  const notRanked = unpriced.length > 0
    ? `; not ranked, cost per success undefined: ${unpriced.join(", ")}`
    : "";
  const best = rankAscending(priced, control, (c) => c.generation_cost_per_success)[0];
  const ctrl = control ? priced.find((c) => c.candidate === control) : undefined;
  if (ctrl && best.candidate !== control && mmd !== null) {
    const delta = ctrl.generation_cost_per_success - best.generation_cost_per_success;
    if (delta < mmd) {
      return {
        chosen: control,
        reason: `cheapest eligible is ${best.candidate} ($${best.generation_cost_per_success}) but the saving versus control ${control} ($${ctrl.generation_cost_per_success}) is ${delta.toFixed(6)}, below the declared minimum meaningful difference ${mmd}${notRanked}`,
      };
    }
  }
  return {
    chosen: best.candidate,
    reason: `lowest generation cost per successful task among eligible: $${best.generation_cost_per_success}${notRanked}`,
  };
}

function pickFastest(
  eligible: readonly CandidateRates[],
  control: string | null,
  mmd: number | null,
): Pick {
  const timed = eligible.filter(hasP50);
  if (timed.length === 0) {
    return { chosen: null, reason: "no eligible candidate has a p50 completion time" };
  }
  const best = rankAscending(timed, control, (c) => c.p50_ms)[0];
  const ctrl = control ? timed.find((c) => c.candidate === control) : undefined;
  if (ctrl && best.candidate !== control && mmd !== null) {
    const delta = ctrl.p50_ms - best.p50_ms;
    if (delta < mmd) {
      return {
        chosen: control,
        reason: `fastest eligible is ${best.candidate} (${best.p50_ms} ms) but the gain versus control ${control} (${ctrl.p50_ms} ms) is ${delta} ms, below the declared minimum meaningful difference ${mmd}`,
      };
    }
  }
  return {
    chosen: best.candidate,
    reason: `lowest p50 completion time among eligible: ${best.p50_ms} ms`,
  };
}

/** The judge's pairwise score as the report shows it: (wins + ties/2) / comparisons. Null when never compared. */
function pairwiseScore(s: JudgeStanding | undefined, pairing?: Pairing | null): number | null {
  return judgeValue(s, pairing, (x) => (x.wins + x.ties / 2) / x.comparisons);
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;

/** How a highest-assurance reason names the check score when it broke the tie (the report reads it). */
export const CHECK_SCORE_BREAKER = "the required check's score";

/** How a highest-assurance reason says that nothing measured told the leaders apart, so cost did (the report reads it). */
export const COST_BREAKER = "generation cost per success, the judge not separating them";

/**
 * Whether the pick fell to cost between candidates level on everything
 * measured: the chosen one is then the cheapest of the leaders, not the
 * better one, even when the check's score or the judge ranked others below.
 */
export function pickedOnCost(rec: { chosen: string | null; reasons: readonly string[] }): boolean {
  return rec.chosen !== null && rec.reasons.some((r) => r.includes(COST_BREAKER));
}

/**
 * Highest reliability, then required-check pass rate. Among candidates still
 * tied on both — common: every eligible one passed everything — the check's
 * own score decides when the check reported one for each of them (how much
 * of the deliverable it accepted: 41 of 44 held-out tests over 31), then the
 * judge's pairwise score when a judge ran (the better answer among equally
 * correct ones), then cost. The reason says it was a tie and what broke it,
 * since "highest reliability" alone would hide that six were at 100%.
 *
 * A declared minimum meaningful difference is, in this mode, a share (0–1):
 * at each of the three measured tiers a candidate within it of the best is
 * kept as equal, so one test in 48 does not outrank everything after it.
 * Undeclared, any gap counts, as it always did.
 */
interface Pick {
  chosen: string | null;
  reason: string;
  /** highest-assurance and judge-preference: the next candidate in the ranking, whom the chosen must beat. */
  runnerUp?: string;
}

/** Candidates within `tol` of the best on `value`; the rest are dropped. */
function withinOfBest(pool: readonly CandidateRates[], value: (c: CandidateRates) => number, tol: number): CandidateRates[] {
  const best = Math.max(...pool.map(value));
  return pool.filter((c) => value(c) >= best - tol - 1e-12);
}

function pickHighestAssurance(
  eligible: readonly CandidateRates[],
  control: string | null,
  standings: readonly JudgeStanding[],
  mmd: number | null,
  pairing?: Pairing | null,
): Pick {
  if (eligible.length === 0) {
    return { chosen: null, reason: "no eligible candidates" };
  }
  const share = mmd !== null && mmd >= 0 && mmd <= 1 ? mmd : null;
  const ignored = mmd !== null && share === null
    ? `; the declared minimum meaningful difference ${mmd} is not a share (0–1), so highest-assurance ignores it`
    : "";
  const tol = share ?? 0;
  const within = tol > 0 ? ` (within the minimum meaningful difference ${tol})` : "";
  const judged = new Map(standings.map((s) => [s.candidate, pairwiseScore(s, pairing)]));
  const scoreOf = (c: CandidateRates): number | null => c.required_check_score ?? null;
  const byJudgeThenCost = (a: CandidateRates, b: CandidateRates): number => {
    const ja = judged.get(a.candidate) ?? null;
    const jb = judged.get(b.candidate) ?? null;
    if (ja !== null && jb !== null && ja !== jb) return jb - ja;
    const costA = a.generation_cost_per_success;
    const costB = b.generation_cost_per_success;
    if (costA !== null && costB !== null && costA !== costB) return costA - costB;
    return compareIds(a.candidate, b.candidate, control);
  };
  const strict = (a: CandidateRates, b: CandidateRates): number =>
    rateSortValue(b.reliability) - rateSortValue(a.reliability) ||
    rateSortValue(b.required_check_pass_rate) - rateSortValue(a.required_check_pass_rate) ||
    ((scoreOf(a) ?? -1) !== (scoreOf(b) ?? -1) && scoreOf(a) !== null && scoreOf(b) !== null ? (scoreOf(b) as number) - (scoreOf(a) as number) : 0) ||
    byJudgeThenCost(a, b);

  const tied = withinOfBest(withinOfBest(eligible, (c) => rateSortValue(c.reliability), tol), (c) => rateSortValue(c.required_check_pass_rate), tol);
  const scored = tied.every((c) => scoreOf(c) !== null);
  const kept = scored ? withinOfBest(tied, (c) => scoreOf(c) as number, tol) : tied;
  const ordered = [...kept].sort(byJudgeThenCost);
  const ranking = [...ordered, ...eligible.filter((c) => !kept.includes(c)).sort(strict)];
  const best = ordered[0];
  const runnerUp = ranking[1]?.candidate;
  const level = `${fmtRate(best.reliability)} reliability and ${fmtRate(best.required_check_pass_rate)} required-check pass rate`;
  if (tied.length === 1) {
    return { chosen: best.candidate, runnerUp, reason: `highest assurance: ${best.candidate} alone has ${level}${within}${ignored}` };
  }
  // Candidates the check score put below the best: named, or the judge's reason
  // reads as if they lost on the judge.
  const dropped = tied.filter((c) => !kept.includes(c)).sort((a, b) => (scoreOf(b) as number) - (scoreOf(a) as number));
  const topScore = scored ? Math.max(...tied.map((c) => scoreOf(c) as number)) : null;
  let breaker: string;
  if (kept.length === 1) {
    const next = dropped[0];
    breaker = `${CHECK_SCORE_BREAKER} (${best.candidate} ${pct(scoreOf(best) as number)}, next ${next.candidate} ${pct(scoreOf(next) as number)})`;
  } else {
    const next = ordered[1];
    const afterScore = dropped.length > 0
      ? `${CHECK_SCORE_BREAKER} first (${dropped.map((c) => `${c.candidate} ${pct(scoreOf(c) as number)}`).join(", ")} below ${pct(topScore as number)}), then `
      : "";
    const keptScores = scored ? [...new Set(kept.map((c) => scoreOf(c) as number))] : [];
    const scoresEqualWithin = tol > 0 && keptScores.length > 1
      ? `${CHECK_SCORE_BREAKER} counted as equal within the minimum meaningful difference ${tol} (${kept.map((c) => `${c.candidate} ${pct(scoreOf(c) as number)}`).join(", ")}), then `
      : "";
    const jBest = judged.get(best.candidate) ?? null;
    const jNext = judged.get(next.candidate) ?? null;
    const byJudge = jBest !== null && jNext !== null && jBest !== jNext;
    breaker = afterScore + scoresEqualWithin + (byJudge
      ? `the judge's ${isCompleteDesign(pairing) ? "pairwise" : "Bradley-Terry"} score (${best.candidate} ${pct(jBest as number)}, next ${next.candidate} ${pct(jNext as number)})`
      : `${COST_BREAKER}${jBest === null ? " (no pairwise judging)" : ""}`);
  }
  return {
    chosen: best.candidate,
    runnerUp,
    reason: `${tied.length} eligible candidates tie at ${level}${within}; ${best.candidate} is picked by ${breaker}${ignored}`,
  };
}

/**
 * Rank on judge opinion: pairwise win rate first, absolute mean as the
 * tie-break, cost last. Never reads success or reliability — there is none to
 * read, which is the only reason this mode exists.
 */
function pickJudgePreference(
  eligible: readonly CandidateRates[],
  standings: readonly JudgeStanding[],
  control: string | null,
  /** False when every candidate got the same absolute score; then it cannot rank. */
  absoluteDiscriminates: boolean,
  pairing?: Pairing | null,
): Pick {
  const byCandidate = new Map(standings.map((s) => [s.candidate, s]));
  const rankOf = (id: string): number | null => judgeValue(byCandidate.get(id), pairing, (x) => x.win_rate);
  const judged = eligible.filter((c) => {
    const s = byCandidate.get(c.candidate);
    return s !== undefined && (s.comparisons > 0 || s.absolute_scored > 0);
  });
  if (judged.length === 0) {
    return { chosen: null, reason: "no eligible candidate carries a judge verdict or score" };
  }
  const ranked = [...judged].sort((a, b) => {
    const sa = byCandidate.get(a.candidate)!;
    const sb = byCandidate.get(b.candidate)!;
    const win = (rankOf(b.candidate) ?? -1) - (rankOf(a.candidate) ?? -1);
    if (win !== 0) return win;
    const abs = absoluteDiscriminates ? (sb.absolute_mean ?? -1) - (sa.absolute_mean ?? -1) : 0;
    if (abs !== 0) return abs;
    const costA = a.generation_cost_per_success;
    const costB = b.generation_cost_per_success;
    if (costA !== null && costB !== null && costA !== costB) return costA - costB;
    return compareIds(a.candidate, b.candidate, control);
  });
  const best = ranked[0];
  const s = byCandidate.get(best.candidate)!;
  const absolute = absoluteDiscriminates
    ? `mean absolute score ${s.absolute_mean === null ? "n/a" : s.absolute_mean.toFixed(2)}`
    : "absolute scores ignored: they show no discrimination between candidates";
  if (judged.length === 1 && s.comparisons === 0) {
    return {
      chosen: best.candidate,
      reason:
        `only ${best.candidate} carried any judge evidence; every other candidate produced nothing gradable, ` +
        "so this is the last one standing, not a preference between candidates",
    };
  }
  if (!absoluteDiscriminates && s.comparisons === 0) {
    return {
      chosen: null,
      reason:
        "no usable judge evidence: no pairwise comparison, and the absolute scores are identical across candidates",
    };
  }
  // Every comparison a tie and no usable scale: the judge did not separate
  // them, and picking on id order would dress an arbitrary choice as a verdict.
  const separated =
    new Set(judged.map((c) => rankOf(c.candidate) ?? -1)).size > 1;
  if (judged.length > 1 && !separated && !absoluteDiscriminates) {
    return {
      chosen: null,
      reason: `the judge did not separate the candidates: ${s.wins}–${s.losses}–${s.ties} across ${s.comparisons} comparison(s) for each, and the absolute scores show no discrimination`,
    };
  }

  return {
    chosen: best.candidate,
    runnerUp: ranked[1]?.candidate,
    reason: isCompleteDesign(pairing)
      ? `highest judge preference: ${s.wins}–${s.losses}–${s.ties} over ${s.comparisons} comparison(s), ${absolute}. This ranks one model's opinion, not measured task success.`
      : `highest judge preference: Bradley-Terry score ${s.bt_score === null || s.bt_score === undefined ? "n/a" : pct(s.bt_score)} from ${s.wins}–${s.losses}–${s.ties} over ${s.comparisons} comparison(s) (${describePairing(pairing)}), ${absolute}. This ranks one model's opinion, not measured task success.`,
  };
}

function pickForMode(
  mode: OperatingMode,
  eligible: readonly CandidateRates[],
  control: string | null,
  mmd: number | null,
  standings: readonly JudgeStanding[],
  absoluteDiscriminates: boolean,
  pairing?: Pairing | null,
): Pick {
  switch (mode) {
    case "lowest-cost":
      return pickLowestCost(eligible, control, mmd);
    case "fastest-within-cost-ceiling":
      return pickFastest(eligible, control, mmd);
    case "highest-assurance":
      return pickHighestAssurance(eligible, control, standings, mmd, pairing);
    case "judge-preference":
      return pickJudgePreference(eligible, standings, control, absoluteDiscriminates, pairing);
  }
}

function compareToControl(
  chosen: string | null,
  control: string | null,
  mode: OperatingMode | null,
  candidates: readonly CandidateRates[],
): Recommendation["compared_to_control"] {
  if (!control) return null;
  if (!chosen) {
    return { beats_control: null, reason: `no chosen candidate to compare with control ${control}` };
  }
  if (chosen === control) {
    return { beats_control: false, reason: `chosen candidate is the control (${control})` };
  }
  const c = byId(candidates, chosen);
  const k = byId(candidates, control);
  if (!c || !k) {
    return { beats_control: null, reason: `control ${control} has no rates in this summary` };
  }
  switch (mode) {
    case "lowest-cost": {
      if (c.generation_cost_per_success === null || k.generation_cost_per_success === null) {
        return { beats_control: null, reason: "cost per success is undefined for chosen or control" };
      }
      return {
        beats_control: c.generation_cost_per_success < k.generation_cost_per_success,
        reason: `chosen $${c.generation_cost_per_success} vs control $${k.generation_cost_per_success} per successful task`,
      };
    }
    case "fastest-within-cost-ceiling": {
      if (c.p50_ms === null || k.p50_ms === null) {
        return { beats_control: null, reason: "p50 is undefined for chosen or control" };
      }
      return {
        beats_control: c.p50_ms < k.p50_ms,
        reason: `chosen p50 ${c.p50_ms} ms vs control ${k.p50_ms} ms`,
      };
    }
    case "highest-assurance":
      return {
        beats_control: rateSortValue(c.reliability) > rateSortValue(k.reliability),
        reason: `chosen reliability ${fmtRate(c.reliability)} vs control ${fmtRate(k.reliability)}`,
      };
    default:
      return { beats_control: null, reason: "no operating mode to compare against control" };
  }
}

function asOperatingMode(raw: string | null): OperatingMode | null {
  for (const mode of MODES) {
    if (mode === raw) return mode;
  }
  return null;
}

export function recommend(input: RecommendInput): Recommendation {
  const eligibility = resolveEligibility(input.requiredChecks, input.eligibility);
  const mode = asOperatingMode(input.operatingMode);
  const candidates = input.candidates;
  const filters: RecommendFilter[] = [];
  let removed = new Set<string>();
  const reasons: string[] = [];

  function runFilter(
    id: string,
    description: string,
    decide: (c: CandidateRates) => string | null,
  ): void {
    const next = applyFilter(id, description, candidates, removed, decide);
    filters.push(next.filter);
    removed = next.removed;
  }

  if (input.requiredChecks.length === 0 && mode !== JUDGE_MODE) {
    runFilter(
      "qualifying-success-criteria",
      "a candidate can qualify only when the step declares required checks; without them task success is undetermined and cannot gate cost or speed",
      (c) => `${c.candidate}: no required checks declared for this step`,
    );
  }

  if (eligibility.minimum_required_check_pass_rate !== null) {
    const min = eligibility.minimum_required_check_pass_rate;
    runFilter(
      "required-check-pass-rate",
      `required-check pass rate ≥ ${min}`,
      (c) =>
        meetsMin(c.required_check_pass_rate, min)
          ? null
          : infraOnly(c, c.required_check_pass_rate) ??
            `required-check pass rate ${fmtRate(c.required_check_pass_rate)} < ${min}`,
    );
  }

  if (eligibility.minimum_reliability !== null) {
    const min = eligibility.minimum_reliability;
    runFilter(
      "reliability",
      `reliability ≥ ${min}`,
      (c) =>
        meetsMin(c.reliability, min)
          ? null
          : infraOnly(c, c.reliability) ?? `reliability ${fmtRate(c.reliability)} < ${min}`,
    );
  }

  if (eligibility.minimum_all_trials_pass_rate !== null) {
    const min = eligibility.minimum_all_trials_pass_rate;
    runFilter(
      "all-trials-pass-rate",
      `pass^k (every trial of an input succeeds) ≥ ${min}`,
      (c) => {
        const r = passAllOf(c);
        return meetsMin(r, min) ? null : infraOnly(c, r) ?? `pass^k ${fmtRate(r)} < ${min}`;
      },
    );
  }

  if (eligibility.maximum_p95_ms !== null) {
    const max = eligibility.maximum_p95_ms;
    runFilter("p95-ceiling", `p95 completion time ≤ ${max} ms`, (c) => {
      if (c.p95_ms === null) return `p95 is not observable`;
      return c.p95_ms <= max ? null : `p95 ${c.p95_ms} ms > ${max} ms`;
    });
  }

  const costCeiling = eligibility.cost_ceiling_per_success_usd;
  if (mode === "fastest-within-cost-ceiling") {
    if (costCeiling === null) {
      reasons.push("operating mode fastest-within-cost-ceiling requires eligibility.cost_ceiling_per_success_usd");
    } else {
      runFilter(
        "cost-ceiling",
        `generation cost per successful task ≤ $${costCeiling}`,
        (c) => {
          if (c.generation_cost_per_success === null) return `cost per successful task is undefined`;
          return c.generation_cost_per_success <= costCeiling
            ? null
            : `$${c.generation_cost_per_success} > ceiling $${costCeiling}`;
        },
      );
    }
  }

  const eligibleRates = candidates.filter((c) => !removed.has(c.candidate));
  const eligible = eligibleRates.map((c) => c.candidate);

  let chosen: string | null = null;
  let runnerUp: string | undefined;
  if (!mode) {
    reasons.push(
      input.operatingMode
        ? `unknown operating_mode "${input.operatingMode}"`
        : "no operating_mode declared",
    );
  } else if (mode === "fastest-within-cost-ceiling" && costCeiling === null) {
    // already noted; do not pick
  } else if (eligibleRates.length === 0) {
    reasons.push("no candidate passed eligibility gates");
  } else {
    const pick = pickForMode(
      mode,
      eligibleRates,
      input.controlCandidate,
      input.mmd,
      input.judge ?? [],
      input.absoluteDiscriminates ?? true,
      input.pairing,
    );
    chosen = pick.chosen;
    runnerUp = pick.runnerUp;
    reasons.push(pick.reason);
  }

  if (chosen === null && !reasons.some((r) => r.includes("no candidate") || r.includes("operating_mode") || r.includes("requires eligibility"))) {
    reasons.push("selector could not choose a candidate");
  }

  let firmness: RecommendationFirmness;
  let firmnessReasons: string[] = [];
  let evidence: FirmnessEvidence | null = null;
  const uneven = unevenSampleReason(input.trials ?? [], eligible);
  const unevenReasons = uneven === null ? [] : [uneven];
  if (chosen === null || mode === null) firmness = "needs-review";
  else if (mode === JUDGE_MODE) {
    // Capped on purpose: no deterministic check ran, so nothing here is firm.
    firmness = "directional";
    // No duel between the two (absolute scoring only): nothing to compare.
    const duel = runnerUp === undefined ? null : judgePairByInput(input.trials ?? [], chosen, runnerUp);
    const versus = duel !== null && duel.compared > 0 ? duel : null;
    evidence = { gates: [], versus_runner_up: versus };
    firmnessReasons = [
      input.requiredChecks.length === 0
        ? "judge-preference: this step declares no required check, so task success is undetermined for every candidate and this ranking rests entirely on the judge model"
        : "judge-preference: the ranking rests on the judge model, not on the required checks",
      ...input.directionality.reasons,
      ...unevenReasons,
      ...(versus === null && runnerUp !== undefined && !isCompleteDesign(input.pairing)
        ? [neverMet(chosen, runnerUp, input.pairing!, input.judge ?? [])]
        : []),
      ...(isCompleteDesign(input.pairing)
        ? []
        : partialPairingGaps(chosen, runnerUp, eligible, input.judge ?? [], input.trials ?? [], input.pairingCut ?? [])),
      ...(versus === null || (versus.significant && versus.a_better > versus.b_better)
        ? []
        : [
            `${chosen} and ${runnerUp} cannot be told apart by the judge: preferred ${chosen} on ${versus.a_better} input(s), ${runnerUp} on ${versus.b_better}, tied on ${versus.same} (sign test p ${fmtP(versus.p_value)})`,
          ]),
    ];
  } else {
    const judged = judgeFirmness(byId(candidates, chosen)!, runnerUp, mode, eligibility, input.trials ?? []);
    evidence = judged.evidence;
    firmnessReasons = [...input.directionality.reasons, ...unevenReasons, ...judged.reasons];
    firmness = firmnessReasons.length > 0 ? "directional" : "firm";
  }
  reasons.push(...firmnessReasons);

  const standingOf = new Map((input.judge ?? []).map((s) => [s.candidate, s]));
  const tradeoffs: CandidateTradeoff[] = candidates.map((c) => ({
    candidate: c.candidate,
    eligible: eligible.includes(c.candidate),
    ...(mode === JUDGE_MODE && standingOf.has(c.candidate)
      ? {
          judge: {
            win_rate: standingOf.get(c.candidate)!.win_rate,
            wins: standingOf.get(c.candidate)!.wins,
            comparisons: standingOf.get(c.candidate)!.comparisons,
            absolute_mean: standingOf.get(c.candidate)!.absolute_mean,
            ...(isCompleteDesign(input.pairing) ? {} : { bt_score: standingOf.get(c.candidate)!.bt_score ?? null }),
          },
        }
      : {}),
    generation_cost_per_success: c.generation_cost_per_success,
    p50_ms: c.p50_ms,
    p95_ms: c.p95_ms,
    reliability: c.reliability,
    required_check_pass_rate: c.required_check_pass_rate,
    task_success_rate: c.task_success_rate,
    all_trials_pass_rate: passAllOf(c),
  }));

  return {
    rule_version: SELECT_RULE_VERSION,
    operating_mode: input.operatingMode,
    control_candidate: input.controlCandidate,
    eligibility,
    filters,
    eligible,
    tradeoffs,
    chosen,
    compared_to_control: compareToControl(chosen, input.controlCandidate, mode, candidates),
    firmness,
    firmness_reasons: firmnessReasons,
    evidence,
    reasons,
    closest: mode && eligibleRates.length === 0 ? closestOf(candidates, filters) : null,
  };
}

/** pass^k; a summary written before the field existed reads as undefined, never as a pass. */
function passAllOf(c: CandidateRates): Rate {
  return c.all_trials_pass_rate ?? { value: null, numerator: 0, denominator: 0 };
}

/** Distinct inputs a candidate has classified trials on. */
function inputsOf(trials: readonly TrialRow[], candidate: string): number {
  return new Set(
    trials
      .filter((t) => t.candidate === candidate && (t.task_outcome === "success" || t.task_outcome === "failure"))
      .map((t) => t.input),
  ).size;
}

/**
 * Wilson interval on a gated rate. Trials of one input are not independent
 * evidence, so when trials repeat inputs the count is scaled down to the
 * number of inputs (k·n_in/n): conservative, and exact when trials = 1.
 */
function gateInterval(
  gate: GateInterval["gate"],
  rate: Rate,
  threshold: number,
  inputs: number,
): GateInterval | null {
  if (rate.value === null) return null;
  const n = inputs > 0 ? Math.min(rate.denominator, inputs) : rate.denominator;
  const successes = rate.value * n;
  const ci = wilson(successes, n);
  if (!ci) return null;
  return { gate, threshold, successes: Math.round(successes * 100) / 100, n, low: ci.low, high: ci.high };
}

/**
 * Firm needs two things the point estimates cannot show:
 *   - every declared gate still holds at the low end of the chosen
 *     candidate's 95% interval — passing 30 of 30 is consistent with a true
 *     rate near 0.89, so a gate of 1.0 can never be firm;
 *   - highest-assurance: the chosen beats the runner-up on task success by an
 *     exact sign test over inputs. Indistinguishable candidates picked by the
 *     judge or by cost stay directional.
 */
function judgeFirmness(
  chosen: CandidateRates,
  runnerUp: string | undefined,
  mode: OperatingMode,
  eligibility: EligibilityThresholds,
  trials: readonly TrialRow[],
): { reasons: string[]; evidence: FirmnessEvidence } {
  const reasons: string[] = [];
  const inputs = inputsOf(trials, chosen.candidate);
  const gates = [
    eligibility.minimum_required_check_pass_rate === null
      ? null
      : gateInterval("required-check-pass-rate", chosen.required_check_pass_rate, eligibility.minimum_required_check_pass_rate, inputs),
    eligibility.minimum_reliability === null
      ? null
      : gateInterval("reliability", chosen.reliability, eligibility.minimum_reliability, inputs),
    eligibility.minimum_all_trials_pass_rate === null
      ? null
      : gateInterval("all-trials-pass-rate", passAllOf(chosen), eligibility.minimum_all_trials_pass_rate, inputs),
  ].filter((g): g is GateInterval => g !== null);
  for (const g of gates) {
    if (clearsGate(g.low, g.threshold)) continue;
    const never = g.threshold >= 1 ? `; a gate of ${g.threshold} can never be firm, declare one such as 0.95` : "";
    reasons.push(
      `${chosen.candidate}: ${g.gate} ${g.successes}/${g.n} has a 95% interval down to ${g.low.toFixed(3)}, below the gate ${g.threshold}${never}`,
    );
  }

  let versus: PairedComparison | null = null;
  if (mode === "highest-assurance" && runnerUp !== undefined) {
    versus = pairByInput(trials, chosen.candidate, runnerUp);
    const wins = versus.significant && versus.a_better > versus.b_better;
    if (!wins) {
      reasons.push(
        `${chosen.candidate} and ${runnerUp} cannot be told apart on task success: ${chosen.candidate} did better on ${versus.a_better} input(s), ${runnerUp} on ${versus.b_better}, equal on ${versus.same} (sign test p ${fmtP(versus.p_value)})`,
      );
    }
  }
  return { reasons, evidence: { gates, versus_runner_up: versus } };
}

const costSortValue = (c: CandidateRates): number => c.generation_cost_per_success ?? Number.POSITIVE_INFINITY;

/** The gated-out candidate nearest to qualifying: see ClosestCandidate. Null when there is nobody to rank. */
function closestOf(candidates: readonly CandidateRates[], filters: readonly RecommendFilter[]): ClosestCandidate | null {
  const ranked = [...candidates].sort(
    (a, b) =>
      rateSortValue(b.required_check_pass_rate) - rateSortValue(a.required_check_pass_rate) ||
      rateSortValue(b.reliability) - rateSortValue(a.reliability) ||
      costSortValue(a) - costSortValue(b),
  );
  const best = ranked[0];
  if (best === undefined) return null;
  return {
    candidate: best.candidate,
    reason: `no candidate passed the gates; the closest is ${best.candidate}, with required-check pass rate ${fmtRate(best.required_check_pass_rate)} and reliability ${fmtRate(best.reliability)}`,
    gated_by: filters.flatMap((f) => f.removed.filter((r) => r.candidate === best.candidate).map((r) => r.reason)),
  };
}

/** Convenience for run/report: freeze-time thresholds live on the manifest when present. */
export function recommendFromCanon(
  manifest: {
    operating_mode: string | null;
    control_candidate: string | null;
    minimum_meaningful_difference: number | null;
    evaluators: { required_checks: string[] };
    eligibility?: EligibilityThresholds;
    decision?: "scorecard";
    judge?: { pairing?: Pairing };
  },
  summary: { candidates: CandidateRates[]; directionality: Directionality; pairing_cut?: ReadonlyArray<{ input: string; rounds_played: number }> },
  /** Judge standings are derived from the trial rows; only judge-preference reads them. */
  trials: readonly TrialRow[] = [],
): Recommendation {
  // Firmness is a select-time rule: recompute it so a summary written under an
  // older rule cannot carry a stale label.
  const inputs = new Set(trials.map((t) => t.input)).size;
  // Summaries written before pass^k existed lack it; the rows still have it.
  const candidates = summary.candidates.map((c) =>
    c.all_trials_pass_rate !== undefined || trials.length === 0
      ? c
      : { ...c, all_trials_pass_rate: allTrialsPassRate(trials.filter((t) => t.candidate === c.candidate)) },
  );
  if (manifest.decision === "scorecard") {
    return scorecardRecommendation({ operatingMode: manifest.operating_mode, controlCandidate: manifest.control_candidate, candidates });
  }
  return recommend({
    trials,
    judge: judgeStandings(trials),
    absoluteDiscriminates: judgeDiscrimination(trials).discriminates,
    pairing: manifest.judge?.pairing ?? null,
    ...(summary.pairing_cut?.length ? { pairingCut: summary.pairing_cut } : {}),
    operatingMode: manifest.operating_mode,
    controlCandidate: manifest.control_candidate,
    requiredChecks: manifest.evaluators.required_checks,
    eligibility: manifest.eligibility,
    mmd: manifest.minimum_meaningful_difference,
    directionality: inputs > 0 ? directionality(inputs, manifest.minimum_meaningful_difference) : summary.directionality,
    candidates,
  });
}
