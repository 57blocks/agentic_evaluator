/**
 * Execute one step, then assemble the run around it.
 *
 * `executeSuite` is one step: generate, judge, score, write both output
 * layers, choose. `runSuite` is the whole spec: every independent step, then
 * the end-to-end validation pass when the steps declare a handoff. Neither
 * prints — both emit, and a caller decides whether anybody is watching.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { judgePromptTemplateSha, PAIRWISE_EVALUATOR_ID } from "../judge.js";
import { scorePromptTemplateSha, ABSOLUTE_EVALUATOR_ID } from "../score.js";
import { requiredCheckVersion, TSC_CHECK_ID } from "../check.js";
import { loadWorkflow, restoreAnswerKeyOf } from "../spec/load-spec.js";
import { displayPath, readRubric, resolveTaskAsset } from "../paths.js";
import { estimateRun } from "./cost-history.js";
import { runsRootFor, workspaceForSpec, type Workspace } from "./workspace.js";
import { silentSink, type RunEvent, type RunEventSink } from "./events.js";
import { e2eChain, methodsOf, planE2e, planStep, resolveConcurrency } from "./plan.js";
import { describeMissingKey, missingE2eKeys, missingModelKeys } from "./model-keys.js";
import { hideAnswerKey } from "./answer-key.js";
import { noteEvidenceIncomplete, readInput, reusableStepDirs, runAll, safeName, type PromptTemplate } from "./generate.js";
import { judgeAll, scoreAll } from "./evaluate.js";
import { loadVerdicts } from "./verdict-reuse.js";
import { maybeRunE2eValidation } from "./e2e-arms.js";
import { CODEGEN_PREAMBLE } from "../producers/code-gen.js";
import { sha256, short } from "../canon/hash.js";
import { openTrace, traceIntegrity } from "../canon/trace.js";
import { buildManifest, type RunPrompts } from "../canon/manifest.js";
import { buildLedger, reusedCost, type CostLedger } from "../canon/cost.js";
import { BudgetGuard, budgetGap } from "../canon/budget.js";
import { unansweredInputs } from "../canon/unanswered.js";
import { DEFAULT_MAX_CONSECUTIVE_EVALUATOR_ERRORS, DEFAULT_MAX_CONSECUTIVE_PROVIDER_ERRORS, DEFAULT_MAX_CONSECUTIVE_TIMEOUTS, haltGap, haltStreak, ProviderErrorHalt } from "../canon/halt.js";
import { DEFAULT_MAX_PAUSE_MS, transportGate } from "../transport-gate.js";
import { buildWorkflowRecord, workflowArm, workflowGaps, type WorkflowStepInput } from "../canon/workflow.js";
import { directionality, ratesFor } from "../canon/rates.js";
import { resolveEligibility } from "../canon/select.js";
import { earlyStop } from "./early-stop.js";
import { judgeDiscrimination } from "../canon/discrimination.js";
import { evaluationCoverage, writeCanonBundle, writeManifest } from "../canon/write.js";
import type { Recommendation } from "../canon/select.js";
import { writeRunReport } from "../report-v2.js";
import { writeWorkflowReport } from "../report-workflow.js";
import {
  toEvaluationRows,
  toTrialRows,
  type ScoredRecord,
  type TrialFailure,
} from "../canon/adapt.js";
import type { ProducerKind, Suite } from "../types.js";

/**
 * A step `--candidate` cut to two candidates has one pair, which every scheme
 * compares: it is all-pairs, as the loader makes a two-candidate step. A
 * reference left out keeps its pairing, so its pairs are recorded as not judged.
 */
export function narrowPairing(s: Suite): Suite {
  const p = s.judgePairing;
  if (!p || s.candidates.length > 2 || (p.scheme === "reference" && !s.candidates.includes(p.reference))) return s;
  const { judgePairing: _dropped, ...rest } = s;
  return rest;
}

export async function loadPromptTemplate(
  suite: Suite,
  producer: ProducerKind,
): Promise<{ promptTpl: string; promptTemplateSha: string }> {
  if (producer !== "prompt") {
    return { promptTpl: "", promptTemplateSha: sha256(CODEGEN_PREAMBLE) };
  }
  if (!suite.promptFile) {
    throw new Error(`suite "${suite.suiteId}" step "${suite.step}" uses producer "prompt" but has no promptFile`);
  }
  const promptTpl = await fs.readFile(await resolveTaskAsset(suite.taskRoot, suite.promptFile), "utf-8");
  return { promptTpl, promptTemplateSha: sha256(promptTpl) };
}

