/**
 * Where an end-to-end arm's cases stopped succeeding, and what was wrong there.
 *
 * An arm's totals say how many chains failed, not which step to look at. This
 * counts every case that did not succeed once, at the step that decided it,
 * and groups the cases by the reason recorded there.
 *
 * It says where a chain stopped, not who caused it: a step is judged by its
 * own check, so what that check lets through surfaces at a later step.
 *
 * Pure, and free of Node imports: the dashboard's bundle reads the wording.
 */

import type { E2eCase, E2eStepResult } from "./e2e.js";
import type { EvaluationState, TaskOutcome } from "./types.js";

export interface ChainBreak {
  step: string;
  /** The candidate the arm ran on that step. */
  candidate: string;
  /** `undetermined`: an outage, the budget or the check itself, not the candidate. */
  outcome: Exclude<TaskOutcome, "success">;
  /** The reason the check gave, or what decided the outcome when it gave none. */
  what: string;
  cases: number;
  /** Distinct inputs among those cases: trials of one input are not independent. */
  inputs: number;
  /** One case to open, with what its check printed. */
  example: { input: string; trial: number; evidence?: string };
}

const REASON_CHARS = 200;

const oneLine = (s: string): string => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > REASON_CHARS ? `${flat.slice(0, REASON_CHARS - 1)}…` : flat;
};

/**
 * The step that decided a case: the first that failed, or in an undetermined
 * case the first that was not settled. A check that errored does not end a
 * chain, so an undetermined step can come before the one that failed.
 */
function decidingStep(c: E2eCase): E2eStepResult | undefined {
  return c.steps.find((s) => s.task_outcome === c.outcome);
}

function whatWentWrong(step: E2eStepResult): string {
  const decided = step.outcome_reasons.filter((r) => !r.endsWith(": pass"));
  const said =
    step.completion_state === "success" && step.task_outcome === "failure"
      ? step.checks.flatMap((k) => (k.state === "fail" && k.reason ? [k.reason] : []))
      : [];
  return oneLine((said.length > 0 ? said : decided).join("; ")) || "no reason recorded";
}

function exampleOf(c: E2eCase, step: E2eStepResult): ChainBreak["example"] {
  const evidence = step.checks.find((k) => k.state !== "pass" && k.evidence)?.evidence;
  return { input: c.input, trial: c.trial, ...(evidence ? { evidence } : {}) };
}

/** Every case that did not succeed, counted once; chain order, most frequent reason first. */
export function chainBreaks(chain: readonly string[], cases: readonly E2eCase[]): ChainBreak[] {
  const groups = new Map<string, { at: E2eStepResult; outcome: ChainBreak["outcome"]; what: string; hits: E2eCase[] }>();
  for (const c of cases) {
    if (c.outcome === "success") continue;
    const at = decidingStep(c);
    if (!at) continue;
    const what = whatWentWrong(at);
    const key = JSON.stringify([at.id, at.candidate, c.outcome, what]);
    const group = groups.get(key);
    groups.set(key, { at, outcome: c.outcome, what, hits: [...(group?.hits ?? []), c] });
  }
  return [...groups.values()]
    .map((g): ChainBreak => {
      const first = g.hits[0]!;
      return {
        step: g.at.id,
        candidate: g.at.candidate,
        outcome: g.outcome,
        what: g.what,
        cases: g.hits.length,
        inputs: new Set(g.hits.map((c) => c.input)).size,
        example: exampleOf(first, decidingStep(first)!),
      };
    })
    .sort((a, b) => chain.indexOf(a.step) - chain.indexOf(b.step) || a.outcome.localeCompare(b.outcome) || b.cases - a.cases);
}

/** The part of a recorded arm the summary line reads. */
interface ArmOutcome {
  cases: number;
  success: number;
  breaks: readonly ChainBreak[];
  chain?: readonly string[];
  final_checks?: ReadonlyArray<{ step: string; state: EvaluationState; score?: number }>;
}

/**
 * What the last check scored the chains that got through, when that is short
 * of full: a check that passes on "the app came up" passes 6 of 37 tests too.
 */
function shortfall(arm: ArmOutcome): string {
  const last = arm.chain?.[arm.chain.length - 1];
  const scores = (arm.final_checks ?? []).flatMap((k) => (k.step === last && k.state === "pass" && k.score !== undefined ? [k.score] : []));
  if (scores.length === 0 || scores.length !== arm.success) return "";
  const mean = scores.reduce((sum, v) => sum + v, 0) / scores.length;
  if (mean >= 1) return "";
  // Rounded as e2eScoreLine rounds the same score, but a shortfall never reads as full marks.
  const pct = Math.min(mean * 100, 99.9).toFixed(1);
  return `, scoring ${pct}% on ${last}'s check${scores.length > 1 ? " on average" : ""}`;
}

/** "295 of 303 cases passed every step; 7 failed at decide, 1 failed at deadline." */
export function chainBreakLine(arm: ArmOutcome): string {
  if (arm.cases === 0) return "No case was run.";
  const at = new Map<string, number>();
  for (const b of arm.breaks) {
    const where = b.outcome === "failure" ? `failed at ${b.step}` : `could not be determined at ${b.step}`;
    at.set(where, (at.get(where) ?? 0) + b.cases);
  }
  const stops = [...at.entries()].map(([where, n]) => `${n} ${where}`).join(", ");
  return `${arm.success} of ${arm.cases} ${arm.cases === 1 ? "case" : "cases"} passed every step${shortfall(arm)}${stops ? `; ${stops}` : ""}.`;
}

/** One line of the table both report pages draw. */
export interface ChainBreakRow {
  step: string;
  candidate: string;
  outcome: ChainBreak["outcome"];
  what: string;
  cases: number;
  /** Null on the line that sums up the reasons left out. */
  inputs: number | null;
  example: ChainBreak["example"] | null;
}

/**
 * The commonest reasons per step and outcome. A check may word its reason per
 * case, so the rest are summed on one line: the counts still add up.
 */
export function chainBreakRows(breaks: readonly ChainBreak[], perStep = 5): ChainBreakRow[] {
  const keyOf = (b: ChainBreak): string => JSON.stringify([b.step, b.outcome]);
  return [...new Set(breaks.map(keyOf))].flatMap((key): ChainBreakRow[] => {
    const all = breaks.filter((b) => keyOf(b) === key);
    // One line saying "1 other reason" would hide it and save nothing.
    const shown = all.length <= perStep + 1 ? all : all.slice(0, perStep);
    const rest = all.slice(shown.length);
    if (rest.length === 0) return shown.map((b) => ({ ...b }));
    const { step, candidate, outcome } = rest[0]!;
    const cases = rest.reduce((n, b) => n + b.cases, 0);
    return [...shown.map((b) => ({ ...b })), { step, candidate, outcome, what: `${rest.length} other reasons`, cases, inputs: null, example: null }];
  });
}

/** Said under the table on both pages. */
export const CHAIN_BREAKS_NOTE =
  "Each case that did not succeed is counted once, at the first step that failed, or, where none failed, the first that could not be determined. " +
  "This is where a chain stopped, not necessarily the cause: a step is judged by its own check, and what that check misses shows up at a later step. " +
  "A reason that only says a check failed means that the check gave none, or that the run did not keep it.";
