/**
 * An ATIF document (Harbor's trajectory format) as steps a person can read.
 * The counts come from `atif.ts`; both read the same steps, and a test holds
 * their calls equal.
 *
 * An observation carries what came back but no verdict on it, so `failed`
 * stays null. A step's calls may share one observation with no id to say
 * whose it is: it is then shown on the last of them, where a reader finds it.
 */

import {
  argsText, briefOf, cutMiddle, isRecord, type AgentStep, type AgentSteps, type CallStep,
} from "../canon/agent-steps.js";
import { stepsOf } from "./atif.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** ATIF content is text, or parts of which some are text. */
function contentText(v: unknown): string {
  if (typeof v === "string") return v;
  if (!Array.isArray(v)) return "";
  return v.filter(isRecord).map((p) => (typeof p.text === "string" ? p.text : `[${str(p.type) || "other"}]`)).join("\n");
}

interface Result {
  callId: string;
  text: string;
}

function resultsOf(step: Record<string, unknown>): Result[] {
  const results = isRecord(step.observation) && Array.isArray(step.observation.results) ? step.observation.results.filter(isRecord) : [];
  return results.map((r) => ({ callId: str(r.source_call_id), text: contentText(r.content) }));
}

function callSteps(step: Record<string, unknown>, at: number | null, ms: number | null): AgentStep[] {
  const calls = Array.isArray(step.tool_calls) ? step.tool_calls.filter(isRecord) : [];
  const results = resultsOf(step);
  const ids = new Set(calls.map((c) => str(c.tool_call_id)).filter(Boolean));
  const unclaimed = results.filter((r) => !ids.has(r.callId)).map((r) => r.text);
  if (calls.length === 0) return unclaimed.filter((t) => t.trim() !== "").map((t) => ({ kind: "said", who: "user", at, text: cutMiddle(t) }));
  return calls.map((c, i): CallStep => {
    const own = results.filter((r) => r.callId !== "" && r.callId === str(c.tool_call_id)).map((r) => r.text);
    const text = [...own, ...(i === calls.length - 1 ? unclaimed : [])];
    return {
      kind: "call", at, name: str(c.function_name) || "?", brief: briefOf(c.arguments), args: cutMiddle(argsText(c.arguments)),
      result: text.length > 0 ? cutMiddle(text.join("\n")) : null, ms, failed: null, denied: false, sub: [],
    };
  });
}

export function atifSteps(raw: unknown): AgentSteps {
  const all = stepsOf(raw) as unknown as Array<Record<string, unknown>>;
  const times = all.map((s) => Date.parse(str(s.timestamp)));
  const start = times.find((t) => Number.isFinite(t));
  const at = (i: number): number | null => (start !== undefined && Number.isFinite(times[i]) ? Math.max(0, times[i]! - start) : null);

  const shown = all.map((s, i): AgentStep[] => {
    if (s.source !== "agent" && s.source !== "user") return [];
    const message = contentText(s.message);
    const thought = str(s.reasoning_content);
    // As atif.ts: the gap to the next step is one call's duration only when the step made one call.
    const gap = (at(i + 1) ?? Number.NaN) - (at(i) ?? Number.NaN);
    const ms = Array.isArray(s.tool_calls) && s.tool_calls.length === 1 && gap >= 0 ? gap : null;
    return [
      ...(thought.trim() !== "" ? [{ kind: "thought", at: at(i), text: cutMiddle(thought) } as const] : []),
      ...(message.trim() !== "" ? [{ kind: "said", who: s.source, at: at(i), text: cutMiddle(message) } as const] : []),
      ...callSteps(s, at(i), ms),
    ];
  });
  return { format: "atif", steps: shown.flat(), otherEvents: shown.filter((s) => s.length === 0).length, badLines: 0 };
}
