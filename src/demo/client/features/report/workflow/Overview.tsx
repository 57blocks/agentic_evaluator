/**
 * Candidates × steps. Every cell says how often the candidate succeeded on the
 * step and what a success cost. On a step a judge compared, the pairwise win
 * rate leads (tinted: blue above 50, red below); on a step with no judge, the
 * success rate does — a dash there would hide that the step was decided on
 * its checks. ⬢ marks the judge's favourite; "Recommended" the selector's
 * choice — not the same thing, and the grid shows both. Where the required
 * check reports a score it is in the cell too: highest-assurance ranks on it
 * before the judge, so without it a recommendation can contradict the large
 * number with nothing on the page to say why. A favourite that lost on that
 * score says so in its own cell.
 */

import type { CandidateMeta, WorkflowStep } from "../../../../../workflow-report-model.js";
import { fmtPct } from "../../../../../report-format.js";
import { Badge } from "@/components/ui/badge";
import { seriesColor } from "../tone";
import { tintStyle } from "../charts/geometry";
import { Note, Section } from "../Section";
import { cn } from "@/lib/utils";

/** Two significant digits under a cent, so a cheap model reads $0.0012, not $0.00. */
const shortUsd = (v: number): string => (v === 0 ? "$0" : v < 0.01 ? `$${v.toPrecision(2)}` : `$${v.toFixed(2)}`);

export function Swatch({ slot }: { slot: number }) {
  return <span aria-hidden className="inline-block size-2.5 shrink-0" style={{ background: seriesColor(slot) }} />;
}

function Cell({ step, candidate, separated }: { step: WorkflowStep; candidate: string; separated: boolean }) {
  const r = step.report;
  const row = r?.candidates.find((c) => c.id === candidate);
  if (!r || !row) return <td className="border border-border px-3 py-2 text-center text-muted-foreground">—</td>;
  const judged = r.candidates.some((c) => c.winRate !== null);
  const fav = r.verdict.judge?.sole === true && r.verdict.judge.candidate === candidate;
  const passedOver = fav ? r.verdict.judgePassedOver : null;
  const tries = row.outcomes.success + row.outcomes.failure + row.outcomes.undetermined;
  const successPct = tries > 0 ? (row.outcomes.success / tries) * 100 : null;
  const success = `${row.outcomes.success}/${tries}`;
  const passed = judged ? `${success} passed` : null;
  const score = row.checkScore !== null ? `score ${Math.round(row.checkScore * 100)}%` : null;
  const checks = [passed, score].filter((part) => part !== null).join(" · ");
  const cost = row.costPerSuccess != null ? `${shortUsd(row.costPerSuccess)}/success` : row.costObserved ? "no success" : "cost unobserved";
  return (
    <td
      className={cn("border border-border px-3 py-2 text-center", row.gated && "opacity-55")}
      style={row.gated ? undefined : tintStyle(judged ? row.winRate : successPct, 0, 100)}
      title={row.gated ? `${candidate} was removed by an eligibility gate on this step` : undefined}
    >
      <div className="flex items-center justify-center gap-1 font-mono text-sm font-semibold">
        {judged ? fmtPct(row.winRate) : success}
        {fav && <span title="The judge's favourite on this step">⬢</span>}
      </div>
      {checks !== "" && <div className="font-mono text-[11px] text-muted-foreground">{checks}</div>}
      <div className="font-mono text-[11px] text-muted-foreground">{cost}</div>
      {row.chosen && (separated ? <Badge className="mt-1">Recommended</Badge> : <Badge variant="outline" className="mt-1" title="The leading candidates are level on passes, check score and duels on this step">Cheapest of the tied leaders</Badge>)}
      {row.gated && <div className="mt-1 text-[11px] font-medium text-bad">gated out</div>}
      {passedOver && <div className="mt-1 text-[11px] font-medium text-foreground">not picked: {passedOver}</div>}
    </td>
  );
}

export function Overview({ steps, candidates, unseparated = [] }: { steps: WorkflowStep[]; candidates: CandidateMeta[]; unseparated?: string[] }) {
  return (
    <Section title="Overview" hint={`${candidates.length} candidates × ${steps.length} steps`}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className="px-3 py-2 text-left font-medium text-muted-foreground">Candidate</th>
              {steps.map((s, i) => (
                <th key={s.id} className="px-3 py-2 text-center font-medium text-muted-foreground">
                  {i + 1} · {s.id}
                  {unseparated.includes(s.id) && <div className="font-normal text-warn">leaders not separated</div>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => (
              <tr key={c.id}>
                <th className="border-y border-border px-3 py-2 text-left font-normal">
                  <span className="flex items-center gap-2">
                    <Swatch slot={c.colorIndex} />
                    <span className="font-mono font-medium">{c.id}</span>
                  </span>
                </th>
                {steps.map((s) => <Cell key={s.id} step={s} candidate={c.id} separated={!unseparated.includes(s.id)} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Note>
        On a step a judge compared, the large number is the pairwise win rate (a tie counts as half) — or, where the judge compared only some pairs, its Bradley-Terry score — which only shows who the judge prefers and swings widely on small samples;
        on a step with no judge, it is the success count. Underneath: successes, the required check's score where it reports one, and the generation cost per success.
        ⬢ is the judge's favourite on the step; "Recommended" is what the selector chose by eligibility gates and operating mode. In highest-assurance, candidates level on
        reliability and pass rate are ranked by the check's score first and the judge only after that, so the recommended candidate is not always the one with the largest number;
        where that happens, the judge's favourite says "not picked" with the two scores. A faded, untinted cell is a candidate a gate removed on that step.
        On a step marked "leaders not separated" the leading candidates are level on passes, check score and duels, so the pick is the cheapest of them, not the better one.
      </Note>
    </Section>
  );
}
