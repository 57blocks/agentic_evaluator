/**
 * One trial, for a person to read: how it was graded, what it was asked, what
 * it answered, and what the agent did on the way when a trace was kept.
 *
 * A number says a candidate failed; only this says whether the failure is the
 * candidate's, the check's or the task's. Everything comes from files the run
 * already keeps, and nothing is written.
 *
 * The trial is named by a request, so it is looked up among the run's own
 * rows and every path is built from the row found, never from the request.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { readWorkFile } from "../adapters/work-file.js";
import { inputOfRun, promptsOfRun, type RunPromptsAbout } from "../canon/about.js";
import { cutMiddle, type AgentSteps, type StepText } from "../canon/agent-steps.js";
import { TraceError, type AgentTrace, type ToolCallRecord, type TraceFormat } from "../canon/agent-trace.js";
import type { RunManifest } from "../canon/manifest.js";
import type { TrialRow } from "../canon/rows.js";
import { loadRawOutputs, sourcesOf, trialDirs } from "../report-evidence.js";
import { promptRequestOf } from "../report-model.js";
import { atifSteps } from "../traces/atif-steps.js";
import { claudeCodeSteps } from "../traces/claude-code-steps.js";
import { MAX_TRACE_BYTES, TRACE_FILES } from "../traces/index.js";
import { AGENT_LOG, safeName } from "./generate.js";

export interface TrialKey {
  candidate: string;
  input: string;
  trial: number;
}

/** What the page shows of a trial's row. */
export type TrialFacts = Pick<
  TrialRow,
  | "step" | "candidate" | "model_ref" | "input" | "trial" | "completion_state" | "completion_reason" | "truncated" | "task_outcome"
  | "outcome_reasons" | "checks" | "cost" | "tokens" | "ms" | "agent" | "error" | "reused_from"
>;

export type TrialWork =
  /** The raw trace was kept: what was said, run and returned. */
  | ({ kind: "steps" } & AgentSteps)
  /** Only the names of the calls were kept. */
  | { kind: "names"; calls: ToolCallRecord[]; why: string }
  | { kind: "none"; why: string };

/** What the candidate was given: a command its input, a model the prompt the input was filled into. */
export interface TrialQuestion extends StepText {
  /** The system message a model candidate was sent with it. */
  system: string | null;
  /**
   * Why this may not be what was sent. "input-changed": the task's input file
   * is no longer the one the run hashed. "template-unrecorded": the run froze
   * no template, so this is the task's as it is now. "no-template": only the
   * input is at hand.
   */
  doubt: "input-changed" | "template-unrecorded" | "no-template" | null;
}

export interface TrialView {
  row: TrialFacts;
  question: TrialQuestion | null;
  answer: StepText | null;
  work: TrialWork;
  /** What the command printed, when no trace says more. */
  log: StepText | null;
  /** Every trial on this input, this one included, in the run's order. */
  sameInput: Array<TrialKey & { outcome: string }>;
  /** Walking the trials that did not succeed; `position` is null when this one did. */
  notPassed: { total: number; position: number | null; previous: TrialKey | null; next: TrialKey | null };
}

/** Longer than a step's text: these are what a verdict rests on. */
const PAGE_CHARS = 30_000;

const keyOf = (t: TrialKey): TrialKey => ({ candidate: t.candidate, input: t.input, trial: t.trial });
const sameTrial = (a: TrialKey, b: TrialKey): boolean => a.candidate === b.candidate && a.input === b.input && a.trial === b.trial;

async function rowsOf(dir: string): Promise<TrialRow[]> {
  const text = await fs.readFile(path.join(dir, "scores.jsonl"), "utf-8").catch(() => "");
  return text.split("\n").filter((l) => l.trim() !== "").flatMap((line) => {
    try {
      return [JSON.parse(line) as TrialRow];
    } catch {
      return [];
    }
  });
}

/** The first of a trial's possible directories where `read` finds something. */
async function firstOf<T>(dirs: readonly string[], read: (dir: string) => Promise<T | null>): Promise<T | null> {
  for (const dir of dirs) {
    const hit = await read(dir);
    if (hit !== null) return hit;
  }
  return null;
}

const STEP_READERS: Record<TraceFormat, (text: string) => AgentSteps> = {
  atif: (text) => atifSteps(JSON.parse(text)),
  "claude-code": claudeCodeSteps,
};

/** The raw trace the agent left in one work dir, as steps, or why it cannot be shown. The dir was the agent's, so nothing in it is followed or trusted. */
async function stepsIn(workDir: string): Promise<{ steps: AgentSteps } | { why: string } | null> {
  for (const [format, name] of Object.entries(TRACE_FILES) as Array<[TraceFormat, string]>) {
    const read = await readWorkFile(workDir, name, MAX_TRACE_BYTES);
    if (read === null) continue;
    if ("refused" in read) return { why: `The trace was not read: ${read.refused}.` };
    try {
      return { steps: STEP_READERS[format](read.text) };
    } catch (err) {
      return { why: `The trace could not be read as ${format}: ${err instanceof TraceError ? err.message : "unexpected shape"}.` };
    }
  }
  return null;
}

async function namesIn(file: string): Promise<ToolCallRecord[] | null> {
  try {
    const trace = JSON.parse(await fs.readFile(file, "utf-8")) as AgentTrace;
    return Array.isArray(trace.tool_calls) ? trace.tool_calls : null;
  } catch {
    return null;
  }
}

