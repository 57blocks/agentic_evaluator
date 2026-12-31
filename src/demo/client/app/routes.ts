/**
 * The address bar is the state: reloads and the back button both land where
 * you were, and a task or run can be linked to. Parsing lives here so no
 * component builds a hash by hand.
 */

import { useEffect, useState } from "react";

export type Route =
  | { view: "home" }
  | { view: "task"; specPath: string }
  | { view: "run"; runId: string }
  /** `dir` is artifact-relative: a workflow root, or one step inside a run. */
  | { view: "report"; runId: string; dir: string }
  /** One trial of the step run in `dir`: how it was graded and what the agent did. */
  | { view: "trial"; runId: string; dir: string; candidate: string; input: string; trial: number }
  /** Blind human review of one run; `reviewer` empty until the page asks for a name. */
  | { view: "review"; runId: string; reviewer: string }
  /** Two runs compared, earlier first. */
  | { view: "diff"; before: string; after: string };

const HOME: Route = { view: "home" };

/** `trial` is the step's directory; `n` is the trial's number, from 0. */
function trialOf(params: URLSearchParams): { dir: string; candidate: string; input: string; trial: number } | null {
  const [dir, candidate, input, n] = ["trial", "candidate", "input", "n"].map((k) => params.get(k));
  return dir && candidate && input && n && /^\d+$/.test(n) ? { dir, candidate, input, trial: Number(n) } : null;
}

export function parseRoute(hash: string): Route {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const specPath = params.get("spec");
  if (specPath) return { view: "task", specPath };
  const before = params.get("diff");
  const after = params.get("to");
  if (before && after) return { view: "diff", before, after };
  const runId = params.get("run");
  const dir = params.get("report");
  const reviewer = params.get("review");
  if (runId && reviewer !== null) return { view: "review", runId, reviewer };
  const trial = trialOf(params);
  if (runId && trial) return { view: "trial", runId, ...trial };
  if (runId && dir) return { view: "report", runId, dir };
  if (runId) return { view: "run", runId };
  return HOME;
}

export function hashFor(route: Route): string {
  switch (route.view) {
    case "task":
      return `#spec=${encodeURIComponent(route.specPath)}`;
    case "run":
      return `#run=${encodeURIComponent(route.runId)}`;
    case "report":
      return `#run=${encodeURIComponent(route.runId)}&report=${encodeURIComponent(route.dir)}`;
    case "trial":
      return `#${new URLSearchParams({ run: route.runId, trial: route.dir, candidate: route.candidate, input: route.input, n: String(route.trial) })}`;
    case "review":
      return `#run=${encodeURIComponent(route.runId)}&review=${encodeURIComponent(route.reviewer)}`;
    case "diff":
      return `#diff=${encodeURIComponent(route.before)}&to=${encodeURIComponent(route.after)}`;
    case "home":
      return "#";
  }
}

export function navigate(route: Route): void {
  location.hash = hashFor(route);
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
