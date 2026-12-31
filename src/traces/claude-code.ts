/**
 * Reader for Claude Code's own stream: `claude -p --output-format stream-json
 * --verbose`, one JSON event per line, teed by the wrapper into
 * `.eval-trace.jsonl`. Harbor is not in the picture here (agb calls claude
 * directly), so there is no ATIF; this is what claude itself reports.
 *
 * Events read (Agent SDK reference, 2026-10-27):
 *   system/init            model, claude_code_version, apiKeySource
 *   assistant              message.id, message.model, message.usage,
 *                          content[] tool_use blocks, parent_tool_use_id
 *   user                   content[] tool_result blocks (tool_use_id, is_error)
 *   system/api_retry       one API retry
 *   system/compact_boundary one context compaction
 *   result                 subtype, num_turns, total_cost_usd, usage,
 *                          modelUsage (per model, with provider), permission_denials
 *
 * Rules, each the SDK's own:
 *   - a turn is one unique main-loop `message.id`: parallel tool calls share it;
 *   - messages with `parent_tool_use_id` are a subagent's, counted under that call;
 *   - per-message `output_tokens` is a placeholder, so output is read from
 *     the result only, and the per-turn figure stays null;
 *   - `total_cost_usd` is the client's estimate, recorded as "estimated";
 *   - a stream can hold several `result` lines: a session its background
 *     subagents wake again prints one per stretch, and a command can run
 *     several sessions. `total_cost_usd` and `modelUsage` are a session's
 *     running totals, so each session's last counts and the sessions add up
 *     (`closingTotals`); `usage` and `permission_denials` are one stretch's;
 *   - a stream with no `result` line ended before claude did: `ended` null,
 *     which the adapter marks killed when it stopped the command.
 */

import { TraceError, type AgentEnd, type AgentTrace, type ToolCallRecord, type TurnTokens } from "../canon/agent-trace.js";

interface Block {
  type?: string;
  id?: string;
  name?: string;
  tool_use_id?: string;
  is_error?: boolean;
}

interface Event {
  type?: string;
  subtype?: string;
  timestamp?: string;
  session_id?: string;
  parent_tool_use_id?: string | null;
  message?: {
    id?: string;
    model?: string;
    usage?: Record<string, unknown>;
    content?: Block[] | string;
  };
  // system/init
  model?: string;
  apiKeySource?: string;
  // result
  num_turns?: number;
  total_cost_usd?: number;
  usage?: Record<string, unknown>;
  modelUsage?: Record<string, Record<string, unknown>>;
  permission_denials?: { tool_use_id?: string }[];
  is_error?: boolean;
  terminal_reason?: string;
  api_error_status?: number;
  result?: string;
}

const PROVIDER_ERROR_CHARS = 300;

/**
 * The API rejecting the request itself (malformed, too large): the agent may
 * have built it that way, so it stays the agent's own failure.
 */
const REQUEST_REJECTED: ReadonlySet<number> = new Set([400, 413, 422]);

/** Whether the run ended on an API error. Its subtype still says "success", so it cannot be asked; also read by claude-code-steps.ts. */
export function endedOnApiError(result: { is_error?: unknown; terminal_reason?: unknown; api_error_status?: unknown }): boolean {
  return result.terminal_reason === "api_error" || (result.is_error === true && num(result.api_error_status) !== null);
}

/**
 * What the provider said, when the run ended because it refused or failed the
 * agent (a usage limit, an outage); null otherwise. Claude prints the
 * provider's message where the answer would be ("You've hit your 5-hour limit").
 */
function providerErrorOf(result: Event | undefined): string | null {
  if (!result || !endedOnApiError(result)) return null;
  const status = num(result.api_error_status);
  if (status !== null && REQUEST_REJECTED.has(status)) return null;
  const said = typeof result.result === "string" ? result.result.trim().slice(0, PROVIDER_ERROR_CHARS) : "";
  return [status !== null ? `HTTP ${status}` : "", said].filter((s) => s !== "").join(": ") || "the provider failed the request";
}

const END_OF: Record<string, AgentEnd> = {
  success: "finished",
  error_max_turns: "max_turns",
  error_max_budget_usd: "max_budget",
  error_during_execution: "error",
  error_max_structured_output_retries: "error",
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function parseLines(text: string): Event[] {
  const events: Event[] = [];
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) throw new TraceError("empty stream");
  for (const [i, line] of lines.entries()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      // A killed stream can end mid-line; everything before it still counts.
      if (i === lines.length - 1) break;
      throw new TraceError(`line ${i + 1} is not JSON`);
    }
    if (typeof parsed !== "object" || parsed === null || typeof (parsed as Event).type !== "string") throw new TraceError(`line ${i + 1} is not an event`);
    events.push(parsed as Event);
  }
  if (!events.some((e) => e.type === "system" && e.subtype === "init") && !events.some((e) => e.type === "assistant")) {
    throw new TraceError("no init or assistant event: not a claude stream");
  }
  return events;
}

type ModelTotals = Record<string, unknown>;

const modelTotalsOf = (result: Event): ModelTotals[] => Object.values(result.modelUsage ?? {});
const costOf = (result: Event): number => num(result.total_cost_usd) ?? modelTotalsOf(result).reduce((n, m) => n + (num(m.costUSD) ?? 0), 0);

/** Claude prints an API error as an assistant message of this model: no call behind it, nothing spent. */
const SYNTHETIC_MODEL = "<synthetic>";

/**
 * The results whose totals add up to the whole stream: each session's last
 * one. A result without totals is passed over, since a crash prints zeroed
 * ones after the real ones. A total that falls started over (a resumed
 * session whose earlier totals were not restored), so the one before it
 * counts too. `partial` when a session went on working after its last total.
 */
