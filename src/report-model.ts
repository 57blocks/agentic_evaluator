/**
 * What a report says, separated from how it looks.
 *
 * Two renderers present a run: `report.html` (string templates, written next
 * to the run, opens offline) and the dashboard's React report page (which can
 * export itself to HTML). They must never disagree — not on a number, and not
 * on the wording that carries a decision: "no eligible candidate" rather than
 * a blank, a gated candidate named with its reason, a judge preference shown
 * beside the recommendation and never inside it. So every derived number and
 * every decided sentence is computed here, once, and both renderers read it.
 *
 * Pure: takes rows already read from disk, returns plain JSON-safe data.
 */

import path from "node:path";
import fs from "node:fs/promises";
import { modelRefOf } from "./adapters/types.js";
import { newSpend, reusedCost, type CostLedger } from "./canon/cost.js";
import type { EvaluationRow, TrialRow } from "./canon/rows.js";
import type { CanonSummary } from "./canon/write.js";
import { CHECK_SCORE_BREAKER, pickedOnCost, type Recommendation } from "./canon/select.js";
import type { E2eValidation } from "./canon/e2e.js";
import { unobservedSummary } from "./canon/e2e-cost.js";
import { lostSummary } from "./canon/e2e-lost.js";
import { lineDiff, type DiffLine } from "./report-diff.js";
import { fillTemplate } from "./prompt-template.js";
import { judgeStandings } from "./canon/judge-standings.js";
import { describePairing, isCompleteDesign } from "./canon/pairing.js";
export { SIDE_BY_SIDE_MAX_INPUTS, sideBySideOf, type SideBySideRow } from "./report-side-by-side.js";
import type { RunPromptsAbout } from "./canon/about.js";
import { itemStats } from "./canon/item-stats.js";
import { percentile } from "./canon/rates.js";
import { judgeDiscrimination } from "./canon/discrimination.js";
import { judgeStability, stabilityLine } from "./canon/votes.js";
import { humanRecord, judgeAgreement, reviewQueue, type Agreement, type HumanRecord } from "./canon/review.js";
import { dimensionKeys, profiles, scoreDistribution, scoreSummary, type CandidateProfile, type ScoreBlock, type SummaryRow } from "./report-charts.js";
import type { RawOutput } from "./report-evidence.js";
import type { RunBundle } from "./report-v2.js";
import type { WorkflowRecord } from "./canon/workflow.js";
import { planFromRun, routeVia, type PlanStep } from "./test-plan.js";
import type { WorkflowDigest } from "./workflow-report-model.js";
import { newSpendNote, NO_PICK, plural, SCORECARD_PICK, sha8 } from "./report-format.js";
import { measureSlices, sliceRows, type MeasureSliceRow, type SliceRow } from "./report-slices.js";
import { measureStats, type MeasureStats } from "./canon/measures.js";
import { headlineBoard, type HeadlineEntry } from "./canon/headline.js";
import { partBoard, type PartBoard } from "./canon/parts.js";
import { claimBoard, type ClaimRow } from "./code-review/claims.js";
import { costSuccessChart, gateNotesOf, type CostSuccessChart } from "./report-scatter.js";
import type { RunAbout } from "./canon/about.js";
import type { CandidateDef } from "./canon/types.js";
import { NO_JUDGE } from "./types.js";
import {
  FIRMNESS_LABEL, firmnessNote, gateRows, judgeColumnNote, judgeContextOf, judgeNote, type JudgeContext, modeLabel, preferencePairingNote, nameOutputs, recommendationSentence, type GateRow,
} from "./report-copy.js";

export { fmtCost, fmtPct, fmtScore, fmtSec, fmtUsd, sha8, stateTone } from "./report-format.js";

// ── candidates ─────────────────────────────────────────────────────────────

export interface CandidateView {
  id: string;
  model: string;
  deployment: string;
  attempts: number;
  checkPass: number;
  checkExecuted: number;
  /** Mean score the required check reported (0–1); null when it reports none. */
  checkScore: number | null;
  /** The check's measures over this candidate's graded trials, input as the unit; empty when it reported none. */
  checkMeasures: MeasureStats;
  winRate: number | null;
  comparisons: number;
  absolute: number | null;
  costPerSuccess: number | null;
  /** False when any attempt's generation spend was not reported (cost source "none"). */
  costObserved: boolean;
  /**
   * Set only when cost per success is unknown because some spend went
   * unreported: the reported spend alone per success. A floor — the missing
   * calls can only add to it. The selector never ranks on it.
   */
  costPerSuccessFloor: number | null;
  p50: number | null;
  states: Array<[string, number]>;
  outcomes: { success: number; failure: number; undetermined: number };
  /** Pairwise wins, losses, ties, from the rows the win rate is computed on. */
  record: { wins: number; losses: number; ties: number };
  /** Attempts that completed normally, of all attempts. */
  completed: { ok: number; total: number };
  /** Blind human review record; null when nobody reviewed this run. */
  human: HumanRecord | null;
  /** The candidate's own prompt template, when it declares one; null means the step's. */
  promptFile: string | null;
  /** The candidate's system prompt, when it declares one. */
  system: string | null;
}

/**
 * Candidates that differ in prompt template or system prompt are a prompt
 * comparison: the model is the same on every row, so each row must say which
 * prompt it ran. One model-only row is not a comparison; neither are rows
 * that all declare the same prompt.
 */
export function promptVariantsOf(views: readonly CandidateView[]): boolean {
  const prompts = new Set(views.map((v) => `${v.promptFile ?? ""}\u0000${v.system ?? ""}`));
  return prompts.size > 1;
}

/** One prompt variant of the shared model: what it sends, and how that departs from the step's template. */
export interface PromptVariant {
  id: string;
  /** The template file this candidate sends: its own, else the step's. */
  file: string | null;
  own: boolean;
  text: string | null;
  /** Against the step's template; null when the candidate sends the step's, or a text is missing. */
  diff: DiffLine[] | null;
  system: string | null;
  /** The request this candidate's prompt became on the run's first input; null when the input or template is not at hand. */
  request: PromptRequest | null;
}

