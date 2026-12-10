/**
 * The report's sentences, built from structured data.
 *
 * The selector writes its reasons into recommendation.json, and those stay
 * as they are — they are a protocol artifact, read by tools and by audits,
 * terse and machine-shaped. A reader should not get those raw clauses spliced
 * into the page. So every sentence here is rebuilt from the numbers the
 * decision was made on (gates, thresholds, each candidate's rates), and only
 * a reason this file does not recognise falls through verbatim.
 *
 * No Node imports: the dashboard's browser bundle reads this file too.
 */

import type { Recommendation } from "./canon/select.js";
import { isCompleteDesign, type Pairing } from "./canon/pairing.js";
import type { Rate } from "./canon/rates.js";
import type { EligibilityThresholds } from "./canon/types.js";

// ── labels ──────────────────────────────────────────────────────────────────

const MODE_LABEL: Record<string, string> = {
  "lowest-cost": "lowest cost",
  "fastest-within-cost-ceiling": "fastest within cost ceiling",
  "highest-assurance": "highest assurance",
  "judge-preference": "judge preference",
};

export function modeLabel(mode: string | null | undefined): string {
  if (!mode) return "no operating mode declared";
  return MODE_LABEL[mode] ?? mode;
}

const MODE_EXPLAIN: Record<string, string> = {
  "lowest-cost": "Among the candidates that pass every gate, pick the one with the lowest generation cost per success.",
  "fastest-within-cost-ceiling": "Within the cost ceiling, pick the one with the shortest median duration.",
  "highest-assurance": "Pick the highest reliability; break ties on required-check pass rate, then on the check's score when it reports one, then on the judge's pairwise score, then on cost.",
  "judge-preference": "No deterministic check is available, so candidates are ranked by judge preference; the result can be directional at best.",
};

/** What an operating mode does, in one sentence. */
export function modeExplain(mode: string | null | undefined): string {
  if (!mode) return "No operating mode is declared, so no choice is made among eligible candidates.";
  return MODE_EXPLAIN[mode] ?? `Operating mode ${mode}.`;
}

export const FIRMNESS_LABEL: Record<Recommendation["firmness"], string> = {
  firm: "firm",
  directional: "directional",
  "needs-review": "needs review",
  scorecard: "scorecard",
};

const COMPLETION_LABEL: Record<string, string> = {
  success: "completed",
  refusal: "refused",
  timeout: "timed out",
  malformed: "malformed output",
  cancelled: "cancelled",
  provider_error: "provider error",
  skipped: "skipped",
};

const OUTCOME_LABEL: Record<string, string> = {
  success: "success",
  failure: "failure",
  undetermined: "undetermined",
};

export const completionLabel = (s: string): string => COMPLETION_LABEL[s] ?? s;
export const outcomeLabel = (s: string): string => OUTCOME_LABEL[s] ?? s;

// ── numbers in words ─────────────────────────────────────────────────────────

const pct = (v: number): string => `${(v * 100).toFixed(v === 1 || v === 0 ? 0 : 1)}%`;

/** `88.9% (8/9)`, or `n/a (0/0)` when nothing was counted. */
function rateText(r: Rate): string {
  return r.value === null ? `n/a (${r.numerator}/${r.denominator})` : `${pct(r.value)} (${r.numerator}/${r.denominator})`;
}

const usd = (v: number): string => `$${v.toFixed(4)}`;

const capitalize = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

// ── the gates ────────────────────────────────────────────────────────────────

export interface GateRow {
  label: string;
  removed: Array<{ candidate: string; detail: string }>;
  remaining: string[];
}

