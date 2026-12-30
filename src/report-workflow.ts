/**
 * Canonical workflow report — the page above the per-step reports, rendered
 * from `workflow.json` and the workflow `GAPS.md` in a multi-step run root.
 *
 *   pnpm run report -- runs/<runId>          → workflow page when workflow.json exists
 *
 * It is the only view of three things: the §8 validation verdict with the
 * metric it was decided on, the whole-workflow cost, and the comparisons this
 * run did not make. Steps that are merely independent (no `input_from`) render
 * the same page without a verdict rather than pretending a workflow was tested.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { CHAIN_BREAKS_NOTE, chainBreakLine, chainBreakRows, chainBreaks, type ChainBreakRow } from "./canon/chain-breaks.js";
import type { CostLedger } from "./canon/cost.js";
import type { E2eCase } from "./canon/e2e.js";
import { deliveryJudgeCost } from "./e2e-spend.js";
import { workflowGaps, workflowLedger, type WorkflowArm, type WorkflowRecord, type WorkflowStepRecord } from "./canon/workflow.js";
import { escapeHtml } from "./html.js";
import { PAGE_STYLE } from "./report-style.js";
import { workflowNoVerdictLine, workflowVerdictLine, workflowVerdictTone } from "./report-model.js";
import { e2eScoreLine, fmtDuration, fmtFigure, fmtPct, fmtSpend, newSpendNote, NO_PICK, plural, SCORECARD_PICK, stepsHeadline, STEPS_NOT_VALIDATED, TIED_LEADERS } from "./report-format.js";
import { qualitySeparates, type CandidateMeta, type WorkflowStep } from "./workflow-report-model.js";
import { FIRMNESS_LABEL, modeLabel } from "./report-copy.js";
import { aboutOfWorkflow, stepDescriptionsOf, type RunAbout } from "./canon/about.js";

const usd = (n: number): string => `$${n.toFixed(4)}`;
const num = (n: number | null, digits = 2): string => (n === null ? "—" : n.toFixed(digits));

function renderVerdict(record: WorkflowRecord): string {
  const v = record.e2e_validation ?? null;
  if (v === null) {
    const note = workflowNoVerdictLine(record.handoff);
    return `<div class="verdict">
    <span class="tag">no-validation</span>
    <div><p>${escapeHtml(note)}</p>
    <p class="sub">${STEPS_NOT_VALIDATED}</p></div>
  </div>`;
  }
  const reasons = (v.reasons ?? []).length > 0 ? v.reasons.map(escapeHtml).join("; ") : "—";
  return `<div class="verdict ${workflowVerdictTone(v)}">
    <span class="tag">${escapeHtml(v.verdict)}</span>
    <div><p>${escapeHtml(workflowVerdictLine(v))}</p>
    <p class="sub">${escapeHtml(v.firmness)} · operating mode ${escapeHtml(v.operating_mode ?? "—")} · rule ${escapeHtml(v.rule_version ?? "—")}<br>${reasons}</p></div>
  </div>`;
}

function renderChain(record: WorkflowRecord): string {
  const v = record.e2e_validation ?? null;
  const control = v?.control_assignment ?? null;
  const proposed = v?.assignment ?? null;
  if (control === null && proposed === null) return "";
  const ids = record.steps.map((s) => s.id);
  const rows = ids
    .map((id) => {
      const c = control?.[id] ?? "—";
      const p = proposed?.[id] ?? "—";
      const same = c === p;
      return `<tr><td class="cand">${escapeHtml(id)}</td><td>${escapeHtml(c)}</td><td${same ? "" : ' class="cand"'}>${escapeHtml(p)}${same ? "" : " ←"}</td></tr>`;
    })
    .join("");
  return `<section class="card">
    <h2>Arm assignments <span class="hint">the same (input, trial) pairs</span></h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Step</th><th>Control arm</th><th>Proposed arm</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="note">The control arm runs the control candidate on every step; the proposed arm runs each step's recommended candidate. Arrows mark the steps where the two differ.</p>
  </section>`;
}

function armRow(arm: WorkflowArm | null, label: string): string {
  if (arm === null) return `<tr><td>${escapeHtml(label)}</td><td colspan="5" class="note">not run</td></tr>`;
  return `<tr><td class="cand">${escapeHtml(label)}</td><td class="num">${arm.cases ?? "—"}</td><td class="num">${arm.success}</td><td class="num">${arm.failure}</td><td class="num">${arm.undetermined}</td><td class="num">${fmtSpend(arm.cost_usd, !arm.cost_unobserved)}</td></tr>`;
}

function renderArms(record: WorkflowRecord): string {
  if (!record.e2e_control && !record.e2e_proposed) return "";
  const deltas = record.e2e_validation?.deltas ?? null;
  const delta = deltas
    ? `<p class="note">Decision metric <code>${escapeHtml(deltas.metric)}</code>: proposed ${fmtFigure(deltas.proposed, deltas.floors?.proposed)} vs control ${fmtFigure(deltas.control, deltas.floors?.control)}, improvement ${num(deltas.improvement, 4)}, minimum meaningful difference ${deltas.mmd === null ? "not declared" : deltas.mmd}. Paired: ${deltas.paired ? `${deltas.paired.compared} cases (both arms succeeded ${deltas.paired.both_success}, only proposed ${deltas.paired.proposed_only}, only control ${deltas.paired.control_only}, neither ${deltas.paired.neither})` : "none"}. ${escapeHtml(e2eScoreLine(deltas.scores))}</p>`
    : `<p class="note">No metric comparison: the verdict does not depend on a difference.</p>`;
  return `<section class="card">
    <h2>End-to-end arms</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Arm</th><th class="num">Workflows</th><th class="num">Success</th><th class="num">Failure</th><th class="num">Undetermined</th><th class="num">Cost</th></tr></thead>
      <tbody>${armRow(record.e2e_control ?? null, "control")}${armRow(record.e2e_proposed ?? null, "proposed")}</tbody>
    </table></div>
    ${delta}
    ${renderFinalChecks(record)}
  </section>`;
}

function breakRow(label: string, b: ChainBreakRow): string {
  const example = b.example === null ? "—" : `${escapeHtml(b.example.input)} · t${b.example.trial}${b.example.evidence ? `<span class="sub">${escapeHtml(b.example.evidence)}</span>` : ""}`;
  return `<tr><td class="cand">${label}</td><td>${escapeHtml(b.step)}<span class="sub">${escapeHtml(b.candidate)}</span></td><td>${escapeHtml(b.outcome)}</td><td>${escapeHtml(b.what)}</td><td class="num">${b.cases}</td><td class="num">${b.inputs ?? "—"}</td><td>${example}</td></tr>`;
}

/** Which step the chains stopped at and what was wrong there; nothing for an arm whose cases are gone. */
function renderBreaks(record: WorkflowRecord): string {
  const arms = ([["control", record.e2e_control], ["proposed", record.e2e_proposed]] as const).flatMap(([label, arm]) =>
    arm?.breaks ? [{ ...arm, label, breaks: arm.breaks }] : [],
  );
  if (arms.length === 0) return "";
  const lines = arms.map((a) => `<li><b>${a.label}</b>: ${escapeHtml(chainBreakLine(a))}</li>`).join("");
  const rows = arms.flatMap((a) => chainBreakRows(a.breaks).map((b) => breakRow(a.label, b)));
  const table = rows.length === 0 ? "" : `<div class="table-wrap"><table>
      <thead><tr><th>Arm</th><th>Stopped at</th><th>Outcome</th><th>What was wrong</th><th class="num">Cases</th><th class="num">Inputs</th><th>Example</th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table></div>
    <p class="note">${CHAIN_BREAKS_NOTE}</p>`;
  return `<section class="card">
    <h2>Where the chains stopped <span class="hint">by step and reason</span></h2>
    <ul>${lines}</ul>
    ${table}
  </section>`;
}

