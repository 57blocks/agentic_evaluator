/**
 * Inputs a candidate never got to answer: every trial of it there was lost to
 * the provider (a usage limit, an outage). Its rates leave those trials out,
 * so they read as whole while the comparison misses the input. One lost trial
 * beside an answered one is not this: the input still has an answer, and the
 * loss shows as evaluation coverage.
 *
 * Trials that were never started have no row; the budget stop, the halt or
 * the cancel that kept them back says so itself.
 */

import type { TrialRow } from "./rows.js";
import { INFRA_COMPLETION_STATES } from "./states.js";

export interface Unanswered {
  candidate: string;
  /** Inputs without a single answered trial, the provider having failed at least one of them. */
  unanswered: number;
}

export function unansweredInputs(rows: readonly Pick<TrialRow, "candidate" | "input" | "completion_state">[]): Unanswered[] {
  return [...new Set(rows.map((r) => r.candidate))].flatMap((candidate) => {
    const own = rows.filter((r) => r.candidate === candidate);
    const answered = new Set(own.filter((r) => !INFRA_COMPLETION_STATES.has(r.completion_state)).map((r) => r.input));
    const refused = own.filter((r) => r.completion_state === "provider_error").map((r) => r.input);
    const unanswered = new Set(refused.filter((i) => !answered.has(i))).size;
    return unanswered > 0 ? [{ candidate, unanswered }] : [];
  });
}
