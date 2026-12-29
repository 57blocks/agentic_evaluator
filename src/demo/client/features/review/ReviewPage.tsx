/**
 * Blind human review of one run (docs/design/human-review.md).
 *
 * Written for someone who has never seen this tool: what is being compared
 * and how to answer come first, then one pair per screen — what was asked,
 * the two answers as Left and Right, and the verdict. No candidate id, model,
 * cost, time or check result is on the page — the server never sends them
 * until the reviewer reveals. The input's name is held back too: names like
 * "mislabelled" say what the case is testing. Each verdict is saved as it is
 * given; a reload resumes where the reviewer stopped.
 */

import { useEffect, useRef, useState } from "react";
import type { ReviewSession } from "@/lib/api";
import { navigate } from "@/app/routes";
import { Button } from "@/components/ui/button";
import { AnswerPane } from "./AnswerPane";
import { COPY, type ReviewCopy } from "./copy";
import { browserLang, langOf } from "./lang";
import { Material } from "./Material";
import { ReviewGuide } from "./ReviewGuide";
import { useReview } from "./useReview";
import { VerdictForm } from "./VerdictForm";

function NamePrompt({ runId, copy }: { runId: string; copy: ReviewCopy }) {
  const [name, setName] = useState("");
  return (
    <form
      className="mx-auto flex max-w-md flex-col gap-3 py-10"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) navigate({ view: "review", runId, reviewer: name.trim() });
      }}
    >
      <h2 className="text-lg font-semibold">{copy.who}</h2>
      <p className="text-sm text-muted-foreground">{copy.whoMore}</p>
      <input className="rounded-md border bg-background px-3 py-2" aria-label={copy.who} value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={64} />
      <Button type="submit" disabled={!name.trim()}>{copy.start}</Button>
    </form>
  );
}

interface PairProps {
  copy: ReviewCopy;
  pair: ReviewSession["pairs"][number];
  index: number;
  total: number;
  go: (step: 1 | -1) => void;
}

function PairView({ copy, pair, index, total, go }: PairProps) {
  return (
    <>
      <nav className="flex items-center justify-between gap-2">
        <Button variant="outline" size="sm" onClick={() => go(-1)} disabled={index === 0}>← {copy.previous}</Button>
        <span className="text-sm font-medium">
          {copy.pair(index + 1, total)}
          {pair.verdict && <span className="ml-2 text-ok">✓ {copy.reviewed}</span>}
          {pair.revealed && <span className="ml-2 font-mono font-normal text-muted-foreground">{pair.input.slug}</span>}
        </span>
        <Button variant="outline" size="sm" onClick={() => go(1)} disabled={index === total - 1}>{copy.next} →</Button>
      </nav>
      {pair.input.text.trim() !== "" && (
        <Material key={pair.id} copy={copy} text={pair.input.text} />
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <AnswerPane copy={copy} label={copy.left} files={pair.left.files} revealedAs={pair.revealed?.left} />
        <AnswerPane copy={copy} label={copy.right} files={pair.right.files} revealedAs={pair.revealed?.right} />
      </div>
    </>
  );
}

function RevealBar({ copy, onReveal }: { copy: ReviewCopy; onReveal: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <footer className="flex flex-wrap items-center justify-end gap-2 text-sm">
      {asking ? (
        <>
          <span className="text-muted-foreground">{copy.revealWarning}</span>
          <Button variant="outline" size="sm" onClick={() => setAsking(false)}>{copy.cancel}</Button>
          <Button size="sm" onClick={onReveal}>{copy.revealConfirm}</Button>
        </>
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setAsking(true)}>{copy.reveal}</Button>
      )}
    </footer>
  );
}

export function ReviewPage({ runId, reviewer }: { runId: string; reviewer: string }) {
  const { session, pair, index, error, draft, setDraft, saving, save, go, includeFailed, setIncludeFailed, revealAll } = useReview(runId, reviewer);
  const top = useRef<HTMLDivElement>(null);
  const shown = useRef<string | undefined>(undefined);
  // The verdict sits below two answers: a new pair starts back at what was asked.
  useEffect(() => {
    if (shown.current !== undefined && pair && shown.current !== pair.id) top.current?.scrollIntoView({ block: "start" });
    shown.current = pair?.id;
  }, [pair]);

  if (!reviewer) return <NamePrompt runId={runId} copy={COPY[browserLang(window.navigator.language)]} />;
  if (error && !session) return <p className="py-10 text-center text-bad">{error}</p>;
  if (!session) return <p className="py-10 text-center text-muted-foreground">…</p>;

  const lang = langOf(session.instructions ?? session.rubric.text);
  const copy = COPY[lang];
  const total = session.pairs.length;
  return (
    <div lang={lang} className="flex flex-col gap-4">
      <header>
        <h2 className="text-xl font-semibold">{copy.title}</h2>
        <p className="text-sm text-muted-foreground">{reviewer} · {copy.progress(session.done, total)}</p>
      </header>
      <ReviewGuide copy={copy} instructions={session.instructions} rules={session.rubric.text} firstTime={session.done === 0} />
      {(session.hiddenFailed > 0 || includeFailed) && (
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={includeFailed} onChange={(e) => setIncludeFailed(e.target.checked)} />
          <span>{copy.showFailed}{session.hiddenFailed > 0 && copy.hidden(session.hiddenFailed)}</span>
        </label>
      )}
      {!pair ? (
        <p className="py-10 text-center text-muted-foreground">{copy.nothing}{session.hiddenFailed > 0 && copy.nothingHidden}</p>
      ) : (
        <>
          <div ref={top} className="scroll-mt-4" />
          <PairView copy={copy} pair={pair} index={index} total={total} go={go} />
          <VerdictForm copy={copy} session={session} draft={draft} onDraft={setDraft} onSave={() => void save()} saving={saving} error={error} />
        </>
      )}
      {total > 0 && session.done === total && !session.revealed && (
        <p role="status" className="rounded-lg border border-ok px-4 py-3 text-sm">
          <span className="font-semibold">{copy.allDone(total)}</span> {copy.allDoneMore}
        </p>
      )}
      {!session.revealed && total > 0 && <RevealBar copy={copy} onReveal={() => void revealAll()} />}
    </div>
  );
}
