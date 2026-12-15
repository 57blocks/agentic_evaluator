/**
 * The step page's ranking: every candidate on one row, best first, with a
 * bar for each thing that can tell candidates apart on quality.
 *
 * The cost-and-success chart plots the required check's pass rate, and on a
 * step where every candidate passes it is a row of points on one line: what
 * separated them (the check's score, the judge) was only in small print.
 *
 * The order here is quality's alone: the required check, then its score,
 * then the judge, and cost only between candidates level on all three. It
 * is not the recommendation, which also applies gates and the operating
 * mode; the recommended candidate is marked on whichever row it is.
 */

import { escapeHtml } from "./html.js";
import { fmtDuration, fmtPct, TIED_LEADERS } from "./report-format.js";

export interface RankRow {
  id: string;
  checkPass: number;
  checkExecuted: number;
  /** Mean score the required check reported (0–1); null when it reports none. */
  checkScore: number | null;
  /** Pairwise win rate in percent, a tie counted as half; null when no judge compared it. */
  winRate: number | null;
  record: { wins: number; losses: number; ties: number };
  costPerSuccess: number | null;
  p50: number | null;
  chosen: boolean;
  gated: boolean;
}

const passRate = (r: RankRow): number => (r.checkExecuted > 0 ? r.checkPass / r.checkExecuted : -1);
/** What quality the evidence shows for a candidate, as one comparable key. */
const qualityKey = (r: RankRow): string => [passRate(r), r.checkScore, r.record.wins, r.record.losses, r.record.ties].join("|");
/** Higher first; a missing value after every present one. */
const desc = (a: number | null, b: number | null): number => (b ?? -Infinity) - (a ?? -Infinity);

export function rankOnQuality(rows: readonly RankRow[]): RankRow[] {
  return [...rows].sort(
    (a, b) =>
      Number(a.gated) - Number(b.gated) ||
      desc(passRate(a), passRate(b)) ||
      desc(a.checkScore, b.checkScore) ||
      desc(a.winRate, b.winRate) ||
      (a.costPerSuccess ?? Infinity) - (b.costPerSuccess ?? Infinity),
  );
}

/** Two significant digits under a cent, so a cheap model reads $0.0012, not $0.00. */
const shortUsd = (v: number): string => (v === 0 ? "$0" : v < 0.01 ? `$${v.toPrecision(2)}` : `$${v.toFixed(2)}`);

const bar = (pct: number | null, label: string, sub = ""): string =>
  pct === null
    ? `<td class="note">—</td>`
    : `<td><span class="bar"><span style="width:${Math.max(0, Math.min(100, Math.round(pct)))}%"></span></span><span class="val">${label}</span>${sub ? ` <span class="hint">${sub}</span>` : ""}</td>`;

/** `pickedOnCost`: the selector found the leaders level and picked on cost (canon/select.ts). */
export function renderRanking(input: readonly RankRow[], pickedOnCost = false): string {
  if (input.length < 2) return "";
  const rows = rankOnQuality(input);
  const scored = rows.some((r) => r.checkScore !== null);
  const judged = rows.some((r) => r.winRate !== null);
  const eligible = rows.filter((r) => !r.gated);
  const level = eligible.length > 1 && new Set(eligible.map(qualityKey)).size === 1;
  const maxCost = Math.max(0, ...rows.map((r) => r.costPerSuccess ?? 0));

  const body = rows
    .map((r, i) => {
      const mark = r.gated
        ? `<span class="pill miss">gated out</span>`
        : !r.chosen
          ? ""
          : level || pickedOnCost
            ? `<span class="pill warn">${TIED_LEADERS}</span>`
            : `<span class="pill pass">recommended</span>`;
      const cost = r.costPerSuccess === null ? null : maxCost > 0 ? (r.costPerSuccess / maxCost) * 100 : 0;
      return `<tr class="${r.chosen && !level && !pickedOnCost ? "chosen" : ""}${r.gated ? " gated" : ""}">
        <td class="num">${r.gated ? "—" : level ? "=" : i + 1}</td>
        <td class="cand">${escapeHtml(r.id)} ${mark}</td>
        ${bar(r.checkExecuted > 0 ? passRate(r) * 100 : null, `${r.checkPass}/${r.checkExecuted}`)}
        ${scored ? bar(r.checkScore === null ? null : r.checkScore * 100, r.checkScore === null ? "" : `${Math.round(r.checkScore * 100)}%`) : ""}
        ${judged ? bar(r.winRate, fmtPct(r.winRate), `${r.record.wins}–${r.record.losses}–${r.record.ties}`) : ""}
        ${bar(cost, r.costPerSuccess === null ? "" : shortUsd(r.costPerSuccess)).replace('class="bar"', 'class="bar cost"')}
        <td class="num">${fmtDuration(r.p50)}</td>
      </tr>`;
    })
    .join("");

  return `<section class="card">
    <h2>Candidates ranked on quality <span class="hint">best first · the required check, then its score, then the judge</span></h2>
    <div class="table-wrap"><table class="rank">
      <thead><tr><th class="num">#</th><th>Candidate</th><th>Required check passed</th>${scored ? "<th>Check score</th>" : ""}${judged ? "<th>Judge win rate <span class=\"hint\">W–L–T</span></th>" : ""}<th>Cost per success</th><th class="num">Median time</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <p class="note">${level
      ? "The candidates are level on quality: the same required-check passes, check score and judge record. Their order is cost alone, and the pick is the cheapest, not the better one."
      : `Quality bars are longer for better; the cost bar is longer for dearer, relative to the dearest candidate. Cost orders only candidates level on every quality measure.${pickedOnCost ? " Here nothing measured told the leading candidates apart, so the pick is the cheapest of them, not the better one." : ""}`} The recommendation also applies the eligibility gates and the operating mode (see Selection), so it is marked on its row rather than assumed to be the first.</p>
  </section>`;
}

export const RANKING_STYLES = `
.rank td{vertical-align:middle;white-space:nowrap}.rank .val{font-family:var(--mono);font-size:12.5px;font-weight:600}
.rank td,.rank th{padding:9px 9px}.rank .bar{width:78px}.rank .bar.cost span{background:var(--ink-3)}.rank tr.gated td{opacity:.6}.rank .pill{margin-left:6px}
`;