function gateLabel(id: string, e: EligibilityThresholds, fallback: string): string {
  switch (id) {
    case "qualifying-success-criteria":
      return "spec declares a required check";
    case "required-check-pass-rate":
      return e.minimum_required_check_pass_rate === null ? fallback : `required-check pass rate ≥ ${pct(e.minimum_required_check_pass_rate)}`;
    case "reliability":
      return e.minimum_reliability === null ? fallback : `reliability ≥ ${pct(e.minimum_reliability)}`;
    case "all-trials-pass-rate":
      return e.minimum_all_trials_pass_rate === null ? fallback : `pass^k (every trial of an input succeeds) ≥ ${pct(e.minimum_all_trials_pass_rate)}`;
    case "p95-ceiling":
      return e.maximum_p95_ms === null ? fallback : `p95 duration ≤ ${e.maximum_p95_ms} ms`;
    case "cost-ceiling":
      return e.cost_ceiling_per_success_usd === null ? fallback : `cost per success ≤ $${e.cost_ceiling_per_success_usd}`;
    default:
      return fallback;
  }
}

/**
 * The gates a step will apply, in the order the selector applies them —
 * the same order and the same words the report's gate walkthrough uses afterwards.
 */
export function gateLabels(e: EligibilityThresholds, requiredChecks: readonly string[], mode: string | null | undefined): string[] {
  const ids: string[] = [];
  if (requiredChecks.length === 0 && mode !== "judge-preference") ids.push("qualifying-success-criteria");
  if (e.minimum_required_check_pass_rate !== null) ids.push("required-check-pass-rate");
  if (e.minimum_reliability !== null) ids.push("reliability");
  if (e.minimum_all_trials_pass_rate !== null) ids.push("all-trials-pass-rate");
  if (e.maximum_p95_ms !== null) ids.push("p95-ceiling");
  if (mode === "fastest-within-cost-ceiling" && e.cost_ceiling_per_success_usd !== null) ids.push("cost-ceiling");
  return ids.map((id) => gateLabel(id, e, id));
}

function removedDetail(gate: string, candidate: string, rec: Recommendation, fallback: string): string {
  const t = rec.tradeoffs.find((x) => x.candidate === candidate);
  if (!t) return fallback;
  // The selector already said why nothing could be measured; a rate of 0/0 would hide it.
  if (fallback.startsWith("no attempt ")) return fallback;
  switch (gate) {
    case "qualifying-success-criteria":
      return "spec declares no required check";
    case "required-check-pass-rate":
      return `required check passed ${rateText(t.required_check_pass_rate)}`;
    case "reliability":
      return `reliability ${rateText(t.reliability)}`;
    case "all-trials-pass-rate":
      return t.all_trials_pass_rate ? `pass^k ${rateText(t.all_trials_pass_rate)}` : fallback;
    case "p95-ceiling":
      return t.p95_ms === null ? "p95 duration not measured" : `p95 ${t.p95_ms} ms`;
    case "cost-ceiling":
      return t.generation_cost_per_success === null ? "cost per success undefined (no success, or spend not observed)" : usd(t.generation_cost_per_success);
    default:
      return fallback;
  }
}

/** Each eligibility gate in order: what it asked, who it removed and why, who was left. */
export function gateRows(rec: Recommendation): GateRow[] {
  return rec.filters.map((f) => ({
    label: gateLabel(f.id, rec.eligibility, f.description),
    removed: f.removed.map((r) => ({ candidate: r.candidate, detail: removedDetail(f.id, r.candidate, rec, r.reason) })),
    remaining: f.remaining,
  }));
}

// ── the recommendation ───────────────────────────────────────────────────────

