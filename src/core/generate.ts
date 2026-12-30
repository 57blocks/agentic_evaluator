/**
 * Generation: every candidate × input × trial, run through its adapter.
 *
 * The half of a run that spends money. Nothing here decides anything — it
 * produces records, emits an event per attempt, and hands both back. Failures
 * are recorded with whatever the provider billed, never thrown, so a partial
 * run is still evidence about the candidates that did answer.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LlmError, type LlmTrace } from "../llm.js";
import { AdapterError, adapterFor, modelRefOf, trialAdapterFields } from "../adapters/resolve.js";
import { adapterIdOf, samplingOf } from "../adapters/types.js";
import { endpointOf } from "../providers/index.js";
import { activityOf, TRACE_FORMATS, type AgentActivity, type AgentTrace } from "../canon/agent-trace.js";
import type { ArtifactFile } from "../adapters/types.js";
import { fixturePath, inputIdentity, untouchedFiles } from "./fixture.js";
import { applyTraceRules } from "./trace-check.js";
import { killProcessesUnder } from "../proc.js";
import { finishForCompletion } from "./exit-policy.js";
import { priceFromSpec } from "../pricing.js";
import { checkReads, deliverableText, noUnitsReasonFor, parsedUnitsFor } from "../adapters/deliverable.js";
import { displayPath, taskInputPath, resolveTaskAsset } from "../paths.js";
import { reusableRunDirs, type Workspace } from "./workspace.js";
import type { RunEventSink } from "./events.js";
import type { EarlyStop } from "./early-stop.js";
import { CODEGEN_PRODUCER_VERSION } from "../producers/code-gen.js";
import { sha256, trialHash } from "../canon/hash.js";
import { classifyCompletion, type CompletionVerdict } from "../canon/states.js";
import { readTraceFile } from "../traces/index.js";
import { BudgetGuard } from "../canon/budget.js";
import { haltSkipReason, isHaltedTimeout, type HaltState, type HaltTrial, type ProviderErrorHalt } from "../canon/halt.js";
import type { CandidateDef, CostSource, EvaluationState,
  Isolation,
} from "../canon/types.js";
import type { TrialRow } from "../canon/rows.js";
import type { CheckPart } from "../canon/parts.js";
import type { ProducerKind, RunRecord, Suite } from "../types.js";

/** A task's input text. Every task owns its inputs; there is no shared pool. */
export async function readInput(inputSlug: string, taskRoot: string): Promise<string> {
  return fs.readFile(taskInputPath(taskRoot, inputSlug), "utf-8");
}

/** Candidate ids may be OpenRouter model ids (legacy) with `/` and `:` — make fs-safe. */
export function safeName(candidate: string): string {
  return candidate.replace(/[/:]/g, "_");
}

/**
 * Map `fn` over `items` with at most `limit` calls in flight at once. Sliding
 * window; results return in INPUT order regardless of completion order.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index], index);
    }
  };
  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

/** Candidate definition for an id; a Suite built without definitions defaults to id = model. */
export function defOf(suite: Suite, candidateId: string): CandidateDef {
  return (
    suite.candidateDefs?.[candidateId] ?? {
      id: candidateId,
      model: candidateId,
      provider_route: "openrouter",
      adapter: "model-api",
    }
  );
}

/** "Claude Platform on AWS" → "claude-platform-on-aws": identifiers stay portable. */
function slugify(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * "openrouter/anthropic" for a model call; "cli/anthropic-subscription" for a
 * command whose trace named who served it. A command candidate declares no
 * route, and defaulting it to openrouter labelled every agent run as if it
 * had gone through OpenRouter.
 */
export function deploymentRef(def: CandidateDef, provider: string | undefined): string | undefined {
  const route = def.provider_route ?? (def.adapter === "agent-cli" || def.cli ? "cli" : "openrouter");
  return provider ? `${route}/${slugify(provider)}` : route;
}

/** Output of a single generation (before it becomes a RunRecord). */
export interface GenOutput {
  text: string;
  /** agent-cli: what the command printed (see CandidateResult.log). */
  log?: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
  costUsd: number;
  retryCostUsd?: number;
  transportRetries?: number;
  costSource: CostSource;
  ms: number;
  provider?: string;
  /** agent-cli: whether the command ran in a container or on this host. */
  isolation?: Isolation;
  finishReason?: string;
  refusal?: string;
  /** codegen: number of files parsed from the output. */
  parsedUnits?: number;
  /** What zero units means for this producer (deliverable.ts). */
  noUnitsReason?: string;
  /** agent-cli with `cli.trace`: the trace read from the work dir, and why it could not be. */
  trace?: AgentTrace;
  traceError?: string;
  artifacts: ArtifactFile[];
  checkPassed?: boolean;
  checkOutput?: string;
  checkReason?: string;
  checkScore?: number;
  checkMeasures?: Record<string, number>;
  checkParts?: CheckPart[];
  checkState?: EvaluationState;
  checkVersion?: string;
}

export async function generateOne(params: {
  suite: Suite;
  producer: ProducerKind;
  promptTpl: string;
  inputSlug: string;
  inputText: string;
  def: CandidateDef;
  temperature: number;
  timeoutMs: number;
  checkWorkDir: string;
  trace: LlmTrace;
  traceContext: Record<string, unknown>;
  /** The input's fixture (`fixture_dir`), laid in before an agent starts. */
  fixtureDir?: string | null;
  /** A chained step's handoff: the previous step's files (`handoff: workdir`). */
  seedFiles?: readonly ArtifactFile[];
}): Promise<GenOutput> {
  // The trial runs outside the repo (a project with no config of its own
  // would otherwise pick up this repo's: vite.config.ts, tsconfig, .git).
  // What it left is kept under the run as evidence; installs are not.
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "agenteval-trial-"));
  let log: string | undefined;
  try {
    const out = await generateIn(scratch, params);
    log = out.log;
    return out;
  } catch (err) {
    log = (err as { log?: string }).log;
    throw err;
  } finally {
    // Anything the agent detached from its process group dies with the trial.
    await killProcessesUnder(scratch);
    await keepEvidence(scratch, params.checkWorkDir);
    if (log) await fs.writeFile(path.join(params.checkWorkDir, AGENT_LOG), log, "utf-8");
    // A process the agent left behind may still be writing; the trial's
    // outcome must not hang on whether its temp dir could be removed.
    await fs.rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 }).catch(() => undefined);
  }
}