/** One call, as the provider saw it: a system message when the candidate has one, then the filled template. */
export interface PromptRequest {
  input: string;
  messages: Array<{ role: "system" | "user"; content: string }>;
  /** True when the template was frozen by this run and the input file still hashes as the run recorded: exactly what was sent. */
  exact: boolean;
}

/** The chat-completions message list a model candidate is sent: `{{input}}` filled once, as adapters/model-api does. */
export function promptRequestOf(
  template: string | null,
  system: string | null,
  prompts: Pick<RunPromptsAbout, "sampleInput" | "source">,
): PromptRequest | null {
  const sample = prompts.sampleInput;
  if (template === null || sample === null) return null;
  return {
    input: sample.id,
    messages: [...(system !== null ? [{ role: "system" as const, content: system }] : []), { role: "user" as const, content: fillTemplate(template, sample.text) }],
    exact: prompts.source === "frozen" && sample.matchesRun,
  };
}

/**
 * A prompt comparison: every candidate is the same model, called the same way,
 * and what differs is the prompt. The report then leads with the prompts —
 * the model line would say the same thing three times.
 */
export interface PromptComparison {
  model: string;
  /** Route and settings, shared by every candidate. */
  via: string;
  step: { file: string | null; text: string | null };
  variants: PromptVariant[];
  /** Where the texts came from: this run's manifest, or the task's files as they are now. */
  source: RunPromptsAbout["source"];
}

export function promptComparisonOf(b: RunBundle, views: readonly CandidateView[]): PromptComparison | null {
  if (views.length < 2 || !promptVariantsOf(views)) return null;
  const defs = views.map((v) => b.manifest.candidates[v.id]);
  if (defs.some((d) => d === undefined || d.cli || d.adapter === "agent-cli")) return null;
  const sameCall = (d: CandidateDef): string =>
    JSON.stringify([modelRefOf(d), d.provider_route ?? null, d.base_url ?? null, d.generation_settings ?? null]);
  if (new Set(defs.map((d) => sameCall(d!))).size > 1) return null;
  const prompts: RunPromptsAbout = b.prompts ?? { stepFile: null, files: {}, source: "none", sampleInput: null };
  const stepText = prompts.stepFile ? prompts.files[prompts.stepFile] ?? null : null;
  return {
    model: modelRefOf(defs[0]!),
    via: routeVia(defs[0]!),
    step: { file: prompts.stepFile, text: stepText },
    variants: views.map((v) => {
      const own = v.promptFile !== null;
      const file = v.promptFile ?? prompts.stepFile;
      const text = file ? prompts.files[file] ?? null : null;
      const diff = own && text !== null && stepText !== null && text !== stepText ? lineDiff(stepText, text) : null;
      return { id: v.id, file, own, text, diff, system: v.system, request: promptRequestOf(text, v.system, prompts) };
    }),
    source: prompts.source,
  };
}

/**
 * Why the recommendation won, in the judge's words: its overall reason on a
 * duel the chosen candidate won — against the runner-up when there is one —
 * with the judge's "Output A/B" replaced by the candidates' names. Null when
 * no judged duel says so, and null whenever the judge's favourite is not the
 * recommendation: the recommendation is made by gates and operating mode, and
 * a judge's reason under a pick the judge did not make would read as its cause.
 */
export function verdictWhy(b: RunBundle): string | null {
  const chosen = b.recommendation.chosen;
  if (!chosen) return null;
  const favourite = judgeFavourite(b);
  if (favourite === null || !favourite.sole || favourite.candidate !== chosen) return null;
  // The check's own score broke the tie: the judge's reason is not why it won.
  if (b.recommendation.reasons.some((r) => r.includes(CHECK_SCORE_BREAKER))) return null;
  const ranked = duelStandings(b);
  const runnerUp = b.recommendation.evidence?.versus_runner_up?.b ?? ranked.find((s) => s.candidate !== chosen)?.candidate ?? null;
  const won = b.evaluations.filter((e) => {
    if (e.subject.kind !== "pair" || e.state !== "pass" || !e.evidence) return false;
    const winner = e.overall === "a" ? e.subject.a : e.overall === "b" ? e.subject.b : null;
    return winner === chosen;
  });
  const other = (e: EvaluationRow): string | null => (e.subject.kind === "pair" ? (e.subject.a === chosen ? e.subject.b : e.subject.a) : null);
  const pick = won.find((e) => other(e) === runnerUp) ?? won[0];
  if (!pick || pick.subject.kind !== "pair") return null;
  const text = nameOutputs(pick.evidence ?? "", pick.subject.a, pick.subject.b);
  const inputs = Object.keys(b.manifest.test_set.inputs ?? {}).length;
  return inputs > 1 ? `On ${pick.subject.input}, against ${other(pick)}: ${text}` : `Against ${other(pick)}: ${text}`;
}

/**
 * The judge's Bradley-Terry score per candidate (0–100), when the run's
 * pairing did not compare every pair; null under all-pairs, where the raw rate
 * is fair. Read from the same standings the selector ranks on
 * (canon/judge-standings.ts, over the trial rows), so the page and the pick
 * cannot disagree on who the judge put ahead.
 */
export function judgeFit(b: RunBundle): Map<string, number> | null {
  if (isCompleteDesign(b.manifest.judge.pairing)) return null;
  return new Map(
    judgeStandings(b.trials)
      .filter((s) => s.bt_score !== null && s.bt_score !== undefined)
      .map((s) => [s.candidate, s.bt_score! * 100]),
  );
}

/**
 * A candidate's pairwise record, counted from the same evaluation rows the
 * win rate is: wins, losses and ties, where a tie is a duel whose two orders
 * disagreed. `rate` counts a tie as half, so 3–0–3 is always 75% — unless
 * `fit` is given (a partial pairing, `judgeFit`): the rate is then the
 * candidate's Bradley-Terry score.
 */