function pickClause(rec: Recommendation): string {
  const chosen = rec.chosen as string;
  const t = rec.tradeoffs.find((x) => x.candidate === chosen);
  const n = rec.eligible.length;
  const among = n > 1 ? `Of the ${n} candidates that pass every gate, ` : "It is the only candidate that passes every gate; ";
  switch (rec.operating_mode) {
    case "lowest-cost":
      return t?.generation_cost_per_success != null
        ? `${among}${chosen} has the lowest generation cost per success (${usd(t.generation_cost_per_success)}). `
        : `${among}${chosen} is picked by lowest cost. `;
    case "fastest-within-cost-ceiling":
      return t?.p50_ms != null
        ? `${among}${chosen} has the shortest median duration (${(t.p50_ms / 1000).toFixed(1)} s). `
        : `${among}${chosen} is picked as fastest within the cost ceiling. `;
    case "highest-assurance":
    {
      // The selector's own reason says whether it was a tie, and what broke it.
      const why = rec.reasons.find((r) => r.startsWith("highest assurance:") || r.includes("eligible candidates tie at"));
      if (why?.includes("tie at")) return `${why.charAt(0).toUpperCase()}${why.slice(1)}. `;
      return t ? `${among}${chosen} has the highest reliability (${rateText(t.reliability)}). ` : `${among}${chosen} is picked by highest assurance. `;
    }
    case "judge-preference":
      return `This step has no deterministic check to tell right from wrong, so the recommendation reflects only the judge model's preference: ${chosen} is preferred most. `;
    default:
      return `Recommend ${chosen}. `;
  }
}

/** When a cheaper or faster candidate lost to the control on the declared minimum difference. */
function keptControlClause(rec: Recommendation): string {
  const first = rec.reasons[0] ?? "";
  const m = first.match(/^(?:cheapest|fastest) eligible is (\S+)/);
  if (!m || !rec.control_candidate) return "";
  return `${m[1]} is ${first.startsWith("cheapest") ? "cheaper" : "faster"}, but not by the minimum meaningful difference the spec declares, so the control ${rec.control_candidate} is kept.`;
}

function controlClause(rec: Recommendation): string {
  const control = rec.control_candidate;
  if (!control || !rec.chosen) return "";
  if (rec.chosen === control) return keptControlClause(rec) || "It is also the control candidate.";
  const beats = rec.compared_to_control?.beats_control;
  if (beats === true) return `It beats the control ${control}.`;
  if (beats === false) return `It has no advantage over the control ${control}.`;
  return "";
}

/** One paragraph: what is recommended and why, or why nothing is. */
export function recommendationSentence(rec: Recommendation): string {
  if (rec.firmness === "scorecard") return "This step is a scorecard (decision: scorecard): it reports each candidate's results and picks none. No gate or operating mode was applied.";
  if (rec.chosen) return (pickClause(rec) + controlClause(rec)).trim();
  if (!rec.operating_mode) return "The spec declares no operating mode, so no choice can be made among eligible candidates.";
  if (rec.eligible.length === 0) {
    const near = rec.closest;
    if (!near) return "No candidate passes every gate, so this step makes no recommendation.";
    // Both rates, not only the gate that removed it: a later gate (e.g. reliability) never runs on a removed candidate.
    const t = rec.tradeoffs.find((x) => x.candidate === near.candidate);
    const rates = t ? ` (required check ${rateText(t.required_check_pass_rate)}, reliability ${rateText(t.reliability)})` : "";
    return `No candidate passes every gate. The closest is ${near.candidate}${rates}; it is named for review, not adopted.`;
  }
  return `${rec.eligible.length} candidates are eligible, but "${modeLabel(rec.operating_mode)}" cannot separate them.`;
}

// ── how firm, and what the judge thought ─────────────────────────────────────

function directionalReason(reason: string): string {
  const inputs =
    reason.match(/^(\d+) inputs?; fewer than (\d+)/) ??
    reason.match(/^(\d+) inputs?; no comparison can be significant with fewer than (\d+)/) ??
    reason.match(/^fewer than (\d+) inputs/);
  if (inputs && inputs.length === 3) return `only ${inputs[1]} input(s) (fewer than ${inputs[2]})`;
  if (inputs) return `fewer than ${inputs[1]} inputs`;
  if (/no minimum meaningful difference/.test(reason)) return "the spec declares no minimum meaningful difference";
  if (/^judge-preference/.test(reason)) return "the ranking rests entirely on the judge model";
  const apart = reason.match(/^(\S+) and (\S+) cannot be told apart/);
  if (apart) return `${apart[1]} and ${apart[2]} cannot be told apart (the counts are under How sure)`;
  return reason;
}

const TOO_FEW_INPUTS = /input/;
const TOLD_APART = /cannot be told apart/;

