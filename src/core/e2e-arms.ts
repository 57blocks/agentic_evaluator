/**
 * The end-to-end arms (protocol §8, step 3).
 *
 * One arm = one candidate per step, run over the same (input, trial) cases.
 * The control arm runs the declared `control_candidate` across the whole
 * chain; the proposed arm runs whatever each step's recommendation chose.
 * Only an improvement of at least the declared minimum meaningful difference
 * adopts the combination — and when the two assignments are identical the
 * second arm is not run at all, because paying twice for the same answer
 * would not make it more true.
 */

import fs from "node:fs/promises";
import path from "node:path";
import {
  decideValidation,
  pairCases,
  proposedAssignment,
  sameAssignment,
  type E2eValidation,
  type StepAssignment,
  type ValidationArm,
  type ValidationThresholds,
} from "../canon/e2e.js";
import { cutShort, lostIn, settledInBoth } from "../canon/e2e-lost.js";
import { pairScores } from "../canon/e2e-score.js";
import {
  constantAssignment,
  runChainArm,
  type E2eArmGenerate,
  type E2eArmReport,
  type E2eControlReport,
  type E2eGeneration,
} from "../e2e-control.js";
import { TSC_CHECK_ID } from "../check.js";
import { openTrace } from "../canon/trace.js";
import { checkDetail } from "../canon/adapt.js";
import { completionOf, defOf, errorRecord, generateOne, noteEvidenceIncomplete, readInput, safeName } from "./generate.js";
import { loadPromptTemplate } from "./execute.js";
import { fixturePath } from "./fixture.js";
import { caseKey, judgeDeliveries, type Deliveries, type E2eJudgement } from "./e2e-judge.js";
import { e2eArmChain, e2eChain, e2eRootInputs } from "./plan.js";
import type { RunEventSink } from "./events.js";
import { resolveEligibility } from "../canon/select.js";
import type { BudgetGuard } from "../canon/budget.js";
import { haltCause, haltSkipReason, type ProviderErrorHalt } from "../canon/halt.js";
import type { EligibilityThresholds } from "../canon/types.js";
import type { Suite } from "../types.js";

export interface E2eArms {
  control: E2eControlReport | null;
  proposed: E2eArmReport | null;
  validation: E2eValidation | null;
  /** workflow.e2e.judge on the two arms' deliveries, when declared and both ran. */
  judge?: E2eJudgement | null;
}

/** The workflow must clear the strictest gate any chained step declares. */
export function workflowThresholds(chain: readonly Suite[]): ValidationThresholds {
  const declared = chain.map((s) => resolveEligibility(s.requiredChecks ?? [], s.eligibility));
  const strictest = (pick: (t: EligibilityThresholds) => number | null): number | null => {
    const values = declared.map(pick).filter((v): v is number => v !== null);
    return values.length === 0 ? null : Math.max(...values);
  };
  return {
    minimum_reliability: strictest((t) => t.minimum_reliability),
    minimum_required_check_pass_rate: strictest((t) => t.minimum_required_check_pass_rate),
  };
}

/** One comparison needs one mode; disagreeing steps leave the workflow unvalidated. */
export function workflowMode(chain: readonly Suite[]): { mode: string } | { reason: string } {
  const modes = [...new Set(chain.map((s) => s.operatingMode ?? "(none)"))];
  if (modes.length > 1) {
    return { reason: `chained steps declare different operating modes (${modes.join(", ")})` };
  }
  if (modes[0] === "(none)") {
    return { reason: "no operating_mode declared on the chained steps" };
  }
  return { mode: modes[0] };
}

