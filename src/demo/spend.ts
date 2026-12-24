/**
 * What a workspace actually spent, each result counted once.
 *
 * - A run resumed with `--reuse` keeps in its ledger what the reused trials
 *   and verdicts cost when they were made. That money is the run's that paid
 *   it, when that run is listed. When it is not (deleted, never committed, or
 *   cut off before it wrote a ledger), the run carrying its results is the only
 *   record left of it.
 * - A combined run (`agenteval combine`, or a re-decision under another
 *   operating mode) is assembled from other runs' trials: nothing was
 *   generated or judged for it, so its ledger repeats money already counted
 *   under the runs it came from. Summing it again is how one task showed
 *   $1035 spent over seven runs when $216 had been.
 *
 * Pure, so the client and the server count the same way.
 */
import { newSpend, type CostedResult } from "../canon/cost.js";
import type { RunView } from "./catalog.js";

/** A run built from other runs' trials, which spent nothing of its own. */
export function isCombined(run: Pick<RunView, "combinedFrom">): boolean {
  return Array.isArray(run.combinedFrom) && run.combinedFrom.length > 0;
}

/** What this run paid itself; null when it reported no ledger, or is a combined run. */
export function ownSpend(run: Pick<RunView, "totalUsd" | "combinedFrom" | "reusedUsd">): number | null {
  return isCombined(run) || run.totalUsd === null ? null : newSpend(run.totalUsd, run.reusedUsd);
}

/**
 * The run views, each with what it carries for runs that are not listed
 * (`carriedUsd`): results it reused that no listed run paid for. Of several
 * runs carrying the same result, the earliest counts it. Give it every run of
 * the workspace: the one that paid may sit in another task.
 */
export function withCarried(runs: readonly { view: RunView; results: readonly CostedResult[] }[]): RunView[] {
  const spent = runs
    .filter(({ view }) => !isCombined(view) && view.totalUsd !== null)
    .sort((a, b) => (a.view.startedAt ?? "").localeCompare(b.view.startedAt ?? ""));
  const counted = new Set(spent.flatMap(({ results }) => results.filter((r) => !r.reused).map((r) => r.id)));
  const carried = new Map<string, number>();
  for (const { view, results } of spent) {
    for (const { id, usd } of results) {
      if (counted.has(id)) continue;
      counted.add(id);
      carried.set(view.id, (carried.get(view.id) ?? 0) + usd);
    }
  }
  return runs.map(({ view }) => (carried.has(view.id) ? { ...view, carriedUsd: carried.get(view.id)! } : view));
}

type Spending = Pick<RunView, "totalUsd" | "combinedFrom" | "reusedUsd" | "carriedUsd">;

/** Of `spendOf`, what runs that are not listed had paid. */
export function carriedOf(runs: readonly Spending[]): number {
  return runs.reduce((n, r) => n + (isCombined(r) ? 0 : (r.carriedUsd ?? 0)), 0);
}

/** What these runs cost to make, each result once. Null when no run that spent reported a ledger. */
export function spendOf(runs: readonly Spending[]): number | null {
  return runs.reduce<number | null>((acc, r) => {
    const own = ownSpend(r);
    return own === null ? acc : (acc ?? 0) + own + (r.carriedUsd ?? 0);
  }, null);
}