export function duelRecord(
  candidate: string,
  rows: readonly EvaluationRow[],
  fit: ReadonlyMap<string, number> | null = null,
): { wins: number; losses: number; ties: number; comparisons: number; rate: number | null } {
  let wins = 0;
  let losses = 0;
  let ties = 0;
  for (const r of rows) {
    if (r.evaluator !== "pairwise-swap" || r.state !== "pass" || r.subject.kind !== "pair") continue;
    const { a, b } = r.subject;
    if (a !== candidate && b !== candidate) continue;
    const side = a === candidate ? "a" : "b";
    if (r.overall === side) wins += 1;
    else if (r.overall === "tie") ties += 1;
    else losses += 1;
  }
  const comparisons = wins + losses + ties;
  const raw = comparisons > 0 ? ((wins + ties / 2) / comparisons) * 100 : null;
  return { wins, losses, ties, comparisons, rate: fit && comparisons > 0 ? fit.get(candidate) ?? raw : raw };
}

function costFloor(costPerSuccess: number | null, own: readonly TrialRow[], successes: number): number | null {
  if (costPerSuccess !== null || successes === 0) return null;
  const reported = own.filter((t) => t.cost.source !== "none").reduce((s, t) => s + t.cost.generation, 0);
  return reported > 0 ? reported / successes : null;
}

export function candidateViews(b: RunBundle): CandidateView[] {
  const fit = judgeFit(b);
  return b.summary.candidates.map((c) => {
    const own = b.trials.filter((t) => t.candidate === c.candidate);
    const def = b.manifest.candidates[c.candidate];
    const deployments = [...new Set(own.map((t) => t.deployment_ref).filter((d): d is string => d !== null))];
    const abs = own.map((t) => t.judge.absolute_overall).filter((v): v is number => v !== null);
    const duel = duelRecord(c.candidate, b.evaluations, fit);
    const attempts = Object.values(c.completion_states).reduce((n, k) => n + k, 0);
    return {
      id: c.candidate,
      model: def ? modelRefOf(def) : c.candidate,
      deployment: deployments.join(", ") || "—",
      attempts: c.valid_attempts,
      checkPass: c.check_states.pass,
      checkExecuted: c.check_states.pass + c.check_states.fail,
      checkScore: c.required_check_score ?? null,
      checkMeasures: measureStats(own, c.candidate),
      winRate: duel.rate,
      comparisons: duel.comparisons,
      absolute: abs.length ? abs.reduce((s, v) => s + v, 0) / abs.length : null,
      costPerSuccess: c.generation_cost_per_success,
      costObserved: own.every((t) => t.cost.source !== "none"),
      costPerSuccessFloor: costFloor(c.generation_cost_per_success, own, c.outcomes.success),
      p50: c.p50_ms,
      states: Object.entries(c.completion_states).filter(([, n]) => n > 0),
      outcomes: c.outcomes,
      record: { wins: duel.wins, losses: duel.losses, ties: duel.ties },
      completed: { ok: c.completion_states.success ?? 0, total: attempts },
      human: b.reviews && b.reviews.length > 0 ? humanRecord(c.candidate, b.reviews) : null,
      promptFile: def?.prompt_file ?? null,
      system: def?.system ?? null,
    };
  });
}

// ── the verdict's wording ─────────────────────────────────────────────────

/** The plain-language recommendation, one paragraph. */
export function verdictText(b: RunBundle): string {
  return recommendationSentence(b.recommendation);
}

/** Why the recommendation is as firm as it is. */
export function subtitleReasons(rec: Recommendation, directionality: { reasons: string[] }): string[] {
  // A recommendation.json written before select-v4 has no firmness_reasons.
  return rec.firmness === "directional" ? rec.firmness_reasons ?? directionality.reasons : rec.reasons;
}

export interface JudgeFavourite {
  candidate: string;
  wins: number;
  losses: number;
  ties: number;
  comparisons: number;
  /** Strictly ahead of every other candidate; false when the top is shared. */
  sole: boolean;
  /** The judge preferred someone other than the recommendation. */
  disagrees: boolean;
}

/**
 * The judge's top pick by win rate (the Bradley-Terry score under a partial pairing), or null when nothing was compared — or
 * when nobody led. A favourite picked out of a tie is an artefact of sort
 * order, and naming it would put a preference in the judge's mouth.
 */
export function judgeFavourite(b: RunBundle): JudgeFavourite | null {
  const [best, second] = duelStandings(b);
  if (!best) return null;
  const chosen = b.recommendation.chosen;
  return {
    candidate: best.candidate,
    wins: best.wins,
    losses: best.losses,
    ties: best.ties,
    comparisons: best.comparisons,
    sole: !second || (second.rate ?? -1) < (best.rate ?? -1),
    disagrees: chosen !== null && best.candidate !== chosen,
  };
}

/**
 * Every compared candidate ranked by `duelRecord`'s rate — the one the
 * candidate table prints — so the judge's favourite and the table can never
 * disagree on who is ahead. (`judgeStandings` counts a tie as a loss; this
 * page counts it as half, and must do so everywhere.)
 */
function duelStandings(b: RunBundle): Array<{ candidate: string } & ReturnType<typeof duelRecord>> {
  const order = [...new Set(b.trials.map((t) => t.candidate))];
  const fit = judgeFit(b);
  return order
    .map((candidate) => ({ candidate, ...duelRecord(candidate, b.evaluations, fit) }))
    .filter((s) => s.comparisons > 0)
    .sort((a, z) => (z.rate ?? -1) - (a.rate ?? -1));
}

/** Said by the selector when scores inside the minimum meaningful difference were not allowed to rank. */
const SCORES_COUNTED_EQUAL = "counted as equal";

/**
 * Why the judge's sole favourite is not the recommendation, short enough for
 * a grid cell: the two check scores, when the selector says the score ranked
 * before the judge. Null when the favourite is the pick, when a gate removed
 * it (the page says that already), and when the score did not decide — the
 * reason is then the operating mode's, and the verdict text gives it.
 */
