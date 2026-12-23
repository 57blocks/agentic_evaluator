/**
 * Evaluation: the judge and the scorer.
 *
 * A failed evaluator call is kept as an `evaluator_error` row with its cost
 * rather than vanishing, and a pair where one side produced nothing is
 * recorded as `not_evaluated`. Neither is the same as "no problem found",
 * which is the distinction this whole layer exists to preserve.
 */

import { isTransportFailure, type LlmTrace } from "../llm.js";
import { judgePair, pairVerdictKey, type JudgedPair } from "../judge.js";
import { scoreOne, scoreVerdictKey } from "../score.js";
import { askVotes } from "./judge-votes.js";
import { tally } from "../canon/votes.js";
import type { VerdictReuse } from "./verdict-reuse.js";
import { mapWithConcurrency } from "./generate.js";
import { runPairing, type PairingCut } from "./pairing-run.js";
import type { RunEventSink } from "./events.js";
import { BudgetGuard } from "../canon/budget.js";
import { haltCause, type ProviderErrorHalt } from "../canon/halt.js";
import type { PairFailure, ScoredRecord, SkippedPair, TrialFailure } from "../canon/adapt.js";
import { EvaluatorCallError, summarizeAttempts, type EvaluatorUsage } from "../canon/usage.js";
import type { RunRecord, Suite } from "../types.js";

function representative(records: readonly RunRecord[], candidate: string, inputSlug: string): string | null {
  const hit = records.find((r) => r.candidate === candidate && r.inputSlug === inputSlug && r.status === "ok" && r.text.trim() !== "");
  return hit ? hit.text : null;
}

export interface JudgeOutcome {
  judgements: JudgedPair[];
  failures: PairFailure[];
  skipped: SkippedPair[];
  /** Tournaments stopped with rounds left (budget, halt, cancel); empty otherwise. */
  cut: PairingCut[];
}

function usageOfError(err: unknown): EvaluatorUsage {
  return err instanceof EvaluatorCallError ? summarizeAttempts(err.attempts) : summarizeAttempts([]);
}

/**
 * What a failed evaluator call tells the provider-error halt: the transport
 * never delivered it (its last attempt was a transport failure), or the
 * model answered and the answer was unusable.
 */
export function evaluatorOutcome(err: unknown): "provider_error" | "answered" {
  const cause = err instanceof EvaluatorCallError ? err.cause : err;
  return isTransportFailure(cause) ? "provider_error" : "answered";
}

/**
 * Pairwise judge the pairs the step's pairing picks (canon/pairing.ts; every
 * pair unless the spec says otherwise), per input. A failed judge call is
 * kept as an evaluator_error (with its cost) instead of vanishing; a pair
 * where one side produced no output is recorded as not_evaluated.
 */
export async function judgeAll(
  suite: Suite,
  rubric: string,
  records: readonly RunRecord[],
  limit: number,
  trace: LlmTrace,
  budget: BudgetGuard,
  emit: RunEventSink,
  /** Once tripped, no further pair is judged (canon/halt.ts). */
  halt?: ProviderErrorHalt,
  /** Cancelled: pairs not yet dispatched are skipped, like a budget stop. */
  signal?: AbortSignal,
  /** Verdicts earlier runs recorded (`--reuse`); absent, every pair is asked. */
  recorded?: VerdictReuse,
): Promise<JudgeOutcome> {
  const texts = new Map<string, string | null>();
  const textOf = (candidate: string, inputSlug: string): string | null => {
    const key = `${candidate}\u0000${inputSlug}`;
    if (!texts.has(key)) texts.set(key, representative(records, candidate, inputSlug));
    return texts.get(key)!;
  };
  const skipped: SkippedPair[] = [];
  const failures: PairFailure[] = [];
  const want = suite.judgeVotes ?? 1;
  // Read-only on purpose: `allows` counts a skip each time it says no.
  const goOn = (): boolean => {
    if (signal?.aborted || halt?.tripped) return false;
    if (!budget.exhausted) return true;
    budget.markStopped();
    return false;
  };
  const run = await runPairing<JudgedPair>({
    pairing: suite.judgePairing,
    candidates: suite.candidates,
    inputs: suite.inputs,
    available: (c, input) => textOf(c, input) !== null,
    limit,
    winnerOf: (j) => j.overall.resolved,
    // A tournament's later rounds are not even scheduled once judging has stopped.
    proceed: goOn,
    judge: async (task): Promise<JudgedPair | null> => {
      const question = {
        judgeModel: suite.judge,
        judgeEndpoint: suite.judgeEndpoint,
        settings: suite.judgeSettings,
        rubric,
        dimensions: suite.dimensions ?? [],
        aText: textOf(task.a, task.input)!,
        bText: textOf(task.b, task.input)!,
      };
      // Before the budget and the halt, like a reused trial: it costs nothing
      // now and says nothing about the link.
      const known = (recorded?.pair(pairVerdictKey(question), { inputSlug: task.input, a: task.a, b: task.b }) ?? []).slice(0, want);
      if (known.length === want) {
        emit({ type: "judge", step: suite.step, a: task.a, b: task.b, input: task.input, ok: true, reusedFrom: known[0]!.reusedFrom });
        return tally(known, want);
      }
      // Stopped before a call: what earlier runs answered still stands.
      const stopped = (reason: string): JudgedPair | null => {
        if (known.length > 0) return tally(known, want);
        skipped.push({ input: task.input, a: task.a, b: task.b, reason });
        return null;
      };
      if (signal?.aborted) return stopped("run cancelled before this pair was judged");
      if (!budget.allows("judging")) return stopped("budget limit reached before this pair was judged");
      if (halt && !halt.allows("judging")) return stopped(`run halted on ${haltCause(halt.trippedBy)} before this pair was judged`);
      emit({ type: "judge", step: suite.step, a: task.a, b: task.b, input: task.input, ok: true });
      const failed = (err: unknown): EvaluatorUsage => {
        const usage = usageOfError(err);
        budget.add(usage.costUsd + usage.retryCostUsd);
        halt?.record(evaluatorOutcome(err));
        emit({ type: "judge", step: suite.step, a: task.a, b: task.b, input: task.input, ok: false, error: err instanceof Error ? err.message : String(err) });
        return usage;
      };
      try {
        return await askVotes({
          want,
          known,
          goOn,
          onLost: failed,
          ask: async () => {
            const vote = await judgePair({ ...question, timeoutMs: suite.timeoutMs ?? 240_000, inputSlug: task.input, a: task.a, b: task.b, trace });
            budget.add((vote.usage?.costUsd ?? 0) + (vote.usage?.retryCostUsd ?? 0));
            halt?.record("answered");
            return vote;
          },
        });
      } catch (err) {
        failures.push({ input: task.input, a: task.a, b: task.b, message: err instanceof Error ? err.message : String(err), usage: failed(err) });
        return null;
      }
    },
  });
  return {
    judgements: run.judged.map((j) => j.result).filter((j): j is JudgedPair => j !== null),
    failures,
    skipped: [...run.missing, ...skipped],
    cut: run.cut,
  };
}

