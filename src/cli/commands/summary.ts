/**
 * `agenteval summary <task|run>... --out FILE` — several tasks' runs on one
 * page (report-summary.ts).
 *
 * Reads finished runs and writes one file. Never calls a model, and writes
 * nothing into any run: the page links to each run's own report.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { loadBundle } from "../../report-v2.js";
import { buildStepReport } from "../../report-model.js";
import { loadWorkflowRecord } from "../../report-workflow.js";
import { qualitySeparates } from "../../workflow-report-model.js";
import { renderSummary, summaryCellOf, SUMMARY_MARK, type SummaryCell } from "../../report-summary.js";
import { findWorkspace, listRunDirs, tasksDir, workspaceAt, type Workspace } from "../../core/workspace.js";
import { exists, isWorkflowRun } from "../../core/run-dirs.js";
import { displayPath } from "../../paths.js";
import { pickLabel, plural } from "../../report-format.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { rejectUnknown, stringFlag, UsageError, type ParsedArgs } from "../args.js";
import type { Io } from "../io.js";

export const SUMMARY_HELP = `agenteval summary <task|run>... --out FILE [options]

  One page for several tasks: each task's recommendation, and every
  candidate's trials on every task as one mark per trial, with a link to each
  run's own report. Never calls a model and writes nothing into a run.

  <task|run>          a task (its latest finished run is read), a run id, or a
                      path to either; a workflow run adds one row per step
  --out FILE          where to write the page (required)
  --title TEXT        the page's heading
  --workspace DIR     workspace to look task names and run ids up in`;

const isDir = (p: string): Promise<boolean> => fs.stat(p).then((s) => s.isDirectory(), () => false);
const isStepRun = async (dir: string): Promise<boolean> => (await exists(path.join(dir, "manifest.json"))) && (await exists(path.join(dir, "summary.json")));
const isFinishedRun = async (dir: string): Promise<boolean> => (await isWorkflowRun(dir)) || (await isStepRun(dir));

/** A run id ends in when it started; the name before it may differ ("-combined"), so order by the stamp. */
const stampOf = (name: string): string => name.match(/\d{4}-\d{2}-\d{2}T[\d-]+Z$/)?.[0] ?? name;

async function latestFinishedRun(taskDir: string): Promise<string | null> {
  const root = path.join(taskDir, "runs");
  const names = (await fs.readdir(root).catch(() => [] as string[])).sort((a, b) => stampOf(b).localeCompare(stampOf(a)));
  for (const n of names) if (await isFinishedRun(path.join(root, n))) return path.join(root, n);
  return null;
}

/** What a target names, as a finished run's directory. */
async function resolveTarget(ws: Workspace, target: string): Promise<string> {
  const places = [path.resolve(target), path.join(tasksDir(ws), target)];
  for (const p of places) {
    if (!(await isDir(p))) continue;
    if (await isFinishedRun(p)) return p;
    if (await isDir(path.join(p, "runs"))) {
      const run = await latestFinishedRun(p);
      if (run === null) throw new UsageError(`${displayPath(p)} has no finished run`);
      return run;
    }
    throw new UsageError(`${displayPath(p)} is neither a task nor a finished run`);
  }
  const byId = (await listRunDirs(ws)).find((e) => e.name === target)?.dir;
  if (byId === undefined) throw new UsageError(`no task or run "${target}" (looked in ${places.join(", ")} and the run ids of ${ws.root})`);
  if (!(await isFinishedRun(byId))) throw new UsageError(`run ${target} has not finished`);
  return byId;
}

/** The task a run belongs to: the directory above its `runs/`, else the run's own name. */
const taskOf = (runDir: string): string => (path.basename(path.dirname(runDir)) === "runs" ? path.basename(path.dirname(path.dirname(runDir))) : path.basename(runDir));

async function stepCell(dir: string, label: string, outDir: string, runName = path.basename(dir)): Promise<SummaryCell> {
  const hasPage = await exists(path.join(dir, "report.html"));
  const link = hasPage ? path.relative(outDir, path.join(dir, "report.html")).split(path.sep).map(encodeURIComponent).join("/") : null;
  try {
    const report = buildStepReport(await loadBundle(dir));
    return summaryCellOf(report, { label, link, runName, separated: qualitySeparates({ id: label, dir, report, error: null }) });
  } catch (e) {
    return {
      label, description: null, runName, startedAt: "", link, chosen: null, firmness: "needs-review", firmnessLabel: "", modeLabel: "",
      separated: true, inputs: 0, trialsPer: 0, candidates: [], error: e instanceof Error ? e.message : String(e),
    };
  }
}

async function cellsOf(runDir: string, outDir: string): Promise<SummaryCell[]> {
  const task = taskOf(runDir);
  if (!(await isWorkflowRun(runDir))) return [await stepCell(runDir, task, outDir)];
  const record = await loadWorkflowRecord(runDir);
  return Promise.all(record.steps.map((s) => stepCell(path.join(runDir, s.dir), `${task} / ${s.id}`, outDir, `${path.basename(runDir)}/${s.dir}`)));
}

/** Two rows with one label (a task and an earlier run of it) are told apart by when each ran. */
function distinct(cells: readonly SummaryCell[]): SummaryCell[] {
  const count = new Map<string, number>();
  for (const c of cells) count.set(c.label, (count.get(c.label) ?? 0) + 1);
  return cells.map((c) => ((count.get(c.label) ?? 0) > 1 && c.startedAt ? { ...c, label: `${c.label} · ${c.startedAt}` } : c));
}

export async function cmdSummary(args: ParsedArgs, io: Io): Promise<ExitCode> {
  rejectUnknown(args.flags, ["workspace", "out", "title"]);
  if (args.positional.length === 0) throw new UsageError("which tasks or runs? (try `agenteval ls`)");
  const outFlag = stringFlag(args.flags, "out");
  if (outFlag === undefined) throw new UsageError("where to write the page? give --out FILE");
  const out = path.resolve(outFlag);

  // A run's report.html, or any page this command did not write, is not ours to replace.
  const existing = await fs.readFile(out, "utf-8").catch(() => null);
  if (existing !== null && !existing.includes(SUMMARY_MARK)) throw new UsageError(`${displayPath(out)} exists and is not a summary page: choose another --out`);

  const wsDir = stringFlag(args.flags, "workspace");
  const ws = wsDir ? workspaceAt(wsDir) : await findWorkspace();

  const runDirs: string[] = [];
  for (const target of args.positional) {
    const dir = await resolveTarget(ws, target);
    if (runDirs.includes(dir)) throw new UsageError(`${target} names a run already listed (${displayPath(dir)})`);
    runDirs.push(dir);
  }

  const outDir = path.dirname(out);
  const cells = distinct((await Promise.all(runDirs.map((d) => cellsOf(d, outDir)))).flat());
  const title = stringFlag(args.flags, "title") ?? `Summary of ${plural(cells.length, "task")}`;

  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(out, renderSummary(title, cells), "utf-8");

  const width = Math.max(...cells.map((c) => c.label.length));
  for (const c of cells) {
    io.out(`  ${c.label.padEnd(width)}  ${c.error !== null ? `could not be read: ${c.error}` : pickLabel({ chosen: c.chosen, firmness: c.firmness })}\n`);
  }
  io.out(`✔ ${displayPath(out)} · ${plural(cells.length, "task")}\n`);
  return cells.some((c) => c.error !== null) ? EXIT.partial : EXIT.ok;
}
