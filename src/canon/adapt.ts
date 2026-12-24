/**
 * Adapter: harness records → canonical rows. Pure.
 *
 * The harness keeps its own RunRecord / Judgement / ScoreRecord so `aggregate`
 * and the legacy report stay byte-for-byte reproducible; this module derives
 * the protocol-shaped rows from them plus the evaluator failures the legacy
 * path used to drop.
 */

import type { JudgedPair } from "../judge.js";
import type { RunRecord, ScoreRecord, Winner } from "../types.js";
import { decideTaskOutcome } from "./success.js";
import { nonZeroExitReason } from "./states.js";
import type { CheckCell, DimensionDetail, EvaluationRow, TrialRow } from "./rows.js";
import type { EvaluatorUsage } from "./usage.js";
import type { SuccessCriteria } from "./types.js";
import { voteDetail } from "./votes.js";

export interface ScoredRecord extends ScoreRecord {
  usage: EvaluatorUsage;
  /** The question asked (canon/verdict-key.ts), and the run its answer was taken from when it was not asked again. */
  verdictKey?: string;
  reusedFrom?: string;
}

export interface PairFailure {
  input: string;
  a: string;
  b: string;
  message: string;
  usage: EvaluatorUsage;
}

export interface TrialFailure {
  candidate: string;
  input: string;
  trial: number;
  message: string;
  usage: EvaluatorUsage;
}

export interface SkippedPair {
  input: string;
  a: string;
  b: string;
  reason: string;
}

export interface EvaluatorVersions {
  check: string | null;
  pairwise: string;
  absolute: string;
}

export interface AdaptInput {
  runId: string;
  step: string;
  requiredChecks: readonly string[];
  successCriteria?: SuccessCriteria;
  checkId: string;
  pairwiseId: string;
  absoluteId: string;
  versions: EvaluatorVersions;
  records: readonly RunRecord[];
  judgements: readonly JudgedPair[];
  judgeFailures: readonly PairFailure[];
  skippedPairs: readonly SkippedPair[];
  scores: readonly ScoredRecord[];
  scoreFailures: readonly TrialFailure[];
}

const EVIDENCE_CHARS = 600;

/** What a check said beyond pass or fail, as every record keeps it. */
export function checkDetail(r: { checkOutput?: string; checkReason?: string; checkScore?: number }): { evidence?: string; reason?: string; score?: number } {
  return {
    ...(r.checkOutput ? { evidence: r.checkOutput.slice(0, EVIDENCE_CHARS) } : {}),
    ...(r.checkReason ? { reason: r.checkReason } : {}),
    ...(r.checkScore !== undefined ? { score: r.checkScore } : {}),
  };
}

/** The legacy pairwise path judges only the first ok output per (candidate, input). */
function representativeTrial(records: readonly RunRecord[], candidate: string, input: string): number | null {
  const hit = records.find((r) => r.candidate === candidate && r.inputSlug === input && r.status === "ok" && r.text.trim() !== "");
  return hit ? hit.trial : null;
}

function checkCells(input: AdaptInput, r: RunRecord): Record<string, CheckCell> {
  if (!input.requiredChecks.includes(input.checkId) || r.checkState === undefined) return {};
  return {
    [input.checkId]: {
      state: r.checkState,
      version: r.checkVersion ?? input.versions.check ?? "unknown",
      ...checkDetail(r),
      ...(r.checkMeasures !== undefined ? { measures: r.checkMeasures } : {}),
      ...(r.checkParts !== undefined ? { parts: r.checkParts } : {}),
    },
  };
}

function pairwiseFor(input: AdaptInput, r: RunRecord): TrialRow["judge"]["pairwise"] {
  if (representativeTrial(input.records, r.candidate, r.inputSlug) !== r.trial) return null;
  const mine = input.judgements.filter((j) => j.inputSlug === r.inputSlug && (j.a === r.candidate || j.b === r.candidate));
  if (mine.length === 0) return null;
  return mine.map((j) => {
    const side: Winner = j.a === r.candidate ? "a" : "b";
    const resolved = j.overall.resolved === "tie" ? "tie" : j.overall.resolved === side ? "win" : "loss";
    return { vs: j.a === r.candidate ? j.b : j.a, resolved };
  });
}

export function toTrialRows(input: AdaptInput): TrialRow[] {
  return input.records.map((r) => {
    const completion = r.completionState ?? (r.status === "ok" ? "success" : "malformed");
    const checks = checkCells(input, r);
    const decision = decideTaskOutcome({
      criteria: input.successCriteria,
      requiredChecks: input.requiredChecks,
      completion,
      completionReason: r.completionReason ?? nonZeroExitReason(r.finishReason),
      checks: Object.entries(checks).map(([evaluator, c]) => ({ evaluator, version: c.version, state: c.state, reason: c.reason })),
    });
    const score = input.scores.find((s) => s.candidate === r.candidate && s.inputSlug === r.inputSlug && s.trial === r.trial);
    return {
      run: input.runId,
      step: input.step,
      candidate: r.candidate,
      model_ref: r.modelRef ?? r.candidate,
      deployment_ref: r.deploymentRef ?? null,
      input: r.inputSlug,
      trial: r.trial,
      trial_hash: r.trialHash ?? "",
      completion_state: completion,
      truncated: r.truncated ?? false,
      task_outcome: decision.outcome,
      outcome_reasons: decision.reasons,
      rule_version: decision.ruleVersion,
      checks,
      judge: {
        pairwise: pairwiseFor(input, r),
        absolute_overall: score?.overall ?? null,
        absolute_dimensions: score ? { ...score.dimensions } : null,
      },
      cost: {
        generation: r.costUsd,
        retry: r.retryCostUsd ?? 0,
        source: r.costSource ?? (r.costUsd > 0 ? "provider-reported" : "none"),
      },
      tokens: { prompt: r.promptTokens, completion: r.completionTokens, cached: r.cachedTokens ?? null },
      ms: r.ms,
      isolation: r.isolation ?? null,
      agent: r.agent ?? null,
      ...(r.traceError !== undefined ? { agent_error: r.traceError } : {}),
      ttft_ms: null,
      cache: null,
      finish_reason: r.finishReason ?? null,
      ...(r.completionReason ? { completion_reason: r.completionReason } : {}),
      error: r.error ?? null,
      legacy_status: r.status,
      legacy_check_passed: r.checkPassed ?? null,
      reused_from: r.reusedFrom ?? null,
    };
  });
}

