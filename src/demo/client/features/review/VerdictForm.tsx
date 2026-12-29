/** One pair's verdict: overall (required), each point with its meaning beside it, and a note. */

import type { ReviewSession, ScreenVerdict } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ReviewCopy } from "./copy";

export const CHOICE_KEYS: Array<{ value: ScreenVerdict; key: string }> = [
  { value: "left", key: "a" },
  { value: "right", key: "b" },
  { value: "tie", key: "t" },
  { value: "both_bad", key: "x" },
];

export interface Draft {
  overall: ScreenVerdict | undefined;
  dims: Record<string, ScreenVerdict>;
  note: string;
}

interface ChoiceProps {
  copy: ReviewCopy;
  label: string;
  value: ScreenVerdict | undefined;
  onChange: (v: ScreenVerdict) => void;
  compact?: boolean;
}

function Choice({ copy, label, value, onChange, compact }: ChoiceProps) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {CHOICE_KEYS.map((c) => (
        <button
          key={c.value}
          type="button"
          aria-pressed={value === c.value}
          onClick={() => onChange(c.value)}
          className={cn(
            "rounded-md border px-2.5",
            compact ? "py-0.5 text-xs" : "py-1.5 text-sm",
            value === c.value ? "border-brand bg-brand text-brand-foreground" : "hover:bg-muted",
          )}
        >
          {copy.choices[c.value]}
          {!compact && <kbd className="ml-1.5 font-mono text-xs opacity-60">{c.key}</kbd>}
        </button>
      ))}
    </div>
  );
}

interface Props {
  copy: ReviewCopy;
  session: ReviewSession;
  draft: Draft;
  onDraft: (next: Draft) => void;
  onSave: () => void;
  saving: boolean;
  error: string | null;
}

export function VerdictForm({ copy, session, draft, onDraft, onSave, saving, error }: Props) {
  const hint = session.revealed ? copy.readOnly : draft.overall ? "" : copy.pickFirst;
  return (
    <section data-verdict className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{copy.overall}</h3>
        <Choice copy={copy} label={copy.overall} value={draft.overall} onChange={(overall) => onDraft({ ...draft, overall })} />
      </div>
      {session.dimensions.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">{copy.points}</h3>
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {session.dimensions.map((d) => (
              <div key={d} className="flex min-w-0 flex-col gap-1.5">
                <span className="text-sm font-medium">{session.guides[d]?.name ?? d}</span>
                {session.guides[d] && <p className="whitespace-pre-line text-sm text-muted-foreground">{session.guides[d].text}</p>}
                <Choice compact copy={copy} label={session.guides[d]?.name ?? d} value={draft.dims[d]} onChange={(v) => onDraft({ ...draft, dims: { ...draft.dims, [d]: v } })} />
              </div>
            ))}
          </div>
        </div>
      )}
      <textarea
        className="min-h-16 rounded-md border bg-background px-2 py-1.5 text-sm"
        aria-label={copy.notePlaceholder}
        placeholder={copy.notePlaceholder}
        value={draft.note}
        maxLength={2000}
        onChange={(e) => onDraft({ ...draft, note: e.target.value })}
      />
      {error && <p className="text-sm text-bad">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {hint && <span className="text-sm text-muted-foreground">{hint}</span>}
        <Button onClick={onSave} disabled={!draft.overall || saving || session.revealed}>
          {saving ? copy.saving : copy.save}
          {!saving && <kbd className="ml-1.5 font-mono text-xs opacity-70">Enter</kbd>}
        </Button>
      </div>
    </section>
  );
}
