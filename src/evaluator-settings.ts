/**
 * What a spec may set on the judge's calls (`evaluators.judge.generation_settings`).
 *
 * Only the two that a reasoning judge needs: how many tokens a reply may take,
 * and how hard the model thinks. Sampling stays the harness's — temperature 0,
 * raised on a retry to get a different reply — so a spec cannot make verdicts
 * noisier.
 */

import type { ReasoningEffort } from "./providers/types.js";

export interface EvaluatorSettings {
  maxTokens?: number;
  reasoningEffort?: ReasoningEffort;
}

export const JUDGE_SETTINGS_KEY = "evaluators.judge.generation_settings";

/** How a provider says "the cap stopped me": Chat Completions' finish_reason, and Anthropic's stop_reason, passed through as it came. */
const CAP_FINISH_REASONS: ReadonlySet<string> = new Set(["length", "max_tokens"]);

/** Did the reply stop at the token cap? Asking again under the same cap cuts it again. */
export function stoppedAtCap(finishReason: string | undefined): boolean {
  // Case-insensitive: a relay may hand on a vendor's own spelling (Gemini's MAX_TOKENS).
  return finishReason !== undefined && CAP_FINISH_REASONS.has(finishReason.toLowerCase());
}

/** The settings as a manifest records them (spec key names); undefined when none were declared. */
export function settingsForManifest(settings: EvaluatorSettings | undefined): { max_tokens?: number; reasoning_effort?: string } | undefined {
  if (!settings) return undefined;
  return {
    ...(settings.maxTokens !== undefined ? { max_tokens: settings.maxTokens } : {}),
    ...(settings.reasoningEffort !== undefined ? { reasoning_effort: settings.reasoningEffort } : {}),
  };
}

/** Why a capped reply was given up on without a retry, and what to change. */
export function capMessage(who: "judge" | "scorer", maxTokens: number): string {
  return (
    `${who} reply stopped at the ${maxTokens}-token cap with no usable verdict (a reasoning model can spend the cap thinking); ` +
    `not retried, since the same cap would stop it again. Raise ${JUDGE_SETTINGS_KEY}.max_tokens or lower its reasoning_effort`
  );
}
