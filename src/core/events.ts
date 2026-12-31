/**
 * What a run emits while it happens.
 *
 * The driver used to print. That made the console the only possible audience:
 * a dashboard could not follow a run in progress, a `--json` mode could not
 * exist, and a test could only assert on stdout. Every one of those printed
 * lines is now an event with the fields the line was built from, and
 * rendering is somebody else's job — `src/cli/print.ts` for a terminal, an
 * SSE stream for the dashboard.
 *
 * Rules for events, learned from the trace format next door:
 *   - carry the values, not a formatted sentence;
 *   - never carry prompt or output text (a trace event already refuses to);
 *   - an event is emitted for what happened, including nothing happening —
 *     "judging off by spec" is an event, because a silent absence is exactly
 *     what this project refuses to let a report contain.
 */

import type { CostEstimate } from "../canon/cost-estimate.js";
import type { CompletionState } from "../canon/types.js";
import type { HaltReason, HaltSkipReason } from "../canon/halt.js";
import type { TrialRow } from "../canon/rows.js";
import type { FirmnessEvidence } from "../canon/select.js";
import type { StoppedCandidate } from "../canon/early-stop.js";
import type { Pairing } from "../canon/pairing.js";

/** Counts a step will incur — what `plan()` returns, and what a preview prints. */
export interface StepPlan {
  step: string;
  suiteId: string;
  producer: string;
  candidates: number;
  inputs: number;
  trials: number;
  generations: number;
  /** Pairwise comparisons; 0 when the method is not declared. */
  pairs: number;
  /** Judge calls, two per pair (each order) and vote. */
  judgeCalls: number;
  /** Verdicts asked for on each pair (`judge.votes`); absent when one. */
  votes?: number;
  /** Which pairs are judged (canon/pairing.ts); absent when every pair is. */
  pairing?: Pairing;
  /** Absolute-scoring calls; 0 when the method is not declared. */
  scoreCalls: number;
  judge: string;
  concurrency: number;
  reuse: boolean;
  budgetUsd: number | null;
  benchmarkMode: string;
  cacheMode: string;
  /** True when this step can only report a direction, not a magnitude. */
  directional: boolean;
  /** Early stop is on: `generations` is then an upper bound. */
  earlyStop?: boolean;
}

/** The end-to-end arms a chained workflow would add on top of the step plans. */
export interface E2ePlan {
  controlCandidate: string | null;
  chain: string[];
  /** Generations in one arm. */
  perArm: number;
  /** Root inputs the arms run on (workflow.e2e.inputs, or every input of the first step). */
  inputs?: number;
  /** Pairs the e2e judge would compare, at most one per case, when declared. */
  judgedCases?: number;
}

export type Phase = "generating" | "judging" | "scoring";

