/**
 * End-to-end cases that ended without a result, through no doing of the arm.
 *
 * The provider refused or failed a step (a usage limit, an outage), or the
 * run stopped before the step could start (spending limit, halt, cancel).
 * Such a case says nothing about the candidates on it, so it is left out of
 * reliability, as a step's own rates leave it out. What it leaves open is
 * said instead: an arm passes or fails the gates only when it would whichever
 * way its lost cases had gone, and two arms are compared over the cases both
 * of them settled.
 *
 * Pure, like e2e.ts, which decides on this.
 */

import { armRates, isLost, type ArmRates, type E2eCase, type E2eStepResult } from "./e2e.js";

/** How many of an arm's cases have no result, and why. */
export interface LostCases {
  /** All of the arm's cases, the lost ones included. */
  cases: number;
  lost: number;
  /** Of those, the ones whose provider refused or failed a step. */
  no_answer: number;
  /** The others: a step was never started, because the run had stopped. */
  not_started: number;
}

/** An arm's rates had every lost case succeeded, and had every one failed. */
export interface RateBounds {
  best: ArmRates;
  worst: ArmRates;
}

/** What two arms with lost cases still allow to be decided. */
export interface CutShort {
  proposed: RateBounds;
  control: RateBounds;
  /** Rates over the cases both arms settled. */
  settled: { proposed: ArmRates; control: ArmRates };
  /** Who lost how many cases, and why, in one phrase. */
  summary: string;
}

export function lostIn(cases: readonly E2eCase[]): LostCases {
  const lost = cases.filter(isLost);
  const noAnswer = lost.filter((c) => c.steps.some((s) => s.completion_state === "provider_error")).length;
  return { cases: cases.length, lost: lost.length, no_answer: noAnswer, not_started: lost.length - noAnswer };
}

/** The cases, by input and trial, that neither arm lost. */
export function settledInBoth(proposed: readonly E2eCase[], control: readonly E2eCase[]): { proposed: E2eCase[]; control: E2eCase[] } {
  const key = (c: E2eCase): string => `${c.input}#${c.trial}`;
  const lost = new Set([...proposed, ...control].filter(isLost).map(key));
  const keep = (cases: readonly E2eCase[]): E2eCase[] => cases.filter((c) => !lost.has(key(c)));
  return { proposed: keep(proposed), control: keep(control) };
}

function supposedStep(id: string, state: "pass" | "fail"): E2eStepResult {
  return {
    id,
    candidate: "",
    completion_state: "success",
    task_outcome: state === "pass" ? "success" : "failure",
    outcome_reasons: [],
    cost_usd: 0,
    ms: 0,
    input_sha: "",
    output_sha: "",
    checks: [{ evaluator: "supposed", version: "", state }],
  };
}

/** A lost case, had the rest of its chain passed, or had the step it stopped at failed its check. */
function supposing(c: E2eCase, chain: readonly string[], went: "pass" | "fail"): E2eCase {
  const done = c.steps.filter((s) => s.task_outcome === "success");
  const rest = chain.filter((id) => !done.some((s) => s.id === id));
  const supposed = (went === "pass" ? rest : rest.slice(0, 1)).map((id) => supposedStep(id, went));
  return { ...c, steps: [...done, ...supposed], outcome: went === "pass" ? "success" : "failure" };
}

function boundsOf(cases: readonly E2eCase[], chain: readonly string[]): RateBounds {
  const as = (went: "pass" | "fail"): ArmRates => armRates(cases.map((c) => (isLost(c) ? supposing(c, chain, went) : c)));
  return { best: as("pass"), worst: as("fail") };
}

function lostPhrase(who: string, l: LostCases): string | null {
  if (l.lost === 0) return null;
  const why = [
    l.no_answer > 0 ? `${l.no_answer} got no answer from the provider` : null,
    l.not_started > 0 ? `${l.not_started} not finished before the run stopped` : null,
  ].filter((w) => w !== null);
  return `${who} has no result on ${l.lost} of ${l.cases} case(s) (${why.join(", ")})`;
}

/** "the combination has no result on 1 of 6 case(s) (1 got no answer from the provider)"; null when nothing was lost. */
export function lostSummary(lost: { proposed: LostCases | null; control: LostCases }): string | null {
  const parts = [
    lost.proposed ? lostPhrase("the combination", lost.proposed) : null,
    lostPhrase("the control", lost.control),
  ].filter((p) => p !== null);
  return parts.length === 0 ? null : parts.join("; ");
}

/** Null when every case of both arms has a result. */
export function cutShort(proposed: readonly E2eCase[], control: readonly E2eCase[], chain: readonly string[]): CutShort | null {
  const summary = lostSummary({ proposed: lostIn(proposed), control: lostIn(control) });
  if (summary === null) return null;
  const settled = settledInBoth(proposed, control);
  return {
    proposed: boundsOf(proposed, chain),
    control: boundsOf(control, chain),
    settled: { proposed: armRates(settled.proposed), control: armRates(settled.control) },
    summary,
  };
}