/** Templates of candidates that declare their own `prompt_file` (a prompt variant). */
export async function loadCandidatePrompts(suite: Suite): Promise<Map<string, PromptTemplate>> {
  const out = new Map<string, PromptTemplate>();
  for (const id of suite.candidates) {
    const file = suite.candidateDefs?.[id]?.prompt_file;
    if (!file) continue;
    const promptTpl = await fs.readFile(await resolveTaskAsset(suite.taskRoot, file), "utf-8");
    out.set(id, { promptTpl, promptTemplateSha: sha256(promptTpl) });
  }
  return out;
}

/** The templates this step sends, frozen into the manifest: the step's and each candidate's own. */
export function frozenPrompts(
  suite: Suite,
  producer: ProducerKind,
  promptTpl: string,
  candidatePrompts: ReadonlyMap<string, PromptTemplate>,
): RunPrompts | null {
  if (producer !== "prompt") return null;
  const files: Record<string, string> = {};
  if (suite.promptFile) files[suite.promptFile] = promptTpl;
  for (const [id, tpl] of candidatePrompts) {
    const file = suite.candidateDefs?.[id]?.prompt_file;
    if (file) files[file] = tpl.promptTpl;
  }
  return { step_file: suite.promptFile ?? null, files };
}

/** What one step produced. The canonical files on disk are the record; this is the handle. */
export interface StepResult {
  step: string;
  /** Absolute path to the step's output directory. */
  dir: string;
  recommendation: Recommendation;
  trials: number;
  ledgerTotal: number;
  /** Of `ledgerTotal`, what earlier runs had paid. */
  reusedUsd: number;
  ledger: CostLedger;
}

/** The run's halt, from the spec's `execution.max_consecutive_provider_errors`, `max_consecutive_timeouts` and `max_consecutive_evaluator_errors` (default 10 each; null turns one off). */
function haltFor(suite: Suite): ProviderErrorHalt {
  return new ProviderErrorHalt(
    suite.maxConsecutiveProviderErrors === undefined ? DEFAULT_MAX_CONSECUTIVE_PROVIDER_ERRORS : suite.maxConsecutiveProviderErrors,
    suite.maxConsecutiveTimeouts === undefined ? DEFAULT_MAX_CONSECUTIVE_TIMEOUTS : suite.maxConsecutiveTimeouts,
    suite.maxConsecutiveEvaluatorErrors === undefined ? DEFAULT_MAX_CONSECUTIVE_EVALUATOR_ERRORS : suite.maxConsecutiveEvaluatorErrors,
  );
}

function budgetStopped(budget: BudgetGuard): RunEvent {
  const st = budget.state();
  return { type: "budget.stopped", limitUsd: st.limit_usd ?? null, spentUsd: st.spent_usd, skipped: st.skipped };
}

function runHalted(halt: ProviderErrorHalt, step: string): RunEvent {
  const st = halt.state();
  return { type: "run.halted", step, reason: st.reason ?? "provider_errors", consecutive: haltStreak(st), skipped: st.skipped };
}

/**
 * The limit or the halt, when it was the end-to-end arms that reached it: the
 * steps had already said what they knew, so it is announced here, and the
 * lines returned go into the workflow's GAPS.md.
 */
function stoppedInArms(before: { budget: boolean; halt: boolean }, budget: BudgetGuard, halt: ProviderErrorHalt, emit: RunEventSink): string[] {
  const overBudget = budget.stoppedEarly && !before.budget;
  const halted = halt.tripped && !before.halt;
  if (overBudget) emit(budgetStopped(budget));
  if (halted) emit(runHalted(halt, "end-to-end"));
  return [overBudget ? budgetGap(budget.state()) : null, halted ? haltGap(halt.state()) : null].filter((l) => l !== null);
}