/** What graded each chain's end product, case by case; nothing for a record that kept none. */
function renderFinalChecks(record: WorkflowRecord): string {
  const rows = ([["control", record.e2e_control], ["proposed", record.e2e_proposed]] as const).flatMap(([label, arm]) =>
    (arm?.final_checks ?? []).map(
      (k) =>
        `<tr><td class="cand">${label}</td><td>${escapeHtml(k.input)} · t${k.trial}</td><td>${escapeHtml(k.evaluator)} <span class="hint">${escapeHtml(k.step)}</span></td><td>${escapeHtml(k.state)}</td><td class="num">${k.score === undefined ? "—" : `${Math.round(k.score * 100)}%`}</td><td>${escapeHtml(k.evidence ?? k.reason ?? "—")}</td></tr>`,
    ),
  );
  if (rows.length === 0) return "";
  return `<div class="table-wrap"><table>
      <thead><tr><th>Arm</th><th>Case</th><th>Graded by</th><th>Result</th><th class="num">Score</th><th>Evidence</th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table></div>
    <p class="note">The last graded step of each case: the chain's end product, or the step a case stopped at.</p>`;
}

const FIRMNESS_PILL: Record<string, string> = { firm: "pass", directional: "warn", "needs-review": "miss", scorecard: "warn" };

