/**
 * The summary page: several tasks' runs side by side.
 *
 * One task answers one question; a decision often rests on several ("which
 * approach, by project size"). Each task's run already has its own report;
 * this page puts their recommendations in one table and, under it, every
 * candidate's trials on every task as one mark per trial, with a link to the
 * report behind each row.
 *
 * It decides nothing: each pick is the task's own recommendation, read from
 * its run. There is no total across tasks — they have different inputs,
 * checks and candidates, so their numbers are not one quantity.
 *
 * No Node imports: the model and the renderer are plain data in, a string out.
 */

import { escapeHtml } from "./html.js";
import { fmtDuration, fmtPct, plural, SCORECARD_PICK, TIED_LEADERS } from "./report-format.js";
import { PAGE_STYLE } from "./report-style.js";
import type { StepReport } from "./report-model.js";

export interface SummaryTrial {
  input: string;
  trial: number;
  outcome: "success" | "failure" | "undetermined";
  /** What the required checks said of it, or why it did not complete; empty when the run recorded neither. */
  reason: string;
}

export interface SummaryCandidate {
  id: string;
  model: string;
  checkPass: number;
  checkExecuted: number;
  checkScore: number | null;
  winRate: number | null;
  record: { wins: number; losses: number; ties: number };
  costPerSuccess: number | null;
  p50: number | null;
  chosen: boolean;
  gated: boolean;
  trials: SummaryTrial[];
}

export interface SummaryCell {
  /** What the row is called: the task, or `task / step` for a workflow's step. */
  label: string;
  description: string | null;
  runName: string;
  startedAt: string;
  /** The run's own report, relative to the summary page; null when there is none to link. */
  link: string | null;
  chosen: string | null;
  firmness: StepReport["verdict"]["firmness"];
  firmnessLabel: string;
  modeLabel: string;
  /** False when the evidence does not tell the leading candidates apart on quality: the pick is then the cheapest of them. */
  separated: boolean;
  inputs: number;
  trialsPer: number;
  candidates: SummaryCandidate[];
  /** Why the run could not be read, when it could not. */
  error: string | null;
}

/** Marker a summary page carries, so the command can tell its own output from someone's report. */
export const SUMMARY_MARK = `<meta name="generator" content="agenteval summary">`;

/** Above this many trials a candidate's row shows its count, not a mark per trial. */
const MAX_TRIAL_MARKS = 24;
const LEVEL_FIELD = TIED_LEADERS;

export function summaryCellOf(r: StepReport, at: { label: string; link: string | null; separated: boolean; runName?: string }): SummaryCell {
  const said = (t: StepReport["trials"][number]): string => Object.values(t.checks).flatMap((k) => (k.reason ? [k.reason] : [])).join("; ");
  return {
    label: at.label,
    description: r.stepDescription,
    runName: at.runName ?? r.dirName,
    startedAt: r.startedAt,
    link: at.link,
    chosen: r.verdict.chosen,
    firmness: r.verdict.firmness,
    firmnessLabel: r.verdict.firmnessLabel,
    modeLabel: r.verdict.modeLabel,
    separated: at.separated,
    inputs: r.plan.inputs,
    trialsPer: r.plan.trialsPer,
    error: null,
    candidates: r.candidates.map((c) => ({
      id: c.id,
      model: c.model,
      checkPass: c.checkPass,
      checkExecuted: c.checkExecuted,
      checkScore: c.checkScore,
      winRate: c.winRate,
      record: c.record,
      costPerSuccess: c.costPerSuccess,
      p50: c.p50,
      chosen: c.chosen,
      gated: c.gated,
      trials: r.trials
        .filter((t) => t.candidate === c.id)
        .map((t) => ({
          input: t.input,
          trial: t.trial,
          outcome: t.task_outcome,
          // The check's own words, on a pass too: its reason often carries the number the verdict rests on.
          reason: t.task_outcome === "success" ? said(t) : [said(t), t.completion_reason ?? ""].filter(Boolean).join("; ") || t.outcome_reasons.join("; "),
        }))
        .sort((a, b) => a.input.localeCompare(b.input) || a.trial - b.trial),
    })),
  };
}

const passRate = (c: SummaryCandidate): number => (c.checkExecuted > 0 ? c.checkPass / c.checkExecuted : -1);

/** Where nobody qualifies: the candidate that passed most often, the cheaper on a tie. Null when nothing was graded. */
export function closestCandidate(cell: SummaryCell): SummaryCandidate | null {
  const graded = cell.candidates.filter((c) => c.checkExecuted > 0);
  if (graded.length === 0) return null;
  return [...graded].sort((a, b) => passRate(b) - passRate(a) || (a.costPerSuccess ?? Infinity) - (b.costPerSuccess ?? Infinity))[0]!;
}