async function executeSuite(params: {
  suite: Suite;
  ws: Workspace;
  emit: RunEventSink;
  signal?: AbortSignal;
  outDir: string;
  runId: string;
  html: boolean;
  reuse: boolean;
  generatedAt: string;
  /** Shared across the steps of a multi-step run; one spec, one limit. */
  budget?: BudgetGuard;
  /** Shared the same way: a dead network ends every step. */
  halt?: ProviderErrorHalt;
}): Promise<StepResult> {
  const { suite, outDir, runId, html, reuse, generatedAt } = params;
  const producer: ProducerKind = suite.producer ?? "prompt";
  const rubric = await readRubric(suite);
  const { promptTpl, promptTemplateSha } = await loadPromptTemplate(suite, producer);
  const candidatePrompts = await loadCandidatePrompts(suite);

  const inputTextBySlug = new Map<string, string>();
  const inputShas: Record<string, string> = {};
  for (const slug of suite.inputs) {
    const text = await readInput(slug, suite.taskRoot);
    inputTextBySlug.set(slug, text);
    inputShas[slug] = sha256(text);
  }

  const limit = resolveConcurrency(suite);
  await fs.mkdir(outDir, { recursive: true });

  const trace = await openTrace(outDir, runId);
  const dimensions = suite.dimensions ?? [];
  const rubricSha = sha256(rubric);
  const judgeTplSha = judgePromptTemplateSha(rubric, dimensions);
  const scoreTplSha = scorePromptTemplateSha(rubric, dimensions);
  const checkVersion = suite.check ? await requiredCheckVersion(suite.check, suite.taskRoot) : null;
  const manifest = await buildManifest(suite, {
    runId,
    startedAt: generatedAt,
    concurrency: limit,
    inputShas,
    rubricSha,
    producerTemplateSha: promptTemplateSha,
    judgeTemplateSha: judgeTplSha,
    scoreTemplateSha: scoreTplSha,
    checkVersion,
    prompts: frozenPrompts(suite, producer, promptTpl, candidatePrompts),
  });
  await writeManifest(outDir, manifest);

  const budget = params.budget ?? new BudgetGuard(suite.budgetUsd);
  const halt = params.halt ?? haltFor(suite);
  const adaptBase = {
    runId,
    step: suite.step,
    requiredChecks: suite.requiredChecks ?? [],
    successCriteria: suite.successCriteria,
    checkId: suite.check?.id ?? TSC_CHECK_ID,
    pairwiseId: PAIRWISE_EVALUATOR_ID,
    absoluteId: ABSOLUTE_EVALUATOR_ID,
    versions: {
      check: checkVersion,
      pairwise: `${suite.judge}+rubric-${short(rubricSha)}+tpl-${short(judgeTplSha)}`,
      absolute: `${suite.judge}+rubric-${short(rubricSha)}+tpl-${short(scoreTplSha)}`,
    },
  };
  // A scorecard has no gate to fall out of reach: stopping would only cut the data it shows.
  const stopper = suite.earlyStop && suite.decision !== "scorecard"
    ? earlyStop({
        trialsPerCandidate: suite.inputs.length * (suite.trials ?? 2),
        inputs: suite.inputs.length,
        eligibility: resolveEligibility(suite.requiredChecks ?? [], suite.eligibility),
        // The rows the run will write, so a stop agrees with the final rates.
        classify: (record) =>
          toTrialRows({ ...adaptBase, records: [record], judgements: [], judgeFailures: [], skippedPairs: [], scores: [], scoreFailures: [] })[0],
      })
    : undefined;
  const records = await runAll({ suite, ws: params.ws, emit: params.emit, signal: params.signal, producer, promptTpl, promptTemplateSha, candidatePrompts, inputTextBySlug, outDir, limit, runId, reuse, trace: trace.emit, budget, stopper, halt });
  const methods = methodsOf(suite);
  const recorded = reuse && (methods.pairwise || methods.absolute) ? await loadVerdicts(await reusableStepDirs(suite.step, runId, params.ws, suite.taskRoot)) : undefined;
  params.emit({ type: "phase", step: suite.step, phase: "judging", declared: methods.pairwise });
  const judged = methods.pairwise
    ? await judgeAll(suite, rubric, records, limit, trace.emit, budget, params.emit, halt, params.signal, recorded)
    : { judgements: [], failures: [], skipped: [], cut: [] };
  params.emit({ type: "phase", step: suite.step, phase: "scoring", declared: methods.absolute });
  const scored: ScoredRecord[] = [];
  const scoreFailures: TrialFailure[] = [];
  if (methods.absolute) {
    await scoreAll(
      suite,
      rubric,
      records,
      limit,
      {
        trace: trace.emit,
        emit: params.emit,
        onScored: (s) => scored.push(s),
        onFailure: (f) => scoreFailures.push(f),
        signal: params.signal,
        recorded,
      },
      budget,
      halt,
    );
  }

  const rawDir = path.join(outDir, "raw");
  await fs.mkdir(rawDir, { recursive: true });
  await Promise.all(
    records
      .filter((r) => r.text.trim() !== "")
      .map((r) => fs.writeFile(path.join(rawDir, `${safeName(r.candidate)}__${r.inputSlug}__t${r.trial}.txt`), r.text, "utf-8")),
  );

  const adaptInput = {
    ...adaptBase,
    records,
    judgements: judged.judgements,
    judgeFailures: judged.failures,
    skippedPairs: judged.skipped,
    scores: scored,
    scoreFailures,
  };
  const trials = toTrialRows(adaptInput);
  const evaluations = toEvaluationRows(adaptInput);
  const ledger = buildLedger(trials, evaluations, PAIRWISE_EVALUATOR_ID, ABSOLUTE_EVALUATOR_ID);
  const reusedUsd = reusedCost(trials, evaluations);
  const traceRows = await trace.close();
  // An append that failed leaves the file short, not the step lost: the
  // billed work is already in; the gap is written down beside the run.
  const traceFailure = trace.failure();
  if (traceFailure) await noteEvidenceIncomplete(outDir, traceFailure);
  const integrity = await traceIntegrity(trace.file);
  const summary = {
    run: runId,
    step: suite.step,
    inputs: suite.inputs,
    candidates: suite.candidates.map((c) => ratesFor(c, trials)),
    directionality: directionality(suite.inputs.length, suite.mmd),
    integrity,
    budget: budget.state(),
    early_stop: stopper?.result() ?? { enabled: false, stopped: [] },
    halt: halt.state(),
    transport: transportGate.state(),
    ...(judged.cut.length > 0 ? { pairing_cut: judged.cut } : {}),
    judge_discrimination: judgeDiscrimination(trials),
    evaluation_coverage: evaluationCoverage(evaluations),
  };
  if (budget.stoppedEarly) params.emit(budgetStopped(budget));
  if (halt.tripped) params.emit(runHalted(halt, suite.step));
  const unanswered = unansweredInputs(trials);
  if (unanswered.length > 0) params.emit({ type: "trials.unanswered", step: suite.step, inputs: suite.inputs.length, candidates: unanswered });
  if (integrity.gaps_over_threshold > 0) {
    params.emit({ type: "integrity.gaps", gaps: integrity.gaps_over_threshold, thresholdMs: integrity.threshold_ms });
  }
  const recommendation = await writeCanonBundle(outDir, {
    manifest: { ...manifest, finished_at: new Date().toISOString() },
    trials,
    evaluations,
    ledger,
    summary,
  });
  if (html) await writeRunReport(outDir);

  params.emit({
    type: "step.done",
    step: suite.step,
    dir: displayPath(outDir),
    trials: trials.length,
    evaluations: evaluations.length,
    traceEvents: traceRows,
    ledgerTotal: ledger.total,
    ...(reusedUsd > 0 ? { reusedUsd } : {}),
    ledgerSource: ledger.source,
    chosen: recommendation.chosen,
    closest: recommendation.closest?.candidate ?? null,
    firmness: recommendation.firmness,
    firmnessReasons: recommendation.firmness_reasons,
    evidence: recommendation.evidence,
    earlyStopped: summary.early_stop.stopped,
    html,
    gated: recommendation.filters.flatMap((f) => f.removed),
    rows: trials,
    candidates: suite.candidates,
    ...(manifest.judge.pairing ? { pairing: manifest.judge.pairing } : {}),
  });
  return {
    step: suite.step,
    dir: outDir,
    recommendation,
    trials: trials.length,
    ledgerTotal: ledger.total,
    reusedUsd,
    ledger,
  };
}


