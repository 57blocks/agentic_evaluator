/**
 * End-to-end workflow contracts (protocol §8).
 *
 * Independent per-step evaluation stays as-is. This module answers the two
 * questions §8 asks after selection:
 *   - control:    one candidate runs the chained steps from beginning to end;
 *   - validation: does the proposed per-step assignment beat that control by
 *                 at least the predeclared minimum meaningful difference?
 *
 * Pure. Never calls a model; re-running on the same arms is idempotent.
 */

import { decideOnFloors, unobservedSpend, type UnobservedSpend } from "./e2e-cost.js";
import { SCORE_EPSILON, type InputSigns, type PairedScores } from "./e2e-score.js";
import { directionality, percentile, rate, type Rate } from "./rates.js";
import type { CutShort, LostCases, RateBounds } from "./e2e-lost.js";
import { INFRA_COMPLETION_STATES } from "./states.js";
import { fmtP, signTestP, SIGNIFICANCE } from "./stats.js";
import type { CostSource, EvaluationResult, EvaluationState, OperatingMode, TaskOutcome } from "./types.js";

/**
 * v2: in highest-assurance, arms level on reliability are compared on the last check's score.
 * v3: a case the provider or a stopped run cut short is no longer the arm's failure (e2e-lost.ts).
 * v4: spend nobody observed is a gap, no longer $0 (e2e-cost.ts).
 */
export const VALIDATE_RULE_VERSION = "e2e-validate-v4" as const;
/** What a recorded verdict may carry: records keep the rule they were decided by. */
export type ValidateRuleVersion = "e2e-validate-v1" | "e2e-validate-v2" | "e2e-validate-v3" | typeof VALIDATE_RULE_VERSION;

/**
 * §8 step 3 also asks for every single-configuration workflow and the current
 * production workflow. This implementation runs the proposed combination and
 * the declared single-model control only; the rest are named, never implied.
 */
const ARMS_NOT_RUN: readonly string[] = [
  "single-configuration workflows other than the declared control",
  "the current production workflow",
];

export interface ChainStep {
  id: string;
  inputFrom?: string;
}

/** Linear chain following `input_from`, or null when the spec has no handoff. */
export function orderControlChain(steps: readonly ChainStep[]): string[] | null {
  const childOf = new Map<string, string>();
  for (const s of steps) {
    if (!s.inputFrom) continue;
    if (childOf.has(s.inputFrom)) return null;
    childOf.set(s.inputFrom, s.id);
  }
  if (childOf.size === 0) return null;

  const isChild = new Set(childOf.values());
  const roots = steps.filter((s) => childOf.has(s.id) && !isChild.has(s.id));
  if (roots.length !== 1) return null;

  const ordered = [roots[0].id];
  let cur = roots[0].id;
  while (childOf.has(cur)) {
    cur = childOf.get(cur)!;
    ordered.push(cur);
    if (ordered.length > steps.length) return null;
  }

  const onPath = new Set(ordered);
  for (const s of steps) {
    if (s.inputFrom && (!onPath.has(s.id) || !onPath.has(s.inputFrom))) return null;
  }
  return ordered;
}

/** Workflow outcome: any step failure fails the case; any undetermined stays undetermined. */
export function decideE2eOutcome(outcomes: readonly TaskOutcome[]): TaskOutcome {
  if (outcomes.length === 0) return "undetermined";
  if (outcomes.some((o) => o === "failure")) return "failure";
  if (outcomes.some((o) => o === "undetermined")) return "undetermined";
  return "success";
}

export interface E2eStepResult {
  id: string;
  /** The candidate that ran this step in this arm. */
  candidate: string;
  completion_state: import("./types.js").CompletionState;
  task_outcome: TaskOutcome;
  outcome_reasons: string[];
  cost_usd: number;
  /** "none": what it spent was not observed, or only in part. Absent on a step never started, and on older records. */
  cost_source?: CostSource;
  ms: number;
  input_sha: string;
  output_sha: string;
  checks: EvaluationResult[];
}

export interface E2eCase {
  input: string;
  trial: number;
  steps: E2eStepResult[];
  outcome: TaskOutcome;
  aborted: boolean;
}

/**
 * A case with no result that the arm did not cause: a step's provider refused
 * or failed it, or the run stopped before the step started. A failure before
 * that point is still a failure; a check that could not grade is not this.
 */
