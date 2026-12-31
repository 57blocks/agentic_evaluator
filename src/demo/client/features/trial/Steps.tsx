/**
 * What the agent did, in order: what it said, each command with what came
 * back. A command is one line until it is opened, so a run of hundreds can be
 * skimmed, and the failed ones can be shown alone.
 */

import { useState } from "react";
import { callsIn, tallies, type AgentStep, type AgentSteps, type CallStep, type CallTally, type StepText } from "../../../../canon/agent-steps.js";
import { plural } from "../../../../report-format.js";
import { Tag } from "@/components/tag";
import { cn } from "@/lib/utils";

const PRE = "max-h-96 overflow-auto bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words";

/** `0:07`, `12:30`, `1:02:09` since the agent started. */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const two = (n: number): string => String(n).padStart(2, "0");
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** A call's own duration: tenths matter under a minute, minutes after it. */
export function took(ms: number): string {
  if (ms < 50) return "<0.1 s";
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

function Block({ label, body }: { label: string; body: StepText }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <pre className={PRE}>{body.text}</pre>
    </div>
  );
}

function Call({ step }: { step: CallStep }) {
  const verdict = step.denied ? "Not allowed" : step.failed ? "Failed" : step.result === null ? "No answer" : null;
  return (
    <details className="group/call min-w-0 flex-1">
      <summary className="flex cursor-pointer list-none items-baseline gap-2 text-sm">
        <span className="text-muted-foreground transition-transform group-open/call:rotate-90">›</span>
        <span className="shrink-0 font-mono text-xs font-semibold">{step.name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{step.brief}</span>
        {step.sub.length > 0 && <span className="shrink-0 text-xs text-muted-foreground">{plural(callsIn(step.sub).length, "call")} inside</span>}
        {step.ms !== null && <span className="shrink-0 font-mono text-xs text-muted-foreground">{took(step.ms)}</span>}
        {verdict && <Tag tone={step.failed || step.denied ? "bad" : "warn"} className="shrink-0">{verdict}</Tag>}
      </summary>
      <div className="mt-2 mb-1 flex flex-col gap-2 pl-4">
        {step.args.text !== "" && <Block label="Called with" body={step.args} />}
        {step.sub.length > 0 && <div className="border-l-2 border-border pl-3"><StepList steps={step.sub} /></div>}
        {step.result === null
          ? <p className="text-xs text-muted-foreground">Nothing came back: the agent was stopped, or its trace ends here.</p>
          : <Block label="Came back" body={step.result.text === "" ? { text: "(empty)", cut: 0 } : step.result} />}
      </div>
    </details>
  );
}

function Body({ step }: { step: AgentStep }) {
  switch (step.kind) {
    case "call":
      return <Call step={step} />;
    case "said":
      return (
        <div className="min-w-0 flex-1 text-sm">
          <span className="text-xs text-muted-foreground">{step.who === "agent" ? "The agent said" : "The agent was told"}</span>
          <p className="max-h-96 overflow-auto leading-relaxed whitespace-pre-wrap break-words">{step.text.text}</p>
        </div>
      );
    case "thought":
      return (
        <details className="min-w-0 flex-1 text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground">Thinking</summary>
          <p className="mt-1 leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">{step.text.text}</p>
        </details>
      );
    case "note":
      return <p className="min-w-0 flex-1 text-sm text-muted-foreground italic">{step.text}</p>;
  }
}

function StepList({ steps }: { steps: readonly AgentStep[] }) {
  return (
    <ol className="flex min-w-0 flex-col divide-y divide-border">
      {steps.map((step, i) => (
        <li key={i} className="flex min-w-0 items-baseline gap-3 py-2">
          <span className="w-14 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">{step.at === null ? "" : clock(step.at)}</span>
          <Body step={step} />
        </li>
      ))}
    </ol>
  );
}

const verdictsOf = (t: CallTally): string => `${t.failed > 0 ? `, ${t.failed} failed` : ""}${t.denied > 0 ? `, ${t.denied} not allowed` : ""}`;

/** `147 tool calls, 3 failed; 404 more by its subagents`. */
export function headline(work: AgentSteps): string {
  const { own, inside } = tallies(work.steps);
  const verdicts = work.format === "atif" ? "; this trace does not say which of them failed" : verdictsOf(own) || ", none failed";
  return `${plural(own.calls, "tool call")}${own.calls === 0 ? "" : verdicts}${inside.calls > 0 ? `; ${inside.calls} more by its subagents${verdictsOf(inside)}` : ""}`;
}

const wentWrong = (c: CallStep): boolean => c.failed === true || c.denied;

export function Steps({ work }: { work: AgentSteps }) {
  const [onlyFailed, setOnlyFailed] = useState(false);
  const failed = callsIn(work.steps).filter(wentWrong);
  const hidden = [
    ...(work.otherEvents > 0 ? [`${plural(work.otherEvents, "event")} about the session itself, such as setup and progress`] : []),
    ...(work.badLines > 0 ? [`${plural(work.badLines, "line")} that could not be read`] : []),
  ];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground">{headline(work)}</span>
        {failed.length > 0 && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={onlyFailed} onChange={(e) => setOnlyFailed(e.target.checked)} />
            Only calls that failed or were not allowed
          </label>
        )}
      </div>
      <div className={cn("border-t border-border", work.steps.length === 0 && "hidden")}>
        <StepList steps={onlyFailed ? failed : work.steps} />
      </div>
      <p className="text-xs text-muted-foreground">
        Long text is cut from the middle; the trace in the run's checks/ folder has all of it.
        {hidden.length > 0 && ` Not shown: ${hidden.join("; ")}.`}
      </p>
    </>
  );
}
