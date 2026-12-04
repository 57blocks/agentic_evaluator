/**
 * Which runs a reader should see first. A run that was topped up and then
 * combined leaves every part beside the combined run that is the result; in
 * one flat list the parts read as results of their own, and the latest
 * top-up as the task's latest verdict. A part folds under the run that
 * combined it. Pure, so the client and the server group the same way.
 */
import type { RunView } from "./catalog.js";

type Run = Pick<RunView, "id" | "startedAt" | "combinedFrom">;

/** A run to list, and the listed runs that were combined into it, newest first. */
export interface RunGroup<R extends Run = RunView> {
  run: R;
  parts: R[];
}

const newerFirst = (a: Run, b: Run): number => (b.startedAt ?? "").localeCompare(a.startedAt ?? "");

/**
 * The run each part belongs under: the latest listed run that names it. A run
 * named by nobody, by itself, or only by runs that are not listed has none.
 */
function ownersOf<R extends Run>(runs: readonly R[]): Map<string, R> {
  const listed = new Set(runs.map((r) => r.id));
  const owners = new Map<string, R>();
  for (const combined of runs) {
    for (const name of combined.combinedFrom ?? []) {
      if (name === combined.id || !listed.has(name)) continue;
      const held = owners.get(name);
      if (!held || newerFirst(combined, held) < 0) owners.set(name, combined);
    }
  }
  return owners;
}

/**
 * The outermost run a run was combined into; itself when it was not combined,
 * or when the names loop — a loop hides nothing rather than everything.
 */
function headOf<R extends Run>(run: R, owners: ReadonlyMap<string, R>): R {
  const seen = new Set([run.id]);
  let at = run;
  for (let up = owners.get(at.id); up; up = owners.get(at.id)) {
    if (seen.has(up.id)) return run;
    seen.add(up.id);
    at = up;
  }
  return at;
}

/** Runs in the order given, each with the runs combined into it folded under it. */
export function groupRuns<R extends Run>(runs: readonly R[]): RunGroup<R>[] {
  const owners = ownersOf(runs);
  const groups = new Map<string, RunGroup<R>>();
  const heads = runs.map((run) => headOf(run, owners));
  runs.forEach((run, i) => {
    if (heads[i].id === run.id) groups.set(run.id, { run, parts: [] });
  });
  runs.forEach((run, i) => {
    if (heads[i].id !== run.id) groups.get(heads[i].id)?.parts.push(run);
  });
  return [...groups.values()].map((g) => ({ run: g.run, parts: [...g.parts].sort(newerFirst) }));
}