/**
 * Why the recommendation is as firm as it is, in words a reader can act on.
 * Too few inputs leads when it is among the reasons (nothing else can be fixed
 * before that is); otherwise the first reason does, and the rest follow as
 * "also". The runner-up sign test is left to "How sure", which prints it in
 * full, unless it is the only reason there is.
 */
export function firmnessNote(firmness: Recommendation["firmness"], directionalReasons: readonly string[]): string {
  if (firmness === "firm") return "Sample size and thresholds both meet the bar for a decision.";
  if (firmness === "needs-review") return "This step has no recommendation to adopt; someone needs to review the evidence below and decide.";
  if (firmness === "scorecard") return "A scorecard compares; it does not decide. Read the intervals before treating a gap as real.";
  const all = directionalReasons.map(directionalReason);
  const why = all.length > 1 ? all.filter((w) => !TOLD_APART.test(w)) : all;
  const lead = why.find((w) => TOO_FEW_INPUTS.test(w) && !TOLD_APART.test(w)) ?? why[0];
  if (!lead) return "This result is directional only.";
  const rest = why.filter((w) => w !== lead);
  return `Directional only: ${lead}.${rest.length > 0 ? ` Also ${rest.join("; ")}.` : ""}`;
}

/**
 * The judge sees "Output A" and "Output B"; a reader sees candidate ids. Only
 * the labelled forms are replaced — a bare "A" may be an article.
 */
export function nameOutputs(text: string, a: string, b: string): string {
  return text.replace(/\b(?:Output|Response|Candidate|Answer)\s+([AB])\b/g, (_m, side: string) => (side === "A" ? a : b));
}

export interface JudgePick {
  candidate: string;
  wins: number;
  losses: number;
  ties: number;
  comparisons: number;
  sole: boolean;
  disagrees: boolean;
}

// ── the judge's pairing, as both report renderers word it ────────────────────

/** Who the judge compared, phrased to follow "The judge compared". */
export function comparedPhrase(pairing: Pairing): string {
  switch (pairing.scheme) {
    case "all-pairs":
      return "every pair of candidates";
    case "reference":
      return `each candidate only against the reference ${pairing.reference}`;
    case "swiss":
      return `candidates in a ${pairing.rounds}-round Swiss tournament`;
    case "knockout":
      return "candidates in a knockout, seeded per input";
  }
}

/**
 * What a step's judging was, as far as the recommendation is concerned: the
 * operating mode, whether the step is a scorecard (it picks no one), whether
 * pairwise judging ran (absolute-only judge-preference ranks on the 1–5 mean),
 * and the pairing (a partial one ranks on the Bradley-Terry score).
 */
export interface JudgeContext {
  operatingMode: string | null;
  scorecard: boolean;
  pairwise: boolean;
  pairing?: Pairing;
}

/** A step's JudgeContext, from its manifest and evaluation rows. */
export function judgeContextOf(
  manifest: { operating_mode: string | null; decision?: string; judge: { pairing?: Pairing } },
  evaluations: ReadonlyArray<{ evaluator: string }>,
): JudgeContext {
  return {
    operatingMode: manifest.operating_mode,
    scorecard: manifest.decision === "scorecard",
    pairwise: evaluations.some((e) => e.evaluator === "pairwise-swap"),
    ...(manifest.judge.pairing ? { pairing: manifest.judge.pairing } : {}),
  };
}

/** What the judge's pairwise standing does in the recommendation, as a sentence with its own subject. */
export function judgeRole(c: JudgeContext): string {
  if (c.scorecard) return "This step is a scorecard: it picks no candidate, and the judge's scores are shown for reference.";
  if (c.operatingMode === "judge-preference") {
    if (!c.pairwise) return "The pick is ranked on the judge's mean 1–5 score; no pairs were compared.";
    return c.pairing && !isCompleteDesign(c.pairing)
      ? "The judge's Bradley-Terry score decides the pick: this step is ranked on the judge's preference."
      : "The pick is ranked on the judge's pairwise wins, a tie counting as none, so its order can differ from a win rate that counts a tie as half.";
  }
  if (c.operatingMode === "highest-assurance" && c.pairwise) {
    return "The judge's pairwise score only breaks ties between candidates level on the checks.";
  }
  return "The judge's scores are for reference only: they do not affect the recommendation.";
}

