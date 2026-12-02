/**
 * A pick compares candidates, and a comparison is like for like only when
 * they were run on the same work.
 *
 * A budget stop, a halt or a cancel leaves trials unstarted one at a time,
 * not one input at a time: the last input can reach the control and nobody
 * else. Rates over different inputs still rank, but the ranking is partly
 * about which inputs each candidate happened to get. Read from the trial
 * rows, not from the stop itself, so a later `--reuse` run that fills the gap
 * (or a `combine` of the two) clears it without anyone having to say so.
 *
 * Only the candidates still in the comparison are held to it: one a gate
 * removed, stopped early because the gate was out of reach, changes nothing
 * about the pick.
 */

import type { TrialRow } from "./rows.js";

interface Ran {
  candidate: string;
  /** Trials started per input: a row exists for every trial that was, whatever became of it. */
  perInput: Map<string, number>;
  trials: number;
}

function ranBy(trials: readonly TrialRow[], candidate: string): Ran {
  const own = trials.filter((t) => t.candidate === candidate);
  const perInput = own.reduce((m, t) => new Map(m).set(t.input, (m.get(t.input) ?? 0) + 1), new Map<string, number>());
  return { candidate, perInput, trials: own.length };
}

function sameInputs(a: Ran, b: Ran): boolean {
  return a.perInput.size === b.perInput.size && [...a.perInput.keys()].every((i) => b.perInput.has(i));
}

function sameTrials(a: Ran, b: Ran): boolean {
  return [...a.perInput].every(([input, n]) => b.perInput.get(input) === n);
}

const HOW_TO_EVEN = "a budget stop, halt or cancel left trials unstarted; run again with --reuse to finish them before comparing";

/**
 * Why the compared candidates' rates are not like for like, or null when they
 * are. A trial that was started counts as run even when the provider failed
 * it: that gap is the candidate's evaluation coverage, reported beside its
 * rates, and one provider error must not unsettle every pick.
 */
export function unevenSampleReason(trials: readonly TrialRow[], compared: readonly string[]): string | null {
  if (trials.length === 0 || compared.length < 2) return null;
  const ran = compared.map((c) => ranBy(trials, c));
  const first = ran[0]!;
  if (ran.some((r) => !sameInputs(r, first))) {
    return `the compared candidates were not run on the same inputs: ${ran.map((r) => `${r.candidate} on ${r.perInput.size}`).join(", ")} (${HOW_TO_EVEN})`;
  }
  if (ran.some((r) => !sameTrials(r, first))) {
    return `the compared candidates were not run on the same trials: ${ran.map((r) => `${r.candidate} on ${r.trials}`).join(", ")} (${HOW_TO_EVEN})`;
  }
  return null;
}