/** What a step with no pick shows instead of a candidate. */
const noPick = (s: WorkflowStepRecord): string => (s.firmness === "scorecard" ? SCORECARD_PICK : NO_PICK);

/** What a pick is called where nothing but cost told the leading candidates apart. */
const LEVEL_FIELD = TIED_LEADERS;

function stepCard(s: WorkflowStepRecord, index: number, level = false): string {
  const gated = (s.gated ?? []).length > 0 ? s.gated.map((g) => `${g.candidate} (${g.reason})`).join("; ") : "none";
  const link = `<a href="${encodeURIComponent(s.dir)}/report.html">${escapeHtml(s.dir)}/report.html</a>`;
  const cost = s.ledger_total == null ? "—" : usd(s.ledger_total);
  return `<div class="step-card${s.chosen || s.firmness === "scorecard" ? "" : " open"}">
    <span class="idx">${index + 1} · ${escapeHtml(s.id)}</span>
    <span class="pick">${s.chosen ? escapeHtml(s.chosen) : noPick(s)}</span>
    <span class="pill ${FIRMNESS_PILL[s.firmness] ?? "warn"}">${escapeHtml(FIRMNESS_LABEL[s.firmness as keyof typeof FIRMNESS_LABEL] ?? s.firmness)}</span>
    ${level && s.chosen ? `<span class="small">${LEVEL_FIELD}: nothing measured tells them apart here</span>` : ""}
    <span class="small">${escapeHtml(modeLabel(s.operating_mode))} · gated out: ${escapeHtml(gated)}</span>
    <span class="small">${plural(s.trials, "trial")} · ${cost} · ${link}</span>
  </div>`;
}

function renderSteps(record: WorkflowRecord, level: readonly string[] = []): string {
  const arrow = record.handoff ? '<span class="arrow" aria-hidden="true">→</span>' : "";
  const cards = record.steps.map((s, i) => stepCard(s, i, level.includes(s.id))).join(arrow);
  return `<section class="card">
    <h2>${escapeHtml(stepsHeadline(record.steps))} <span class="hint">evaluated independently, not validated as a workflow</span></h2>
    <div class="steps">${cards}</div>
  </section>`;
}

/** Two significant digits under a cent, so a cheap model reads $0.0012, not $0.00. */
const shortUsd = (v: number): string => (v === 0 ? "$0" : v < 0.01 ? `$${v.toPrecision(2)}` : `$${v.toFixed(2)}`);

function matrixCell(step: WorkflowStep, candidate: string, separated: boolean, stepMaxCost: number): string {
  const row = step.report?.candidates.find((c) => c.id === candidate);
  if (!row) return `<td class="note">—</td>`;
  const tries = row.outcomes.success + row.outcomes.failure + row.outcomes.undetermined;
  const duels = row.record.wins + row.record.losses + row.record.ties;
  const passed = `${row.outcomes.success}/${tries} passed`;
  const big = duels > 0 ? `${fmtPct(row.winRate)} <span class="sub">${row.record.wins}–${row.record.losses}–${row.record.ties} duels</span>` : passed;
  const under = [duels > 0 ? passed : null, row.checkScore === null ? null : `check score ${Math.round(row.checkScore * 100)}%`].filter((p) => p !== null).join(" · ");
  const cost = row.costPerSuccess != null ? shortUsd(row.costPerSuccess) : row.costObserved ? "no success" : "cost unobserved";
  const bar = row.costPerSuccess != null && stepMaxCost > 0 ? `<span class="bar"><span style="width:${Math.max(2, Math.round((row.costPerSuccess / stepMaxCost) * 100))}%"></span></span>` : "";
  const mark = row.gated
    ? `<span class="pill miss">gated out</span>`
    : !row.chosen
      ? ""
      : separated
        ? `<span class="pill pass">recommended</span>`
        : `<span class="pill warn">${LEVEL_FIELD}</span>`;
  return `<td class="${row.chosen && separated ? "pick" : ""}${row.gated ? " gated" : ""}">
      <span class="big">${big}</span>
      ${under === "" ? "" : `<span class="sub">${under}</span>`}
      <span class="sub nowrap">${bar}${escapeHtml(cost)} · ${fmtDuration(row.p50)}</span>
      ${mark}
    </td>`;
}