/** The same, short enough for a section hint. */
export function judgeHint(c: JudgeContext): string {
  if (c.scorecard) return "a scorecard: no pick";
  if (c.operatingMode === "judge-preference") return c.pairwise ? "the pick is ranked on the judge's pairwise preference" : "the pick is ranked on the mean 1–5 score";
  if (c.operatingMode === "highest-assurance" && c.pairwise) return "breaks ties between candidates level on the checks";
  return "not used by the recommendation";
}

/** What the 1–5 scores do in the recommendation. */
export function absoluteRole(c: JudgeContext): string {
  if (c.scorecard) return "This step is a scorecard: these scores are shown for reference.";
  if (c.operatingMode === "judge-preference") {
    return c.pairwise ? "Under judge-preference they break ties in the judge's pairwise preference." : "Under judge-preference the pick is ranked on their mean.";
  }
  return "These scores do not affect the recommendation.";
}

/** The note under the candidate table's judge column. */
export function judgeColumnNote(c: JudgeContext): string {
  const what = !c.pairwise
    ? "No pairs were compared, so the judge column is empty."
    : c.pairing && !isCompleteDesign(c.pairing)
      ? `The judge compared ${comparedPhrase(c.pairing)}, not every pair, so its column is a Bradley-Terry score: the expected share of wins against the rest of the field, fitted from every verdict on the first successful output per cell, a tie counting half.`
      : "The judge's win rate uses only the first successful output per cell; a tie counts half.";
  return `${what} ${judgeRole(c)}`;
}

/** Added to the per-dimension preference note when the judge compared only some pairs; null otherwise. */
export function preferencePairingNote(pairing: Pairing | undefined): string | null {
  if (!pairing || isCompleteDesign(pairing)) return null;
  return `The judge compared ${comparedPhrase(pairing)}, not every pair, so candidates met different opponents and these per-dimension rates are raw. The rows follow the candidate table's judge score, the Bradley-Terry fit, which allows for that.`;
}

/** The judge's favourite, always kept apart from the recommendation. */
export function judgeNote(j: JudgePick | null, chosen: string | null, operatingMode: string | null = null): string {
  if (!j) return "No pairwise comparison was available this run.";
  if (!j.sole) return "The judge did not separate the candidates: more than one shares its top score.";
  const record = `${j.wins} W ${j.losses} L ${j.ties} T of ${j.comparisons}`;
  const head = `The judge preferred ${j.candidate} most (${record})`;
  if (j.disagrees) {
    return operatingMode === "judge-preference"
      ? `${head}, which differs from the recommendation — the recommendation ranks only candidates that pass the eligibility gates, on the judge's wins with a tie counting as none.`
      : `${head}, which differs from the recommendation — the recommendation compares only candidates that pass the required checks, by operating mode, and does not use judge preference.`;
  }
  if (chosen === j.candidate) return `${head}, which matches the recommendation.`;
  return `${head}.`;
}

/** How long of a system prompt the candidate row shows before the full text moves to a tooltip. */
const SYSTEM_PREVIEW_CHARS = 80;

/** Which prompt a candidate ran, shown only when the candidates differ in it. */
export function promptLabel(
  v: { promptFile: string | null; system: string | null },
  stepFile: string | null = null,
): { prompt: string; system: string | null } {
  const preview = v.system === null ? null : v.system.length > SYSTEM_PREVIEW_CHARS ? `${v.system.slice(0, SYSTEM_PREVIEW_CHARS - 1)}…` : v.system;
  const prompt = v.promptFile ? `prompt ${v.promptFile} (its own)` : stepFile ? `prompt ${stepFile} (the step's)` : "prompt the step's";
  return { prompt, system: preview };
}