/** Single-step: runs/<runId>/. Multi-step: runs/<runId>/<stepId>/ (runId tagged with the step). */

function stepLayout(
  root: string,
  runId: string,
  step: string,
  nested: boolean,
): { outDir: string; runId: string; dir: string } {
  const dir = safeName(step);
  if (!nested) return { outDir: root, runId, dir };
  return { outDir: path.join(root, dir), runId: `${runId}/${step}`, dir };
}

export interface RunOptions {
  /** Without it a spec is planned and reported, never executed. */
  yes?: boolean;
  /** Where progress goes. Silent by default: a library call prints nothing. */
  onEvent?: RunEventSink;
  /**
   * Stop dispatching. Calls in flight finish and are recorded; the run writes
   * whatever it has, and `run.cancelled` says how much never got a turn.
   */
  signal?: AbortSignal;
  /** Evaluate each step only; a chained workflow's end-to-end arms do not run (`--no-e2e`). */
  skipE2e?: boolean;
  /** Run only these steps (`--step`); the end-to-end arms then do not run. */
  steps?: string[];
  /** Run only these candidates (`--candidate`); the end-to-end arms then do not run. */
  candidates?: string[];
  /** Turn early stop on for every step, whatever the spec says (`--early-stop`). */
  earlyStop?: boolean;
}

