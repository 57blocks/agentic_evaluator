/**
 * What an agent did on one trial, step by step, for a person to read.
 *
 * `agent-trace.ts` keeps counts and names, which is what the report compares.
 * This keeps the words: what the agent said, each command it ran and what
 * came back. It is read from the raw trace in the trial's kept work dir when
 * a trial's page is opened, and never written into the run's own files.
 *
 * The readers (src/traces/*-steps.ts) list what they show. Everything else a
 * trace holds is counted, not shown: a Claude Code stream opens with the
 * machine's plugins, servers and paths, which are nobody's evidence.
 *
 * Pure, no Node imports: the dashboard's client reads the types.
 */

import type { TraceFormat } from "./agent-trace.js";

/** Text for the page; `cut` counts the characters left out of its middle. */
export interface StepText {
  text: string;
  cut: number;
}

interface At {
  /** Milliseconds since the trace's first timestamp; null when it records none. */
  at: number | null;
}

export interface SaidStep extends At {
  kind: "said";
  /** `user`: what the agent, or its subagent, was told. */
  who: "agent" | "user";
  text: StepText;
}

export interface ThoughtStep extends At {
  kind: "thought";
  text: StepText;
}

export interface CallStep extends At {
  kind: "call";
  name: string;
  /** One line that tells this call from the next: the command, the file, the pattern. */
  brief: string;
  args: StepText;
  /** Null when nothing came back: the agent was stopped, or the trace ends here. */
  result: StepText | null;
  ms: number | null;
  /** Null when the trace gives no verdict on the call (ATIF). */
  failed: boolean | null;
  /** The tool was refused by the permission rules, so it never ran. */
  denied: boolean;
  /** What a subagent started by this call did. */
  sub: AgentStep[];
}

export interface NoteStep extends At {
  kind: "note";
  text: string;
}

export type AgentStep = SaidStep | ThoughtStep | CallStep | NoteStep;

export interface AgentSteps {
  format: TraceFormat;
  steps: AgentStep[];
  /** Events in the trace that are not shown: session setup, progress, limits. */
  otherEvents: number;
  /** Lines that could not be read; a stopped agent leaves its last one half-written. */
  badLines: number;
}

/** Enough to follow a step; 777 steps stay near a megabyte. */
export const STEP_CHARS = 2_000;
const BRIEF_CHARS = 160;

/** Cut from the middle: a command's error is usually the last thing it prints. */
export function cutMiddle(text: string, max = STEP_CHARS): StepText {
  if (text.length <= max) return { text, cut: 0 };
  const head = Math.ceil(max * 0.6);
  const tail = max - head;
  const cut = text.length - max;
  return { text: `${text.slice(0, head)}\n… ${cut.toLocaleString("en-US")} characters left out …\n${text.slice(-tail)}`, cut };
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Tool arguments as a person writes them: one per line, text without JSON's escapes. */
export function argsText(args: unknown): string {
  if (typeof args === "string") return args;
  if (!isRecord(args)) return args === undefined || args === null ? "" : JSON.stringify(args, null, 2);
  return Object.entries(args)
    .map(([key, v]) => {
      const value = typeof v === "string" ? v.replace(/\n+$/, "") : JSON.stringify(v, null, 2);
      return value.includes("\n") ? `${key}:\n${value}` : `${key}: ${value}`;
    })
    .join("\n");
}

/** Arguments that say what a call is about, most telling first. */
const TELLING = ["command", "keystrokes", "cmd", "pattern", "query", "file_path", "path", "url", "skill", "description", "prompt"];
const PATH_CHARS = 80;

/** A long path by its end: agents work in temporary folders whose names say nothing. */
function shortPath(text: string): string {
  if (text.length <= PATH_CHARS || !/^\/\S+$/.test(text)) return text;
  const tail = text.slice(-PATH_CHARS);
  const slash = tail.indexOf("/");
  return `…${slash === -1 ? tail : tail.slice(slash)}`;
}

/** The first non-empty telling argument on one line; any text argument otherwise. */
export function briefOf(args: unknown): string {
  const text = isRecord(args)
    ? [...TELLING.map((k) => args[k]), ...Object.values(args)].find((v): v is string => typeof v === "string" && v.trim() !== "")
    : typeof args === "string" ? args : undefined;
  const line = shortPath((text ?? "").replace(/\s+/g, " ").trim());
  return line.length > BRIEF_CHARS ? `${line.slice(0, BRIEF_CHARS - 1)}…` : line;
}

/** Every call in the list, subagents' included. */
export function callsIn(steps: readonly AgentStep[]): CallStep[] {
  return steps.flatMap((s) => (s.kind === "call" ? [s, ...callsIn(s.sub)] : []));
}

export interface CallTally {
  calls: number;
  failed: number;
  denied: number;
}

const tallyOf = (calls: readonly CallStep[]): CallTally => ({
  calls: calls.length,
  failed: calls.filter((c) => c.failed === true && !c.denied).length,
  denied: calls.filter((c) => c.denied).length,
});

/** The agent's own calls, which is what a run counts on the trial's row, and its subagents' apart. */
export function tallies(steps: readonly AgentStep[]): { own: CallTally; inside: CallTally } {
  const own = steps.filter((s): s is CallStep => s.kind === "call");
  return { own: tallyOf(own), inside: tallyOf(own.flatMap((c) => callsIn(c.sub))) };
}