export function passedOverReason(
  rec: Pick<Recommendation, "chosen" | "eligible" | "reasons">,
  favourite: string | null,
  checkScores: ReadonlyMap<string, number | null>,
): string | null {
  if (favourite === null || rec.chosen === null || favourite === rec.chosen) return null;
  if (!rec.eligible.includes(favourite)) return null;
  const byScore = rec.reasons.some((r) => r.includes(CHECK_SCORE_BREAKER) && !r.includes(SCORES_COUNTED_EQUAL));
  const own = checkScores.get(favourite) ?? null;
  const chosen = checkScores.get(rec.chosen) ?? null;
  if (!byScore || own === null || chosen === null || own >= chosen) return null;
  return `check score ${Math.round(own * 100)}% < ${Math.round(chosen * 100)}%`;
}

/** Headline facts under the recommendation: cost, check pass rate, firmness. */
export function verdictFacts(rec: Recommendation, chosenView: CandidateView | undefined): string[] {
  if (!rec.chosen || !chosenView) return [];
  return [
    !chosenView.costObserved
      ? "cost per success unobserved"
      : chosenView.costPerSuccess != null ? `$${chosenView.costPerSuccess.toFixed(4)} per success` : null,
    chosenView.checkExecuted > 0 ? `required check ${chosenView.checkPass}/${chosenView.checkExecuted} passed` : null,
    chosenView.checkScore !== null ? `check score ${Math.round(chosenView.checkScore * 100)}%` : null,
  ].filter((x): x is string => x !== null);
}

export function evaluatorErrorSubject(e: EvaluationRow): string {
  return e.subject.kind === "pair"
    ? `${e.subject.a} vs ${e.subject.b} · ${e.subject.input}`
    : `${e.subject.candidate} · ${e.subject.input} · t${e.subject.trial}`;
}

/** Candidates with at least one trial whose generation spend was not reported. */
export function unobservedCostCandidates(trials: readonly TrialRow[]): string[] {
  return [...new Set(trials.filter((t) => t.cost.source === "none").map((t) => t.candidate))].sort();
}

/** The ratio of evaluation spend to generation spend, what of the total was reused, and why per-success cost may be undefined. */
export function ledgerNote(led: CostLedger, trials: readonly TrialRow[], reusedUsd = 0): string {
  const ratio =
    led.generation > 0
      ? `Evaluation spend is ${((led.judging + led.scoring + led.retries) / led.generation).toFixed(1)}× generation spend. `
      : "";
  const unobserved = unobservedCostCandidates(trials);
  const undefinedCps =
    unobserved.length > 0
      ? `Generation cost was not observed for ${unobserved.join(", ")}, so the totals are a lower bound and cost per success is undefined.`
      : led.cost_per_success === null
        ? "No task succeeded, so cost per success is undefined."
        : "";
  const reused = reusedUsd > 0 ? `The total is what this evidence cost to make: ${newSpendNote(led.total, reusedUsd)}. ` : "";
  return (reused + ratio + undefinedCps).trim();
}

// ── dimension preference ──────────────────────────────────────────────────

export interface PreferenceTable {
  dims: string[];
  /** Sorted by overall preference, best first. `null` means that pair never met on that dimension. */
  rows: Array<{ candidate: string; cells: Array<number | null> }>;
}

/**
 * Per-dimension pairwise win rate, 0–100, tie counts 0.5. A 50 means
 * "indistinguishable", not "no data" — an empty cell is what no data looks
 * like. Judge opinion, shown next to the recommendation, never inside it.
 */
export function dimensionPreference(
  evaluations: readonly EvaluationRow[],
  /** The judge's Bradley-Terry scores (`judgeFit`) under a partial pairing: rows follow them, as the candidate table does. */
  fit: ReadonlyMap<string, number> | null = null,
): PreferenceTable | null {
  const duels = evaluations.filter((e) => e.subject.kind === "pair" && e.state === "pass" && e.dimensions);
  if (duels.length === 0) return null;

  const dims = [...new Set(duels.flatMap((d) => Object.keys(d.dimensions ?? {})))];
  const tally = new Map<string, Map<string, { points: number; duels: number }>>();
  const bump = (candidate: string, dim: string, points: number): void => {
    const row = tally.get(candidate) ?? new Map<string, { points: number; duels: number }>();
    const cell = row.get(dim) ?? { points: 0, duels: 0 };
    row.set(dim, { points: cell.points + points, duels: cell.duels + 1 });
    tally.set(candidate, row);
  };

  for (const duel of duels) {
    if (duel.subject.kind !== "pair") continue;
    const { a, b } = duel.subject;
    for (const [dim, winner] of Object.entries(duel.dimensions ?? {})) {
      if (winner !== "a" && winner !== "b" && winner !== "tie") continue;
      bump(a, dim, winner === "a" ? 1 : winner === "tie" ? 0.5 : 0);
      bump(b, dim, winner === "b" ? 1 : winner === "tie" ? 0.5 : 0);
    }
  }

  const rate = (candidate: string, dim: string): number | null => {
    const cell = tally.get(candidate)?.get(dim);
    return cell && cell.duels > 0 ? (cell.points / cell.duels) * 100 : null;
  };
  const overall = (candidate: string): number => {
    const cells = [...(tally.get(candidate)?.values() ?? [])];
    const duelCount = cells.reduce((s, c) => s + c.duels, 0);
    return duelCount === 0 ? -1 : (cells.reduce((s, c) => s + c.points, 0) / duelCount) * 100;
  };

  const rank = (candidate: string): number => (fit ? fit.get(candidate) ?? -1 : overall(candidate));
  const rows = [...tally.keys()]
    .sort((x, y) => rank(y) - rank(x))
    .map((candidate) => ({ candidate, cells: dims.map((d) => rate(candidate, d)) }));
  return { dims, rows };
}

// ── GAPS.md ────────────────────────────────────────────────────────────────

export interface GapLine {
  kind: "item" | "heading";
  text: string;
}

/** Bullet items, and — for the workflow page — `##` section headings. */
/** Below this share of agreeing pairs, a judge's verdicts are not yet trusted for this rubric. */
const JUDGE_AGREEMENT_FLOOR = 0.9;

