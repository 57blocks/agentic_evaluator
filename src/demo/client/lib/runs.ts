/**
 * Which run a run is compared with by default: the one before it.
 *
 * One definition, used by the run page's "compare with previous run" link
 * and by the export, which records exactly these pairs — so a link in an
 * exported page always has its comparison recorded.
 */

import type { RunView } from "../../catalog.js";
import { groupRuns } from "../../run-groups.js";

const stepIds = (r: RunView): Set<string> => new Set(r.steps.map((s) => s.id));

/**
 * The latest earlier run of the same task that shares a step with `run`; null
 * when there is none. The runs combined into `run` are not "before" it: they
 * are what it is made of, and comparing it with one of them compares a result
 * with a part of itself.
 */
export function previousRun(runs: readonly RunView[], run: RunView): RunView | null {
  if (run.task === null || run.startedAt === null) return null;
  const mine = stepIds(run);
  const parts = new Set(groupRuns(runs).find((g) => g.run.id === run.id)?.parts.map((p) => p.id));
  const earlier = runs.filter(
    (r) => r.id !== run.id && !parts.has(r.id) && r.task === run.task && r.startedAt !== null && r.startedAt < run.startedAt! && [...stepIds(r)].some((s) => mine.has(s)),
  );
  return earlier.sort((x, y) => (y.startedAt! < x.startedAt! ? -1 : 1))[0] ?? null;
}

/**
 * The comparison a task's page offers first, `runs` newest first: its latest
 * result against the result before it, leaving out runs combined into
 * another. With fewer than two results, the two newest runs as listed.
 */
export function defaultComparison(runs: readonly Pick<RunView, "id" | "startedAt" | "combinedFrom">[]): { before: string; after: string } {
  const results = groupRuns(runs).map((g) => g.run);
  const [after, before] = results.length >= 2 ? results : runs;
  return { before: before?.id ?? "", after: after?.id ?? "" };
}