/**
 * A reused trial whose check has since changed is graded again, on the files
 * it left (kept under its run), so fixing a check never means paying for the
 * generations again, and so is one its check could not grade. Null when the
 * check is unchanged and gave a verdict, or is tsc.
 *
 * A model's answer is all text, and the row carries it, so a model trial whose
 * files were not kept is graded from an empty directory, as it was the first
 * time. A trial that left files and lost them cannot be graded again: it says
 * so, rather than keep a verdict from a check that no longer exists. `kept` is
 * where its files are (`keptFilesDir`), which may be an earlier run than the
 * one it is reused from.
 */
async function regradeIfChanged(
  suite: Suite,
  reused: { record: RunRecord; dir: string; kept: string | null },
  t: { candidate: string; inputSlug: string; inputText: string; trial: number; checkWorkDir: string; leavesFiles: boolean },
): Promise<Partial<RunRecord> | null> {
  const check = suite.check;
  if (!check || check.kind === "tsc") return null;
  const { requiredCheckVersion, runCommandCheck } = await import("../check.js");
  const version = await requiredCheckVersion(check, suite.taskRoot);
  // An evaluator error is not a verdict: whatever stopped the check (a file
  // gone mid-run, a timeout under load) may be gone now, so grade again.
  if (reused.record.checkVersion === version && reused.record.checkState !== "evaluator_error") return null;
  const kept = reused.kept;
  const isKept = kept !== null;
  if (!isKept && t.leavesFiles) {
    const output = `the check changed, and the files this trial left were not kept under ${displayPath(reused.dir)} or any run it was reused from: generate it again without --reuse`;
    return { checkPassed: false, checkOutput: output, checkReason: "kept files missing", checkState: "evaluator_error", checkVersion: version };
  }
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "agenteval-regrade-"));
  try {
    if (kept !== null) await fs.cp(kept, scratch, { recursive: true });
    const fixture = fixturePath(suite, t.inputSlug);
    const read = await keptTrace(reused.dir, t);
    const trace = read && "trace" in read ? read.trace : undefined;
    const traceError = read && "error" in read ? read.error : reused.record.traceError;
    const result =
      check.kind === "findings-match"
        ? await (await import("../code-review/findings-match.js")).runFindingsMatchCheck({
            check,
            files: [],
            workDir: scratch,
            taskRoot: suite.taskRoot,
            step: suite.step,
            input: t.inputSlug,
          })
        : await runCommandCheck({
            argv: check.argv,
            versionFiles: check.versionFiles,
            ...(check.home ? { home: check.home } : {}),
            taskRoot: suite.taskRoot,
            timeoutMs: check.timeoutMs,
            files: [],
            output: reused.record.text,
            input: t.inputText,
            meta: { step: suite.step, candidate: t.candidate, input: t.inputSlug, trial: t.trial, ...(fixture ? { fixture } : {}), chained: false },
            ...(trace ? { trace } : {}),
            workDir: scratch,
          });
    await keepEvidence(scratch, t.checkWorkDir);
    const graded = applyTraceRules(result, check.trace, {
      declaredTrace: suite.candidateDefs?.[t.candidate]?.cli?.trace !== undefined,
      ...(trace ? { trace } : {}),
      ...(traceError !== undefined ? { traceError } : {}),
    });
    return {
      checkPassed: graded.passed,
      checkOutput: graded.output,
      checkReason: graded.reason,
      checkScore: graded.score,
      checkMeasures: graded.measures,
      checkParts: graded.parts,
      checkState: graded.state,
      checkVersion: graded.version,
    };
  } finally {
    await fs.rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 }).catch(() => undefined);
  }
}

/**
 * What the judge reads of a reused agent trial, when the text recorded with it
 * does not stand: the files it left, through the step's `judge.show` as it is
 * now. A `show` declared or narrowed since would otherwise leave the judge the
 * whole work tree. Null when the recorded text stands: no `show`, the same one
 * as when it was recorded, no kept files, or none of them shown.
 */
export async function reusedJudgeText(suite: Suite, fromRun: string, t: { candidate: string; inputSlug: string; trial: number }): Promise<string | null> {
  if (!suite.judgeShow || suite.judgeShow.length === 0) return null;
  const kept = path.join(fromRun, "checks", `${safeName(t.candidate)}__${t.inputSlug}__t${t.trial}`);
  if (!(await fs.stat(kept).then((s) => s.isDirectory(), () => false))) return null;
  const { answerText, recordedText } = await import("./judge-run.js");
  if ((await recordedText(fromRun, path.basename(kept), suite.judgeShow)) !== null) return null;
  const text = await answerText(kept, suite.judgeShow, fixturePath(suite, t.inputSlug));
  return text.trim() === "" ? null : text;
}

/** A reused trial's kept check files, copied into this run's own; nothing when there were none. */
async function carryEvidence(kept: string | null, to: string): Promise<void> {
  if (kept !== null) await keepEvidence(kept, to);
}

/**
 * Where a row's `reused_from` points, among the run directories on disk. It
 * was written relative to the working directory of the run that wrote it
 * (`displayPath`), which need not be this one's, so a relative path is matched
 * by its tail.
 */
