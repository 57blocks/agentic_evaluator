/**
 * Per-candidate judge standings, derived from the trial rows.
 *
 * Kept apart from `rates.ts` on purpose: rates describe what the CANDIDATE did
 * (did it finish, did it pass the checks), standings describe what a JUDGE
 * thought of it. Only `judge-preference` selection is allowed to read these —
 * a judge opinion must never be laundered into a success rate.
 */

import { bradleyTerryScores, type Verdict } from "./bradley-terry.js";
import type { TrialRow } from "./rows.js";

export interface JudgeStanding {
  candidate: string;
  wins: number;
  losses: number;
  ties: number;
  comparisons: number;
  /** wins / comparisons; null when the candidate was never compared. */
  win_rate: number | null;
  /**
   * Bradley-Terry expected share against the field, 0–1 (canon/bradley-terry.ts);
   * null when never compared. What the selector ranks on when the pairing did
   * not compare every pair; under all-pairs it is shown, never ranked on.
   */
  bt_score?: number | null;
  /** Mean absolute overall score (1–5); null when never scored. */
  absolute_mean: number | null;
  absolute_scored: number;
}

/** One standing per candidate present in `trials`, in first-seen order. */
export function judgeStandings(trials: readonly TrialRow[]): JudgeStanding[] {
  const order: string[] = [];
  const byCandidate = new Map<string, TrialRow[]>();
  for (const t of trials) {
    if (!byCandidate.has(t.candidate)) {
      byCandidate.set(t.candidate, []);
      order.push(t.candidate);
    }
    byCandidate.get(t.candidate)!.push(t);
  }

  // Each verdict sits on both sides' rows; read it once, from the side that sorts first.
  const verdicts: Verdict[] = trials.flatMap((t) =>
    (t.judge.pairwise ?? [])
      .filter((d) => t.candidate < d.vs)
      .map((d): Verdict => ({ a: t.candidate, b: d.vs, winner: d.resolved === "win" ? "a" : d.resolved === "loss" ? "b" : "tie" })),
  );
  const bt = bradleyTerryScores(verdicts);

  return order.map((candidate) => {
    const rows = byCandidate.get(candidate) ?? [];
    const duels = rows.flatMap((r) => r.judge.pairwise ?? []);
    const wins = duels.filter((d) => d.resolved === "win").length;
    const losses = duels.filter((d) => d.resolved === "loss").length;
    const ties = duels.filter((d) => d.resolved === "tie").length;
    const scores = rows
      .map((r) => r.judge.absolute_overall)
      .filter((s): s is number => s !== null && s !== undefined);
    return {
      candidate,
      wins,
      losses,
      ties,
      comparisons: duels.length,
      win_rate: duels.length > 0 ? wins / duels.length : null,
      bt_score: duels.length > 0 ? bt.get(candidate) ?? null : null,
      absolute_mean:
        scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
      absolute_scored: scores.length,
    };
  });
}
