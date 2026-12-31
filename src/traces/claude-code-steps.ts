/**
 * Claude Code's stream as steps a person can read: what the agent said and
 * thought, each tool call with what came back, and a subagent's steps under
 * the call that started it. The counts come from `claude-code.ts`; both read
 * the same events, and a test holds their calls equal.
 *
 * Shown: assistant text, thinking and tool_use; user text and tool_result;
 * permission_denied, api_retry, compact_boundary and result. Every other
 * event is counted and not shown. `system/init` and hook output describe the
 * machine the agent ran on, so they must stay out.
 */

import {
  argsText, briefOf, cutMiddle, isRecord, type AgentStep, type AgentSteps, type CallStep,
} from "../canon/agent-steps.js";
import { TraceError } from "../canon/agent-trace.js";
import { endedOnApiError } from "./claude-code.js";

type Json = Record<string, unknown>;

interface OpenCall {
  step: CallStep;
  startedAt: number | null;
}

const ENDED: Record<string, string> = {
  success: "The agent finished.",
  error_max_turns: "Stopped: it reached its limit of turns.",
  error_max_budget_usd: "Stopped: it reached its budget.",
  error_during_execution: "Stopped by an error.",
  error_max_structured_output_retries: "Stopped: it could not produce the required output format.",
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** How a session ended. An API error is asked first: claude's subtype calls it a success. */
function endingOf(result: Json): string {
  if (endedOnApiError(result)) return "Stopped: the model's API refused or failed the request.";
  return ENDED[str(result.subtype)] ?? `Stopped: ${str(result.subtype) || "no reason given"}.`;
}

/** A tool's answer: text as it is, anything else named by its type. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isRecord)
    .map((b) => (b.type === "text" ? str(b.text) : b.type === "tool_reference" ? `[tool: ${str(b.tool_name)}]` : `[${str(b.type) || "other"}]`))
    .join("\n");
}

/** Every line that is an event; a line that is not is counted, never fatal. */
function eventsOf(text: string): { events: Json[]; badLines: number } {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  const events = lines.flatMap((line): Json[] => {
    try {
      const e: unknown = JSON.parse(line);
      return isRecord(e) && typeof e.type === "string" ? [e] : [];
    } catch {
      return [];
    }
  });
  return { events, badLines: lines.length - events.length };
}

/** Builds the list; kept in one place because a result lands on a call made many events earlier. */
class StepList {
  readonly steps: AgentStep[] = [];
  private readonly calls = new Map<string, OpenCall>();
  private start: number | null = null;

  /** Epoch ms of an event, and its offset from the first one that had a time. */
  time(e: Json): { epoch: number | null; at: number | null } {
    const epoch = Date.parse(str(e.timestamp) || str(e.written_at));
    if (!Number.isFinite(epoch)) return { epoch: null, at: null };
    this.start ??= epoch;
    return { epoch, at: Math.max(0, epoch - this.start) };
  }

  /** Under the call that started the subagent, or in the main list. */
  private listFor(e: Json): AgentStep[] {
    return this.calls.get(str(e.parent_tool_use_id))?.step.sub ?? this.steps;
  }

  add(e: Json, step: AgentStep): void {
    this.listFor(e).push(step);
  }

  call(e: Json, block: Json): void {
    const { epoch, at } = this.time(e);
    const step: CallStep = {
      kind: "call", at, name: str(block.name) || "?", brief: briefOf(block.input), args: cutMiddle(argsText(block.input)),
      result: null, ms: null, failed: null, denied: false, sub: [],
    };
    this.add(e, step);
    if (str(block.id)) this.calls.set(str(block.id), { step, startedAt: epoch });
  }

  /** False when the call it answers is not in the stream. */
  result(e: Json, block: Json): boolean {
    const call = this.calls.get(str(block.tool_use_id));
    if (!call) return false;
    const { epoch } = this.time(e);
    call.step.result = cutMiddle(resultText(block.content));
    call.step.failed = block.is_error === true;
    if (call.startedAt !== null && epoch !== null) call.step.ms = Math.max(0, epoch - call.startedAt);
    return true;
  }

  deny(e: Json): void {
    const call = this.calls.get(str(e.tool_use_id));
    if (call) call.step.denied = true;
    else this.add(e, { kind: "note", at: this.time(e).at, text: `Permission denied: ${str(e.tool_name)}` });
  }
}

/** One message's blocks; true when at least one of them is shown. */
function addBlocks(list: StepList, e: Json): boolean {
  const message = isRecord(e.message) ? e.message : {};
  const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : Array.isArray(message.content) ? message.content.filter(isRecord) : [];
  const who = e.type === "assistant" ? "agent" : "user";
  const { at } = list.time(e);
  const shown = content.map((b): boolean => {
    if (b.type === "tool_use") list.call(e, b);
    else if (b.type === "tool_result") return list.result(e, b);
    else if (b.type === "text" && str(b.text).trim() !== "") list.add(e, { kind: "said", who, at, text: cutMiddle(str(b.text)) });
    else if (b.type === "thinking" && str(b.thinking).trim() !== "") list.add(e, { kind: "thought", at, text: cutMiddle(str(b.thinking)) });
    else return false;
    return true;
  });
  return shown.includes(true);
}

/** One event; false when it is not one the page shows. */
function addEvent(list: StepList, e: Json): boolean {
  const note = (text: string): true => {
    list.add(e, { kind: "note", at: list.time(e).at, text });
    return true;
  };
  if (e.type === "assistant" || e.type === "user") return addBlocks(list, e);
  if (e.type === "result") return note(endingOf(e));
  if (e.type !== "system") return false;
  if (e.subtype === "api_retry") return note("The model's API failed and was tried again.");
  if (e.subtype === "compact_boundary") return note("The conversation got too long and was summarised here.");
  if (e.subtype === "permission_denied") {
    list.deny(e);
    return true;
  }
  return false;
}

export function claudeCodeSteps(text: string): AgentSteps {
  const { events, badLines } = eventsOf(text);
  if (events.length === 0) throw new TraceError("no event in the stream");
  const list = new StepList();
  const hidden = events.filter((e) => !addEvent(list, e));
  return { format: "claude-code", steps: list.steps, otherEvents: hidden.length, badLines };
}
