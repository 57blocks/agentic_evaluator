/**
 * The formatting and fixed wording both report renderers share, with no
 * Node imports — the dashboard's browser bundle imports this file directly,
 * so a cost, a percentage or a "needs review" sentence is spelled by the same
 * function on the offline page and in the dashboard.
 */

import { newSpend } from "./canon/cost.js";
import type { PairedScores } from "./canon/e2e-score.js";

export const fmtUsd = (v: number | null | undefined): string => (v == null ? "—" : `$${v.toFixed(4)}`);
/** Beside a cost that includes reused results: what this run paid itself. Empty when it reused nothing that cost anything. */
export const newSpendNote = (totalUsd: number, reusedUsd = 0): string =>
  reusedUsd > 0 ? `${fmtUsd(newSpend(totalUsd, reusedUsd))} new, ${fmtUsd(reusedUsd)} reused from earlier runs` : "";
/** A cost cell: "unobserved" when the spend was never reported, never "$0". */
export const fmtCost = (v: number | null | undefined, observed: boolean): string => (observed ? fmtUsd(v) : "unobserved");
/** A sum of spend: "≥$0.0700" when only part of it was seen, "unobserved" when none was. */
export const fmtSpend = (v: number, observed: boolean): string => (observed ? fmtUsd(v) : v > 0 ? `≥${fmtUsd(v)}` : "unobserved");
/** One arm's figure for the metric that decided: "≥0.0200" when all that is known is a lower bound. */
export const fmtFigure = (v: number | null, floor?: number): string => (v !== null ? v.toFixed(4) : floor ? `≥${floor.toFixed(4)}` : "—");
export const fmtPct = (v: number | null | undefined): string => (v == null ? "—" : `${v.toFixed(0)}%`);
export const fmtScore = (v: number | null | undefined): string => (v == null ? "—" : v.toFixed(1));
export const fmtSec = (ms: number | null | undefined): string => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);
/** A trial's length at the scale it ran: seconds, minutes, then hours. */
export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null) return "—";
  const s = ms / 1000;
  return s < 90 ? `${s.toFixed(0)} s` : s < 5400 ? `${(s / 60).toFixed(0)} min` : `${(s / 3600).toFixed(1)} h`;
}
/** "1 input", "2 inputs"; a non-numeric count (e.g. "—") keeps the plural. */
export const plural = (n: number | string, noun: string): string => `${n} ${n === 1 ? noun : `${noun}s`}`;
export const sha8 = (s: string | null | undefined): string => (s ? s.slice(0, 8) : "—");

/** Protocol state → the three tones both pages colour by. */
export function stateTone(state: string): "ok" | "warn" | "bad" {
  if (state === "success" || state === "pass") return "ok";
  if (state === "undetermined" || state === "not_evaluated" || state === "evaluator_error") return "warn";
  return "bad";
}

/**
 * Diverging tint around a midpoint: blue above, red below, stronger the
 * further from the middle — the same poles as the score bars. A solid ramp says "big number"; this says "better
 * or worse than the middle", which is what a grade or a win rate means.
 */
const TINT_MIN_ALPHA = 0.08;
const TINT_MAX_ALPHA = 0.7;

export function heatTint(value: number | null, min: number, max: number): string {
  if (value === null) return "";
  const mid = (min + max) / 2;
  const dist = Math.min(1, Math.abs(value - mid) / ((max - min) / 2));
  // 0.08 at the midpoint up to 0.7 at the ends: strong enough that 4.0 and 4.9
  // read as different, light enough that ink text keeps ≥ 4.5:1 in both themes.
  const alpha = (TINT_MIN_ALPHA + dist * (TINT_MAX_ALPHA - TINT_MIN_ALPHA)).toFixed(3);
  return `background:rgba(${value >= mid ? "42,120,214" : "201,58,57"},${alpha})`;
}

/** Absolute scores run 1–5 on both pages. */
export const SCORE_MIN = 1;
export const SCORE_MAX = 5;

/** A step that ran and did not produce a recommendation — why is said where it is known. */
export const NO_PICK = "no recommendation";

/** A step that declared `decision: scorecard`: it reports, and picks nobody by design. */
export const SCORECARD_PICK = "no pick (scorecard)";
/** What a pick is called where nothing but cost told the leading candidates apart. */
export const TIED_LEADERS = "cheapest of the tied leaders";

/**
 * A recommendation in a few words, as the terminal and the pages print it:
 * "sonnet (firm)", "none (needs-review)", or "no pick (scorecard)".
 */
export function pickLabel(rec: { chosen: string | null; firmness: string | null }): string {
  if (rec.firmness === "scorecard") return SCORECARD_PICK;
  return `${rec.chosen ?? "none"}${rec.firmness ? ` (${rec.firmness})` : ""}`;
}

/** Candidates that are local scripts: they prove the pipeline runs, not that a model is good. */
export const SELF_CHECK = "self-check";

/** Said on the workflow page when there is no §8 verdict. */
export const STEPS_NOT_VALIDATED = "Each recommendation is per step; none has been validated as a workflow.";

/**
 * The workflow verdict's headline: how many steps have a pick, and what still
 * needs a person. `unreadable` counts step reports that could not be read —
 * counted, never dropped, so a missing step cannot make the tally look clean.
 */
export function stepsHeadline(steps: ReadonlyArray<{ chosen: string | null; firmness?: string }>, unreadable = 0): string {
  const total = steps.length + unreadable;
  const picked = steps.filter((s) => s.chosen).length;
  // A scorecard step picks nobody by design: neither a recommendation nor a step needing review.
  const cards = steps.filter((s) => !s.chosen && s.firmness === "scorecard").length;
  const open = steps.length - picked - cards;
  if (open === 0 && unreadable === 0 && cards === 0) return `Every step has a recommendation (${picked} of ${total})`;
  const tail = [
    cards > 0 ? `${plural(cards, "scorecard")}, no pick by design` : "",
    open > 0 ? `${open} ${open === 1 ? "needs" : "need"} review` : "",
    unreadable > 0 ? `${plural(unreadable, "report")} could not be read` : "",
  ].filter(Boolean);
  return [`${picked} of ${total} steps have a recommendation`, ...tail].join(" · ");
}

/** What the end-to-end arms' last check scored them, on both report pages; "" when it scored neither. */
export function e2eScoreLine(s: PairedScores | undefined): string {
  if (!s) return "";
  const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;
  const left = s.left_out > 0 ? ` (${plural(s.left_out, "case")} left out: no score in at least one arm)` : "";
  return (
    `Score on ${s.step}'s check: combination ${pct(s.proposed)}, control ${pct(s.control)}, over ${plural(s.compared, "case")}${left}. ` +
    `By input, the combination scored higher on ${s.inputs_proposed_better}, lower on ${s.inputs_control_better}, the same on ${s.inputs_same} (sign test p ${s.p_value.toFixed(3)}).`
  );
}
