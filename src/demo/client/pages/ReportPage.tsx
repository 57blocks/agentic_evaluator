/**
 * A run's report, rendered in the dashboard from the same model report.html
 * is written from, with a button that saves what is on screen as one HTML file.
 */

import { useEffect, useRef, useState } from "react";
import type { ReportModel } from "../../../report-model.js";
import type { RunView } from "../../catalog.js";
import { getJson, reportUrl } from "@/lib/api";
import { exportedHref } from "@/lib/snapshot";
import { StepReport } from "@/features/report/StepReport";
import { WorkflowReport } from "@/features/report/WorkflowReport";
import { downloadHtml, exportName, standaloneHtml } from "@/features/report/export";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; model: ReportModel };

function useReport(dir: string): State {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    getJson<ReportModel>(reportUrl(dir))
      .then((model) => live && setState({ status: "ready", model }))
      .catch((e: unknown) => live && setState({ status: "error", message: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [dir]);
  return state;
}

function titleOf(model: ReportModel): string {
  return model.kind === "workflow"
    ? `${model.record.run_name} workflow report`
    : `${model.runName} · ${model.stepId} run report`;
}

function fileOf(model: ReportModel): string {
  return model.kind === "workflow"
    ? exportName([model.record.run_id, "workflow"])
    : exportName([model.dirName, model.stepId]);
}

/** Where report.html sits for this directory, when the run wrote one. */
function offlineHref(run: RunView, dir: string): string | null {
  const href = dir === run.dir && run.kind === "workflow" ? `/artifact/${dir}/report.html` : run.steps.find((s) => s.dir === dir)?.reportHref ?? null;
  // An export writes report.html beside its index.html, at the same path without the leading slash.
  return href ? exportedHref(href) : null;
}

export function ReportPage({ run, dir }: { run: RunView; dir: string }) {
  const state = useReport(dir);
  const body = useRef<HTMLDivElement>(null);

  if (state.status === "loading") {
    return <Empty><EmptyHeader><EmptyTitle>Loading report…</EmptyTitle></EmptyHeader></Empty>;
  }
  if (state.status === "error") {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>This report could not be built</EmptyTitle>
          <EmptyDescription>{state.message}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const { model } = state;
  const offline = offlineHref(run, dir);
  const exportIt = () => {
    if (body.current) downloadHtml(standaloneHtml(body.current, titleOf(model)), fileOf(model));
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {offline && (
          <Button
            variant="ghost"
            size="sm"
            render={<a href={offline} target="_blank" rel="noopener noreferrer" />}
          >
            Original report.html
          </Button>
        )}
        <Button size="sm" onClick={exportIt}>Export HTML</Button>
      </div>
      <div ref={body}>
        {model.kind === "workflow" ? (
          <WorkflowReport report={model} runId={run.id} dir={dir} />
        ) : (
          <StepReport report={model} step={{ runId: run.id, dir }} />
        )}
      </div>
    </div>
  );
}
