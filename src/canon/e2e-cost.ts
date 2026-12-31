/**
 * End-to-end steps that ran without anyone seeing what they spent.
 *
 * A command that does not report its usage, or a trial that timed out, costs
 * an amount nobody recorded: its $0 is a gap, not a price. What an arm is
 * known to have spent is then a lower bound, so on cost that arm can lose
 * (its bound is already too dear) but never win.
 *
 * Pure, like e2e.ts, which decides on this. A step that reported $0 is free,
 * and a step recorded before `cost_source` was kept is taken at its figure.
 */

import type { ArmRates, E2eCase, KeepControlCause, ValidationVerdict } from "./e2e.js";

export interface UnobservedSpend {
  /** Step runs whose spend was not seen, or only in part. */
  steps: number;
  /** All the arm's step runs. */
  of: number;
  /** Whose they were. */
  candidates: string[];
}

/** Null when every step that ran says what it cost. */
export function unobservedSpend(cases: readonly E2eCase[]): UnobservedSpend | null {
  // A step that was never started has no source: nothing was spent on it.
  const ran = cases.flatMap((c) => c.steps).filter((s) => s.cost_source !== undefined);
  const unseen = ran.filter((s) => s.cost_source === "none");
  if (unseen.length === 0) return null;
  return { steps: unseen.length, of: ran.length, candidates: [...new Set(unseen.map((s) => s.candidate))].sort() };
}

/** "the control's spend was not observed on 1 of 12 step run(s) (kimi-k3)"; null when all of it was. */
export function unobservedSummary(spend: { proposed: UnobservedSpend | null; control: UnobservedSpend | null }): string | null {
  const phrase = (who: string, u: UnobservedSpend | null): string | null =>
    u && `${who} spend was not observed on ${u.steps} of ${u.of} step run(s) (${u.candidates.join(", ")})`;
  const parts = [phrase("the combination's", spend.proposed), phrase("the control's", spend.control)].filter((p) => p !== null);
  return parts.length === 0 ? null : parts.join("; ");
}

const usd = (n: number): string => `$${n.toFixed(4)}`;

export interface FloorDecision {
  verdict: ValidationVerdict;
  cause?: KeepControlCause;
  reason: string;
}

/**
 * What cost per success still settles when an arm's spend was not all seen:
 * only what would hold however much the unseen part came to. Null when both
 * arms' spend was seen, so a missing figure has another cause.
 */
export function decideOnFloors(proposed: ArmRates, control: ArmRates, mmd: number | null): FloorDecision | null {
  const summary = unobservedSummary({ proposed: proposed.cost_unobserved ?? null, control: control.cost_unobserved ?? null });
  if (summary === null) return null;
  const { cost_per_success: p, cost_per_success_floor: pFloor } = proposed;
  const { cost_per_success: c, cost_per_success_floor: cFloor } = control;
  if (mmd !== null && c !== null && pFloor !== undefined && c - pFloor < mmd) {
    return {
      verdict: "keep-control",
      cause: "below-mmd",
      reason: `the combination costs at least ${usd(pFloor)} per success and the control ${usd(c)}, so whatever the rest came to, any saving is below the declared minimum meaningful difference ${mmd} (${summary})`,
    };
  }
  if (mmd !== null && p !== null && cFloor !== undefined && cFloor - p >= mmd) {
    return {
      verdict: "adopt-combination",
      reason: `the combination costs ${usd(p)} per success and the control at least ${usd(cFloor)}, so whatever the rest came to, the saving is at or above the declared minimum meaningful difference ${mmd} (${summary})`,
    };
  }
  const known = (value: number | null, floor: number | undefined): string => (value !== null ? usd(value) : floor ? `at least ${usd(floor)}` : "unknown");
  return {
    verdict: "not-validated",
    reason: `the arms cannot be compared on cost per success: the combination's is ${known(p, pFloor)} and the control's ${known(c, cFloor)} (${summary})`,
  };
}