export function isLost(c: Pick<E2eCase, "outcome" | "steps">): boolean {
  return c.outcome === "undetermined" && c.steps.some((s) => INFRA_COMPLETION_STATES.has(s.completion_state));
}

/** One workflow-level assignment measured over the same cases as every other arm. */
export interface ArmRates {
  cases: number;
  success: number;
  failure: number;
  undetermined: number;
  task_success_rate: Rate;
  /** Successes over every case but the lost ones (`isLost`), as a step's reliability leaves out provider errors. */
  reliability: Rate;
  required_check_pass_rate: Rate;
  /** What was observed: a lower bound when `cost_unobserved` is set. */
  total_cost_usd: number;
  /** Whole-workflow cost divided by successful workflows; null when none succeeded, or when some of the spend was not observed. */
  cost_per_success: number | null;
  /** The step runs whose spend was not observed; absent when there are none. */
  cost_unobserved?: UnobservedSpend;
  /** With `cost_unobserved`: cost per success is at least this. */
  cost_per_success_floor?: number;
  p50_ms: number | null;
  p95_ms: number | null;
}

export function armRates(cases: readonly E2eCase[]): ArmRates {
  const success = cases.filter((c) => c.outcome === "success").length;
  const failure = cases.filter((c) => c.outcome === "failure").length;
  const undetermined = cases.length - success - failure;

  const checks = cases.flatMap((c) => c.steps.flatMap((s) => s.checks));
  const counted = (state: EvaluationState): number =>
    checks.filter((c) => c.state === state).length;

  const totalCost = cases.reduce((sum, c) => sum + c.steps.reduce((s, x) => s + x.cost_usd, 0), 0);
  const perSuccess = success > 0 ? totalCost / success : null;
  const unobserved = unobservedSpend(cases);
  const settled = cases.filter((c) => !isLost(c));
  const durations = settled
    .map((c) => c.steps.reduce((s, x) => s + x.ms, 0))
    .sort((a, b) => a - b);

  return {
    cases: cases.length,
    success,
    failure,
    undetermined,
    task_success_rate: rate(success, success + failure),
    reliability: rate(success, settled.length),
    required_check_pass_rate: rate(counted("pass"), counted("pass") + counted("fail")),
    total_cost_usd: totalCost,
    cost_per_success: unobserved ? null : perSuccess,
    ...(unobserved ? { cost_unobserved: unobserved } : {}),
    ...(unobserved && perSuccess !== null ? { cost_per_success_floor: perSuccess } : {}),
    p50_ms: percentile(durations, 0.5),
    p95_ms: percentile(durations, 0.95),
  };
}

export type StepAssignment = Record<string, string>;

/**
 * The combination §8 step 2 proposes: each chained step's chosen candidate.
 * A step with no chosen candidate blocks validation instead of being guessed.
 */
export function proposedAssignment(
  chain: readonly string[],
  chosenByStep: Readonly<Record<string, string | null>>,
): { assignment: StepAssignment } | { reason: string } {
  const assignment: StepAssignment = {};
  for (const id of chain) {
    const chosen = chosenByStep[id] ?? null;
    if (chosen === null) {
      return { reason: `step ${id} has no chosen candidate, so no combination can be validated` };
    }
    assignment[id] = chosen;
  }
  return { assignment };
}

export function sameAssignment(a: StepAssignment, b: StepAssignment): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => a[k] === b[k]);
}

export interface ValidationArm {
  arm_id: string;
  kind: "proposed" | "control";
  assignment: StepAssignment;
  cases: number;
  rates: ArmRates;
}

/**
 * Successes case by case, and (InputSigns) the same cases collapsed per input,
 * which is what the sign test reads: trials of one input are not independent
 * evidence.
 */
export interface PairedCounts extends InputSigns {
  compared: number;
  both_success: number;
  proposed_only: number;
  control_only: number;
  neither: number;
}

