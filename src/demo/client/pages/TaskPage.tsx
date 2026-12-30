/**
 * A task: what it asks, how it is judged, and every run it produced.
 *
 * The run control sits here rather than in the shell because starting a run
 * is a thing you do *to a task* — there is no such button on a run or on the
 * overview, and a page that showed one would have to invent which task it
 * meant.
 */

import { Fragment, useState } from "react";
import { Tag } from "@/components/tag";
import type { RunView, TaskView } from "../../catalog.js";
import { navigate } from "@/app/routes";
import { stepPick } from "@/lib/copy";
import { primaryReportDir, runMoney, runStamp, spendLabel } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { NewMoney } from "@/components/new-money";
import { FileBrowser } from "@/features/task-files/FileBrowser";
import { RunButton, RunPanel } from "@/features/run-control/RunControl";
import { isSnapshot } from "@/lib/snapshot";
import { useRun } from "@/features/run-control/useRun";
import { TestPlan } from "@/features/test-plan/TestPlan";
import { ComparePicker } from "@/features/diff/ComparePicker";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { cn } from "@/lib/utils";
import { modeLabel } from "../../../report-copy.js";
import { isCombined } from "../../spend.js";
import { groupRuns } from "../../run-groups.js";
import { SECTION_CARD, SECTION_TITLE } from "@/components/section-style";

/** Whether the steps hand their output to each other, said in words. */
function handoffLabel(task: TaskView): string {
  const chained = task.steps.some((s) => s.inputFrom);
  return chained
    ? `Evaluated independently, no handoff; e2e control along ${task.steps.map((s) => s.id).join(" → ")}`
    : `${task.steps.length} independent step(s) (no handoff)`;
}

/** How the run chose: one operating mode when every step used it, else each step's. */
function ModeCell({ run }: { run: RunView }) {
  const modes = [...new Set(run.steps.map((s) => s.operatingMode ?? "none"))];
  if (modes.length === 1) return <span>{modes[0] === "none" ? "—" : modeLabel(modes[0])}</span>;
  return (
    <span className="flex flex-col gap-0.5">
      {run.steps.map((s, i) => (
        <span key={`${s.id}-${i}`} className="text-[12px]"><span className="font-mono">{s.id}</span>: {s.operatingMode ? modeLabel(s.operatingMode) : "—"}</span>
      ))}
    </span>
  );
}

/** How many runs to read, and how many more are parts of those. */
function runsLabel(runs: readonly RunView[]): string {
  const groups = groupRuns(runs);
  const parts = runs.length - groups.length;
  return parts === 0 ? String(runs.length) : `${groups.length} · ${parts} more folded under the run that combined them`;
}

/** `ids` with `id` added, or removed if it was there. */
function toggled(ids: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return next;
}

/**
 * One run. A run other runs were combined into carries the control that
 * shows them; a run shown that way (`partOf`) is indented and says which run
 * holds its result, so it is not read as a result of its own.
 */
