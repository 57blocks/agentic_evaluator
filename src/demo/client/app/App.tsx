/**
 * The shell: one column, one view at a time.
 *
 * All it does is resolve the hash against the catalog and hand the answer to
 * a page. Nothing here fetches evidence, formats a number, or knows what a
 * recommendation is — a view that needs those asks for them itself, which is
 * what keeps this file from growing a little of every page.
 */

import { ReviewPage } from "@/features/review/ReviewPage";
import { AppFooter } from "./AppFooter";
import type { RunView, TaskView } from "../../catalog.js";
import { allRuns, useWorkspace, type Catalog } from "./useWorkspace";
import { useRoute, type Route } from "./routes";
import { runStamp } from "@/lib/format";
import { AppHeader, Crumbs, type Crumb } from "./AppHeader";
import { HomePage } from "@/pages/HomePage";
import { TaskPage } from "@/pages/TaskPage";
import { RunPage } from "@/pages/RunPage";
import { ReportPage } from "@/pages/ReportPage";
import { DiffPage } from "@/features/diff/DiffPage";
import { TrialPage } from "@/features/trial/TrialPage";
import { previousRun } from "@/lib/runs";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { isSnapshot, READ_ONLY, snapshotMeta, TRIALS_LIVE_ONLY } from "@/lib/snapshot";

function Notice({ title, detail }: { title: string; detail?: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {detail && <EmptyDescription>{detail}</EmptyDescription>}
      </EmptyHeader>
    </Empty>
  );
}

/** Says, on every page of an export, that it is a frozen copy and when it was taken. */
function SnapshotBanner() {
  if (!isSnapshot()) return null;
  const meta = snapshotMeta();
  const when = meta ? ` of ${meta.workspace}, exported ${meta.exportedAt.slice(0, 16).replace("T", " ")} UTC` : "";
  return (
    <div role="note" className="border-b border-border bg-muted px-6 py-2 text-center text-xs text-muted-foreground">
      Read-only copy{when}. Reports and evidence are as they were then; runs and reviews are not available.
    </div>
  );
}

function Shell({ crumbs, children }: { crumbs: Crumb[]; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <SnapshotBanner />
      <AppHeader />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 py-8">
        <Crumbs crumbs={crumbs} />
        <main className="min-w-0">{children}</main>
      </div>
      <AppFooter />
    </div>
  );
}

/** What the last crumb of a report page says: which step, or the workflow above them. */
function reportLabel(run: RunView, dir: string): string {
  if (dir === run.dir && run.kind === "workflow") return "Workflow report";
  const step = run.steps.find((s) => s.dir === dir);
  return `${step?.id ?? "Step"} report`;
}

/** The trail back, built from whatever the route resolved to. */
function crumbsFor(route: Route, task: TaskView | undefined, run: RunView | undefined, catalog: Catalog): Crumb[] {
  if (route.view === "task") return [{ label: task?.name ?? route.specPath }];
  if (route.view === "diff") {
    const owner = run?.task ? catalog.tasks.find((t) => t.name === run.task) : undefined;
    return [...(owner ? [{ label: owner.name, route: { view: "task", specPath: owner.specPath } as Route }] : []), { label: "Compare runs" }];
  }
  if (route.view !== "run" && route.view !== "report" && route.view !== "review" && route.view !== "trial") return [];
  if (!run) return [{ label: route.runId }];
  const owner = run.task ? catalog.tasks.find((t) => t.name === run.task) : undefined;
  const trail: Crumb[] = owner
    ? [{ label: owner.name, route: { view: "task", specPath: owner.specPath } }]
    : [];
  const stamp: Crumb = { label: runStamp(run), route: { view: "run", runId: run.id } };
  if (route.view === "review") return [...trail, stamp, { label: "Blind review" }];
  if (route.view === "trial") {
    return [...trail, stamp, { label: reportLabel(run, route.dir), route: { view: "report", runId: run.id, dir: route.dir } }, { label: `Trial ${route.trial + 1}` }];
  }
  return route.view === "report"
    ? [...trail, stamp, { label: reportLabel(run, route.dir) }]
    : [...trail, stamp];
}

export function App() {
  const route = useRoute();
  const { catalog, overview, error, reload } = useWorkspace();

  // A reviewer gets the review and nothing else: the crumbs lead to the run,
  // which names the candidates, and the site's own words are not for them.
  if (route.view === "review" && !isSnapshot()) {
    return <main className="mx-auto w-full max-w-6xl px-6 py-8"><ReviewPage runId={route.runId} reviewer={route.reviewer} /></main>;
  }
  if (error) return <Shell crumbs={[]}><Notice title="Cannot read this workspace" detail={error} /></Shell>;
  if (!catalog) return <Shell crumbs={[]}><Notice title="Loading…" /></Shell>;

  const task =
    route.view === "task" ? catalog.tasks.find((t) => t.specPath === route.specPath) : undefined;
  const runs = allRuns(catalog);
  const run =
    route.view === "run" || route.view === "report" || route.view === "review" || route.view === "trial"
      ? runs.find((r) => r.id === route.runId)
      : route.view === "diff"
        ? runs.find((r) => r.id === route.after)
        : undefined;
  const before = route.view === "diff" ? runs.find((r) => r.id === route.before) : undefined;

  return (
    <Shell crumbs={crumbsFor(route, task, run, catalog)}>
      {route.view === "home" ? (
        overview ? (
          <HomePage data={overview} catalog={catalog} />
        ) : (
          <Notice title="Loading…" />
        )
      ) : route.view === "diff" && before && run ? (
        <DiffPage before={before} after={run} />
      ) : task ? (
        <TaskPage task={task} onRunFinished={reload} />
      ) : run && route.view === "report" ? (
        <ReportPage run={run} dir={route.dir} />
      ) : run && route.view === "review" ? (
        <Notice title="Blind review is not available here" detail={READ_ONLY} />
      ) : run && route.view === "trial" ? (
        isSnapshot() ? <Notice title="Single trials are not available here" detail={TRIALS_LIVE_ONLY} /> : <TrialPage runId={run.id} dir={route.dir} trial={route} />
      ) : run && route.view === "run" ? (
        <RunPage run={run} previous={previousRun(runs, run)} />
      ) : (
        <Notice
          title="Nothing is at this address any more"
          detail="The task or run may have been deleted. Go back to the overview and pick another."
        />
      )}
    </Shell>
  );
}