/** Same input and trial index in both arms; unmatched cases are not compared. */
export function pairCases(
  proposed: readonly E2eCase[],
  control: readonly E2eCase[],
): PairedCounts {
  const key = (c: E2eCase): string => `${c.input}#${c.trial}`;
  const byKey = new Map(control.map((c) => [key(c), c]));
  const counts = {
    compared: 0,
    both_success: 0,
    proposed_only: 0,
    control_only: 0,
    neither: 0,
  };
  // Per input: proposed successes minus control successes over matched trials.
  const margin = new Map<string, number>();
  for (const p of proposed) {
    const c = byKey.get(key(p));
    if (!c) continue;
    counts.compared += 1;
    const pOk = p.outcome === "success";
    const cOk = c.outcome === "success";
    if (pOk && cOk) counts.both_success += 1;
    else if (pOk) counts.proposed_only += 1;
    else if (cOk) counts.control_only += 1;
    else counts.neither += 1;
    margin.set(p.input, (margin.get(p.input) ?? 0) + Number(pOk) - Number(cOk));
  }
  const margins = [...margin.values()];
  const better = margins.filter((m) => m > 0).length;
  const worse = margins.filter((m) => m < 0).length;
  return {
    ...counts,
    inputs_proposed_better: better,
    inputs_control_better: worse,
    inputs_same: margins.length - better - worse,
    p_value: signTestP(better, worse),
  };
}

export interface ValidationThresholds {
  minimum_reliability: number | null;
  minimum_required_check_pass_rate: number | null;
}

export type ValidationVerdict = "adopt-combination" | "keep-control" | "not-validated";
export type ValidationFirmness = "firm" | "directional" | "needs-review";
/**
 * Why the control is kept. `no-mmd` is not a loss: the arms were compared but
 * the spec declared no difference that would count, so nothing was concluded.
 */
export type KeepControlCause = "same-as-control" | "proposed-fails-gates" | "no-mmd" | "below-mmd" | "not-better";

export interface ValidationDeltas {
  /** `check_score`: highest-assurance arms level on reliability, told apart by the last check's score. */
  metric: "cost_per_success" | "p50_ms" | "reliability" | "check_score";
  proposed: number | null;
  control: number | null;
  /** On cost, for an arm whose spend was not all observed: its figure is null, and at least this. */
  floors?: { proposed?: number; control?: number };
  /** Positive means the combination is better on this metric. */
  improvement: number | null;
  mmd: number | null;
  paired: PairedCounts | null;
  /** The last check's score in both arms, whatever the metric; absent when no case has one in both, and on older records. */
  scores?: PairedScores;
}

export interface E2eValidation {
  rule_version: ValidateRuleVersion;
  verdict: ValidationVerdict;
  firmness: ValidationFirmness;
  /** Set on keep-control; absent on records written before it existed. */
  cause?: KeepControlCause;
  operating_mode: string | null;
  thresholds: ValidationThresholds;
  assignment: StepAssignment | null;
  control_assignment: StepAssignment | null;
  deltas: ValidationDeltas | null;
  /** Comparisons the protocol asks for that this run did not execute. */
  not_compared: readonly string[];
  /** Cases without a result in each arm; absent when there are none, and on records from before v3. */
  lost?: { proposed: LostCases | null; control: LostCases };
  /** Step runs in each arm whose spend was not observed; absent when there are none, and on records from before v4. */
  cost_unobserved?: { proposed: UnobservedSpend | null; control: UnobservedSpend | null };
  /** Each step's pick when the arms ran; set once a later judging (`agenteval judge`) moved one. */
  picks_when_run?: Readonly<Record<string, string | null>>;
  reasons: string[];
}

export interface DecideValidationInput {
  mode: OperatingMode | string | null;
  mmd: number | null;
  thresholds: ValidationThresholds;
  /** Root test-set size; too few inputs can only support a directional claim (rates.directionality). */
  inputs: number;
  control: ValidationArm | null;
  proposed: ValidationArm | null;
  /** What is left to decide on when either arm lost cases; null when every case has a result. */
  cut?: CutShort | null;
  /** Over the cases both arms settled, as `scores`. */
  pairs?: PairedCounts;
  scores?: PairedScores | null;
  /** The proposed arm was not run because it is the control (verdict: keep-control). */
  blockedReason?: string;
  /** No combination could be formed or compared (verdict: not-validated). */
  notValidatedReason?: string;
}

const MODES: readonly OperatingMode[] = [
  "lowest-cost",
  "fastest-within-cost-ceiling",
  "highest-assurance",
];

function asMode(raw: string | null): OperatingMode | null {
  return MODES.find((m) => m === raw) ?? null;
}

