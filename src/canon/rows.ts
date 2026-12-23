/**
 * Canonical record shapes written to a run directory (protocol §12).
 *
 *   scores.jsonl       one TrialRow per (candidate, input, trial)
 *   evaluations.jsonl  one EvaluationRow per evaluator invocation
 *
 * Fields the protocol wants but this harness cannot observe are present and
 * `null` — never defaulted to a number that looks measured.
 */

import type { Winner } from "../types.js";
import type { AgentActivity } from "./agent-trace.js";
import type { CheckPart } from "./parts.js";
import type {
  CompletionState,
  CostSource,
  EvaluationState,
  TaskOutcome,
  Isolation,
} from "./types.js";

export interface CheckCell {
  state: EvaluationState;
  version: string;
  evidence?: string;
  reason?: string;
  /** The share of the deliverable the check accepted, in [0, 1], when the check reported one. */
  score?: number;
  /** Named counts the check reported beside its verdict (canon/measures.ts); absent when it reported none. */
  measures?: Record<string, number>;
  /** What the check looked for on this trial, each passed or not (canon/parts.ts); absent when it reported none. */
  parts?: CheckPart[];
}

export interface TrialRow {
  run: string;
  step: string;
  candidate: string;
  model_ref: string;
  /** "openrouter/anthropic" when the provider was observed; null otherwise. */
  deployment_ref: string | null;
  input: string;
  trial: number;
  trial_hash: string;
  completion_state: CompletionState;
  truncated: boolean;
  task_outcome: TaskOutcome;
  outcome_reasons: string[];
  rule_version: string;
  /** Required-check results keyed by evaluator id. */
  checks: Record<string, CheckCell>;
  judge: {
    /** Resolved pairwise verdicts this trial's output took part in (first-ok output only). */
    pairwise: Array<{ vs: string; resolved: "win" | "loss" | "tie" }> | null;
    absolute_overall: number | null;
    absolute_dimensions: Record<string, number> | null;
  };
  cost: {
    generation: number;
    /** Transport retries billed before this attempt succeeded or gave up. */
    retry?: number;
    source: CostSource;
  };
  tokens: { prompt: number; completion: number; cached: number | null };
  ms: number;
  ttft_ms: null;
  cache: null;
  finish_reason: string | null;
  /** Why the trial did not complete, when the classifier had more to say than the state; absent otherwise and in older rows. */
  completion_reason?: string;
  /**
   * How the candidate's command was executed — "none" means it ran as the
   * harness process, with its user and its filesystem. Null for candidates
   * that are an API call rather than a command.
   */
  isolation: Isolation | null;
  /**
   * What the command's trace showed the agent doing — turns, tool calls, how
   * it ended. Null when the candidate declared no `cli.trace`, or left none;
   * `agent_error` says when it left one agenteval could not read. Absent on
   * rows written before the field existed, which reads as null.
   */
  agent?: AgentActivity | null;
  agent_error?: string;
  error: string | null;
  /** Legacy fields kept so the parity test can rebuild the old aggregate. */
  legacy_status: "ok" | "error";
  legacy_check_passed: boolean | null;
  reused_from: string | null;
}

export type EvaluationSubject =
  | { kind: "trial"; candidate: string; input: string; trial: number }
  | { kind: "pair"; a: string; b: string; input: string };

/** One pairwise dimension, both order-swapped rounds kept. */
export interface DimensionDetail {
  forward: Winner;
  reverse: Winner;
  resolved: Winner;
  /** The forward round's rationale; empty when the judge gave none. */
  reason?: string;
}

/** One absolute dimension: the grade and the rationale behind it. */
export interface ScoreDetail {
  score: number;
  reason?: string;
}

/** One of several verdicts on a pair (`judge.votes`). */
export interface VoteDetail {
  overall: DimensionDetail;
  dimensions: Record<string, DimensionDetail>;
  cost: NonNullable<EvaluationRow["cost"]>;
  ms: number;
  /** The run directory this vote was taken from; absent when asked in this run. */
  reused_from?: string;
}

export interface EvaluationRow {
  run: string;
  step: string;
  evaluator: string;
  version: string;
  state: EvaluationState;
  subject: EvaluationSubject;
  score?: number;
  /** Pairwise: per-dimension resolved winner; absolute: per-dimension 1–5. */
  dimensions?: Record<string, Winner | number>;
  /**
   * Pairwise only: what `dimensions` collapses. Keeping both rounds is what
   * makes "the judge contradicted itself when the order flipped" visible —
   * a resolved `tie` otherwise reads as "genuinely indistinguishable".
   */
  dimension_detail?: Record<string, DimensionDetail>;
  /**
   * Absolute only: the grade plus the grader's cited reason per dimension.
   * `dimensions` keeps the bare numbers; this is what makes a score auditable
   * — without it a wall of 5s cannot be told from a wall of real verdicts.
   */
  score_detail?: Record<string, ScoreDetail>;
  overall?: Winner | number;
  /** Pairwise only: both rounds behind `overall` (its reason is `evidence`). Absent on older rows. */
  overall_detail?: DimensionDetail;
  /** Pairwise only: every vote when `judge.votes` is above 1. The row's own fields are then their majority. */
  votes?: VoteDetail[];
  /**
   * Judge rows: the question this answers (canon/verdict-key.ts), which is
   * what `--reuse` matches on. Absent on older rows, which are never reused.
   */
  verdict_key?: string;
  /** The run directory this verdict was taken from (`--reuse`); `cost` is then what it cost when it was asked. Absent when asked in this run. */
  reused_from?: string;
  evidence?: string;
  reason?: string;
  cost?: { usd: number; retry_usd: number; source: CostSource; calls: number };
  ms?: number;
}