export function resolveReusedFrom(reusedFrom: string, dirs: readonly string[]): string | null {
  if (path.isAbsolute(reusedFrom)) return dirs.includes(path.normalize(reusedFrom)) ? path.normalize(reusedFrom) : null;
  const tail = path.sep + reusedFrom.split(/[\\/]+/).filter((s) => s !== "" && s !== ".").join(path.sep);
  return dirs.find((d) => d.endsWith(tail)) ?? null;
}

/**
 * The directory holding the files a reused trial left: under the run it is
 * reused from or, when that run kept none, under the run that one reused it
 * from, and so on back to the run that generated it. Runs made before files
 * were carried forward kept them only there. The chain is the rows' own
 * `reused_from`, never the hash alone: another run with the same hash may be
 * another generation, with other files.
 */
async function keptFilesDir(
  reusedDir: string,
  suite: Suite,
  hash: string,
  t: { candidate: string; inputSlug: string; trial: number },
  ws: Workspace,
  timeoutMs: number,
): Promise<string | null> {
  const keptUnder = async (dir: string): Promise<string | null> => {
    const kept = path.join(dir, "checks", `${safeName(t.candidate)}__${t.inputSlug}__t${t.trial}`);
    return (await fs.stat(kept).then((s) => s.isDirectory(), () => false)) ? kept : null;
  };
  const here = await keptUnder(reusedDir);
  if (here !== null) return here;
  const dirs = (await reusableRunDirs(ws, suite.taskRoot)).flatMap(({ dir }) => [dir, path.join(dir, suite.step)]);
  const seen = new Set([reusedDir]);
  for (let dir = reusedDir; ; ) {
    const row = await findTrialRow(dir, suite.step, hash, timeoutMs);
    const earlier = row?.reused_from ? resolveReusedFrom(row.reused_from, dirs) : null;
    if (earlier === null || seen.has(earlier)) return null;
    const kept = await keptUnder(earlier);
    if (kept !== null) return kept;
    seen.add(earlier);
    dir = earlier;
  }
}

/** What an agent command printed, kept beside the files it left. */
export const AGENT_LOG = "AGENT_OUTPUT.log";

/** Not kept as evidence: reinstallable, and large. */
const NOT_EVIDENCE = new Set(["node_modules", ".git"]);

async function keepEvidence(from: string, to: string): Promise<void> {
  await fs.mkdir(to, { recursive: true });
  try {
    await fs.cp(from, to, { recursive: true, force: true, filter: (src) => !NOT_EVIDENCE.has(path.basename(src)) });
  } catch (err) {
    // Files changing under the copy (a process still running) cost evidence, not the trial.
    await fs.writeFile(path.join(to, "EVIDENCE_INCOMPLETE.txt"), `copying the work dir failed: ${err instanceof Error ? err.message : String(err)}\n`, "utf-8");
  }
}

async function generateIn(workDir: string, params: Parameters<typeof generateOne>[0]): Promise<GenOutput> {
  const { suite, producer, promptTpl, inputSlug, inputText, def, temperature, timeoutMs, trace, traceContext } = params;
  const adapter = adapterFor(def, producer);
  const result = await adapter.execute(
    {
      stepId: suite.step,
      candidateId: def.id,
      inputId: inputSlug,
      inputText,
      promptTemplate: promptTpl,
      temperature,
      timeoutMs,
      model: def.model,
      maxTokens: def.generation_settings?.max_tokens,
      ...(adapter.id === "agent-cli" ? {} : { endpoint: endpointOf(def), sampling: samplingOf(def) }),
      cli: def.cli,
      ...(def.price ? { price: priceFromSpec(def.price) } : {}),
      ...(suite.maxCostPerTrialUsd !== undefined ? { maxCostUsd: suite.maxCostPerTrialUsd } : {}),
      ...(params.fixtureDir ? { fixtureDir: params.fixtureDir } : {}),
      ...(params.seedFiles ? { seedFiles: params.seedFiles } : {}),
    },
    { workDir, taskRoot: suite.taskRoot, emit: trace, traceContext },
  );
  const out: GenOutput = {
    ...result,
    text: deliverableText(adapter.id, result.text, result.artifacts, suite.judgeShow, await untouchedFiles(result.artifacts, suite.judgeShow?.length ? params.fixtureDir ?? null : null)),
    parsedUnits: parsedUnitsFor(adapter.id, result.artifacts, checkReads(suite.check?.kind), result.printedToStdout === true),
    noUnitsReason: noUnitsReasonFor(adapter.id, checkReads(suite.check?.kind)),
  };
  if (!suite.check) return out;
  const { runCheck, runCommandCheck } = await import("../check.js");
  const check =
    suite.check.kind === "tsc"
      ? await runCheck({
          files: result.artifacts,
          scaffoldDir: await resolveTaskAsset(suite.taskRoot, suite.check.scaffoldDir),
          workDir,
        })
      : suite.check.kind === "findings-match"
        ? await (await import("../code-review/findings-match.js")).runFindingsMatchCheck({
            check: suite.check,
            files: result.artifacts,
            workDir,
            taskRoot: suite.taskRoot,
            step: suite.step,
            input: params.inputSlug,
          })
        : await runCommandCheck({
          argv: suite.check.argv,
          versionFiles: suite.check.versionFiles,
          ...(suite.check.home ? { home: suite.check.home } : {}),
          taskRoot: suite.taskRoot,
          timeoutMs: suite.check.timeoutMs,
          files: result.artifacts,
          output: out.text,
          input: params.inputText,
          meta: {
            step: suite.step,
            candidate: params.def.id,
            input: params.inputSlug,
            trial: Number(params.traceContext.trial ?? 0),
            // Where this input's fixture is, so a check can compare against
            // the starting state; and whether the work dir was handed over.
            ...(params.fixtureDir ? { fixture: params.fixtureDir } : {}),
            chained: params.seedFiles !== undefined,
          },
          ...(result.trace ? { trace: result.trace } : {}),
          workDir,
        });
  const graded = applyTraceRules(check, suite.check.trace, {
    declaredTrace: def.cli?.trace !== undefined,
    ...(result.trace ? { trace: result.trace } : {}),
    ...(result.traceError !== undefined ? { traceError: result.traceError } : {}),
  });
  return {
    ...out,
    checkPassed: graded.passed,
    checkOutput: graded.output,
    checkReason: graded.reason,
    checkScore: graded.score,
    checkMeasures: graded.measures,
      checkParts: graded.parts,
    checkState: graded.state,
    checkVersion: graded.version,
  };
}

