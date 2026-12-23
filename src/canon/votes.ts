/**
 * Judging one pair several times (`judge.votes`): what the votes add up to,
 * and how steady the judge was. Pure.
 *
 * Re-asked with a byte-identical prompt at temperature 0, the recorded judges
 * gave another overall answer 6% of the time, always a win against a tie. One
 * verdict hides that; several settle most of it and show the rest.
 */

import type { JudgedPair } from "../judge.js";
import type { DimensionVerdict, Winner } from "../types.js";
import type { DimensionDetail, EvaluationRow, VoteDetail } from "./rows.js";
import { mergeCostSource, type EvaluatorUsage } from "./usage.js";

/** Odd, so two sides alone can never split the votes evenly. */
export const VOTE_COUNTS = [1, 3, 5, 7, 9] as const;

/** The side more than half of the declared votes named; a tie otherwise, missing votes included. */
function majority(resolved: readonly Winner[], declared: number): Winner {
  const won = (["a", "b"] as const).find((side) => resolved.filter((w) => w === side).length * 2 > declared);
  return won ?? "tie";
}

/** The majority on one axis, in the words of the first vote that reached it. */
function tallyAxis(axes: readonly DimensionVerdict[], declared: number): DimensionVerdict {
  const resolved = majority(axes.map((x) => x.resolved), declared);
  return { ...(axes.find((x) => x.resolved === resolved) ?? axes[0]!), resolved };
}

function sumUsage(all: readonly EvaluatorUsage[]): EvaluatorUsage {
  const sum = (pick: (u: EvaluatorUsage) => number): number => all.reduce((n, u) => n + pick(u), 0);
  return {
    calls: sum((u) => u.calls),
    costUsd: sum((u) => u.costUsd),
    retryCostUsd: sum((u) => u.retryCostUsd),
    costSource: mergeCostSource(all.map((u) => u.costSource)),
    ms: sum((u) => u.ms),
  };
}

/**
 * One verdict from the votes that came in (at least one). `declared` is how
 * many were asked for: a vote lost to an error counts for neither side.
 * `lost` is what failed votes cost, kept on the row as retries are.
 */
export function tally(votes: readonly JudgedPair[], declared: number, lost: readonly EvaluatorUsage[] = []): JudgedPair {
  const first = votes[0]!;
  if (declared === 1) return first;
  const wasted = lost.map((u) => ({ ...u, costUsd: 0, retryCostUsd: u.costUsd + u.retryCostUsd }));
  const { reusedFrom, ...rest } = first;
  return {
    ...rest,
    dimensions: Object.fromEntries(Object.keys(first.dimensions).map((k) => [k, tallyAxis(votes.map((v) => v.dimensions[k]!), declared)])),
    overall: tallyAxis(votes.map((v) => v.overall), declared),
    usage: sumUsage([...votes.map((v) => v.usage), ...wasted]),
    votes,
    // The row is another run's only when every vote is; each vote says its own.
    ...(reusedFrom && votes.every((v) => v.reusedFrom) ? { reusedFrom } : {}),
  };
}

const detailOf = (x: DimensionVerdict): DimensionDetail => ({ forward: x.forward, reverse: x.reverse, resolved: x.resolved, ...(x.reason ? { reason: x.reason } : {}) });

export function voteDetail(v: JudgedPair): VoteDetail {
  return {
    overall: detailOf(v.overall),
    dimensions: Object.fromEntries(Object.entries(v.dimensions).map(([k, d]) => [k, detailOf(d)])),
    cost: { usd: v.usage.costUsd, retry_usd: v.usage.retryCostUsd, source: v.usage.costSource, calls: v.usage.calls },
    ms: v.usage.ms,
    ...(v.reusedFrom ? { reused_from: v.reusedFrom } : {}),
  };
}

export interface JudgeStability {
  /** Pairs with a verdict, and those of them with fewer votes than declared. */
  pairs: number;
  short: number;
  /** Pairs with two votes or more: how many were unanimous, and how many named both candidates. */
  repeated: number;
  unanimous: number;
  reversed: number;
  /** Single judgings with both orders on record, and those whose two orders differed. */
  judgings: number;
  orderSplit: number;
}

export function judgeStability(evaluations: readonly EvaluationRow[], declared = 1): JudgeStability {
  const rows = evaluations.filter((e) => e.subject.kind === "pair" && e.state === "pass");
  const voted = rows.filter((r) => (r.votes?.length ?? 1) >= 2).map((r) => new Set(r.votes!.map((v) => v.overall.resolved)));
  const judgings = rows.flatMap((r) => r.votes?.map((v) => v.overall) ?? (r.overall_detail ? [r.overall_detail] : []));
  return {
    pairs: rows.length,
    short: rows.filter((r) => (r.votes?.length ?? 1) < declared).length,
    repeated: voted.length,
    unanimous: voted.filter((w) => w.size === 1).length,
    reversed: voted.filter((w) => w.has("a") && w.has("b")).length,
    judgings: judgings.length,
    orderSplit: judgings.filter((j) => j.forward !== j.reverse).length,
  };
}

/** How steady the judge was, in a sentence or two; null when no pair was judged. */
export function stabilityLine(s: JudgeStability): string | null {
  if (s.pairs === 0) return null;
  const split = s.judgings > 0 ? ` Shown the two outputs in the other order, it changed its answer in ${s.orderSplit} of ${s.judgings} judging(s); a changed answer counts as a tie.` : "";
  const short = s.short > 0 ? ` ${s.short} pair(s) got fewer votes than declared; a missing vote counts for neither side.` : "";
  if (s.repeated === 0) return `Each pair was judged once, so whether the judge would say the same again was not measured (\`judge.votes: 3\` measures it).${split}${short}`;
  const moved = s.repeated - s.unanimous - s.reversed;
  return `Asked again, the judge gave the same overall answer every time on ${s.unanimous} of ${s.repeated} pair(s); ${moved} moved between a win and a tie, ${s.reversed} named both candidates.${split}${short}`;
}
