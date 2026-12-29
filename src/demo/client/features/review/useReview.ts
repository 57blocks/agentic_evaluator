/** One reviewer's session on one run: loading it, moving between pairs, saving verdicts. */

import { useCallback, useEffect, useState } from "react";
import { getJson, postReveal, postVerdict, reviewUrl, type ReviewSession, type ScreenVerdict } from "@/lib/api";
import { CHOICE_KEYS, type Draft } from "./VerdictForm";

const EMPTY: Draft = { overall: undefined, dims: {}, note: "" };
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Typing a note or a name is not a shortcut; a focused checkbox is (it keeps focus after a click). */
function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== "checkbox");
}

/** Enter on a fold, a link or a button outside the verdict form belongs to that control. */
function ownsEnter(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest("summary, a, button") !== null && target.closest("[data-verdict]") === null;
}

/** After a save: the next pair without a verdict, wrapping to skipped ones; the same pair when none is left. */
export function nextOpen(pairs: ReadonlyArray<{ verdict: unknown }>, from: number): number {
  const open = pairs.flatMap((p, i) => (p.verdict === null ? [i] : []));
  return open.find((i) => i > from) ?? open[0] ?? from;
}

/** The session as the server has it; `load` reads it again after every verdict. */
function useSession(runId: string, reviewer: string, includeFailed: boolean) {
  const [session, setSession] = useState<ReviewSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!reviewer) return undefined;
    try {
      const s = await getJson<ReviewSession>(reviewUrl(runId, reviewer, includeFailed));
      setSession(s);
      setError(null);
      return s;
    } catch (err) {
      setError(messageOf(err));
      return undefined;
    }
  }, [runId, reviewer, includeFailed]);

  return { session, error, setError, load };
}

/** a/b/t/x choose, j/k move, Enter saves. */
function useReviewKeys(choose: (v: ScreenVerdict) => void, go: (step: 1 | -1) => void, save: () => Promise<void>): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const choice = CHOICE_KEYS.find((c) => c.key === e.key);
      if (choice) choose(choice.value);
      else if (e.key === "j") go(1);
      else if (e.key === "k") go(-1);
      else if (e.key === "Enter" && !ownsEnter(e.target)) {
        e.preventDefault(); // or the focused choice or Save button is clicked as well
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choose, go, save]);
}

export function useReview(runId: string, reviewer: string) {
  const [includeFailed, setIncludeFailed] = useState(false);
  const { session, error, setError, load } = useSession(runId, reviewer, includeFailed);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void load().then((s) => {
      if (s) setIndex(Math.max(0, s.pairs.findIndex((p) => p.verdict === null)));
    });
  }, [load]);

  const pair = session?.pairs[index];
  useEffect(() => {
    const v = pair?.verdict;
    setDraft(v ? { overall: v.overall, dims: v.dimensions, note: v.note } : EMPTY);
  }, [pair]);

  const go = useCallback((step: 1 | -1) => {
    setIndex((i) => Math.min(Math.max(i + step, 0), Math.max(0, (session?.pairs.length ?? 1) - 1)));
  }, [session]);

  const save = useCallback(async () => {
    if (!session || !pair || !draft.overall || session.revealed || saving) return;
    setSaving(true);
    try {
      await postVerdict(runId, { reviewer, pairId: pair.id, overall: draft.overall, dimensions: draft.dims, note: draft.note });
      const fresh = await load();
      if (fresh) setIndex((i) => nextOpen(fresh.pairs, i));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }, [session, pair, draft, saving, runId, reviewer, load]);

  const revealAll = useCallback(async () => {
    try {
      await postReveal(runId, reviewer);
      await load();
    } catch (err) {
      setError(messageOf(err));
    }
  }, [runId, reviewer, load]);

  const choose = useCallback((overall: ScreenVerdict) => setDraft((d) => ({ ...d, overall })), []);
  useReviewKeys(choose, go, save);

  return { session, pair, index, error, draft, setDraft, saving, save, go, includeFailed, setIncludeFailed, revealAll };
}