function gateFailures(rates: ArmRates, t: ValidationThresholds): string[] {
  const out: string[] = [];
  if (t.minimum_reliability !== null) {
    const v = rates.reliability.value;
    if (v === null || v < t.minimum_reliability) {
      out.push(`reliability ${v ?? "undefined"} < ${t.minimum_reliability}`);
    }
  }
  if (t.minimum_required_check_pass_rate !== null) {
    const v = rates.required_check_pass_rate.value;
    if (v === null || v < t.minimum_required_check_pass_rate) {
      out.push(`required-check pass rate ${v ?? "undefined"} < ${t.minimum_required_check_pass_rate}`);
    }
  }
  return out;
}

/**
 * Whether an arm passes the gates. With cases lost it does only if it would
 * had they all failed, and fails only if it would had they all succeeded;
 * otherwise the question is open.
 */
function gateState(rates: ArmRates, bounds: RateBounds | undefined, t: ValidationThresholds): { state: "pass" | "fail" | "open"; failures: string[] } {
  const failures = gateFailures(rates, t);
  if (!bounds) return { state: failures.length > 0 ? "fail" : "pass", failures };
  if (gateFailures(bounds.best, t).length > 0) return { state: "fail", failures };
  return { state: gateFailures(bounds.worst, t).length > 0 ? "open" : "pass", failures: [] };
}

type RateMetric = Exclude<ValidationDeltas["metric"], "check_score">;

function metricFor(mode: OperatingMode): RateMetric {
  if (mode === "lowest-cost") return "cost_per_success";
  if (mode === "fastest-within-cost-ceiling") return "p50_ms";
  return "reliability";
}

function readMetric(rates: ArmRates, metric: RateMetric): number | null {
  if (metric === "cost_per_success") return rates.cost_per_success;
  if (metric === "p50_ms") return rates.p50_ms;
  return rates.reliability.value;
}

function shell(input: DecideValidationInput, mode: OperatingMode | null): Omit<E2eValidation, "verdict" | "firmness" | "deltas" | "reasons"> {
  return {
    rule_version: VALIDATE_RULE_VERSION,
    not_compared: ARMS_NOT_RUN,
    operating_mode: mode ?? (typeof input.mode === "string" ? input.mode : null),
    thresholds: input.thresholds,
    assignment: input.proposed?.assignment ?? null,
    control_assignment: input.control?.assignment ?? null,
  };
}