function closingTotals(events: readonly Event[]): { closing: Event[]; partial: boolean } {
  const started: Event[] = [];
  const latest = new Map<string, Event>();
  const uncounted = new Set<string>();
  for (const e of events) {
    const session = e.session_id ?? "";
    if (e.type === "assistant" && e.message?.model !== SYNTHETIC_MODEL) uncounted.add(session);
    if (e.type !== "result" || modelTotalsOf(e).length === 0) continue;
    const before = latest.get(session);
    if (before && costOf(e) < costOf(before)) started.push(before);
    latest.set(session, e);
    uncounted.delete(session);
  }
  return { closing: [...started, ...latest.values()], partial: uncounted.size > 0 };
}

function usageOf(closing: readonly Event[]): AgentTrace["usage"] {
  if (closing.length === 0) return null;
  const totals = closing.flatMap(modelTotalsOf);
  const sum = (key: string): number => totals.reduce((n, m) => n + (num(m[key]) ?? 0), 0);
  return {
    prompt: sum("inputTokens") + sum("cacheCreationInputTokens"),
    completion: sum("outputTokens"),
    cached: sum("cacheReadInputTokens"),
    costUsd: closing.reduce((n, r) => n + costOf(r), 0),
  };
}

/** Calls the permission rules refused, each once; null when no result came to list them. */
function denialsIn(events: readonly Event[]): number | null {
  const results = events.filter((e) => e.type === "result");
  if (results.length === 0) return null;
  const listed = results.flatMap((r) => (Array.isArray(r.permission_denials) ? r.permission_denials : []));
  return new Set(listed.map((d) => d?.tool_use_id ?? d)).size;
}

/** Vendor as the stream names it: `firstParty` is Anthropic; a subscription login has no API key source. */
function providerOf(init: Event | undefined, closing: readonly Event[]): string | null {
  const named = closing.flatMap(modelTotalsOf).map((m) => m.provider).find((p): p is string => typeof p === "string");
  if (named === undefined) return null;
  const vendor = named === "firstParty" ? "anthropic" : named;
  return init?.apiKeySource === "none" ? `${vendor}-subscription` : vendor;
}

/**
 * The result that says how the run ended: the last one, since a command can
 * run several sessions into one stream. None when the agent went on working
 * after it, so the stream stops in the middle of a session.
 */
function lastWord(events: readonly Event[]): Event | undefined {
  const at = events.map((e) => e.type).lastIndexOf("result");
  return at === -1 || events.slice(at + 1).some((e) => e.type === "assistant") ? undefined : events[at];
}

function endOf(last: Event | undefined, providerError: string | null): AgentEnd | null {
  if (providerError !== null) return "provider_error";
  if (!last?.subtype) return null;
  return endedOnApiError(last) ? "error" : (END_OF[last.subtype] ?? "error");
}

export function parseClaudeCodeStream(text: string): AgentTrace {
  const events = parseLines(text);
  const init = events.find((e) => e.type === "system" && e.subtype === "init");

  const seen = new Set<string>();
  const turnTokens: TurnTokens[] = [];
  const models: string[] = [];
  const open = new Map<string, { record: ToolCallRecord; at: number | null; subagentTurns: Set<string> }>();
  const toolCalls: ToolCallRecord[] = [];
  let retries = 0;
  let compactions = 0;

  for (const e of events) {
    if (e.type === "system" && e.subtype === "api_retry") retries += 1;
    if (e.type === "system" && e.subtype === "compact_boundary") compactions += 1;
    if (e.type === "assistant" && e.message) {
      const m = e.message;
      if (e.parent_tool_use_id) {
        const parent = open.get(e.parent_tool_use_id);
        if (parent && m.id) parent.subagentTurns.add(m.id);
      } else if (m.id && !seen.has(m.id)) {
        seen.add(m.id);
        const u = m.usage ?? {};
        turnTokens.push({ prompt: num(u.input_tokens) ?? 0, cached: num(u.cache_read_input_tokens) ?? 0, output: null, costUsd: null });
        if (typeof m.model === "string" && !models.includes(m.model)) models.push(m.model);
      }
      const at = e.timestamp ? Date.parse(e.timestamp) : null;
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b.type !== "tool_use" || !b.id) continue;
        const record: ToolCallRecord = { name: b.name ?? "?", ms: null, failed: null };
        if (!e.parent_tool_use_id) toolCalls.push(record);
        open.set(b.id, { record, at: Number.isFinite(at) ? at : null, subagentTurns: new Set() });
      }
    }
    if (e.type === "user" && e.message && Array.isArray(e.message.content)) {
      const at = e.timestamp ? Date.parse(e.timestamp) : null;
      for (const b of e.message.content) {
        if (b.type !== "tool_result" || !b.tool_use_id) continue;
        const call = open.get(b.tool_use_id);
        if (!call) continue;
        call.record.failed = b.is_error === true;
        if (call.at !== null && at !== null && Number.isFinite(at)) call.record.ms = Math.max(0, at - call.at);
      }
    }
  }

  const last = lastWord(events);
  const providerError = providerErrorOf(last);
  const { closing, partial } = closingTotals(events);
  const usage = usageOf(closing);
  if (init?.model && models.length === 0) models.push(init.model);

  return {
    format: "claude-code",
    turns: turnTokens.length,
    tool_calls: toolCalls,
    retries,
    denials: denialsIn(events),
    compactions,
    turn_tokens: turnTokens.length > 0 ? turnTokens : null,
    models,
    cost_usd: usage?.costUsd ?? null,
    ended: endOf(last, providerError),
    ...(providerError !== null ? { provider_error: providerError } : {}),
    provider: providerOf(init, closing),
    usage,
    ...(usage && partial ? { usage_partial: true as const } : {}),
  };
}