const shortUsd = (v: number | null): string => (v === null ? "—" : v === 0 ? "$0" : v < 0.01 ? `$${v.toPrecision(2)}` : `$${v.toFixed(2)}`);

const report = (cell: SummaryCell): string => (cell.link ? `<a href="${escapeHtml(cell.link)}">report →</a>` : "");

function pickCell(cell: SummaryCell): string {
  if (cell.error !== null) return `<span class="pill miss">could not be read</span><span class="sub">${escapeHtml(cell.error)}</span>`;
  if (cell.firmness === "scorecard") return `<span class="pill warn">${SCORECARD_PICK}</span>`;
  if (cell.chosen === null) {
    const near = closestCandidate(cell);
    return `<span class="pill miss">no candidate qualifies</span>${near ? `<span class="sub">closest: ${escapeHtml(near.id)} ${near.checkPass}/${near.checkExecuted}</span>` : ""}`;
  }
  const mark = cell.separated ? `<span class="pill pass">recommended</span>` : `<span class="pill warn">${LEVEL_FIELD}</span>`;
  return `<b class="pick">${escapeHtml(cell.chosen)}</b> ${mark}<span class="sub">${escapeHtml(cell.firmnessLabel)} · ${escapeHtml(cell.modeLabel)}</span>`;
}

function pickRow(cell: SummaryCell): string {
  const chosen = cell.candidates.find((c) => c.id === cell.chosen);
  const plan = cell.error === null ? `${plural(cell.inputs, "input")} × ${plural(cell.trialsPer, "trial")}` : "—";
  return `<tr>
    <td class="cand">${escapeHtml(cell.label)}${cell.description ? `<span class="prompt">${escapeHtml(cell.description)}</span>` : ""}</td>
    <td>${pickCell(cell)}</td>
    <td class="num">${chosen ? `${shortUsd(chosen.costPerSuccess)}<span class="sub">${fmtDuration(chosen.p50)}</span>` : "—"}</td>
    <td class="num">${plan}</td>
    <td class="small">${escapeHtml(cell.runName)}<span class="sub">${escapeHtml(cell.startedAt)} ${report(cell)}</span></td>
  </tr>`;
}

const TRIAL_MARK = { success: ["pass", "✓"], failure: ["miss", "✗"], undetermined: ["warn", "?"] } as const;

function trialMarks(c: SummaryCandidate): string {
  if (c.trials.length === 0) return `<span class="note">not run</span>`;
  if (c.trials.length > MAX_TRIAL_MARKS) {
    const pct = c.checkExecuted > 0 ? Math.round(passRate(c) * 100) : 0;
    return `<span class="bar"><span style="width:${pct}%"></span></span>`;
  }
  return c.trials
    .map((t) => {
      const [tone, glyph] = TRIAL_MARK[t.outcome];
      const title = [t.input, `trial ${t.trial}`, ...(t.reason ? [t.reason] : [])].join(" · ");
      return `<span class="pill ${tone}" title="${escapeHtml(title)}">${glyph}</span>`;
    })
    .join(" ");
}

function candidateRows(cell: SummaryCell, cols: { scored: boolean; judged: boolean }): string {
  const span = Math.max(1, cell.candidates.length);
  const head = `<td class="cand task" rowspan="${span}">${escapeHtml(cell.label)}<span class="sub">${report(cell)}</span></td>`;
  if (cell.candidates.length === 0) {
    return `<tr class="first">${head}<td colspan="${5 + Number(cols.scored) + Number(cols.judged)}" class="note">${escapeHtml(cell.error ?? "no candidates")}</td></tr>`;
  }
  return cell.candidates
    .map((c, i) => {
      const mark = c.gated ? "" : !c.chosen ? "" : cell.separated ? ` <span class="pill pass">recommended</span>` : ` <span class="pill warn">${LEVEL_FIELD}</span>`;
      return `<tr class="${i === 0 ? "first" : ""}${c.chosen && cell.separated ? " chosen" : ""}${c.gated ? " gated" : ""}">
        ${i === 0 ? head : ""}
        <td class="cand">${escapeHtml(c.id)}${mark}</td>
        <td class="marks">${trialMarks(c)}</td>
        <td class="num">${c.checkExecuted > 0 ? `${c.checkPass}/${c.checkExecuted}` : "—"}</td>
        ${cols.scored ? `<td class="num">${c.checkScore === null ? "—" : `${Math.round(c.checkScore * 100)}%`}</td>` : ""}
        ${cols.judged ? `<td class="num">${c.winRate === null ? "—" : `${fmtPct(c.winRate)}<span class="sub">${c.record.wins}–${c.record.losses}–${c.record.ties}</span>`}</td>` : ""}
        <td class="num">${shortUsd(c.costPerSuccess)}</td>
        <td class="num">${fmtDuration(c.p50)}</td>
      </tr>`;
    })
    .join("");
}