/** A prompt template and its hash (part of every trial's identity). */
export interface PromptTemplate {
  promptTpl: string;
  promptTemplateSha: string;
}

/** One unit of generation work in the input × candidate × trial grid. */
export interface GenTask {
  inputSlug: string;
  inputText: string;
  candidate: string;
  def: CandidateDef;
  trial: number;
  hash: string;
}


/** The run names `EVAL_REUSE_FROM` limits reuse to, or null when it does not. */
export function reuseFromOnly(env: NodeJS.ProcessEnv = process.env): Set<string> | null {
  const raw = env.EVAL_REUSE_FROM;
  if (raw === undefined) return null;
  return new Set(raw.split(",").map((n) => n.trim()).filter(Boolean));
}

/**
 * Where a step's reusable evidence may be, trials and judge verdicts alike,
 * newest run first.
 *
 * EVAL_REUSE_FROM names the only runs to reuse from (`run --reuse-from`): a
 * script resuming its own round must not pick up a committed run's evidence
 * and report it as new.
 */
export async function reusableStepDirs(step: string, currentRunId: string, ws: Workspace, taskRoot: string): Promise<string[]> {
  const only = reuseFromOnly();
  const candidates = (await reusableRunDirs(ws, taskRoot))
    .filter((e) => e.name !== currentRunId && (only === null || only.has(e.name)))
    .sort((a, b) => b.name.localeCompare(a.name));
  // A multi-step run keeps each step under runs/<run>/<step>/.
  return candidates.flatMap(({ dir }) => [dir, path.join(dir, step)]);
}

/**
 * Find a prior generation with the SAME trial hash (producer, prompt template,
 * input, model, sampling, trial) so nothing is regenerated when only judges or
 * evaluators changed — see EVAL_REUSE.
 *
 * Reads the canonical `scores.jsonl`, not the legacy `records.json`. The
 * canonical row already carries everything a reuse needs — the hash, the
 * tokens, what it was billed, how long it took, and whether it completed —
 * which is what made retiring the legacy writer possible at all.
 */
async function loadReusable(
  step: string,
  hash: string,
  currentRunId: string,
  ws: Workspace,
  taskRoot: string,
  timeoutMs: number,
): Promise<{ record: RunRecord; from: string; dir: string } | null> {
  // Every task's runs, not just this one's: `trialHash` is content-addressed,
  // so a generation produced under another task is the same generation.
  // Several tasks share `code-utils`; scanning per-task only would re-buy it
  // once per task.
  //
  // Which step a run holds is read from its rows, not guessed from its
  // directory name. The old filter was `name.startsWith(step + "-")`, which
  // is only true when a task's run_name happens to begin with its step id —
  // `codegen-w38/codegen` matched, `smoke-local/codegen` never did, and reuse
  // silently did nothing there.
  const dirs = await reusableStepDirs(step, currentRunId, ws, taskRoot);
  for (const dir of dirs) {
    const hit = await findTrialRow(dir, step, hash, timeoutMs);
    if (!hit) {
      // The journal stands in for a run that did not finish. A finished run's
      // rows say which step each trial belongs to, and the hash alone does
      // not: two steps that share a start tree, a candidate and an agent
      // wrapper reading the step from its environment hash the same, and the
      // journal of one was once reused as the other's trials.
      if (await fs.stat(path.join(dir, "scores.jsonl")).then(() => true, () => false)) continue;
      const journaled = await findJournaled(dir, hash, timeoutMs);
      // The journal is the second record of the same trial: a refused agent is not reusable from it either.
      if (journaled && (await keptTraceSaysRefused(dir, { candidate: journaled.candidate, input: journaled.inputSlug, trial: journaled.trial, agent: journaled.agent, agent_error: journaled.traceError }))) continue;
      if (journaled && (await haltBlamed(dir, journaled.completionState, { candidate: journaled.candidate, input: journaled.inputSlug, trial: journaled.trial }))) return null;
      if (journaled) return { record: journaled, from: displayPath(dir), dir };
      continue;
    }
    // A failed attempt left no output to skip the call with: what is reused
    // is the failure itself — unless the halt blamed it on the link.
    if (hit.legacy_status !== "ok") {
      if (await haltBlamed(dir, hit.completion_state, { candidate: hit.candidate, input: hit.input, trial: hit.trial })) return null;
      return { record: failedRecordFromRow(hit), from: displayPath(dir), dir };
    }
    const text = await fs
      .readFile(path.join(dir, "raw", `${safeName(hit.candidate)}__${hit.input}__t${hit.trial}.txt`), "utf-8")
      .catch(() => null);
    // A row with no surviving output is not reusable: the point is to skip
    // the call, and there is nothing here to skip it with.
    if (text === null) continue;
    return { record: recordFromRow(hit, text), from: displayPath(dir), dir };
  }
  return null;
}

/**
 * A timeout that run's halt blamed on the link rather than the candidate
 * (canon/halt.ts): generated again, not kept as the candidate's failure.
 */
