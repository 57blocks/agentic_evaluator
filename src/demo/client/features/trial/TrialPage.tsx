/**
 * One trial, read from the verdict down: how it was graded and why, what it
 * was asked and answered, then what the agent did on the way. It is how a
 * reader tells a wrong answer from a wrong check or an unfair task.
 */

import { useEffect, useState, type ReactNode } from "react";
import type { TrialQuestion, TrialView, TrialWork } from "../../../../core/trial-view.js";
import { completionLabel, outcomeLabel } from "../../../../report-copy.js";
import { navigate } from "@/app/routes";
import { getJsonResponse, trialUrl, type TrialKey } from "@/lib/api";
import { evaluationTone, outcomeTone } from "@/lib/tone";
import { cn } from "@/lib/utils";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Fold, Section } from "@/features/report/Section";
import { Steps, took } from "./Steps";

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; view: TrialView };

function useTrial(url: string): State {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    getJsonResponse<TrialView>(url)
      .then((res) => live && setState(res.ok ? { status: "ready", view: res.body } : { status: "error", message: res.body.error ?? `HTTP ${res.status}` }))
      .catch((e: unknown) => live && setState({ status: "error", message: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [url]);
  return state;
}

interface GoProps {
  go: (t: TrialKey) => void;
}

/** Reading failures one after another is how patterns show. */
function Walk({ view, go }: { view: TrialView } & GoProps) {
  const { total, position, previous, next } = view.notPassed;
  if (total === 0) return null;
  return (
    <nav aria-label="Trials that did not succeed" className="flex flex-wrap items-center gap-2 text-sm">
      <Button variant="outline" size="sm" disabled={!previous} onClick={() => previous && go(previous)}>← Previous failure</Button>
      <Button variant="outline" size="sm" disabled={!next} onClick={() => next && go(next)}>Next failure →</Button>
      <span className="text-muted-foreground">{position === null ? `${total} in this step did not succeed` : `${position} of ${total} that did not succeed`}</span>
    </nav>
  );
}

function Header({ view, go }: { view: TrialView } & GoProps) {
  const { row } = view;
  const cost = (row.cost?.generation ?? 0) + (row.cost?.retry ?? 0);
  const facts = [row.model_ref, ...(row.ms ? [took(row.ms)] : []), ...(row.cost?.source === "none" ? [] : [`$${cost.toFixed(4)}`]), ...(row.reused_from ? [`reused from ${row.reused_from.split("/").at(-1)}`] : [])];
  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold"><span className="font-mono">{row.candidate}</span> on <span className="font-mono">{row.input}</span></h2>
        <Tag tone={outcomeTone(row.task_outcome)}>{outcomeLabel(row.task_outcome)}</Tag>
      </div>
      <p className="text-[13px] text-muted-foreground">Trial {row.trial + 1} · {facts.join(" · ")}</p>
      <Walk view={view} go={go} />
    </header>
  );
}

/** The other trials on this input: what did someone who passed do differently? */
function SameInput({ view, go }: { view: TrialView } & GoProps) {
  const { row, sameInput } = view;
  if (sameInput.length < 2) return null;
  const candidates = [...new Set(sameInput.map((t) => t.candidate))];
  return (
    <Section title="Everyone on this input" hint="Each number is one trial; open one to compare.">
      <ul className="flex flex-col gap-1.5">
        {candidates.map((c) => (
          <li key={c} className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="mr-1 font-mono text-xs">{c}</span>
            {sameInput.filter((t) => t.candidate === c).map((t) => {
              const here = t.candidate === row.candidate && t.trial === row.trial;
              return (
                <button key={t.trial} type="button" onClick={() => go(t)} aria-current={here ? "page" : undefined} aria-label={`${c}, trial ${t.trial + 1}: ${outcomeLabel(t.outcome)}`} className={cn("rounded-md", here && "ring-2 ring-foreground")}>
                  <Tag tone={outcomeTone(t.outcome)}>{t.trial + 1}</Tag>
                </button>
              );
            })}
          </li>
        ))}
      </ul>
    </Section>
  );
}

const WRAP = "whitespace-pre-wrap break-words";

function Grade({ view }: { view: TrialView }) {
  const { row } = view;
  const checks = Object.entries(row.checks);
  return (
    <Section title="How it was graded">
      {row.completion_state !== "success" && (
        <p className="text-sm">
          <Tag tone="warn">{completionLabel(row.completion_state)}</Tag> <span className={WRAP}>{row.completion_reason ?? row.error ?? ""}</span>
        </p>
      )}
      {checks.map(([id, c]) => (
        <div key={id} className="flex min-w-0 flex-col gap-1.5 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <Tag tone={evaluationTone(c.state)}>{c.state}</Tag>
            <span className="font-mono text-xs">{id}</span>
            {c.score !== undefined && <span className="text-muted-foreground">score {(c.score * 100).toFixed(1)}%</span>}
          </p>
          {c.reason && <p className={cn("font-medium", WRAP)}>{c.reason}</p>}
          {c.evidence && <pre className={cn("max-h-72 overflow-auto bg-muted p-3 font-mono text-xs leading-relaxed", WRAP)}>{c.evidence}</pre>}
          {c.parts && c.parts.length > 0 && (
            <ul className="flex flex-col gap-1">
              {c.parts.map((p) => <li key={p.id} className="text-xs"><span className={p.pass ? "text-ok" : "text-bad"}>{p.pass ? "✓" : "✗"}</span> <span className="font-mono">{p.id}</span> {p.label}</li>)}
            </ul>
          )}
        </div>
      ))}
      {checks.length === 0 && <p className={cn("text-sm text-muted-foreground", WRAP)}>{row.outcome_reasons.join("; ") || "No check graded this trial."}</p>}
    </Section>
  );
}

function TextFold({ title, note, open, children }: { title: string; note?: string; open?: boolean; children: string }) {
  return (
    <Fold title={title} defaultOpen={open}>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <pre className={cn("max-h-[60vh] overflow-auto font-mono text-xs leading-relaxed", WRAP)}>{children}</pre>
    </Fold>
  );
}

const DOUBT: Record<NonNullable<TrialQuestion["doubt"]>, string> = {
  "input-changed": "The task's input file has changed since this run: this is how it reads now, not what was given.",
  "template-unrecorded": "This run did not record its prompt template: this is the task's as it is now.",
  "no-template": "Only the input. The prompt around it is not at hand.",
};

function AskedAndAnswered({ view }: { view: TrialView }) {
  const { question, answer, log } = view;
  return (
    <section aria-label="Input and answer" className="flex flex-col gap-2">
      {question
        ? (
          <>
            {question.system !== null && <TextFold title="Its system prompt">{question.system}</TextFold>}
            <TextFold title="What it was given" note={question.doubt ? DOUBT[question.doubt] : undefined}>{question.text}</TextFold>
          </>
        )
        : <p className="text-sm text-muted-foreground">The input is not at hand: neither this run nor the task has it.</p>}
      {answer
        ? <TextFold title="What it answered" open={view.work.kind === "none"} note={answer.cut > 0 ? `The first ${answer.text.length.toLocaleString()} characters; ${answer.cut.toLocaleString()} more are in the run's raw/ folder.` : undefined}>{answer.text === "" ? "(empty)" : answer.text}</TextFold>
        : <p className="text-sm text-muted-foreground">No answer was kept for this trial.</p>}
      {log && <TextFold title="What the command printed">{log.text}</TextFold>}
    </section>
  );
}

function Work({ work }: { work: TrialWork }) {
  const parts: Record<TrialWork["kind"], () => ReactNode> = {
    steps: () => work.kind === "steps" && <Steps work={work} />,
    names: () => work.kind === "names" && (
      <>
        <p className="text-sm text-muted-foreground">{work.why}</p>
        <ol className="flex list-decimal flex-col gap-1 pl-8 text-sm">
          {work.calls.map((c, i) => (
            <li key={i}><span className="font-mono text-xs">{c.name}</span>{c.ms !== null && <span className="ml-2 text-xs text-muted-foreground">{took(c.ms)}</span>}{c.failed && <Tag tone="bad" className="ml-2">Failed</Tag>}</li>
          ))}
        </ol>
      </>
    ),
    none: () => work.kind === "none" && <p className="text-sm text-muted-foreground">{work.why}</p>,
  };
  return <Section title="What the agent did, step by step" hint={work.kind === "steps" ? "Open a line to see the whole command and what came back." : undefined}>{parts[work.kind]()}</Section>;
}

export function TrialPage({ runId, dir, trial }: { runId: string; dir: string; trial: TrialKey }) {
  const url = trialUrl(dir, trial);
  const state = useTrial(url);
  useEffect(() => {
    // Braces matter: a browser may return a promise from scrollTo, which React would take for a cleanup.
    window.scrollTo({ top: 0 });
  }, [url]);
  const go = (t: TrialKey) => navigate({ view: "trial", runId, dir, candidate: t.candidate, input: t.input, trial: t.trial });

  if (state.status !== "ready") {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{state.status === "loading" ? "Loading…" : "This trial could not be shown"}</EmptyTitle>
          {state.status === "error" && <EmptyDescription>{state.message}</EmptyDescription>}
        </EmptyHeader>
      </Empty>
    );
  }
  const { view } = state;
  return (
    <article key={url} className="flex flex-col gap-5">
      <Header view={view} go={go} />
      <Grade view={view} />
      <SameInput view={view} go={go} />
      <AskedAndAnswered view={view} />
      <Work work={view.work} />
    </article>
  );
}
