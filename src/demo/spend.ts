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
import { newSpend } from "../canon/cost.js";
import type { RunView } from "./catalog.js";

/** A run built from other runs' trials, which spent nothing of its own. */
export function isCombined(run: Pick<RunView, "combinedFrom">): boolean {
  return Array.isArray(run.combinedFrom) && run.combinedFrom.length > 0;
}

/** What this run paid itself; null when it reported no ledger, or is a combined run. */
export function ownSpend(run: Pick<RunView, "totalUsd" | "combinedFrom" | "reusedUsd">): number | null {
  return isCombined(run) || run.totalUsd === null ? null : newSpend(run.totalUsd, run.reusedUsd);
}

/** The run id in a row's `reused_from`: `tasks/<task>/runs/<run>[/<step>]`, absolute or not. */
export function runIdOf(reusedFrom: string): string {
  const parts = reusedFrom.split(/[\\/]+/).filter((p) => p !== "");
  const at = parts.lastIndexOf("runs", parts.length - 2);
  return parts[at + 1] ?? reusedFrom;
}

/**
 * The runs, each with what it carries for a run that is not among them
 * (`carriedUsd`). Several runs can carry the same missing run's results; only
 * the one carrying most of them counts it, so the sum is a floor and never a
 * double count. Give it every run of the workspace: a payer may sit in another
 * task.
 */
export function withCarried(runs: readonly RunView[]): RunView[] {
  const listed = new Set(runs.map((r) => r.id));
  const claims = runs
    .filter((r) => !isCombined(r))
    .flatMap((r) => Object.entries(r.reusedFrom ?? {}).map(([source, usd]) => ({ source, usd, run: r.id })))
    .filter((c) => !listed.has(c.source));
  const largest = new Map<string, { run: string; usd: number }>();
  for (const c of claims) if (c.usd > (largest.get(c.source)?.usd ?? 0)) largest.set(c.source, c);
  const carried = new Map<string, number>();
  for (const c of largest.values()) carried.set(c.run, (carried.get(c.run) ?? 0) + c.usd);
  return runs.map((r) => (carried.has(r.id) ? { ...r, carriedUsd: carried.get(r.id)! } : r));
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