/** Why there is nothing to show, for a trial that left neither a trace nor a list of calls. */
function noWork(row: TrialRow): string {
  if (row.agent_error) return `The trace was not read when the run was made: ${row.agent_error}.`;
  if (row.isolation === null || row.isolation === undefined) return "This candidate is one model call, not an agent: there are no steps between the input and the answer.";
  return "This command left no trace. Declare cli.trace on the candidate to record what it does.";
}

async function workOf(dirs: readonly string[], key: string, row: TrialRow): Promise<TrialWork> {
  const read = await firstOf(dirs, (d) => stepsIn(path.join(d, "checks", key)));
  if (read && "steps" in read) return { kind: "steps", ...read.steps };
  const calls = await firstOf(dirs, (d) => namesIn(path.join(d, "traces", `${key}.json`)));
  if (calls) return { kind: "names", calls, why: read?.why ?? "The original trace is not in this run's directory, so only the names of the calls are known." };
  return { kind: "none", why: read?.why ?? noWork(row) };
}

const manifestOf = (dir: string): Promise<RunManifest | null> =>
  fs.readFile(path.join(dir, "manifest.json"), "utf-8").then((t) => JSON.parse(t) as RunManifest).catch(() => null);

/** The trial's input: the copy kept with it, else the task's file as it is now. */
async function inputOf(dir: string, dirs: readonly string[], key: string, id: string, manifest: RunManifest | null): Promise<RunPromptsAbout["sampleInput"]> {
  const kept = await firstOf(dirs, async (d) => {
    const read = await readWorkFile(path.join(d, "checks", key), "input.txt");
    return read && "text" in read ? read.text : null;
  });
  if (kept !== null) return { id, text: kept, matchesRun: true };
  return manifest && inputOfRun(dir, manifest, id).catch(() => null);
}

async function questionOf(dir: string, dirs: readonly string[], key: string, row: TrialRow): Promise<TrialQuestion | null> {
  const manifest = await manifestOf(dir);
  const input = await inputOf(dir, dirs, key, row.input, manifest);
  if (!input) return null;
  const changed = input.matchesRun ? null : "input-changed";
  const def = manifest?.candidates?.[row.candidate];
  if (def?.cli || def?.adapter === "agent-cli") return { ...cutMiddle(input.text, PAGE_CHARS), system: null, doubt: changed };

  const prompts = def ? await promptsOfRun(dir, manifest!) : null;
  const file = def?.prompt_file ?? prompts?.stepFile;
  const template = (file && prompts?.files[file]) || null;
  const system = def?.system ?? null;
  const sent = prompts && promptRequestOf(template, system, { sampleInput: input, source: prompts.source });
  if (!sent) return { ...cutMiddle(input.text, PAGE_CHARS), system, doubt: "no-template" };
  return { ...cutMiddle(sent.messages.at(-1)!.content, PAGE_CHARS), system, doubt: changed ?? (sent.exact ? null : "template-unrecorded") };
}

function notPassedOf(rows: readonly TrialRow[], row: TrialRow): TrialView["notPassed"] {
  const here = rows.indexOf(row);
  const failed = rows.flatMap((r, i) => (r.task_outcome === "success" ? [] : [i]));
  const at = (i: number | undefined): TrialKey | null => (i === undefined ? null : keyOf(rows[i]!));
  const position = failed.indexOf(here);
  return {
    total: failed.length,
    position: position === -1 ? null : position + 1,
    previous: at(failed.filter((i) => i < here).at(-1)),
    next: at(failed.find((i) => i > here)),
  };
}

function factsOf(r: TrialRow): TrialFacts {
  return {
    step: r.step, candidate: r.candidate, model_ref: r.model_ref, input: r.input, trial: r.trial,
    completion_state: r.completion_state, completion_reason: r.completion_reason, truncated: r.truncated,
    task_outcome: r.task_outcome, outcome_reasons: r.outcome_reasons ?? [], checks: r.checks ?? {},
    cost: r.cost, tokens: r.tokens, ms: r.ms, agent: r.agent ?? null, error: r.error ?? null, reused_from: r.reused_from ?? null,
  };
}

/** One trial of the step run in `dir`; null when that run has no such trial. */
export async function loadTrialView(dir: string, wanted: TrialKey): Promise<TrialView | null> {
  const rows = await rowsOf(dir);
  const row = rows.find((r) => sameTrial(r, wanted));
  if (!row) return null;
  const from = (await sourcesOf(dir)).get(`${row.candidate} · ${row.input} · ${row.trial}`);
  const dirs = trialDirs(dir, from);
  const key = `${safeName(row.candidate)}__${row.input}__t${row.trial}`;
  const [work, question, [answer], log] = await Promise.all([
    workOf(dirs, key, row),
    questionOf(dir, dirs, key, row),
    loadRawOutputs(dir, [row]),
    firstOf(dirs, async (d) => {
      const read = await readWorkFile(path.join(d, "checks", key), AGENT_LOG);
      return read && "text" in read && read.text.trim() !== "" ? cutMiddle(read.text, PAGE_CHARS) : null;
    }),
  ]);
  const text = answer?.text ?? null;
  return {
    row: factsOf(row),
    question,
    answer: text === null ? null : { text, cut: answer!.totalChars - text.length },
    work,
    log: work.kind === "steps" ? null : log,
    sameInput: rows.filter((r) => r.input === row.input).map((r) => ({ ...keyOf(r), outcome: r.task_outcome })),
    notPassed: notPassedOf(rows, row),
  };
}