export type RunEvent =
  /** One per step, before anything executes. */
  | { type: "step.planned"; plan: StepPlan }
  | { type: "workflow.planned"; e2e: E2ePlan }
  /** What the planned work is likely to cost, from the task's earlier runs. */
  | { type: "cost.estimated"; estimate: CostEstimate | null; budgetUsd: number | null; reuse: boolean }
  /** The spec was previewed and not executed: no confirmation was given. */
  | { type: "preview.only" }
  | { type: "phase"; step: string; phase: Phase; declared: boolean }
  /** One generation attempt resolved — including one that was reused or skipped. */
  | {
      type: "trial";
      step: string;
      candidate: string;
      input: string;
      trial: number;
      state: CompletionState | "error" | "skipped";
      ms?: number;
      costUsd?: number;
      costSource?: string;
      /** Why the trial did not complete, when it ran and did not. */
      reason?: string;
      /** Required-check state, when the step declares one. */
      check?: string;
      /** Run directory a prior identical generation came from. */
      reusedFrom?: string;
      /** Why a skipped trial was skipped; budget when absent. */
      skipReason?: "budget" | "early-stop" | HaltSkipReason;
      error?: string;
    }
  | { type: "judge"; step: string; a: string; b: string; input: string; ok: boolean; error?: string; /** Run directory the verdict was taken from instead of asking again. */ reusedFrom?: string }
  | { type: "score"; step: string; candidate: string; input: string; trial: number; ok: boolean; error?: string; reusedFrom?: string }
  | {
      type: "budget.stopped";
      limitUsd: number | null;
      spentUsd: number;
      skipped: { generation: number; judging: number; scoring: number };
    }
  /** A gate went out of the candidate's reach; its remaining trials are not run. */
  | { type: "candidate.stopped"; step: string; candidate: string; afterTrials: number; reason: string }
  /** Consecutive transport failures closed the outage gate; every call waits `delayMs` before probing again. */
  | { type: "transport.paused"; consecutive: number; delayMs: number; pausedMs: number }
  /** A call got through; the outage is over. */
  | { type: "transport.resumed"; pausedMs: number }
  /** The gate waited as long as it was allowed; calls now fail as provider errors. */
  | { type: "transport.gave_up"; consecutive: number; pausedMs: number }
  /**
   * Consecutive provider errors tripped the halt (canon/halt.ts). Nothing
   * further was started; what was skipped is counted by kind.
   */
  | { type: "run.halted"; step: string; /** Absent in events from before timeouts could halt a run. */ reason?: HaltReason; consecutive: number; skipped: { generation: number; judging: number; scoring: number } }
  /** Candidates with inputs on which none of their trials got an answer: the comparison misses those inputs. */
  | { type: "trials.unanswered"; step: string; inputs: number; candidates: ReadonlyArray<{ candidate: string; unanswered: number }> }
  /** Wall-clock gaps that make every duration in this run unreliable. */
  | { type: "integrity.gaps"; gaps: number; thresholdMs: number }
  /**
   * The run was cancelled. Calls already in flight were allowed to finish and
   * are recorded; nothing further was dispatched. Like a budget stop, this
   * leaves real but partial evidence — never an empty directory pretending
   * nothing happened.
   */
  | { type: "run.cancelled"; step: string; dispatched: number; skipped: number }
  | {
      type: "step.done";
      step: string;
      dir: string;
      trials: number;
      evaluations: number;
      traceEvents: number;
      ledgerTotal: number;
      /** Of `ledgerTotal`, what earlier runs had paid; absent when nothing was reused. */
      reusedUsd?: number;
      ledgerSource: string;
      chosen: string | null;
      /** Nearest gated-out candidate when nobody qualified; never adopted. */
      closest?: string | null;
      firmness: string;
      /** Why it is not firm; empty when it is. */
      firmnessReasons: readonly string[];
      /** Gate intervals and the runner-up contest firmness was decided on. */
      evidence: FirmnessEvidence | null;
      /** Candidates early stop took out of the run (canon/early-stop.ts). */
      earlyStopped?: readonly StoppedCandidate[];
      html: boolean;
      /** Candidates the eligibility gate removed, and why. */
      gated: ReadonlyArray<{ candidate: string; reason: string }>;
      /** Every trial row, so a renderer can build its own table. */
      rows: readonly TrialRow[];
      candidates: readonly string[];
      /** Which pairs the judge compared, when not every pair (canon/pairing.ts). */
      pairing?: Pairing;
    }
  | { type: "e2e.arm.start"; armId: string; assignment: Record<string, string> }
  | {
      type: "e2e.arm.done";
      armId: string;
      candidate?: string;
      success: number;
      failure: number;
      undetermined: number;
      /** Of `undetermined`, the cases cut short by the provider or by the run stopping. */
      lost?: number;
    }
  | { type: "e2e.validated"; verdict: string; firmness: string; reason: string }
  | {
      type: "run.done";
      runId: string;
      dir: string;
      steps: Array<{ id: string; chosen: string | null }>;
      totalUsd: number;
      /** Of `totalUsd`, what earlier runs had paid; absent when nothing was reused. */
      reusedUsd?: number;
      html: boolean;
      /** The steps hand over to one another (`input_from`); independent when absent. */
      chained?: boolean;
      /** What `workflow.e2e.judge` preferred across the two chains' deliveries, when it ran. */
      e2eJudge?: { wins: { control: number; proposed: number; tie: number }; notJudged: number };
    };

/** Where events go. Synchronous and never awaited: emitting must not pace a run. */
export type RunEventSink = (event: RunEvent) => void;

/** Drops everything. The default for a caller that only wants the result. */
export const silentSink: RunEventSink = () => {};