async function haltBlamed(dir: string, state: string | undefined, trial: HaltTrial): Promise<boolean> {
  if (state !== "timeout") return false;
  const summary = await fs
    .readFile(path.join(dir, "summary.json"), "utf-8")
    .then((raw) => JSON.parse(raw) as { halt?: HaltState })
    .catch(() => null);
  return isHaltedTimeout(summary?.halt, trial);
}

/**
 * Each finished trial, appended the moment it finishes. A run's rows are
 * written once every trial is done, so a run that dies at trial 50 of 81 used
 * to leave nothing `--reuse` could find, and the 50 were bought again.
 */
export const JOURNAL_FILE = "trials.partial.jsonl";

async function journal(outDir: string, record: RunRecord): Promise<void> {
  await fs.mkdir(outDir, { recursive: true });
  await fs.appendFile(path.join(outDir, JOURNAL_FILE), JSON.stringify(record) + "\n", "utf-8");
}

/** A finished trial with that hash from a run's journal (a run that did not finish), or null. */
async function findJournaled(dir: string, hash: string, timeoutMs: number): Promise<RunRecord | null> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(dir, JOURNAL_FILE), "utf-8");
  } catch {
    return null;
  }
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const r = JSON.parse(line) as RunRecord;
      if (r.trialHash === hash && (r.status === "ok" || isCandidatesOwnFailure({ state: r.completionState, ms: r.ms, promptTokens: r.promptTokens, costUsd: r.costUsd }, timeoutMs))) return r;
    } catch {
      // A line cut short by the crash itself.
    }
  }
  return null;
}

/**
 * A failed attempt that is the candidate's own outcome, so asking again under
 * the same rules would be a second chance, not a regrade: a refusal or a
 * malformed answer from a model that was reached, and a timeout that had at
 * least the time this run allows.
 * A provider error or a cancelled call says nothing about the candidate, and
 * a timeout under a shorter limit than today's was cut off early: those are
 * generated again.
 */
export function isCandidatesOwnFailure(
  attempt: { state: string | undefined; ms: number; promptTokens: number; costUsd: number },
  timeoutMs: number,
): boolean {
  const { state, ms } = attempt;
  // An error nobody could classify is recorded as malformed (fail closed), so
  // a malformed attempt is the model's own only if the model was reached: a
  // missing API key is "malformed" too, and must not stick.
  if (state === "refusal" || state === "malformed") return attempt.promptTokens > 0 || attempt.costUsd > 0;
  // The clock that stops a call and the one that times it are not the same
  // tick: a 300 s timeout is recorded as 299,999 ms.
  return state === "timeout" && ms >= timeoutMs - TIMEOUT_SLACK_MS;
}

/** How far under its limit a recorded timeout can read and still have had the whole limit. */
const TIMEOUT_SLACK_MS = 1_000;

/**
 * The trial row in this run for that step and hash: its success, or else a
 * failure that was the candidate's own (isCandidatesOwnFailure). A success
 * wins over a failure in the same run. Null when there is neither.
 */
async function findTrialRow(dir: string, step: string, hash: string, timeoutMs: number): Promise<TrialRow | null> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(dir, "scores.jsonl"), "utf-8");
  } catch {
    return null;
  }
  let failed: TrialRow | null = null;
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    let row: TrialRow;
    try {
      row = JSON.parse(line) as TrialRow;
    } catch {
      continue;
    }
    if (row.step !== step || row.trial_hash !== hash) continue;
    // A row written before provider refusals were read from the trace may call a refused agent finished.
    if (await keptTraceSaysRefused(dir, row)) continue;
    if (row.legacy_status === "ok") return row;
    const own = isCandidatesOwnFailure({ state: row.completion_state, ms: row.ms, promptTokens: row.tokens.prompt, costUsd: row.cost.generation }, timeoutMs);
    failed ??= own ? row : null;
  }
  return failed;
}

/**
 * True when the raw trace a trial kept beside its files says the provider
 * refused the agent. Read again with today's parser, because a run made
 * before that was recognised recorded such a trial as the agent's own
 * (finished, or a non-zero exit): reusing it would keep an answer that never
 * came. A trace that run could not read (it was over the size cap of its day)
 * left no format on the row, so each is tried. False when the trial kept no
 * trace or it does not parse.
 */
async function keptTraceSaysRefused(runDir: string, t: { candidate: string; input: string; trial: number; agent?: AgentActivity | null; agent_error?: string }): Promise<boolean> {
  if (t.agent?.ended === "provider_error") return true;
  const formats = t.agent ? [t.agent.format] : t.agent_error !== undefined ? TRACE_FORMATS : [];
  const kept = path.join(runDir, "checks", `${safeName(t.candidate)}__${t.input}__t${t.trial}`);
  for (const format of formats) {
    const read = await readTraceFile(kept, format).catch(() => null);
    if (read !== null && "trace" in read && read.trace.ended === "provider_error") return true;
  }
  return false;
}

/** A reused failure: the state, the time and spend it took, no output and no check. */
function failedRecordFromRow(row: TrialRow): RunRecord {
  return {
    candidate: row.candidate,
    inputSlug: row.input,
    trial: row.trial,
    text: "",
    promptTokens: row.tokens.prompt,
    completionTokens: row.tokens.completion,
    cachedTokens: row.tokens.cached ?? undefined,
    costUsd: row.cost.generation,
    retryCostUsd: row.cost.retry,
    costSource: row.cost.source,
    ms: row.ms,
    status: "error",
    error: row.error ?? row.completion_state,
    modelRef: row.model_ref,
    deploymentRef: row.deployment_ref ?? undefined,
    trialHash: row.trial_hash,
    completionState: row.completion_state,
    truncated: row.truncated,
    finishReason: row.finish_reason ?? undefined,
    isolation: row.isolation ?? undefined,
    agent: row.agent ?? undefined,
    traceError: row.agent_error,
  };
}