export async function runSuite(suitePath: string, html: boolean, opts: RunOptions = {}): Promise<StepResult | null> {
  const emit = opts.onEvent ?? silentSink;
  // A killed run may have left the answer key unreadable, items file included: put it back before loading.
  if (/\.ya?ml$/i.test(suitePath)) await restoreAnswerKeyOf(suitePath);
  const all = await loadWorkflow(suitePath);
  const unknown = (opts.steps ?? []).filter((id) => !all.some((s) => s.step === id));
  if (unknown.length > 0) throw new Error(`no step ${unknown.join(", ")} in ${suitePath} (steps: ${all.map((s) => s.step).join(", ")})`);
  const chosenSteps = opts.steps ? all.filter((s) => opts.steps!.includes(s.step)) : all;
  const strangers = (opts.candidates ?? []).filter((c) => !chosenSteps.some((s) => s.candidates.includes(c)));
  if (strangers.length > 0) throw new Error(`no candidate ${strangers.join(", ")} in the steps run`);
  const picked = opts.candidates
    ? chosenSteps
        .map((s) => ({ ...s, candidates: s.candidates.filter((c) => opts.candidates!.includes(c)) }))
        .filter((s) => s.candidates.length > 0)
        .map(narrowPairing)
    : chosenSteps;
  const suites = opts.earlyStop ? picked.map((s) => ({ ...s, earlyStop: true })) : picked;
  if (opts.steps || opts.candidates) opts = { ...opts, skipE2e: true };
  const isSpec = /\.ya?ml$/i.test(suitePath);
  const reuse = process.env.EVAL_REUSE === "1";

  for (const suite of suites) emit({ type: "step.planned", plan: planStep(suite, { reuse }) });
  const e2ePlan = opts.skipE2e ? null : planE2e(suites);
  if (e2ePlan) emit({ type: "workflow.planned", e2e: e2ePlan });
  const estimate = await estimateRun(suites, { e2e: e2ePlan !== null });
  emit({ type: "cost.estimated", estimate, budgetUsd: suites[0]?.budgetUsd ?? null, reuse });
  if (isSpec && !opts.yes) {
    emit({ type: "preview.only" });
    return null;
  }

  // A call without its key would be recorded as the candidate's malformed
  // answer, trial after trial: refuse before anything is written.
  const needed = [...suites.flatMap(missingModelKeys), ...(e2ePlan ? missingE2eKeys(suites) : [])];
  const missingKeys = [...new Map(needed.map((k) => [`${k.who}\0${k.env}`, k])).values()];
  if (missingKeys.length > 0) {
    throw new Error(`cannot start: an API key this run needs is not set\n${missingKeys.map((k) => `  - ${describeMissingKey(k)}`).join("\n")}`);
  }

  // The answer key is unreadable while candidates run (src/core/answer-key.ts).
  const answerKey = await hideAnswerKey(suites[0].taskRoot, [...new Set(all.flatMap((s) => (s.itemsFile ? [s.itemsFile] : [])))]);
  // The outage gate is shared by every model call in the process: on for
  // the run (steps and e2e arms alike), off again after it, pauses forwarded
  // as run events.
  transportGate.configure({ maxPauseMs: (suites[0].outageWaitSeconds ?? DEFAULT_MAX_PAUSE_MS / 1000) * 1000 });
  const unsubscribeGate = transportGate.subscribe((e) => {
    if (e.type === "paused") emit({ type: "transport.paused", consecutive: e.consecutive, delayMs: e.delayMs, pausedMs: e.pausedMs });
    else if (e.type === "resumed") emit({ type: "transport.resumed", pausedMs: e.pausedMs });
    else emit({ type: "transport.gave_up", consecutive: e.consecutive, pausedMs: e.pausedMs });
  });
  try {
    const generatedAt = new Date().toISOString();
    const runName = suites[0].runName ?? suites[0].suiteId;
    const runId = `${runName}-${generatedAt.replace(/[:.]/g, "-")}`;
    const nested = suites.length > 1;
    // The workspace the spec belongs to, not the one the user is standing in:
    // a run is written beside its task, and reuse is scanned around it.
    const ws = await workspaceForSpec(suitePath);
    const root = path.join(runsRootFor(suites[0].taskRoot), runId);
    if (nested) await fs.mkdir(root, { recursive: true });

    const budget = new BudgetGuard(suites[0].budgetUsd);
    const halt = haltFor(suites[0]);
    const steps: WorkflowStepInput[] = [];
    let last: StepResult | null = null;
    let reusedByStep = 0;
    for (const suite of suites) {
      if (opts.signal?.aborted && last !== null) break;
      const layout = stepLayout(root, runId, suite.step, nested);
      const done = await executeSuite({
        suite,
        ws,
        emit,
        signal: opts.signal,
        outDir: layout.outDir,
        runId: layout.runId,
        html,
        reuse,
        generatedAt,
        budget,
        halt,
      });
      last = done;
      reusedByStep += done.reusedUsd;
      if (nested) {
        steps.push({
          id: suite.step,
          dir: layout.dir,
          operatingMode: done.recommendation.operating_mode,
          chosen: done.recommendation.chosen,
          firmness: done.recommendation.firmness,
          eligible: done.recommendation.eligible,
          gated: done.recommendation.filters.flatMap((f) => f.removed),
          trials: done.trials,
          ledger: done.ledger,
          gaps: await fs.readFile(path.join(layout.outDir, "GAPS.md"), "utf-8").catch(() => ""),
        });
      }
    }

    if (nested) {
      const chosenByStep = Object.fromEntries(steps.map((s) => [s.id, s.chosen]));
      // Cancelled before the arms: they would be two more chained generations, billed in full.
      const cancelledBeforeE2e = opts.signal?.aborted === true;
      const stoppedBefore = { budget: budget.stoppedEarly, halt: halt.tripped };
      const e2e = opts.skipE2e || cancelledBeforeE2e ? null : await maybeRunE2eValidation({ suites, root, runId, chosenByStep, emit, budget, halt, signal: opts.signal });
      const armStops = stoppedInArms(stoppedBefore, budget, halt, emit);
      const control = e2e?.control ?? null;
      const record = buildWorkflowRecord({
        protocolVersion: suites[0].protocolVersion ?? "0.3",
        runId,
        runName,
        steps,
        control: control ? workflowArm("control", control, control.candidate) : null,
        proposed: e2e?.proposed ? workflowArm("proposed", e2e.proposed) : null,
        validation: e2e?.validation ?? null,
        e2eJudgingUsd: e2e?.judge?.cost_usd ?? 0,
      });
      await fs.writeFile(path.join(root, "workflow.json"), JSON.stringify(record, null, 2), "utf-8");
      const skipped =
        opts.skipE2e && planE2e(suites)
          ? "\n- **end-to-end validation not run**: skipped with `--no-e2e`. Each step's pick stands on its own inputs; whether they work as a combination was not checked.\n"
          : cancelledBeforeE2e && planE2e(suites)
            ? "\n- **end-to-end validation not run**: the run was cancelled before the arms started. Each step's pick stands on its own inputs; whether they work as a combination was not checked.\n"
            : "";
      await fs.writeFile(path.join(root, "GAPS.md"), workflowGaps(steps, record.e2e_validation) + armStops.map((l) => `${l}\n`).join("") + skipped, "utf-8");
      if (html) await writeWorkflowReport(root);
      emit({
        type: "run.done",
        runId,
        dir: displayPath(root),
        steps: steps.map((s) => ({ id: s.id, chosen: s.chosen })),
        totalUsd: record.ledger.total,
        ...(reusedByStep > 0 ? { reusedUsd: reusedByStep } : {}),
        html,
        ...(e2eChain(suites) ? { chained: true } : {}),
        ...(e2e?.judge ? { e2eJudge: { wins: e2e.judge.wins, notJudged: e2e.judge.not_judged.length } } : {}),
      });
    }
    return last;
  } finally {
    unsubscribeGate();
    transportGate.configure({ maxPauseMs: 0 });
    await answerKey.restore();
  }
}
