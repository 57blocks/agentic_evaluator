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

/**
 * How much of a run's ledger earlier runs had already paid: reused trials, and
 * the judge verdicts, grades and votes taken from them. The ledger keeps their
 * cost, since it says what the evidence cost; adding ledgers up would count it
 * once per run that reused it. Read from the rows' own `reused_from`, so it
 * holds for runs recorded before anything asked.
 */
export function reusedCost(trials: readonly TrialRow[], evaluations: readonly EvaluationRow[]): number {
  return round([...reusedBySource(trials, evaluations).values()].reduce((s, usd) => s + usd, 0));
}

/** `reusedCost` by the run directory each part was taken from, as the rows name it. */
export function reusedBySource(trials: readonly TrialRow[], evaluations: readonly EvaluationRow[]): Map<string, number> {
  const paid = (c: EvaluationRow["cost"]): number => (c?.usd ?? 0) + (c?.retry_usd ?? 0);
  // A judge row is reused whole when every vote is; else only the votes that say so are.
  const parts = [
    ...trials.map((t) => ({ from: t.reused_from, usd: t.cost.generation + (t.cost.retry ?? 0) })),
    ...evaluations.flatMap((e) => (e.reused_from ? [e] : (e.votes ?? [])).map((x) => ({ from: x.reused_from, usd: paid(x.cost) }))),
  ];
  const by = new Map<string, number>();
  for (const { from, usd } of parts) if (from && usd > 0) by.set(from, (by.get(from) ?? 0) + usd);
  return by;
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
