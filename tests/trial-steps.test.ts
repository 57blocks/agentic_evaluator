/**
 * An agent's trace as steps a person can read: every call with what came
 * back, the same calls the report counts, and nothing about the machine.
 * The streams here are written by hand; none is a copy of a recorded one.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { argsText, briefOf, callsIn, cutMiddle, STEP_CHARS, tallies, type AgentStep, type CallStep } from "../src/canon/agent-steps.js";
import { TraceError } from "../src/canon/agent-trace.js";
import { parseAtif } from "../src/traces/atif.js";
import { atifSteps } from "../src/traces/atif-steps.js";
import { parseClaudeCodeStream } from "../src/traces/claude-code.js";
import { claudeCodeSteps } from "../src/traces/claude-code-steps.js";
import { headline } from "../src/demo/client/features/trial/Steps.js";

const FIXTURES = path.resolve("tests/fixtures/agent-traces");
const read = (name: string) => fs.readFile(path.join(FIXTURES, name), "utf-8");

const at = (s: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const agent = (s: number, id: string, blocks: object[], parent: string | null = null) =>
  ({ type: "assistant", timestamp: at(s), parent_tool_use_id: parent, message: { id, model: "m", content: blocks } });
const back = (s: number, id: string, content: unknown, over: object = {}, parent: string | null = null) =>
  ({ type: "user", timestamp: at(s), parent_tool_use_id: parent, message: { content: [{ type: "tool_result", tool_use_id: id, content, ...over }] } });
const call = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, input });

const EVENTS: object[] = [
  { type: "system", subtype: "init", cwd: "/home/someone", mcp_servers: ["private-server"], plugins: ["private-plugin"], model: "m" },
  { type: "system", subtype: "hook_response", stdout: "private-hook-output" },
  agent(0, "m1", [{ type: "thinking", thinking: "look first" }, { type: "text", text: "Let me look." }, call("c1", "Bash", { command: "ls -a", description: "list" })]),
  back(2, "c1", "a.txt\nb.txt"),
  agent(3, "m2", [call("c2", "Bash", { command: "npm test" }), call("c3", "Read", { file_path: "a.txt" })]),
  back(9, "c2", [{ type: "text", text: "1 failing" }, { type: "image" }], { is_error: true }),
  { type: "system", subtype: "permission_denied", tool_name: "Read", tool_use_id: "c3" },
  back(9, "c3", "not allowed", { is_error: true }),
  agent(10, "m3", [call("c4", "Task", { prompt: "find it" })]),
  { type: "user", parent_tool_use_id: "c4", timestamp: at(10), message: { content: [{ type: "text", text: "find it" }] } },
  agent(11, "s1", [call("c5", "Grep", { pattern: "it", path: "src" })], "c4"),
  back(12, "c5", "src/a.ts:1", {}, "c4"),
  back(13, "c4", "found"),
  { type: "system", subtype: "api_retry" },
  { type: "system", subtype: "compact_boundary" },
  agent(20, "m4", [{ type: "thinking", thinking: "" }, call("c6", "Bash", { command: "sleep 999" })]),
  { type: "result", subtype: "error_max_turns" },
];
const stream = (events: readonly object[]): string => events.map((e) => JSON.stringify(e)).join("\n");

const kinds = (steps: readonly AgentStep[]): string[] => steps.map((s) => (s.kind === "call" ? s.name : s.kind));
const named = (steps: readonly AgentStep[], brief: string): CallStep => {
  const hit = callsIn(steps).find((c) => c.brief === brief);
  assert.ok(hit, brief);
  return hit;
};

test("the steps are in order: what was thought, said, called and noted", () => {
  const { steps } = claudeCodeSteps(stream(EVENTS));

  assert.deepEqual(kinds(steps), ["thought", "said", "Bash", "Bash", "Read", "Task", "note", "note", "Bash", "note"]);
  assert.deepEqual(steps.map((s) => s.at).slice(0, 6), [0, 0, 0, 3000, 3000, 10000]);
  assert.match(JSON.stringify(steps.at(-1)), /limit of turns/);
});

test("a session the provider cut short is not called finished, though its subtype says success", () => {
  const ending = (over: object): string => JSON.stringify(claudeCodeSteps(stream([{ type: "result", subtype: "success", ...over }])).steps);

  assert.match(ending({}), /The agent finished/);
  assert.match(ending({ is_error: true, api_error_status: 429 }), /Stopped: the model's API/);
  assert.match(ending({ terminal_reason: "api_error" }), /Stopped: the model's API/);
});

test("a call shows what it was given, what came back, how long it took and whether it worked", () => {
  const { steps } = claudeCodeSteps(stream(EVENTS));
  const [ls, npm, readA, sleep] = ["ls -a", "npm test", "a.txt", "sleep 999"].map((b) => named(steps, b));

  assert.deepEqual([ls!.args.text, ls!.result?.text, ls!.ms, ls!.failed], ["command: ls -a\ndescription: list", "a.txt\nb.txt", 2000, false]);
  assert.deepEqual([npm!.result?.text, npm!.failed, npm!.denied], ["1 failing\n[image]", true, false]);
  assert.deepEqual([readA!.failed, readA!.denied], [true, true]);
  assert.deepEqual([sleep!.result, sleep!.failed, sleep!.ms], [null, null, null], "nothing came back, which is not a failure");
});

test("a subagent's steps sit under the call that started it", () => {
  const { steps } = claudeCodeSteps(stream(EVENTS));
  const task = named(steps, "find it");

  assert.deepEqual(kinds(task.sub), ["said", "Grep"]);
  assert.deepEqual([task.sub[0]!.kind === "said" && task.sub[0]!.who, callsIn(steps).length], ["user", 6]);
});

test("nothing about the machine is shown, and what is left out is counted", () => {
  const read = claudeCodeSteps(stream(EVENTS));

  assert.doesNotMatch(JSON.stringify(read), /private-|someone/);
  assert.equal(read.otherEvents, 2);
});

test("a half-written last line costs that line only; a file with no event is refused", () => {
  const cut = claudeCodeSteps(`${stream(EVENTS.slice(0, 4))}\n{"type":"assist`);

  assert.deepEqual([cut.badLines, callsIn(cut.steps).length], [1, 1]);
  assert.throws(() => claudeCodeSteps("not json\n"), TraceError);
});

test("the page's calls are the report's calls, on both formats", async () => {
  const same = (steps: readonly AgentStep[], counted: ReadonlyArray<{ name: string; ms: number | null; failed: boolean | null }>) => {
    assert.equal(tallies(steps).own.calls, counted.length);
    assert.deepEqual(steps.flatMap((s) => (s.kind === "call" ? [[s.name, s.ms, s.failed]] : [])), counted.map((c) => [c.name, c.ms, c.failed]));
  };

  for (const text of [stream(EVENTS), await read("claude-code-read.jsonl"), await read("claude-code-max-budget.jsonl")]) {
    same(claudeCodeSteps(text).steps, parseClaudeCodeStream(text).tool_calls);
  }
  const atif = JSON.parse(await read("atif-terminus-fix-git.json"));
  same(atifSteps(atif).steps, parseAtif(atif).tool_calls);
});

test("the line above the steps counts the agent's own calls, and its subagents' apart", async () => {
  assert.equal(headline(claudeCodeSteps(stream(EVENTS))), "5 tool calls, 1 failed, 1 not allowed; 1 more by its subagents");
  assert.equal(headline(claudeCodeSteps(stream(EVENTS.slice(0, 4)))), "1 tool call, none failed");
  assert.match(headline(atifSteps(JSON.parse(await read("atif-terminus-fix-git.json")))), /^\d+ tool calls; this trace does not say/);
});

test("ATIF: messages, reasoning and calls; an answer that names no call goes on the step's last one", () => {
  const { steps, otherEvents } = atifSteps({
    schema_version: "ATIF-v1.8",
    steps: [
      { source: "system", message: "private-setup" },
      { source: "user", timestamp: at(0), message: "fix it" },
      {
        source: "agent", timestamp: at(1), message: "On it.", reasoning_content: "hm",
        tool_calls: [{ tool_call_id: "a", function_name: "sh", arguments: { keystrokes: "ls\n" } }, { tool_call_id: "b", function_name: "sh", arguments: { keystrokes: "pwd\n" } }],
        observation: { results: [{ source_call_id: "a", content: "x" }, { content: [{ type: "text", text: "both" }] }] },
      },
      { source: "agent", timestamp: at(3), message: "", observation: { results: [{ content: "a warning" }] } },
    ],
  });

  assert.deepEqual(kinds(steps), ["said", "thought", "said", "sh", "sh", "said"]);
  assert.deepEqual(callsIn(steps).map((c) => [c.brief, c.result?.text, c.failed, c.ms]), [["ls", "x", null, null], ["pwd", "both", null, null]]);
  assert.equal(otherEvents, 1);
  assert.doesNotMatch(JSON.stringify(steps), /private-setup/);
});

test("long text keeps its start and its end, and says how much is gone", () => {
  const { text, cut } = cutMiddle(`start${"x".repeat(5000)}the error`);

  assert.equal(cut, 5014 - STEP_CHARS);
  assert.match(text, /^start/);
  assert.match(text, /the error$/);
  assert.match(text, /3,014 characters left out/);
  assert.deepEqual(cutMiddle("short"), { text: "short", cut: 0 });
});

test("arguments read as a person writes them, and the one line says which call it was", () => {
  assert.equal(argsText({ command: "a\nb\n", timeout: 5 }), "command:\na\nb\ntimeout: 5");
  assert.equal(briefOf({ path: "src", pattern: "TODO" }), "TODO");
  assert.equal(briefOf({ body: "hello\nthere" }), "hello there");
  assert.equal(briefOf({ limit: 3 }), "");
  const long = `/private/var/folders/${"x".repeat(60)}/work/repo/src/adapter/PreAggregations.ts`;
  assert.match(briefOf({ file_path: long }), /^…\/.*work\/repo\/src\/adapter\/PreAggregations\.ts$/);
});