function RunRow({ run, parts = 0, open = false, onToggle, partOf }: {
  run: RunView;
  parts?: number;
  open?: boolean;
  onToggle?: () => void;
  partOf?: RunView;
}) {
  return (
    <TableRow className={cn(partOf && "bg-muted/40")}>
      <TableCell className={cn("font-mono whitespace-nowrap", partOf && "pl-7")}>
        <span className="flex flex-col items-start gap-0.5">
          <button
            type="button"
            onClick={() => navigate({ view: "run", runId: run.id })}
            className="underline underline-offset-2"
          >
            {runStamp(run)}
          </button>
          {partOf && <span className="font-sans text-[11px] text-muted-foreground">combined into {runStamp(partOf)}</span>}
          {parts > 0 && (
            <button
              type="button"
              aria-expanded={open}
              onClick={onToggle}
              className="font-sans text-[11px] text-muted-foreground underline-offset-2 hover:underline"
            >
              {open ? "▾" : "▸"} {open ? "hide" : "show"} the {parts} run{parts > 1 ? "s" : ""} combined into this one
            </button>
          )}
        </span>
      </TableCell>
      <TableCell className="font-mono whitespace-nowrap">
        {isCombined(run) ? (
          <span className="flex flex-col text-muted-foreground" title={`combined from ${run.combinedFrom?.join(", ")}`}>
            <span>{run.totalUsd == null ? "—" : `$${run.totalUsd.toFixed(4)}`}</span>
            <span className="font-sans text-[11px]">combined · no new spend</span>
          </span>
        ) : (
          <>
            {runMoney(run.totalUsd) || "—"}
            <NewMoney usd={run.totalUsd} reusedUsd={run.reusedUsd} />
          </>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap text-[13px]"><ModeCell run={run} /></TableCell>
      <TableCell>
        <span className="flex flex-wrap items-center gap-1.5">
          {run.steps.map((s, i) => (
            <span key={`${s.id}-${i}`} className="flex items-center gap-1.5">
              {i > 0 && <span className="text-muted-foreground">/</span>}
              {s.chosen ? (
                <span className="font-mono text-[13px]">{s.chosen}</span>
              ) : (
                <Tag tone={s.firmness === "scorecard" ? "neutral" : "bad"}>{stepPick(s)}</Tag>
              )}
            </span>
          ))}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {run.kind === "workflow" ? "Multi-step" : "Single step"}
        {run.unfinished && " · unfinished"}
        {run.synthetic && " · script"}
      </TableCell>
      <TableCell className="text-right">
        <Button
          size="sm"
          variant="outline"
          onClick={() => navigate({ view: "report", runId: run.id, dir: primaryReportDir(run) })}
        >
          Report
        </Button>
      </TableCell>
    </TableRow>
  );
}

function RunsTable({ runs }: { runs: RunView[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  if (runs.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>This task has never run</EmptyTitle>
          <EmptyDescription>The definition is in place; run it once to get evidence.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Run</TableHead>
          <TableHead>Cost</TableHead>
          <TableHead>Mode</TableHead>
          <TableHead>Recommended per step</TableHead>
          <TableHead>Type</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {groupRuns(runs).map(({ run, parts }) => (
          <Fragment key={run.id}>
            <RunRow run={run} parts={parts.length} open={open.has(run.id)} onToggle={() => setOpen(toggled(open, run.id))} />
            {open.has(run.id) && parts.map((part) => <RunRow key={part.id} run={part} partOf={run} />)}
          </Fragment>
        ))}
      </TableBody>
    </Table>
  );
}

export function TaskPage({ task, onRunFinished }: { task: TaskView; onRunFinished: () => void }) {
  const spend = spendLabel(task);
  const run = useRun(task.name, onRunFinished);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <div className="flex items-start justify-between gap-4">
          <h1 className="text-2xl font-extrabold tracking-tight">{task.name}</h1>
          {!isSnapshot() && <RunButton run={run} />}
        </div>
        <p className="text-[13px] text-muted-foreground">
          {task.specPath}
          {spend && (
            <>
              {" · spent "}
              <span className={cn(spend.over && "font-semibold text-bad")}>
                {spend.text}
              </span>
            </>
          )}
          {` · ${handoffLabel(task)}`}
        </p>
        <p className="text-xs text-muted-foreground">
          The same from the command line: <code className="font-mono">agenteval plan {task.name}</code> only quotes the cost;{" "}
          <code className="font-mono">agenteval run {task.name} --yes</code> actually runs it.
        </p>
      </header>

      {!isSnapshot() && <RunPanel run={run} />}

      <section aria-label="Runs" className={cn(SECTION_CARD, "flex flex-col gap-3 border border-border bg-card p-4")}>
        <h2 className={SECTION_TITLE}>Runs ({runsLabel(task.runs)})</h2>
        <div className="overflow-x-auto">
          <RunsTable runs={task.runs} />
        </div>
        {!isSnapshot() && <ComparePicker runs={task.runs} />}
      </section>

      <section aria-label="Test plan" className="flex flex-col gap-3">
        <h2 className={SECTION_TITLE}>Test plan</h2>
        <TestPlan plan={task.plan} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={SECTION_TITLE}>Definition files ({task.files.length})</h2>
        <p className="text-xs text-muted-foreground">The test plan above is read from these files; spec.yaml is the single source of truth.</p>
        <FileBrowser task={task.name} files={task.files} definition={task.definition} />
      </section>

    </div>
  );
}