export interface ReviewSummary {
  reviewers: string[];
  /** Pairs with a human verdict, of the pairs the queue offers. */
  reviewed: number;
  pairs: number;
  /** Judge vs human, when a judge also compared these pairs. */
  agreement: Agreement | null;
}

export function reviewSummary(b: RunBundle): ReviewSummary | null {
  const reviews = b.reviews ?? [];
  if (reviews.length === 0) return null;
  const agreement = judgeAgreement(reviews, b.evaluations);
  return {
    reviewers: [...new Set(reviews.map((r) => r.reviewer))].sort(),
    reviewed: new Set(reviews.map((r) => (r.subject.kind === "pair" ? `${r.subject.input}|${r.subject.a}|${r.subject.b}` : ""))).size,
    pairs: reviewQueue(b.trials, { includeFailed: true }).length,
    agreement: agreement.overall.total > 0 ? agreement : null,
  };
}

/** GAPS lines about human review, derived at render time; GAPS.md on disk is never rewritten. */
export function reviewGapLines(review: ReviewSummary | null): GapLine[] {
  if (!review) return [];
  const lines: GapLine[] = [
    {
      kind: "item",
      text: `human review: ${review.reviewed} of ${review.pairs} pairs reviewed (${review.reviewers.join(", ")}); human verdicts inform the report and do not enter the recommendation.`,
    },
  ];
  const a = review.agreement?.overall;
  if (a && a.agree / a.total < JUDGE_AGREEMENT_FLOOR) {
    lines.push({
      kind: "item",
      text: `judge calibration: the judge agrees with the human on ${a.agree} of ${a.total} pairs, below ${JUDGE_AGREEMENT_FLOOR * 100}%; treat its verdicts on this rubric as uncalibrated.`,
    });
  }
  return lines;
}

export function gapLines(gaps: string, withHeadings: boolean): GapLine[] {
  return gaps.split("\n").flatMap((l): GapLine[] => {
    if (l.startsWith("- ")) return [{ kind: "item", text: l.slice(2) }];
    if (withHeadings && l.startsWith("## ")) return [{ kind: "heading", text: l.slice(3) }];
    return [];
  });
}

// ── the step report, as data ──────────────────────────────────────────────

export interface CandidateRow extends CandidateView {
  isControl: boolean;
  gated: boolean;
  chosen: boolean;
  /** Fixed categorical slot, by first appearance — colour follows the candidate. */
  colorIndex: number;
}

export interface Certainty {
  chosen: string | null;
  evidence: Recommendation["evidence"];
  inputs: number;
  effectiveN: number;
  /** Inputs the judge separated in some pairwise duel; null when no pairwise judging ran. */
  judgeEffectiveN: number | null;
  allPass: number;
  flat: number;
  /** Inputs every candidate failed: harness or check suspects. */
  allFail: string[];
}

export function certaintyOf(rec: Recommendation, trials: readonly TrialRow[]): Certainty {
  const s = itemStats(trials);
  return {
    chosen: rec.chosen,
    evidence: rec.evidence ?? null,
    inputs: s.inputs,
    effectiveN: s.effective_n,
    judgeEffectiveN: s.judge_effective_n,
    allPass: s.counts["all-pass"],
    flat: s.counts.flat,
    allFail: s.items.filter((i) => i.class === "all-fail").map((i) => i.input),
  };
}

/**
 * What the traces showed each command candidate doing (`cli.trace`): one row
 * per candidate with at least one traced trial. Medians over traced trials;
 * a count the format has no notion of is null, and shown as "—".
 */
export interface AgentActivityRow {
  id: string;
  /** Trials with a readable trace, of all the candidate's trials. */
  traced: number;
  trials: number;
  /** Traces left but unreadable (`agent_error`). */
  unreadable: number;
  turnsP50: number | null;
  toolCallsP50: number | null;
  /** The most-called tools, by total calls, most first. */
  topTools: Array<[string, number]>;
  retries: number | null;
  denials: number | null;
  /** How the traced runs ended, counted; "—" when the trace did not say. */
  ended: Array<[string, number]>;
}

const MAX_TOP_TOOLS = 5;

export function agentActivityRows(trials: readonly TrialRow[], ids: readonly string[]): AgentActivityRow[] {
  return ids.flatMap((id) => {
    const own = trials.filter((t) => t.candidate === id);
    const traced = own.map((t) => t.agent).filter((a): a is NonNullable<TrialRow["agent"]> => a != null);
    if (traced.length === 0) return [];
    const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
    const sumOrNull = (xs: Array<number | null>) => (xs.every((x) => x === null) ? null : xs.reduce<number>((s, x) => s + (x ?? 0), 0));
    const tools = new Map<string, number>();
    const ended = new Map<string, number>();
    for (const a of traced) {
      for (const [name, n] of Object.entries(a.tools)) tools.set(name, (tools.get(name) ?? 0) + n);
      const end = a.ended ?? "—";
      ended.set(end, (ended.get(end) ?? 0) + 1);
    }
    return [{
      id,
      traced: traced.length,
      trials: own.length,
      unreadable: own.filter((t) => t.agent_error).length,
      turnsP50: percentile(sorted(traced.map((a) => a.turns)), 0.5),
      toolCallsP50: percentile(sorted(traced.map((a) => a.tool_calls)), 0.5),
      topTools: [...tools].sort((a, b) => b[1] - a[1]).slice(0, MAX_TOP_TOOLS),
      retries: sumOrNull(traced.map((a) => a.retries)),
      denials: sumOrNull(traced.map((a) => a.denials)),
      ended: [...ended].sort((a, b) => b[1] - a[1]),
    }];
  });
}