/** Does a sign test over inputs back the verdict's direction? */
function backedByInputs(paired: InputSigns | null, proposedBetter: boolean): { firm: boolean; reason: string } {
  if (paired === null) return { firm: false, reason: "no paired cases, so no sign test over inputs" };
  const forVerdict = proposedBetter ? paired.inputs_proposed_better : paired.inputs_control_better;
  const against = proposedBetter ? paired.inputs_control_better : paired.inputs_proposed_better;
  const firm = paired.p_value < SIGNIFICANCE && forVerdict > against;
  return {
    firm,
    reason: `the arms differ on ${paired.inputs_proposed_better + paired.inputs_control_better} input(s) (${paired.inputs_proposed_better} favour the combination, ${paired.inputs_control_better} the control; sign test p ${fmtP(paired.p_value)}), too few to tell them apart`,
  };
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

/** A cheaper or faster chain may deliver less: the mode does not weigh that, so the reader is told. */
function lowerScoreNote(scores: PairedScores | null, mode: OperatingMode): string[] {
  if (scores === null || mode === "highest-assurance" || scores.control - scores.proposed <= SCORE_EPSILON) return [];
  return [
    `the combination's delivery scores lower on ${scores.step}'s check (${pct(scores.proposed)} versus ${pct(scores.control)} for the control, ${scores.compared} case(s)); ${mode} does not rank on that score`,
  ];
}

type Decision = Pick<E2eValidation, "verdict" | "cause" | "firmness" | "deltas" | "reasons">;

/** Whether a gap is one the spec counts: any gap when no difference is declared, else at least that share. */
function counts(gap: number, share: number | null): boolean {
  return Math.abs(gap) > SCORE_EPSILON && Math.abs(gap) >= (share ?? 0) - SCORE_EPSILON;
}

/**
 * highest-assurance, in the order select.ts ranks a step's candidates:
 * reliability, then the last check's score when the arms are level on it. A
 * declared minimum meaningful difference is a share here (0–1): a smaller gap
 * counts as level. Level on both keeps the control. Firm only when a sign
 * test over inputs backs whichever of the two decided.
 */
function decideAssurance(deltas: ValidationDeltas, scores: PairedScores | null, firmness: ValidationFirmness): Decision {
  const share = deltas.mmd !== null && deltas.mmd >= 0 && deltas.mmd <= 1 ? deltas.mmd : null;
  const reliability = `${deltas.proposed} versus ${deltas.control}`;
  const improvement = deltas.improvement ?? 0;
  const conclude = (adopt: boolean, signs: InputSigns | null, decided: ValidationDeltas, reasons: string[]): Decision => {
    const backed = backedByInputs(signs, adopt);
    const short = !adopt && (decided.improvement ?? 0) > SCORE_EPSILON;
    return {
      verdict: adopt ? "adopt-combination" : "keep-control",
      ...(adopt ? {} : { cause: short ? ("below-mmd" as const) : ("not-better" as const) }),
      firmness: backed.firm ? firmness : "directional",
      deltas: decided,
      reasons: backed.firm ? reasons : [...reasons, backed.reason],
    };
  };

  if (counts(improvement, share) || scores === null || scores.left_out > 0) {
    const adopt = improvement > 0 && counts(improvement, share);
    const lead = adopt
      ? `the combination reaches reliability ${reliability} for the control`
      : improvement > SCORE_EPSILON
        ? `the combination's gain in reliability (${reliability}) is below the declared minimum meaningful difference ${share}`
        : `the combination does not exceed the control on reliability (${reliability})`;
    const partial = !counts(improvement, share) && scores !== null
      ? [`the check score was not used: ${scores.left_out} of ${scores.compared + scores.left_out} case(s) lack a scored ${scores.step} check in at least one arm`]
      : [];
    return conclude(adopt, deltas.paired, deltas, [lead, ...partial]);
  }

  const gap = scores.proposed - scores.control;
  const adopt = gap > 0 && counts(gap, share);
  const within = share !== null && share > 0 ? ` (a gap below the declared minimum meaningful difference ${share} counts as level)` : "";
  const versus = `${pct(scores.proposed)} versus ${pct(scores.control)}`;
  const outcome = adopt ? "scores higher" : gap > SCORE_EPSILON ? "scores higher by less than that" : "does not score higher";
  const lead = `the arms are level on reliability (${reliability})${within}, and the combination ${outcome} on ${scores.step}'s check (${versus})`;
  return conclude(adopt, scores, { ...deltas, metric: "check_score", proposed: scores.proposed, control: scores.control, improvement: gap }, [lead]);
}

/**
 * Protocol §8: a combination is superior only when the end-to-end evidence
 * shows an improvement at least as large as the predeclared minimum meaningful
 * difference. Anything weaker keeps the control.
 */
export function decideValidation(input: DecideValidationInput): E2eValidation {
  const decided = decide(input);
  const summary = input.cut?.summary;
  if (summary === undefined || decided.reasons.some((r) => r.includes(summary))) return decided;
  return { ...decided, reasons: [...decided.reasons, `${summary}; those cases are left out of the comparison`] };
}

function decide(input: DecideValidationInput): E2eValidation {
  const mode = asMode(typeof input.mode === "string" ? input.mode : null);
  const base = shell(input, mode);
  const stop = (
    verdict: ValidationVerdict,
    firmness: ValidationFirmness,
    reason: string,
    deltas: ValidationDeltas | null = null,
  ): E2eValidation => ({ ...base, verdict, firmness, deltas, reasons: [reason] });

  if (input.notValidatedReason) return stop("not-validated", "needs-review", input.notValidatedReason);
  if (input.blockedReason) return { ...stop("keep-control", "directional", input.blockedReason), cause: "same-as-control" };
  if (!input.control) return stop("not-validated", "needs-review", "no single-model control arm was run");
  if (!input.proposed) return stop("not-validated", "needs-review", "no proposed combination arm was run");
  if (!mode) {
    return stop(
      "not-validated",
      "needs-review",
      input.mode ? `unknown operating_mode "${input.mode}"` : "no operating_mode declared for the chained steps",
    );
  }

  const reasons: string[] = [];
  const cut = input.cut ?? null;
  const proposedGate = gateState(input.proposed.rates, cut?.proposed, input.thresholds);
  const controlGate = gateState(input.control.rates, cut?.control, input.thresholds);
  const proposedFails = proposedGate.failures;
  const controlFails = controlGate.failures;

  const metric = metricFor(mode);
  const compared = { proposed: cut?.settled.proposed ?? input.proposed.rates, control: cut?.settled.control ?? input.control.rates };
  const p = readMetric(compared.proposed, metric);
  const c = readMetric(compared.control, metric);
  const improvement =
    p === null || c === null ? null : metric === "reliability" ? p - c : c - p;
  const paired = input.pairs ?? null;
  const deltas: ValidationDeltas = { metric, proposed: p, control: c, improvement, mmd: input.mmd, paired, ...(input.scores ? { scores: input.scores } : {}) };
  // Said wherever the combination is adopted on something other than its score.
  const worseScore = lowerScoreNote(input.scores ?? null, mode);

  const sample = directionality(input.inputs, input.mmd);
  // What is missing could have gone either way, so nothing said without it is settled.
  const firmness: ValidationFirmness = sample.directional || cut ? "directional" : "firm";

  if (proposedFails.length > 0 && controlFails.length > 0) {
    reasons.push(`neither arm passes the workflow eligibility gates (proposed: ${proposedFails.join("; ")}; control: ${controlFails.join("; ")})`);
    return { ...base, verdict: "not-validated", firmness: "needs-review", deltas, reasons };
  }
  const open = [proposedGate.state === "open" ? "the combination" : null, controlGate.state === "open" ? "the control" : null].filter((w) => w !== null);
  if (cut && open.length > 0) {
    reasons.push(`${cut.summary}, and whether ${open.join(" and ")} would pass the workflow eligibility gates depends on them`);
    return { ...base, verdict: "not-validated", firmness: "needs-review", deltas, reasons };
  }
  if (cut && cut.settled.proposed.cases === 0) {
    reasons.push(`${cut.summary}: no case has a result in both`);
    return { ...base, verdict: "not-validated", firmness: "needs-review", deltas, reasons };
  }
  if (proposedFails.length > 0) {
    reasons.push(`the proposed combination fails the workflow eligibility gates: ${proposedFails.join("; ")}`);
    return { ...base, verdict: "keep-control", cause: "proposed-fails-gates", firmness, deltas, reasons };
  }
  if (controlFails.length > 0) {
    reasons.push(`the single-model control fails the workflow eligibility gates (${controlFails.join("; ")}) while the proposed combination passes them`, ...worseScore);
    return { ...base, verdict: "adopt-combination", firmness, deltas, reasons };
  }

  const onFloors = metric === "cost_per_success" ? decideOnFloors(compared.proposed, compared.control, input.mmd) : null;
  if (onFloors) {
    const { reason, ...concluded } = onFloors;
    const adopted = concluded.verdict === "adopt-combination";
    const floors = {
      ...(compared.proposed.cost_per_success_floor !== undefined ? { proposed: compared.proposed.cost_per_success_floor } : {}),
      ...(compared.control.cost_per_success_floor !== undefined ? { control: compared.control.cost_per_success_floor } : {}),
    };
    return { ...base, ...concluded, firmness: concluded.verdict === "not-validated" ? "needs-review" : firmness, deltas: { ...deltas, floors }, reasons: [reason, ...(adopted ? worseScore : [])] };
  }
  if (improvement === null) {
    reasons.push(`${metric} is undefined for the proposed combination or the control`);
    return { ...base, verdict: "not-validated", firmness: "needs-review", deltas, reasons };
  }

  if (metric === "reliability") return { ...base, ...decideAssurance(deltas, input.scores ?? null, firmness) };

  if (input.mmd === null) {
    reasons.push(
      `the combination ${improvement > 0 ? "improves" : "does not improve"} ${metric} by ${improvement}, but no minimum meaningful difference was predeclared, so superiority cannot be concluded`,
    );
    return { ...base, verdict: "keep-control", cause: "no-mmd", firmness: "directional", deltas, reasons };
  }
  if (improvement < input.mmd) {
    reasons.push(
      `the improvement in ${metric} versus the control is ${improvement}, below the declared minimum meaningful difference ${input.mmd}`,
    );
    return { ...base, verdict: "keep-control", cause: "below-mmd", firmness, deltas, reasons };
  }
  reasons.push(
    `the combination improves ${metric} by ${improvement} versus the control, at or above the declared minimum meaningful difference ${input.mmd}`,
    ...worseScore,
  );
  return { ...base, verdict: "adopt-combination", firmness, deltas, reasons };
}