/** Generation for one arm: its own check work dirs and its own trace file. */
async function openArmRunner(params: {
  armId: string;
  chain: Suite[];
  root: string;
  runId: string;
  emit: RunEventSink;
  budget?: BudgetGuard;
  halt?: ProviderErrorHalt;
  /** Cancelled: cases not yet started are not generated, like a budget stop. */
  signal?: AbortSignal;
}): Promise<{ outDir: string; generate: E2eArmGenerate; close: () => Promise<unknown> }> {
  const { armId, chain, root, runId, emit, budget, halt, signal } = params;
  const outDir = path.join(root, armId);
  await fs.mkdir(outDir, { recursive: true });
  const trace = await openTrace(outDir, `${runId}/${armId}`);
  const promptByStep = new Map<string, string>();
  for (const step of chain) {
    promptByStep.set(step.step, (await loadPromptTemplate(step, step.producer ?? "prompt")).promptTpl);
  }

  const notStarted = (why: string): E2eGeneration => ({ completion_state: "cancelled", completion_reason: why, text: "", artifacts: [], cost_usd: 0, ms: 0, checks: [] });

  const generate: E2eArmGenerate = async function (step, candidate, inputSlug, inputText, trial, seed) {
    const def = defOf(step, candidate);
    const checkWorkDir = path.join(outDir, "checks", `${safeName(step.step)}__${inputSlug}__t${trial}`);
    // The run's budget covers the arms too: past it, a step is not started,
    // and the case is undetermined rather than failed. A cancel is the same
    // stop, by hand.
    if (signal?.aborted || (budget && !budget.allows("generation"))) {
      emit({ type: "trial", step: step.step, candidate, input: inputSlug, trial, state: "skipped" });
      return notStarted(signal?.aborted ? "the run was cancelled" : "the spending limit was reached");
    }
    // So does the provider-error halt: a dead network ends the arms too.
    if (halt && !halt.allows("generation")) {
      emit({ type: "trial", step: step.step, candidate, input: inputSlug, trial, state: "skipped", skipReason: haltSkipReason(halt.trippedBy) });
      return notStarted(`the run halted on ${haltCause(halt.trippedBy)}`);
    }
    try {
      const g = await generateOne({
        suite: step,
        producer: step.producer ?? "prompt",
        promptTpl: promptByStep.get(step.step) ?? "",
        inputSlug,
        inputText,
        def,
        temperature: def.generation_settings?.temperature ?? step.temperature ?? 0.3,
        timeoutMs: step.timeoutMs ?? 120_000,
        checkWorkDir,
        trace: trace.emit,
        traceContext: { phase: armId, candidate, step: step.step, input: inputSlug, trial },
        // A handed-over step starts from the previous step's files, never its own fixture.
        ...(seed ? { seedFiles: seed } : { fixtureDir: fixturePath(step, inputSlug) }),
      });
      const verdict = completionOf(def, g, step);
      // Refused by its provider, the agent left nothing of its own to grade.
      const checks =
        g.checkState === undefined || verdict.state === "provider_error"
          ? []
          : [{ evaluator: step.check?.id ?? TSC_CHECK_ID, version: g.checkVersion ?? "unknown", state: g.checkState, ...checkDetail(g) }];
      budget?.add(g.costUsd + (g.retryCostUsd ?? 0));
      halt?.record(verdict.state, { candidate });
      halt?.recordCheck(checks[0]?.state);
      const why = verdict.state === "success" ? {} : verdict.state === "provider_error" ? { error: verdict.reason } : { reason: verdict.reason };
      emit({ type: "trial", step: step.step, candidate, input: inputSlug, trial, state: verdict.state, ...why, ms: g.ms, costUsd: g.costUsd, costSource: g.costSource });
      return {
        completion_state: verdict.state,
        ...(verdict.state === "success" ? {} : { completion_reason: verdict.reason }),
        text: g.text,
        artifacts: g.artifacts,
        cost_usd: g.costUsd,
        cost_source: g.costSource,
        ms: g.ms,
        checks,
      };
    } catch (err) {
      const rec = errorRecord({ inputSlug, inputText, candidate, def, trial, hash: "" }, err);
      // A trial that failed was still billed: it counts toward the limit, as in a step.
      budget?.add(rec.costUsd + (rec.retryCostUsd ?? 0));
      halt?.record(rec.completionState ?? "answered", { candidate });
      emit({ type: "trial", step: step.step, candidate, input: inputSlug, trial, state: rec.completionState ?? "error", error: rec.error });
      return {
        completion_state: rec.completionState ?? "malformed",
        ...(rec.error ? { completion_reason: rec.error } : {}),
        text: "",
        artifacts: [],
        cost_usd: rec.costUsd,
        cost_source: rec.costSource ?? "none",
        ms: rec.ms,
        checks: [],
      };
    }
  };

  const close = async (): Promise<number> => {
    const rows = await trace.close();
    const failure = trace.failure();
    if (failure) await noteEvidenceIncomplete(outDir, failure);
    return rows;
  };
  return { outDir, generate, close };
}