export interface StepReport {
  kind: "step";
  dirName: string;
  protocol: string;
  stepId: string;
  runName: string;
  /** `YYYY-MM-DD HH:MM`, when the run started. */
  startedAt: string;
  plan: { candidates: number; inputs: number; trialsPer: number; trials: number };
  /** What this run tested, from its frozen manifest. */
  tested: PlanStep;
  /** Required-check results per input tag and split; empty when the task labels no inputs. */
  slices: SliceRow[];
  /** The check's measures per candidate, over all inputs then per tag and split; empty when the check reported none. */
  measures: MeasureSliceRow[];
  /** The required check's headline numbers per candidate, who differs, and their slices; empty when the check has no report (canon/headline.ts). */
  headline: HeadlineEntry[];
  /** The spec's caveats: what to read the numbers with. */
  caveats: string[];
  /** Every part the check reported across candidates, and the pass rate per part tag; null when it reported none (canon/parts.ts). */
  parts: PartBoard | null;
  /** A code review's clean items by how many defect claims they drew, with what was said; empty for any other check. */
  claims: ClaimRow[];
  /** What this step's candidates do (the step's description); null when the spec gives none. */
  stepDescription: string | null;
  facts: Array<{ label: string; value: string }>;
  verdict: {
    firmness: Recommendation["firmness"];
    firmnessLabel: string;
    /** Why it is as firm as it is. */
    firmnessNote: string;
    inputs: number;
    chosen: string | null;
    /** The pick fell to cost between leaders level on everything measured: the cheapest of them, not the better one. */
    pickedOnCost: boolean;
    operatingMode: string | null;
    modeLabel: string;
    facts: string[];
    /** What is recommended and why, or why nothing is. */
    text: string;
    /** Why it won, in the judge's words on a duel it won; null when no judged duel says. */
    why: string | null;
    judge: JudgeFavourite | null;
    judgeNote: string;
    /** Why the judge's sole favourite was not picked, when the check's score ranked it lower; else null. */
    judgePassedOver: string | null;
    /** The chosen candidate's headline numbers; null when nobody was chosen. */
    headline: { costPerSuccess: number | null; costObserved: boolean; checkPass: number; checkExecuted: number } | null;
    /** What this run paid itself, all-in: its ledger total less `reused`. */
    spend: number;
    /** What the trials and verdicts it reused had cost the runs that made them. */
    reused: number;
  };
  gates: GateRow[];
  /** Required-check pass rate against cost per success, one point per candidate; null with fewer than two to compare. */
  costSuccess: CostSuccessChart | null;
  /** The statistics behind the firmness label, and how much of the set carried evidence. */
  certainty: Certainty;
  /** What the traces showed the command candidates doing; empty when no trial carried one. */
  agentActivity: AgentActivityRow[];
  filters: Recommendation["filters"];
  eligible: string[];
  candidates: CandidateRow[];
  /** True when the candidates differ in prompt template or system prompt, so each row says which prompt it ran. */
  promptVariants: boolean;
  /** The step's template file; null when the run did not record it or the step sends none. */
  stepPromptFile: string | null;
  /** Set when every candidate is one model and the prompts are what differ: the report leads with them. */
  promptComparison: PromptComparison | null;
  trialsPer: number;
  control: string | null;
  /**
   * The pairing in words when the judge did not compare every pair; the
   * candidates' `winRate` is then the Bradley-Terry score (`judgeFit`). Null
   * under all-pairs.
   */
  judgePairing: string | null;
  /** The note under the candidate table's judge column (report-copy.ts, shared with report.html). */
  judgeColumnNote: string;
  /** What the judge decides here: the hints and notes are worded from it (report-copy.ts). */
  judgeContext: JudgeContext;
  /** Added to the per-dimension preference note under a partial pairing; null otherwise. */
  preferencePairingNote: string | null;
  coverage: CanonSummary["evaluation_coverage"];
  evaluatorErrors: Array<{ evaluator: string; subject: string; reason: string }>;
  ledger: CostLedger;
  ledgerNote: string;
  trialCount: number;
  absoluteRan: boolean;
  /** Dimensions where the absolute scorer gave every candidate the same score. */
  saturated: string[];
  dims: string[];
  profiles: CandidateProfile[];
  /** The judge's 1–5 scores as counts per dimension and candidate. */
  distribution: ScoreBlock[];
  /** Each candidate's mean per dimension, in the distribution's row order. */
  scoreSummary: SummaryRow[];
  preference: PreferenceTable | null;
  duels: EvaluationRow[];
  /** How steady the judge was (canon/votes.ts); null when no pair was judged. */
  judgeStability: string | null;
  trials: TrialRow[];
  outputs: RawOutput[];
  gaps: GapLine[];
  /** Blind human review of this run; null when nobody reviewed it. */
  review: ReviewSummary | null;
  sampleTrial: string;
  manifest: string;
}