/**
 * Candidates × steps, from each step's own report. A total across steps is
 * not shown on purpose: a check score, a duel record and a count of passed
 * trials are not one quantity, and steps are picked one at a time.
 */
export function renderMatrix(steps: readonly WorkflowStep[], candidates: readonly CandidateMeta[]): string {
  if (steps.every((s) => !s.report) || candidates.length === 0) return "";
  const separated = steps.map(qualitySeparates);
  const maxCost = steps.map((s) => Math.max(0, ...(s.report?.candidates ?? []).map((c) => c.costPerSuccess ?? 0)));
  const head = steps.map((s, i) => `<th>${i + 1} · ${escapeHtml(s.id)}${separated[i] ? "" : `<span class="sub">leaders not separated</span>`}</th>`).join("");
  const rows = candidates
    .map((c) => `<tr><td class="cand">${escapeHtml(c.id)}<span class="model">${escapeHtml(c.model)}</span></td>${steps.map((s, i) => matrixCell(s, c.id, separated[i]!, maxCost[i]!)).join("")}</tr>`)
    .join("");
  const level = steps.filter((_, i) => !separated[i]).map((s) => s.id);
  return `<section class="card">
    <h2>Every candidate on every step <span class="hint">${candidates.length} candidates × ${steps.length} steps</span></h2>
    <div class="table-wrap"><table class="mx">
      <thead><tr><th>Candidate</th>${head}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="note">On a step a judge compared, the large number is the pairwise win rate (a tie counts as half) with wins–losses–ties; on a step with no judge it is the trials that passed. Below it: the required check's score where it reports one, then the generation cost per success (the bar is relative to the dearest candidate on that step) and the median trial time.</p>
    <p class="note">There is no total across steps: the numbers are not one quantity, and each step is picked on its own.${level.length > 0 ? ` On ${escapeHtml(level.join(", "))} the leading candidates are level on passes, check score and duels, so the pick there is the cheapest of them, not the better one.` : ""}</p>
  </section>`;
}

function stepRow(s: WorkflowStepRecord): string {
  const gated = (s.gated ?? []).length > 0 ? s.gated.map((g) => `${g.candidate} (${g.reason})`).join("; ") : "none";
  const link = `<a href="${encodeURIComponent(s.dir)}/report.html">${escapeHtml(s.dir)}/report.html</a>`;
  const firmness = FIRMNESS_LABEL[s.firmness as keyof typeof FIRMNESS_LABEL] ?? s.firmness;
  return `<tr class="${s.chosen ? "chosen" : ""}">
    <td class="cand">${escapeHtml(s.id)}<span class="model">${escapeHtml(modeLabel(s.operating_mode))}</span></td>
    <td>${s.chosen ? escapeHtml(s.chosen) : `<span class="pill ${s.firmness === "scorecard" ? "warn" : "miss"}">${noPick(s)}</span>`}<span class="sub">${escapeHtml(firmness)}</span></td>
    <td class="small">${escapeHtml(gated)}</td>
    <td class="num">${s.trials}</td>
    <td class="num">${s.ledger_total == null ? "—" : usd(s.ledger_total)}</td>
    <td class="small">${link}</td>
  </tr>`;
}

function renderStepTable(record: WorkflowRecord): string {
  return `<section class="card">
    <h2>Recommendation per step <span class="hint">who each gate removed, trials, cost and the step report</span></h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Step</th><th>Recommended</th><th>Gated out</th><th class="num">Trials</th><th class="num">Cost</th><th>Report</th></tr></thead>
      <tbody>${record.steps.map(stepRow).join("")}</tbody>
    </table></div>
  </section>`;
}

