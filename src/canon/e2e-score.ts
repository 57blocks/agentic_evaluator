/**
 * How much of the deliverable each end-to-end arm got right.
 *
 * Success says only whether a chain's last check passed, and a check that
 * passes on "the app came up" passes 6 of 37 held-out tests as readily as 45
 * of 46. The score that check reported is what tells two such chains apart.
 *
 * Pure, like e2e.ts, which decides on these numbers.
 */

import type { E2eCase } from "./e2e.js";
import { signTestP } from "./stats.js";

/** Below this two scores are the same number written twice. */
export const SCORE_EPSILON = 1e-9;

/** Per-input counts a sign test reads: which arm did better, input by input. */
export interface InputSigns {
  inputs_proposed_better: number;
  inputs_control_better: number;
  inputs_same: number;
  /** Exact two-sided sign test over the inputs that differ. */
  p_value: number;
}

/** The last step's check score in both arms, over the cases both had scored. */
export interface PairedScores extends InputSigns {
  /** The chain's last step, whose check graded the deliverable. */
  step: string;
  /** Matched cases with a score in both arms. */
  compared: number;
  /**
   * Matched cases without one in either arm: the chain stopped early, or its
   * check gave no verdict or no score. Any of them keeps the score from
   * deciding, since what is left is only the cases both arms survived.
   */
  left_out: number;
  /** Mean score over the compared cases, 0–1. */
  proposed: number;
  control: number;
}

/** What the last step's check scored this case; null when it was not graded, or graded without a score. */
function finalScore(c: E2eCase, lastStep: string): number | null {
  const graded = (c.steps.find((s) => s.id === lastStep)?.checks ?? []).filter((k) => k.state === "pass" || k.state === "fail");
  const scores = graded.flatMap((k) => (k.score === undefined ? [] : [k.score]));
  if (graded.length === 0 || scores.length < graded.length) return null;
  return mean(scores);
}

const mean = (values: readonly number[]): number => values.reduce((s, v) => s + v, 0) / values.length;

/** Same input and trial index in both arms, as `pairCases`; null when no matched case is scored in both. */
export function pairScores(proposed: readonly E2eCase[], control: readonly E2eCase[], lastStep: string): PairedScores | null {
  const key = (c: E2eCase): string => `${c.input}#${c.trial}`;
  const controlByKey = new Map(control.map((c) => [key(c), c]));
  const matched = proposed.flatMap((p) => {
    const c = controlByKey.get(key(p));
    return c ? [{ input: p.input, p: finalScore(p, lastStep), c: finalScore(c, lastStep) }] : [];
  });
  const scored = matched.flatMap((m) => (m.p === null || m.c === null ? [] : [{ input: m.input, p: m.p, c: m.c }]));
  if (scored.length === 0) return null;

  // Trials of one input are not independent evidence: one margin per input.
  const margins = [...new Set(scored.map((s) => s.input))].map((input) => mean(scored.filter((s) => s.input === input).map((s) => s.p - s.c)));
  const better = margins.filter((m) => m > SCORE_EPSILON).length;
  const worse = margins.filter((m) => m < -SCORE_EPSILON).length;
  return {
    step: lastStep,
    compared: scored.length,
    left_out: matched.length - scored.length,
    proposed: mean(scored.map((s) => s.p)),
    control: mean(scored.map((s) => s.c)),
    inputs_proposed_better: better,
    inputs_control_better: worse,
    inputs_same: margins.length - better - worse,
    p_value: signTestP(better, worse),
  };
}