/** What `--reuse` matches a judge row on, and where a reused one came from. */
export const verdictSource = (v: { verdictKey?: string; reusedFrom?: string }): Pick<EvaluationRow, "verdict_key" | "reused_from"> => ({
  ...(v.verdictKey ? { verdict_key: v.verdictKey } : {}),
  ...(v.reusedFrom ? { reused_from: v.reusedFrom } : {}),
});

const costOf = (u: EvaluatorUsage): EvaluationRow["cost"] => ({
  usd: u.costUsd,
  retry_usd: u.retryCostUsd,
  source: u.costSource,
  calls: u.calls,
});

/** A judged pair as its row, for a run and `agenteval judge` alike. */
export function pairRow(j: JudgedPair, base: Pick<EvaluationRow, "run" | "step" | "evaluator" | "version">): EvaluationRow {
  const detail = Object.entries(j.dimensions).map(([k, v]): [string, DimensionDetail] => [
    k,
    { forward: v.forward, reverse: v.reverse, resolved: v.resolved, ...(v.reason ? { reason: v.reason } : {}) },
  ]);
  return {
    ...base,
    state: "pass",
    subject: { kind: "pair", a: j.a, b: j.b, input: j.inputSlug },
    dimensions: Object.fromEntries(detail.map(([k, d]) => [k, d.resolved])),
    dimension_detail: Object.fromEntries(detail),
    overall: j.overall.resolved,
    overall_detail: { forward: j.overall.forward, reverse: j.overall.reverse, resolved: j.overall.resolved },
    ...(j.votes ? { votes: j.votes.map(voteDetail) } : {}),
    ...verdictSource(j),
    evidence: j.overall.reason,
    cost: costOf(j.usage),
    ms: j.usage.ms,
  };
}

export function toEvaluationRows(input: AdaptInput): EvaluationRow[] {
  const base = { run: input.runId, step: input.step };
  const rows: EvaluationRow[] = [];

  for (const r of input.records) {
    for (const [evaluator, cell] of Object.entries(checkCells(input, r))) {
      rows.push({
        ...base,
        evaluator,
        version: cell.version,
        state: cell.state,
        subject: { kind: "trial", candidate: r.candidate, input: r.inputSlug, trial: r.trial },
        evidence: cell.evidence,
        reason: cell.reason,
      });
    }
  }

  for (const j of input.judgements) {
    rows.push(pairRow(j, { ...base, evaluator: input.pairwiseId, version: input.versions.pairwise }));
  }

  for (const f of input.judgeFailures) {
    rows.push({
      ...base,
      evaluator: input.pairwiseId,
      version: input.versions.pairwise,
      state: "evaluator_error",
      subject: { kind: "pair", a: f.a, b: f.b, input: f.input },
      reason: f.message,
      cost: costOf(f.usage),
      ms: f.usage.ms,
    });
  }
  for (const s of input.skippedPairs) {
    rows.push({
      ...base,
      evaluator: input.pairwiseId,
      version: input.versions.pairwise,
      state: "not_evaluated",
      subject: { kind: "pair", a: s.a, b: s.b, input: s.input },
      reason: s.reason,
    });
  }

  for (const s of input.scores) {
    rows.push({
      ...base,
      evaluator: input.absoluteId,
      version: input.versions.absolute,
      state: "pass",
      subject: { kind: "trial", candidate: s.candidate, input: s.inputSlug, trial: s.trial },
      score: s.overall,
      dimensions: { ...s.dimensions },
      score_detail: Object.fromEntries(
        Object.entries(s.dimensions).map(([dim, score]) => {
          const reason = s.reasons?.dimensions[dim];
          return [dim, reason === undefined ? { score } : { score, reason }];
        }),
      ),
      overall: s.overall,
      ...verdictSource(s),
      ...(s.reasons?.overall ? { reason: s.reasons.overall } : {}),
      cost: costOf(s.usage),
      ms: s.usage.ms,
    });
  }
  for (const f of input.scoreFailures) {
    rows.push({
      ...base,
      evaluator: input.absoluteId,
      version: input.versions.absolute,
      state: "evaluator_error",
      subject: { kind: "trial", candidate: f.candidate, input: f.input, trial: f.trial },
      reason: f.message,
      cost: costOf(f.usage),
      ms: f.usage.ms,
    });
  }

  return rows;
}