export function buildStepReport(b: RunBundle): StepReport {
  const m = b.manifest;
  const rec = b.recommendation;
  const views = candidateViews(b);
  const inputs = Object.keys(m.test_set.inputs ?? {}).length;
  const support = subtitleReasons(rec, b.summary.directionality);
  const chosenView = views.find((v) => v.id === rec.chosen);
  const judge = judgeFavourite(b);
  const distribution = scoreDistribution(b.trials, new Map(views.map((v) => [v.id, { pass: v.checkPass, executed: v.checkExecuted }])));
  const gates = gateRows(rec);
  const reused = reusedCost(b.trials, b.evaluations);
  const rows = views.map((v, i) => ({
    ...v,
    isControl: m.control_candidate === v.id,
    gated: !rec.eligible.includes(v.id),
    chosen: rec.chosen === v.id,
    colorIndex: i % 4,
  }));

  return {
    kind: "step",
    dirName: path.basename(b.dir),
    protocol: m.protocol_version,
    stepId: m.step.id,
    runName: m.run_name,
    startedAt: m.started_at.slice(0, 16).replace("T", " "),
    plan: { candidates: views.length, inputs, trialsPer: m.execution.trials_per_case, trials: b.trials.length },
    tested: planFromRun(b),
    stepDescription: b.about?.stepDescription ?? null,
    slices: sliceRows(b.about?.labels ?? null, b.trials, views.map((v) => v.id), m.evaluators.required_checks[0] ?? null),
    measures: measureSlices(b.about?.labels ?? null, b.trials, views.map((v) => v.id)),
    headline: headlineBoard(b.about?.checkReport ?? null, b.about?.labels ?? null, b.trials, views.map((v) => v.id)),
    caveats: b.about?.caveats ?? [],
    parts: partBoard(b.about?.checkReport?.parts, b.trials, views.map((v) => v.id)),
    claims: claimBoard(b.claims ?? [], views.map((v) => v.id)),
    facts: [
      { label: "Spec", value: `${m.spec.path ?? "—"} · sha256 ${sha8(m.spec.sha256)}` },
      { label: "Test set", value: `${m.test_set.id ?? "—"} · ${inputs} input(s)` },
      { label: "Trial plan", value: `${plural(views.length, "candidate")} × ${plural(inputs, "input")} × ${plural(m.execution.trials_per_case, "trial")} = ${b.trials.length}` },
      { label: "Judge", value: judgeLabel(m.judge, m.evaluators.rubric_sha256) },
      { label: "Mode", value: `${m.execution.benchmark_mode} · ${m.execution.cache_mode} cache` },
      { label: "Run time", value: `${m.started_at.slice(0, 16).replace("T", " ")} → ${(m.finished_at ?? "").slice(11, 16)}` },
      { label: "Operating mode", value: rec.firmness === "scorecard" ? `not applied · ${SCORECARD_PICK}` : `${modeLabel(m.operating_mode)} · ${FIRMNESS_LABEL[rec.firmness]}${rec.chosen ? ` · recommend ${rec.chosen}` : ` · ${NO_PICK}${rec.closest ? ` · closest ${rec.closest.candidate}` : ""}`}` },
      { label: "Selection rule", value: rec.rule_version },
      { label: "harness", value: `${m.harness.version} · ${m.harness.git_sha ?? "—"}` },
    ],
    verdict: {
      firmness: rec.firmness,
      firmnessLabel: FIRMNESS_LABEL[rec.firmness],
      firmnessNote: firmnessNote(rec.firmness, support),
      inputs,
      chosen: rec.chosen,
      pickedOnCost: pickedOnCost(rec),
      operatingMode: rec.operating_mode,
      modeLabel: rec.firmness === "scorecard" ? "not applied (scorecard)" : modeLabel(rec.operating_mode),
      facts: verdictFacts(rec, chosenView),
      text: verdictText(b),
      why: verdictWhy(b),
      judge,
      judgeNote: judgeNote(judge, rec.chosen, m.operating_mode),
      judgePassedOver: passedOverReason(rec, judge?.sole ? judge.candidate : null, new Map(views.map((v) => [v.id, v.checkScore]))),
      headline: chosenView
        ? { costPerSuccess: chosenView.costPerSuccess, costObserved: chosenView.costObserved, checkPass: chosenView.checkPass, checkExecuted: chosenView.checkExecuted }
        : null,
      spend: newSpend(b.ledger.total, reused),
      reused,
    },
    gates,
    costSuccess: costSuccessChart(rows, rec.eligibility?.minimum_required_check_pass_rate ?? null, gateNotesOf(gates)),
    certainty: certaintyOf(rec, b.trials),
    filters: rec.filters,
    eligible: rec.eligible,
    promptVariants: promptVariantsOf(views),
    stepPromptFile: b.prompts?.stepFile ?? null,
    promptComparison: promptComparisonOf(b, views),
    candidates: rows,
    trialsPer: m.execution.trials_per_case,
    control: m.control_candidate ?? null,
    judgePairing: isCompleteDesign(m.judge.pairing) ? null : describePairing(m.judge.pairing),
    judgeColumnNote: judgeColumnNote(judgeContextOf(m, b.evaluations)),
    judgeContext: judgeContextOf(m, b.evaluations),
    preferencePairingNote: preferencePairingNote(m.judge.pairing),
    coverage: b.summary.evaluation_coverage,
    evaluatorErrors: b.evaluations
      .filter((e) => e.state === "evaluator_error")
      .map((e) => ({ evaluator: e.evaluator, subject: evaluatorErrorSubject(e), reason: e.reason ?? "" })),
    ledger: b.ledger,
    ledgerNote: ledgerNote(b.ledger, b.trials, reused),
    trialCount: b.trials.length,
    absoluteRan: b.trials.some((t) => t.judge.absolute_overall !== null),
    saturated: judgeDiscrimination(b.trials).saturated,
    dims: dimensionKeys(b.trials),
    profiles: profiles(b.trials),
    distribution,
    scoreSummary: scoreSummary(b.trials, distribution),
    preference: dimensionPreference(b.evaluations, judgeFit(b)),
    duels: b.evaluations.filter((r) => r.subject.kind === "pair"),
    judgeStability: stabilityLine(judgeStability(b.evaluations, b.manifest.judge.votes)),
    agentActivity: agentActivityRows(b.trials, views.map((v) => v.id)),
    trials: b.trials,
    outputs: b.outputs,
    gaps: [...gapLines(b.gaps, false), ...reviewGapLines(reviewSummary(b))],
    review: reviewSummary(b),
    sampleTrial: b.trials[0] ? JSON.stringify(b.trials[0], null, 1) : "{}",
    manifest: JSON.stringify(m, null, 1),
  };
}

// ── the workflow report, as data ──────────────────────────────────────────

/** A firm adoption reads as settled, a directional one as neither; not-validated is the one that needs a person. */
export function workflowVerdictTone(v: E2eValidation | null): "firm" | "needs-review" | "" {
  if (v === null) return "";
  if (v.verdict === "adopt-combination") return v.firmness === "firm" ? "firm" : "";
  if (v.verdict === "not-validated") return "needs-review";
  return "";
}

/** The run's judge as the facts list names it; a step with none says so instead of showing a model. */
export function judgeLabel(judge: { model: string }, rubricSha: string): string {
  return judge.model === NO_JUDGE ? "none (this step is decided by its checks)" : `${judge.model} · rubric ${sha8(rubricSha)}`;
}