function validationArm(
  report: E2eArmReport,
  kind: "proposed" | "control",
): ValidationArm {
  return {
    arm_id: report.arm_id,
    kind,
    assignment: report.assignment,
    cases: report.cases.length,
    rates: report.rates,
  };
}

/** The verdict, with the cases neither arm is to blame for counted beside it. */
function withLost(validation: E2eValidation, control: E2eArmReport, proposed: E2eArmReport | null): E2eValidation {
  const lost = { proposed: proposed ? lostIn(proposed.cases) : null, control: lostIn(control.cases) };
  return lost.control.lost + (lost.proposed?.lost ?? 0) === 0 ? validation : { ...validation, lost };
}

/** The verdict, with the step runs whose spend nobody saw counted beside it. */
function withUnobserved(validation: E2eValidation, control: E2eArmReport, proposed: E2eArmReport | null): E2eValidation {
  const spend = { proposed: proposed?.rates.cost_unobserved ?? null, control: control.rates.cost_unobserved ?? null };
  return spend.proposed || spend.control ? { ...validation, cost_unobserved: spend } : validation;
}

/**
 * Protocol §8 step 3: run the single-model control and, when the step-level
 * recommendations propose a different combination, run that combination over
 * the same cases and decide whether it may be adopted.
 */
export async function maybeRunE2eValidation(params: {
  emit: RunEventSink;
  suites: Suite[];
  root: string;
  runId: string;
  chosenByStep: Record<string, string | null>;
  budget?: BudgetGuard;
  halt?: ProviderErrorHalt;
  signal?: AbortSignal;
}): Promise<E2eArms | null> {
  const { suites, root, runId, chosenByStep, emit, budget, halt, signal } = params;
  const declared = e2eChain(suites);
  if (!declared) return null;
  const chain = e2eArmChain(declared);
  const controlCandidate = chain[0].controlCandidate;
  if (!controlCandidate) return null;

  const rootInputs = await Promise.all(
    e2eRootInputs(chain[0]).map(async (slug) => ({ slug, text: await readInput(slug, chain[0].taskRoot) })),
  );
  const trials = chain[0].trials ?? 2;

  // What each arm's last step delivered, per case, for the e2e judge.
  const deliveries: Record<string, Deliveries> = {};
  const lastStep = chain[chain.length - 1]!.step;
  const runArm = async (
    armId: string,
    armKind: "proposed" | "control",
    assignment: StepAssignment,
  ): Promise<E2eArmReport> => {
    const opened = await openArmRunner({ armId, chain, root, runId, emit, budget, halt, signal });
    const delivered: Deliveries = new Map();
    deliveries[armId] = delivered;
    const runner = {
      ...opened,
      generate: (async (step, candidate, inputSlug, inputText, trial, seed) => {
        const g = await opened.generate(step, candidate, inputSlug, inputText, trial, seed);
        if (step.step === lastStep && g.completion_state === "success") delivered.set(caseKey(inputSlug, trial), g.artifacts);
        return g;
      }) as E2eArmGenerate,
    };
    emit({ type: "e2e.arm.start", armId, assignment: { ...assignment } });
    try {
      return await runChainArm({
        armId,
        armKind,
        assignment,
        chain,
        rootInputs,
        trials,
        generate: runner.generate,
      });
    } finally {
      await runner.close();
    }
  };

  const controlAssignment = constantAssignment(chain, controlCandidate);
  const controlArm = await runArm("e2e-control", "control", controlAssignment);
  const control: E2eControlReport = {
    ...controlArm,
    arm_kind: "control",
    kind: "single-model-e2e-control",
    candidate: controlCandidate,
  };
  const controlJson = JSON.stringify(control, null, 2);
  await fs.writeFile(path.join(root, "e2e-control", "e2e-control.json"), controlJson, "utf-8");
  await fs.writeFile(path.join(root, "e2e-control.json"), controlJson, "utf-8");
  emit({
    type: "e2e.arm.done",
    armId: "e2e-control",
    candidate: controlCandidate,
    success: control.totals.success,
    failure: control.totals.failure,
    undetermined: control.totals.undetermined,
    lost: lostIn(control.cases).lost,
  });

  const chainIds = chain.map((s) => s.step);
  const proposal = proposedAssignment(chainIds, chosenByStep);
  const mode = workflowMode(chain);
  const thresholds = workflowThresholds(chain);
  const shared = {
    mmd: chain[0].mmd ?? null,
    thresholds,
    inputs: rootInputs.length,
    control: validationArm(control, "control"),
  };

  let proposed: E2eArmReport | null = null;
  let validation: E2eValidation;
  if ("reason" in proposal) {
    validation = decideValidation({ ...shared, mode: null, proposed: null, notValidatedReason: proposal.reason });
  } else if ("reason" in mode) {
    validation = decideValidation({ ...shared, mode: null, proposed: null, notValidatedReason: mode.reason });
  } else if (sameAssignment(proposal.assignment, controlAssignment)) {
    validation = decideValidation({
      ...shared,
      mode: mode.mode,
      proposed: null,
      blockedReason: `the proposed combination is the single-model control (${controlCandidate}); no second arm was run`,
    });
  } else {
    proposed = await runArm("e2e-proposed", "proposed", proposal.assignment);
    await fs.writeFile(
      path.join(root, "e2e-proposed", "e2e-proposed.json"),
      JSON.stringify(proposed, null, 2),
      "utf-8",
    );
    emit({
      type: "e2e.arm.done",
      armId: "e2e-proposed",
      success: proposed.totals.success,
      failure: proposed.totals.failure,
      undetermined: proposed.totals.undetermined,
      lost: lostIn(proposed.cases).lost,
    });
    const settled = settledInBoth(proposed.cases, control.cases);
    validation = decideValidation({
      ...shared,
      mode: mode.mode,
      proposed: validationArm(proposed, "proposed"),
      cut: cutShort(proposed.cases, control.cases, chainIds),
      pairs: pairCases(settled.proposed, settled.control),
      scores: pairScores(settled.proposed, settled.control, lastStep),
    });
  }
  validation = withUnobserved(withLost(validation, control, proposed), control, proposed);

  const judgeConfig = chain[0].e2eJudge;
  const judge =
    judgeConfig && proposed
      ? await judgeDeliveries({
          root: chain[0],
          config: judgeConfig,
          control: deliveries["e2e-control"] ?? new Map(),
          proposed: deliveries["e2e-proposed"] ?? new Map(),
          ...(budget ? { budget } : {}),
          ...(halt ? { halt } : {}),
        })
      : null;

  await fs.writeFile(
    path.join(root, "e2e-validation.json"),
    JSON.stringify(judge ? { ...validation, judge } : validation, null, 2),
    "utf-8",
  );
  emit({ type: "e2e.validated", verdict: validation.verdict, firmness: validation.firmness, reason: validation.reasons[0] ?? "" });
  return { control, proposed, validation, judge };
}

/**
 * Run a spec (one or more independent steps).
 * Single-step output layout is unchanged. Multi-step writes each step under
 * runs/<runId>/<stepId>/ plus workflow.json at the root (no handoff).
 * When steps declare input_from, the end-to-end validation pass runs after the
 * independent eval: the single-model control arm, the proposed combination arm
 * when the step recommendations differ from it, and the verdict that decides
 * whether the combination may be adopted (e2e-validation.json).
 */