function renderLedger(record: WorkflowRecord, reusedUsd: number): string {
  const l = record.ledger;
  const row = (label: string, v: number, cls = ""): string =>
    `<tr class="${cls}"><td>${escapeHtml(label)}</td><td class="num">${usd(v)}</td></tr>`;
  return `<section class="card">
    <h2>Whole-workflow cost <span class="hint">source: ${escapeHtml(l.source)}</span></h2>
    <div class="table-wrap"><table class="ledger">
      <tbody>
        ${row("Generation", l.generation)}${row("Judging", l.judging)}${row("Scoring", l.scoring)}${row("Checks", l.checks)}${row("Retries", l.retries)}
        ${row("All steps", l.steps_total)}${row("End-to-end arms", l.e2e_total)}${l.e2e_judging ? row("Judge on the arms' deliveries", l.e2e_judging) : ""}${row("Total system cost", l.total, "total")}
      </tbody>
    </table></div>
    <p class="note">The end-to-end arms are listed separately: they are extra generations, not a double count of the step evidence.${reusedUsd > 0 ? ` Of the total, ${newSpendNote(l.total, reusedUsd)}.` : ""}</p>
  </section>`;
}

function renderGaps(gaps: string): string {
  const blocks = gaps
    .split("\n")
    .filter((l) => l.startsWith("- ") || l.startsWith("## "))
    .map((l) =>
      l.startsWith("## ")
        ? `<li class="sub"><b>${escapeHtml(l.slice(3))}</b></li>`
        : `<li>${escapeHtml(l.slice(2)).replace(/`([^`]+)`/g, "<code>$1</code>")}</li>`,
    )
    .join("");
  return `<section class="card">
    <h2>Not observed and not compared <span class="hint">GAPS.md</span></h2>
    <ul class="gaps">${blocks}</ul>
  </section>`;
}

/** What the workflow evaluates, before any result. Empty when its spec has no description. */
function renderAbout(about: RunAbout | null, steps: Array<{ id: string; description: string }> = []): string {
  if (!about?.description && steps.length === 0) return "";
  const list = steps.length > 0 ? `<ul>${steps.map((s) => `<li><b>${escapeHtml(s.id)}</b>: ${escapeHtml(s.description)}</li>`).join("")}</ul>` : "";
  const stale = about?.source === "current-spec" ? `<p class="note">This run predates the description; it is read from the task's spec as it is now.</p>` : "";
  return `<section class="card">
    <h2>What this evaluates</h2>
    ${about?.description ? `<p>${escapeHtml(about.description)}</p>` : ""}
    ${list}
    ${stale}
  </section>`;
}

export function renderWorkflowReport(
  record: WorkflowRecord,
  gaps: string,
  about: RunAbout | null = null,
  stepAbouts: Array<{ id: string; description: string }> = [],
  matrix: { steps: readonly WorkflowStep[]; candidates: readonly CandidateMeta[]; reusedUsd?: number } | null = null,
): string {
  const steps = record.steps.length;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(record.run_name)} workflow report</title>
<style>${PAGE_STYLE}</style></head>
<body><div class="page">
  <header class="run">
    <p class="eyebrow">Agentic Evaluator · workflow report · protocol ${escapeHtml(record.protocol_version)}</p>
    <h1>Workflow · <span class="id">${escapeHtml(record.run_name)}</span></h1>
    <dl class="kv">
      <div><dt>Run</dt><dd>${escapeHtml(record.run_id)}</dd></div>
      <div><dt>Steps</dt><dd>${steps}${record.handoff ? " · chained handoff" : " · independent"}</dd></div>
      <div><dt>Total system cost</dt><dd>${usd(record.ledger.total)}${matrix?.reusedUsd ? ` (${newSpendNote(record.ledger.total, matrix.reusedUsd)})` : ""}</dd></div>
      <div><dt>End-to-end</dt><dd>${record.e2e_validation ? escapeHtml(`${record.e2e_validation.verdict} · ${record.e2e_validation.firmness}`) : "not run"}</dd></div>
    </dl>
  </header>
  ${renderAbout(about, stepAbouts)}
  ${renderVerdict(record)}
  ${renderSteps(record, (matrix?.steps ?? []).filter((s) => s.report && !qualitySeparates(s)).map((s) => s.id))}
  ${matrix ? renderMatrix(matrix.steps, matrix.candidates) : ""}
  ${renderChain(record)}
  ${renderBreaks(record)}
  ${renderArms(record)}
  ${renderStepTable(record)}
  ${renderLedger(record, matrix?.reusedUsd ?? 0)}
  ${renderGaps(gaps)}
  <footer><span>${escapeHtml(record.run_id)}/</span><span>workflow.json · e2e-validation.json</span><span>each step's evidence is in its own directory</span></footer>
</div></body></html>
`;
}

/** True when this run directory is a multi-step root rather than one step. */
export async function isWorkflowRun(dir: string): Promise<boolean> {
  return fs
    .access(path.join(dir, "workflow.json"))
    .then(() => true)
    .catch(() => false);
}

/**
 * An arm recorded before `breaks` existed, with them derived from the arm's own
 * file. Left as it is when that file is gone or unreadable: "not known" must
 * not read as "nothing stopped".
 */
async function withBreaks(root: string, arm: WorkflowArm | null): Promise<WorkflowArm | null> {
  if (!arm || arm.breaks) return arm;
  const id = `e2e-${arm.kind}`;
  try {
    const kept = JSON.parse(await fs.readFile(path.join(root, id, `${id}.json`), "utf-8")) as { chain: string[]; cases: E2eCase[] };
    return { ...arm, breaks: chainBreaks(kept.chain, kept.cases) };
  } catch {
    return arm;
  }
}

/** A ledger from before the judge on the deliveries was counted in it, with that cost added. */
async function withDeliveryJudging(root: string, record: WorkflowRecord): Promise<Partial<WorkflowRecord>> {
  const l = record.ledger;
  if (!l || l.e2e_judging !== undefined || !record.e2e_control) return {};
  const judging = await deliveryJudgeCost(root);
  return { ledger: { ...l, e2e_judging: judging, total: l.total + judging } };
}

/**
 * Read `workflow.json`, filling in what a run written before the workflow
 * ledger existed does not carry. Missing cost is read back from each step's
 * `ledger.json` — never invented — and a step whose file is gone is left out
 * of the total rather than counted as zero.
 */
export async function loadWorkflowRecord(root: string): Promise<WorkflowRecord> {
  const written = JSON.parse(await fs.readFile(path.join(root, "workflow.json"), "utf-8")) as WorkflowRecord;
  const [control, proposed] = await Promise.all([withBreaks(root, written.e2e_control ?? null), withBreaks(root, written.e2e_proposed ?? null)]);
  const raw: WorkflowRecord = { ...written, ...(await withDeliveryJudging(root, written)), e2e_control: control, e2e_proposed: proposed };
  if (raw.ledger && raw.steps.every((s) => s.ledger)) return raw;

  const steps: WorkflowStepRecord[] = [];
  for (const s of raw.steps) {
    const ledger =
      s.ledger ??
      (JSON.parse(
        await fs.readFile(path.join(root, s.dir, "ledger.json"), "utf-8").catch(() => "null"),
      ) as CostLedger | null);
    steps.push({ ...s, ...(ledger ? { ledger, ledger_total: ledger.total } : {}) });
  }
  const arms = [raw.e2e_control, raw.e2e_proposed].filter((a): a is WorkflowArm => a != null);
  const priced = steps.filter((s) => s.ledger);
  return { ...raw, steps, ledger: raw.ledger ?? workflowLedger(priced, arms, raw.e2e_control ? await deliveryJudgeCost(root) : 0) };
}

/** Root GAPS.md, or — for a run written before it existed — rebuilt from the steps'. */
export async function workflowGapsFor(root: string, record: WorkflowRecord): Promise<string> {
  const written = await fs.readFile(path.join(root, "GAPS.md"), "utf-8").catch(() => "");
  if (written !== "") return written;
  const steps = await Promise.all(
    record.steps.map(async (s) => ({
      id: s.id,
      gaps: await fs.readFile(path.join(root, s.dir, "GAPS.md"), "utf-8").catch(() => ""),
    })),
  );
  return workflowGaps(steps, record.e2e_validation ?? null);
}

export async function writeWorkflowReport(root: string): Promise<string> {
  const record = await loadWorkflowRecord(root);
  const gaps = await workflowGapsFor(root, record);
  const out = path.join(root, "report.html");
  const ids = record.steps.map((s) => s.id);
  const about = await aboutOfWorkflow(root, ids);
  // Each step's own report model, read side by side; a step that cannot be read shows a dash.
  const { buildWorkflowDigest } = await import("./workflow-report-model.js");
  const matrix = await buildWorkflowDigest(root, record).catch(() => null);
  await fs.writeFile(out, renderWorkflowReport(record, gaps, about, await stepDescriptionsOf(root, ids), matrix), "utf-8");
  return out;
}