export function workflowVerdictLine(v: E2eValidation): string {
  const scored = v.deltas?.metric === "check_score" ? v.deltas : null;
  const scores = scored && scored.proposed !== null && scored.control !== null ? ` (combination ${sharePct(scored.proposed)}, control ${sharePct(scored.control)})` : "";
  if (v.verdict === "adopt-combination") {
    const how = scored ? `was level with the control on reliability and scored higher on the chain's last check${scores}` : "passed end-to-end validation";
    return v.firmness === "firm"
      ? `The proposed combination ${how} and can be adopted.`
      : `The proposed combination ${how}, but on too little evidence to settle it: treat adopting it as directional.`;
  }
  if (v.verdict !== "keep-control") {
    const lost = v.lost ? lostSummary(v.lost) : null;
    const d = v.deltas;
    // An undefined figure, not just unseen spend: that may all be on cases left out of the comparison.
    const undefinedCost = d?.metric === "cost_per_success" && (d.proposed === null || d.control === null);
    const unseen = undefinedCost && v.cost_unobserved ? unobservedSummary(v.cost_unobserved) : null;
    return `${lost === null ? "" : `The end-to-end comparison was cut short: ${lost}. `}${unseen === null ? "" : `The arms are compared on cost, and ${unseen}. `}This run is not enough to conclude on the combination.`;
  }
  switch (v.cause) {
    case "same-as-control":
      return "Every step's pick is the control candidate, so there was no second chain to compare and the control stands.";
    case "proposed-fails-gates":
      return "Run end to end, the proposed combination fails the workflow's eligibility gates, so the control is kept.";
    case "no-mmd":
      return `The end-to-end comparison could not conclude: the spec declares no minimum meaningful difference (execution.minimum_meaningful_difference), so no measured gap counts as better${measuredGap(v)}. The control is kept by default; each step's pick still stands as that step's own result.`;
    case "below-mmd":
      return scored
        ? `Run end to end, the two arms were level on reliability, and the combination's lead on the chain's last check${scores} is below the declared minimum meaningful difference, so the control is kept.`
        : "The proposed combination did not beat the single-model control by the declared minimum meaningful difference, so the control is kept.";
    case "not-better":
      return scored
        ? `Run end to end, the proposed combination was level with the control on reliability but did not score higher on the chain's last check${scores}, so the control is kept.`
        : "Run end to end, the proposed combination was not more reliable than the control, so the control is kept.";
    default:
      // A record written before the cause was kept: its own reason is the only true account.
      return v.reasons?.[0] ? `The control is kept: ${v.reasons[0]}.` : "The control is kept.";
  }
}

const sharePct = (v: number): string => `${(v * 100).toFixed(1)}%`;

/** The measured difference a no-MMD verdict could not weigh, in the metric's own unit. */
function measuredGap(v: E2eValidation): string {
  const d = v.deltas;
  if (!d || d.proposed === null || d.control === null) return "";
  const show = (n: number): string => (d.metric === "cost_per_success" ? `$${n.toFixed(2)}` : d.metric === "p50_ms" ? `${Math.round(n / 1000)}s` : n.toFixed(2));
  const unit = d.metric === "cost_per_success" ? " per successful workflow" : d.metric === "p50_ms" ? " median time" : " reliability";
  return ` (measured: combination ${show(d.proposed)}, control ${show(d.control)}${unit})`;
}

/** Said when there is no §8 verdict, which depends on whether steps were chained. */
export function workflowNoVerdictLine(handoff: boolean): string {
  return handoff
    ? "The chain ran end to end, but no validation verdict was written."
    : "The steps are independent (no input_from): no workflow was assembled and no end-to-end comparison was made.";
}

export interface WorkflowReport {
  kind: "workflow";
  record: WorkflowRecord;
  verdictLine: string;
  tone: "firm" | "needs-review" | "";
  gaps: GapLine[];
  /** Every step's report side by side; null when the steps were not read. */
  digest: WorkflowDigest | null;
  /** What the workflow evaluates (the spec's description); null when the spec has none. */
  about: { description: string; fromCurrentSpec: boolean } | null;
}

export function buildWorkflowReport(record: WorkflowRecord, gaps: string, digest: WorkflowDigest | null = null, about: RunAbout | null = null): WorkflowReport {
  const v = record.e2e_validation ?? null;
  return {
    kind: "workflow",
    record,
    verdictLine: v ? workflowVerdictLine(v) : workflowNoVerdictLine(record.handoff),
    tone: workflowVerdictTone(v),
    gaps: gapLines(gaps, true),
    digest,
    about: about?.description ? { description: about.description, fromCurrentSpec: about.source === "current-spec" } : null,
  };
}

export type ReportModel = StepReport | WorkflowReport;

/** Read whichever report a directory holds: a workflow root, or one step. */
export async function loadReportModel(dir: string): Promise<ReportModel> {
  // Imported here rather than at the top: report-v2 and report-workflow both
  // import this module for their wording, and a static cycle would leave one
  // of them half-initialised.
  const { isWorkflowRun, loadWorkflowRecord, workflowGapsFor } = await import("./report-workflow.js");
  if (await isWorkflowRun(dir)) {
    const record = await loadWorkflowRecord(dir);
    const { buildWorkflowDigest } = await import("./workflow-report-model.js");
    const { aboutOfWorkflow } = await import("./canon/about.js");
    const about = await aboutOfWorkflow(dir, record.steps.map((s) => s.id));
    return buildWorkflowReport(record, await workflowGapsFor(dir, record), await buildWorkflowDigest(dir, record), about);
  }
  const { loadBundle } = await import("./report-v2.js");
  return buildStepReport(await loadBundle(dir));
}

/** True when `dir` holds something a report can be built from. */
export async function hasReport(dir: string): Promise<boolean> {
  const exists = (name: string) => fs.access(path.join(dir, name)).then(() => true, () => false);
  return (await exists("workflow.json")) || ((await exists("manifest.json")) && (await exists("summary.json")));
}