function recordFromRow(row: TrialRow, text: string): RunRecord {
  // A step gates on exactly one required check, so the row carries at most
  // one cell. Carrying it over is not optional: without the check's state the
  // reused trial looks unchecked, eligibility removes the candidate, and the
  // run silently recommends nobody — the same evidence, a different answer.
  const [check] = Object.values(row.checks);
  return {
    candidate: row.candidate,
    inputSlug: row.input,
    trial: row.trial,
    text,
    promptTokens: row.tokens.prompt,
    completionTokens: row.tokens.completion,
    cachedTokens: row.tokens.cached ?? undefined,
    costUsd: row.cost.generation,
    retryCostUsd: row.cost.retry,
    costSource: row.cost.source,
    ms: row.ms,
    status: "ok",
    checkPassed: row.legacy_check_passed ?? undefined,
    checkState: check?.state,
    checkVersion: check?.version,
    checkOutput: check?.evidence,
    checkReason: check?.reason,
    checkScore: check?.score,
    checkMeasures: check?.measures,
    checkParts: check?.parts,
    modelRef: row.model_ref,
    deploymentRef: row.deployment_ref ?? undefined,
    trialHash: row.trial_hash,
    completionState: row.completion_state,
    ...(row.completion_reason ? { completionReason: row.completion_reason } : {}),
    truncated: row.truncated,
    finishReason: row.finish_reason ?? undefined,
    // How the artifact was produced travels with it. The image is part of the
    // trial hash, so a reuse hit ran under the same isolation by construction
    // — dropping it here would report "not observed" for something recorded
    // one directory over, and "ran on the host" is precisely what a reader of
    // the evidence is entitled to see.
    isolation: row.isolation ?? undefined,
    agent: row.agent ?? undefined,
    traceError: row.agent_error,
  };
}

/** Where a run keeps a trial's turn list: traces/<candidate>__<input>__tN.json. */
function tracePath(runDir: string, t: { candidate: string; inputSlug: string; trial: number }): string {
  return path.join(runDir, "traces", `${safeName(t.candidate)}__${t.inputSlug}__t${t.trial}.json`);
}

/** The turn list, beside the row's counts. */
async function keepTrace(outDir: string, t: { candidate: string; inputSlug: string; trial: number }, trace: AgentTrace | undefined): Promise<void> {
  if (!trace) return;
  const file = tracePath(outDir, t);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(trace, null, 2), "utf-8");
}

/**
 * Keep a finished trial's trace and journal row. The record is already
 * built and billed: a disk fault here is the harness's, noted beside the run
 * the way `keepEvidence` notes a copy that failed, never turned into a
 * candidate failure at $0.
 */
async function persistTrial(outDir: string, t: { candidate: string; inputSlug: string; trial: number }, record: RunRecord, trace: AgentTrace | undefined): Promise<void> {
  try {
    await keepTrace(outDir, t, trace);
    await journal(outDir, record);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    await noteEvidenceIncomplete(outDir, `keeping evidence for ${t.candidate} on ${t.inputSlug} trial ${t.trial} failed: ${why}`);
  }
}

/**
 * Leave a line in `EVIDENCE_INCOMPLETE.txt` beside the run: evidence the
 * harness could not keep, named, so the numbers stand and the gap is on
 * record. Best effort — a disk that cannot take the evidence may not take
 * the note either.
 */
export async function noteEvidenceIncomplete(outDir: string, note: string): Promise<void> {
  await fs.appendFile(path.join(outDir, "EVIDENCE_INCOMPLETE.txt"), `${note}\n`, "utf-8").catch(() => undefined);
}

/**
 * A reused trial's trace, read back for a regrade so the check sees the same
 * trace.json it would have on the first run. Null when the run kept none;
 * an error when it kept one that no longer parses, so the regrade says
 * which it was. Either way the regrade happens, on the files alone.
 */