const SUMMARY_STYLES = `
.sum td.task{vertical-align:top;border-right:1px solid var(--rule);background:var(--surface)}
.sum tr.first td{border-top:2px solid var(--rule)}.sum tbody tr:first-child td{border-top:none}
.sum td.marks{white-space:normal;min-width:120px}.sum td.marks .pill{padding:1px 6px;margin:1px 0}
.sum tr.gated td.cand{color:var(--ink-3)}.sum .pill{margin-left:4px}.sum td.marks .pill{margin-left:0}
.sum tr.chosen,.sum tr.chosen:hover{box-shadow:none}.sum tr.chosen td.cand:not(.task){box-shadow:inset 3px 0 0 var(--accent)}
.sum tr.gated td.task{color:var(--ink)}.sum tbody tr:hover td.task{background:var(--surface)}
b.pick{font-family:var(--mono);color:var(--accent)}
`;

export function renderSummary(title: string, cells: readonly SummaryCell[]): string {
  const read = cells.filter((c) => c.error === null);
  const all = read.flatMap((c) => c.candidates);
  const cols = { scored: all.some((c) => c.checkScore !== null), judged: all.some((c) => c.winRate !== null) };
  const picked = read.filter((c) => c.chosen !== null).length;
  const level = read.filter((c) => c.chosen !== null && !c.separated).map((c) => c.label);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${SUMMARY_MARK}
<title>${escapeHtml(title)}</title>
<style>${PAGE_STYLE}${SUMMARY_STYLES}</style></head>
<body><div class="page">
  <header class="run">
    <p class="eyebrow">Agentic Evaluator · summary · ${plural(cells.length, "task")}</p>
    <h1>${escapeHtml(title)}</h1>
    <dl class="kv">
      <div><dt>Tasks</dt><dd>${cells.length}${cells.length > read.length ? ` · ${cells.length - read.length} could not be read` : ""}</dd></div>
      <div><dt>With a recommendation</dt><dd>${picked} of ${read.length}</dd></div>
      <div><dt>Trials</dt><dd>${all.reduce((n, c) => n + c.trials.length, 0)}</dd></div>
      <div><dt>Candidates</dt><dd>${new Set(all.map((c) => c.id)).size}</dd></div>
    </dl>
  </header>
  <section class="card">
    <h2>Recommendation per task <span class="hint">each is the task's own, read from its run</span></h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Task</th><th>Recommended</th><th class="num">Cost per success</th><th class="num">Evidence</th><th>Run</th></tr></thead>
      <tbody>${cells.map(pickRow).join("")}</tbody>
    </table></div>
    ${level.length > 0 ? `<p class="note">On ${escapeHtml(level.join(", "))} the leading candidates are level on passes, check score and duels, so the pick there is the cheapest of them, not the better one.</p>` : ""}
  </section>
  <section class="card">
    <h2>Every trial <span class="hint">one mark per trial · hover a mark for the input and the reason</span></h2>
    <div class="table-wrap"><table class="sum">
      <thead><tr><th>Task</th><th>Candidate</th><th>Trials</th><th class="num">Passed</th>${cols.scored ? `<th class="num">Check score</th>` : ""}${cols.judged ? `<th class="num">Judge win rate</th>` : ""}<th class="num">Cost per success</th><th class="num">Median time</th></tr></thead>
      <tbody>${cells.map((c) => candidateRows(c, cols)).join("")}</tbody>
    </table></div>
    <p class="note">✓ the trial succeeded, ✗ it failed, ? its outcome is undetermined. A candidate with more than ${MAX_TRIAL_MARKS} trials shows a bar of its pass rate. A greyed candidate was removed by a gate.</p>
    <p class="note">There is no total across tasks: they differ in inputs, checks and candidates, so their numbers are not one quantity. Each task is decided on its own, and its report says how firm that is.</p>
  </section>
  <footer><span>agenteval summary</span><span>${cells.map((c) => escapeHtml(c.runName)).join(" · ")}</span></footer>
</div></body></html>
`;
}
