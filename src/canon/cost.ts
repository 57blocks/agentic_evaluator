/**
 * Cost ledger (protocol §3, cost accounting) — six components kept separate,
 * every figure traceable to rows, estimated figures labeled.
 *
 * Judging is routinely more expensive than generation; hiding it inside a
 * per-candidate "avg cost" is exactly the survivorship the protocol forbids.
 */

import type { EvaluationRow, TrialRow } from "./rows.js";
import type { CostSource } from "./types.js";
import { mergeCostSource } from "./usage.js";

export interface CostLedger {
  generation: number;
  judging: number;
  scoring: number;
  checks: number;
  retries: number;
  total: number;
  /** Merged provenance: estimated if any component was estimated. */
  source: CostSource;
  /** Number of successful task outcomes; cost per success is undefined at 0. */
  successes: number;
  /**
   * Undefined at 0 successes, and whenever any trial's generation cost was
   * unobserved: `generation` and `total` are then lower bounds, not totals.
   */
  cost_per_success: number | null;
  cost_per_attempt: number | null;
}

const round = (n: number): number => Math.round(n * 1e6) / 1e6;

/** One result that cost money: a trial, or one verdict of the judge. */
export interface CostedResult {
  /** The same in every run that carries this result, however many reuses away from the run that paid. */
  id: string;
  usd: number;
  /** An earlier run paid for it. */
  reused: boolean;
}

/**
 * What a run's evidence cost, result by result. A reused row names the run it
 * was copied from, which may have copied it too; what stays the same along the
 * way is the question asked, the price and the time it took.
 */
export function costedResults(trials: readonly TrialRow[], evaluations: readonly EvaluationRow[]): CostedResult[] {
  const paid = (c: EvaluationRow["cost"]): number => (c?.usd ?? 0) + (c?.retry_usd ?? 0);
  const parts = [
    ...trials.map((t) => ({ of: ["trial", t.step, t.trial_hash, t.ms], usd: t.cost.generation + (t.cost.retry ?? 0), reused: Boolean(t.reused_from) })),
    ...evaluations.flatMap((e) =>
      (e.votes?.length ? e.votes : [e]).map((x) => ({ of: [e.evaluator, e.verdict_key, x.ms], usd: paid(x.cost), reused: Boolean(e.reused_from ?? x.reused_from) })),
    ),
  ];
  // Two votes on one pair can agree on all of that; within a run they are told apart by order.
  const seen = new Map<string, number>();
  return parts
    .filter((p) => p.usd > 0)
    .map(({ of, usd, reused }) => {
      const same = JSON.stringify([...of, usd]);
      const nth = (seen.get(same) ?? 0) + 1;
      seen.set(same, nth);
      return { id: `${same}#${nth}`, usd, reused };
    });
}

/**
 * How much of a run's ledger earlier runs had already paid: reused trials, and
 * the judge verdicts, grades and votes taken from them. The ledger keeps their
 * cost, since it says what the evidence cost; adding ledgers up would count it
 * once per run that reused it. Read from the rows' own `reused_from`, so it
 * holds for runs recorded before anything asked.
 */
export function reusedCost(trials: readonly TrialRow[], evaluations: readonly EvaluationRow[]): number {
  return reusedOf(costedResults(trials, evaluations));
}

export function reusedOf(results: readonly CostedResult[]): number {
  return round(results.reduce((s, r) => s + (r.reused ? r.usd : 0), 0));
}

/** What a run paid itself: its ledger total less what it reused. */
export function newSpend(totalUsd: number, reusedUsd = 0): number {
  return Math.max(0, round(totalUsd - reusedUsd));
}

export function buildLedger(
  trials: readonly TrialRow[],
  evaluations: readonly EvaluationRow[],
  pairwiseId: string,
  absoluteId: string,
): CostLedger {
  const generation = trials.reduce((s, t) => s + t.cost.generation, 0);
  const judgingRows = evaluations.filter((e) => e.evaluator === pairwiseId && e.cost);
  const scoringRows = evaluations.filter((e) => e.evaluator === absoluteId && e.cost);
  const judging = judgingRows.reduce((s, e) => s + (e.cost?.usd ?? 0), 0);
  const scoring = scoringRows.reduce((s, e) => s + (e.cost?.usd ?? 0), 0);
  const retries =
    evaluations.reduce((s, e) => s + (e.cost?.retry_usd ?? 0), 0) +
    trials.reduce((s, t) => s + (t.cost.retry ?? 0), 0);
  const total = generation + judging + scoring + retries;
  const successes = trials.filter((t) => t.task_outcome === "success").length;
  const observed = trials.every((t) => t.cost.source !== "none");
  const sources: CostSource[] = [
    ...trials.map((t) => t.cost.source),
    ...evaluations.filter((e) => e.cost).map((e) => e.cost!.source),
  ];
  return {
    generation: round(generation),
    judging: round(judging),
    scoring: round(scoring),
    checks: 0,
    retries: round(retries),
    total: round(total),
    source: mergeCostSource(sources),
    successes,
    cost_per_success: successes > 0 && observed ? round(total / successes) : null,
    cost_per_attempt: trials.length > 0 && observed ? round(total / trials.length) : null,
  };
}