async function keptTrace(runDir: string, t: { candidate: string; inputSlug: string; trial: number }): Promise<{ trace: AgentTrace } | { error: string } | null> {
  const file = tracePath(runDir, t);
  const raw = await fs.readFile(file, "utf-8").catch(() => null);
  if (raw === null) return null;
  try {
    return { trace: JSON.parse(raw) as AgentTrace };
  } catch (err) {
    return { error: `the kept trace ${path.relative(runDir, file)} could not be read: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** A reused trial's turn list travels with it, like its check evidence does. */
async function copyTrace(fromDir: string, outDir: string, t: { candidate: string; inputSlug: string; trial: number }): Promise<void> {
  const src = tracePath(fromDir, t);
  try {
    await fs.access(src);
  } catch {
    return;
  }
  const dest = tracePath(outDir, t);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(src, dest);
}

/** What became of a generation that returned, for a step's trial and an end-to-end arm's alike. */
export function completionOf(
  def: CandidateDef,
  g: { finishReason?: string; refusal?: string; parsedUnits?: number; noUnitsReason?: string; trace?: AgentTrace },
  suite: Suite,
): CompletionVerdict {
  return classifyCompletion({
    finishReason: finishForCompletion(def, g.finishReason, suite),
    refusal: g.refusal,
    parsedUnits: g.parsedUnits,
    noUnitsReason: g.noUnitsReason,
    agentEnded: g.trace?.ended,
    agentProviderError: g.trace?.provider_error,
  });
}

export function errorRecord(task: GenTask, err: unknown): RunRecord {
  const message = err instanceof Error ? err.message : String(err);
  const shared = {
    candidate: task.candidate,
    inputSlug: task.inputSlug,
    trial: task.trial,
    text: "",
    status: "error" as const,
    error: message,
    modelRef: modelRefOf(task.def),
    trialHash: task.hash,
    truncated: false,
  };
  if (err instanceof LlmError) {
    const verdict = classifyCompletion({
      error: { kind: err.kind, httpStatus: err.httpStatus, finishReason: err.finishReason, refusal: err.refusal },
    });
    return {
      ...shared,
      promptTokens: err.usage?.promptTokens ?? 0,
      completionTokens: err.usage?.completionTokens ?? 0,
      cachedTokens: err.usage?.cachedTokens,
      costUsd: err.usage?.costUsd ?? 0,
      retryCostUsd: err instanceof LlmError ? err.retryCostUsd : undefined,
      transportRetries: err instanceof LlmError ? err.transportRetries : undefined,
      costSource: err.usage?.costSource ?? "none",
      ms: err.ms,
      deploymentRef: deploymentRef(task.def, err.provider),
      completionState: verdict.state,
      finishReason: err.finishReason,
    };
  }
  const kind = err instanceof AdapterError ? err.kind : "unknown";
  const verdict = classifyCompletion({ error: { kind } });
  const partial = err instanceof AdapterError ? err.partial : undefined;
  return {
    ...shared,
    promptTokens: partial?.promptTokens ?? 0,
    completionTokens: partial?.completionTokens ?? 0,
    cachedTokens: partial?.cachedTokens,
    ...(partial?.trace ? { agent: activityOf(partial.trace) } : {}),
    ...(partial?.traceError !== undefined ? { traceError: partial.traceError } : {}),
    costUsd: partial?.costUsd ?? 0,
    costSource: partial?.costSource ?? "none",
    ms: err instanceof AdapterError ? err.ms : 0,
    deploymentRef: deploymentRef(task.def, undefined),
    completionState: verdict.state,
  };
}

/**
 * Run every candidate × input × trial, up to `limit` in parallel. Failures are
 * recorded (with whatever the provider billed), never thrown.
 */
export async function runAll(params: {
  suite: Suite;
  /** Workspace scanned for a reusable generation. */
  ws: Workspace;
  emit: RunEventSink;
  /**
   * Cooperative cancellation. A call already in flight finishes and is
   * recorded — aborting a provider call mid-flight would throw away a result
   * that has already been billed. Nothing new is dispatched after it fires.
   */
  signal?: AbortSignal;
  producer: ProducerKind;
  promptTpl: string;
  promptTemplateSha: string;
  /** Candidates with their own `prompt_file`: their template, over the step's. */
  candidatePrompts?: ReadonlyMap<string, PromptTemplate>;
  inputTextBySlug: ReadonlyMap<string, string>;
  outDir: string;
  limit: number;
  runId: string;
  reuse: boolean;
  trace: LlmTrace;
  budget: BudgetGuard;
  /** Early stop, when the spec turns it on (src/core/early-stop.ts). */
  stopper?: EarlyStop;
  /** Halt on consecutive provider errors (src/canon/halt.ts). */
  halt?: ProviderErrorHalt;
}): Promise<RunRecord[]> {
  const { suite, producer, promptTpl, promptTemplateSha, inputTextBySlug, outDir, limit, runId, reuse, trace, budget } = params;
  const trials = suite.trials ?? 2;
  const baseTemperature = suite.temperature ?? 0.3;
  const timeoutMs = suite.timeoutMs ?? 120_000;

  const tasks: GenTask[] = [];
  for (const inputSlug of suite.inputs) {
    const inputText = inputTextBySlug.get(inputSlug) ?? "";
    const fixture = fixturePath(suite, inputSlug);
    const identity = await inputIdentity(inputText, fixture);
    for (const candidate of suite.candidates) {
      const def = defOf(suite, candidate);
      const temperature = def.generation_settings?.temperature ?? baseTemperature;
      for (let trial = 0; trial < trials; trial++) {
        tasks.push({
          inputSlug,
          inputText,
          candidate,
          def,
          trial,
          hash: trialHash({
            producer,
            producerVersion: producer === "codegen" ? CODEGEN_PRODUCER_VERSION : "1",
            promptTemplateSha: params.candidatePrompts?.get(candidate)?.promptTemplateSha ?? promptTemplateSha,
            inputSha: sha256(identity),
            model: modelRefOf(def),
            temperature,
            maxTokens: def.generation_settings?.max_tokens,
            trial,
            ...trialAdapterFields(def, producer),
          }),
        });
      }
    }
  }

  let dispatched = 0;
  let cancelled = 0;
  const finish = (record: RunRecord): RunRecord => {
    // A reused trial says nothing about the link now: the halt never sees it.
    if (!record.reusedFrom) {
      params.halt?.record(record.completionState ?? "answered", { candidate: record.candidate, trial: { candidate: record.candidate, input: record.inputSlug, trial: record.trial } });
      params.halt?.recordCheck(record.checkState);
    }
    const stop = params.stopper?.record(record);
    if (stop) params.emit({ type: "candidate.stopped", step: suite.step, candidate: stop.candidate, afterTrials: stop.after_trials, reason: stop.reason });
    return record;
  };
  const done = await mapWithConcurrency(tasks, limit, async (task): Promise<RunRecord | null> => {
    const { inputSlug, inputText, candidate, def, trial } = task;
    if (params.signal?.aborted) {
      cancelled += 1;
      return null;
    }
    const temperature = def.generation_settings?.temperature ?? baseTemperature;
    const checkWorkDir = path.join(outDir, "checks", `${safeName(candidate)}__${inputSlug}__t${trial}`);

    if (reuse) {
      const reused = await loadReusable(suite.step, task.hash, runId, params.ws, suite.taskRoot, timeoutMs);
      if (reused) {
        // A reused failure has no output to grade: it stays the failure it was.
        const kept = await keptFilesDir(reused.dir, suite, task.hash, { candidate, inputSlug, trial }, params.ws, timeoutMs);
        const regraded = reused.record.status === "ok" ? await regradeIfChanged(suite, { ...reused, kept }, { candidate, inputSlug, inputText, trial, checkWorkDir, leavesFiles: adapterIdOf(def, producer) !== "model-api" }) : null;
        // Carry the graded files forward, so a later regrade from this run finds them.
        if (!regraded) await carryEvidence(kept, checkWorkDir);
        await copyTrace(reused.dir, outDir, { candidate, inputSlug, trial });
        params.emit({ type: "trial", step: suite.step, candidate, input: inputSlug, trial, state: reused.record.completionState ?? "success", reusedFrom: reused.from, ...(regraded ? { check: regraded.checkState } : {}) });
        // A regrade is evidence about the check now; a kept verdict is not.
        if (regraded) params.halt?.recordCheck(regraded.checkState);
        const shown = reused.record.status === "ok" && adapterIdOf(def, producer) === "agent-cli" ? await reusedJudgeText(suite, reused.dir, { candidate, inputSlug, trial }) : null;
        return finish({ ...reused.record, ...regraded, ...(shown !== null ? { text: shown } : {}), candidate, inputSlug, trial, reusedFrom: reused.from });
      }
    }

    // A gate this candidate can no longer reach: the rest of its trials would
    // change nothing. Counted as not run, like a budget stop, and checked only
    // here — a reused trial above costs nothing, so it is kept.
    if (params.stopper?.isStopped(candidate)) {
      params.stopper.skip(candidate);
      params.emit({ type: "trial", step: suite.step, candidate, input: inputSlug, trial, state: "skipped", skipReason: "early-stop" });
      return null;
    }

    // Protocol §7: stop cleanly on the limit. The unit is counted as not run,
    // not recorded as a candidate failure — the candidate never got a turn.
    if (!budget.allows("generation")) {
      params.emit({ type: "trial", step: suite.step, candidate, input: inputSlug, trial, state: "skipped" });
      return null;
    }

    // Only provider errors are coming back: the network is gone. Same
    // accounting as the budget stop; `run --reuse` picks these up later.
    if (params.halt && !params.halt.allows("generation")) {
      params.emit({ type: "trial", step: suite.step, candidate, input: inputSlug, trial, state: "skipped", skipReason: haltSkipReason(params.halt.trippedBy) });
      return null;
    }

    dispatched += 1;
    try {
      const g = await generateOne({
        suite,
        producer,
        promptTpl: params.candidatePrompts?.get(candidate)?.promptTpl ?? promptTpl,
        inputSlug,
        inputText,
        def,
        temperature,
        timeoutMs,
        checkWorkDir,
        trace,
        traceContext: { phase: "generation", candidate, model: modelRefOf(def), input: inputSlug, trial },
        fixtureDir: fixturePath(suite, inputSlug),
      });
      budget.add(g.costUsd + (g.retryCostUsd ?? 0));
      const verdict = completionOf(def, g, suite);
      // The provider refused the agent: there is no answer, so what the check made of the leftover files is not kept.
      const refused = verdict.state === "provider_error";
      params.emit({
        type: "trial",
        step: suite.step,
        candidate,
        input: inputSlug,
        trial,
        state: verdict.state,
        ...(refused ? { error: verdict.reason } : verdict.state === "success" ? {} : { reason: verdict.reason }),
        ms: g.ms,
        costUsd: g.costUsd,
        costSource: g.costSource,
        check: refused ? "not_evaluated" : g.checkState,
      });
      const record: RunRecord = {
        candidate,
        inputSlug,
        trial,
        text: g.text,
        promptTokens: g.promptTokens,
        completionTokens: g.completionTokens,
        cachedTokens: g.cachedTokens,
        costUsd: g.costUsd,
        retryCostUsd: g.retryCostUsd,
        transportRetries: g.transportRetries,
        costSource: g.costSource,
        ms: g.ms,
        ...(refused
          ? { status: "error" as const, error: verdict.reason, checkState: "not_evaluated" as const, checkReason: "the agent's provider refused it: no answer to grade" }
          : {
              status: "ok" as const,
              checkPassed: g.checkPassed,
              checkOutput: g.checkOutput,
              checkReason: g.checkReason,
              checkScore: g.checkScore,
              checkMeasures: g.checkMeasures,
              checkParts: g.checkParts,
              checkState: g.checkState,
            }),
        checkVersion: g.checkVersion,
        modelRef: modelRefOf(def),
        deploymentRef: deploymentRef(def, g.provider),
        trialHash: task.hash,
        completionState: verdict.state,
        ...(verdict.state === "success" ? {} : { completionReason: verdict.reason }),
        truncated: verdict.truncated,
        finishReason: g.finishReason,
        // Whether the candidate ran in a container or on this machine. The
        // adapter observes it; this literal names every field it keeps, so
        // leaving it out wrote `isolation: null` on every trial — "not
        // observed" for the one thing the sandbox exists to make visible.
        isolation: g.isolation,
        ...(g.trace ? { agent: activityOf(g.trace) } : {}),
        ...(g.traceError !== undefined ? { traceError: g.traceError } : {}),
      };
      await persistTrial(outDir, task, record, g.trace);
      return finish(record);
    } catch (err) {
      if (err instanceof AdapterError) await keepTrace(outDir, task, err.partial?.trace);
      const rec = errorRecord(task, err);
      budget.add(rec.costUsd + (rec.retryCostUsd ?? 0));
      params.emit({
        type: "trial",
        step: suite.step,
        candidate,
        input: inputSlug,
        trial,
        state: rec.completionState ?? "error",
        error: rec.error,
      });
      return finish(rec);
    }
  });

  if (cancelled > 0) {
    params.emit({ type: "run.cancelled", step: suite.step, dispatched, skipped: cancelled });
  }
  return done.filter((r): r is RunRecord => r !== null);
}

/** First successful output for a (candidate, input) pair, if any. */