export interface ScoreHooks {
  trace?: LlmTrace;
  onScored?: (record: ScoredRecord) => void;
  onFailure?: (failure: TrialFailure) => void;
  /** Absent when the caller renders its own progress. */
  emit?: RunEventSink;
  /** Cancelled: outputs not yet dispatched are not scored. */
  signal?: AbortSignal;
  /** Grades earlier runs recorded (`--reuse`); absent, every output is graded. */
  recorded?: VerdictReuse;
}

/**
 * Absolute 1–5 grade for every OK output.
 *
 * Everything it produces leaves through the hooks — the graded record, the
 * failures, the usage. It used to also return a stripped copy for the legacy
 * aggregate; that consumer is gone, and a second path out of the same
 * function is a second thing to keep in agreement with the first.
 */
export async function scoreAll(
  suite: Suite,
  rubric: string,
  records: readonly RunRecord[],
  limit: number,
  hooks: ScoreHooks = {},
  budget?: BudgetGuard,
  /** Once tripped, no further output is scored (canon/halt.ts). */
  halt?: ProviderErrorHalt,
): Promise<void> {
  const dimensions = suite.dimensions ?? [];
  const oks = records.filter((r) => r.status === "ok" && r.text.trim());
  await mapWithConcurrency(oks, limit, async (r): Promise<void> => {
    if (hooks.signal?.aborted) return;
    const question = { judgeModel: suite.judge, judgeEndpoint: suite.judgeEndpoint, settings: suite.judgeSettings, rubric, dimensions, text: r.text };
    const known = hooks.recorded?.score(scoreVerdictKey(question), { candidate: r.candidate, inputSlug: r.inputSlug, trial: r.trial });
    if (known) {
      hooks.emit?.({ type: "score", step: suite.step, candidate: r.candidate, input: r.inputSlug, trial: r.trial, ok: true, reusedFrom: known.reusedFrom });
      hooks.onScored?.(known);
      return;
    }
    if (budget && !budget.allows("scoring")) return;
    if (halt && !halt.allows("scoring")) return;
    hooks.emit?.({ type: "score", step: suite.step, candidate: r.candidate, input: r.inputSlug, trial: r.trial, ok: true });
    try {
      const s = await scoreOne({
        ...question,
        timeoutMs: suite.timeoutMs ?? 240_000,
        trace: hooks.trace,
        traceContext: { candidate: r.candidate, input: r.inputSlug, trial: r.trial },
      });
      const scored: ScoredRecord = {
        candidate: r.candidate,
        inputSlug: r.inputSlug,
        trial: r.trial,
        dimensions: s.dimensions,
        overall: s.overall,
        reasons: s.reasons,
        usage: s.usage,
        verdictKey: s.verdictKey,
      };
      budget?.add(s.usage.costUsd + s.usage.retryCostUsd);
      halt?.record("answered");
      hooks.onScored?.(scored);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      hooks.emit?.({ type: "score", step: suite.step, candidate: r.candidate, input: r.inputSlug, trial: r.trial, ok: false, error: message });
      const failureUsage = usageOfError(err);
      budget?.add(failureUsage.costUsd + failureUsage.retryCostUsd);
      halt?.record(evaluatorOutcome(err));
      hooks.onFailure?.({ candidate: r.candidate, input: r.inputSlug, trial: r.trial, message, usage: failureUsage });
    }
  });
}

/** Legacy aggregate — semantics unchanged from the original harness. */
