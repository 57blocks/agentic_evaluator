/**
 * What a judge verdict or a grade depends on, as one hash: the exact prompt
 * the judge reads (rubric, dimensions and the outputs themselves) and how it
 * is asked. Two calls with one key are the same question, so `--reuse` may
 * answer the second from the first; whose outputs they were does not enter.
 *
 * What the call costs and which key pays for it stay out, as they do for a
 * trial (adapters/resolve.ts).
 */

import { sha256 } from "./hash.js";

export interface VerdictQuestion {
  kind: "pair" | "score";
  /** The full prompt; for a pair, the forward round's, which fixes the reverse one. */
  prompt: string;
  model: string;
  route?: string;
  baseUrl?: string;
  maxTokens: number;
  reasoningEffort?: string;
}

export function verdictKey(q: VerdictQuestion): string {
  return sha256(
    JSON.stringify({
      v: 1,
      kind: q.kind,
      prompt: sha256(q.prompt),
      model: q.model,
      route: q.route ?? "openrouter",
      base_url: q.baseUrl ?? null,
      max_tokens: q.maxTokens,
      reasoning_effort: q.reasoningEffort ?? null,
    }),
  );
}
