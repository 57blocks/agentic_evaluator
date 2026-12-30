/**
 * What a Claude Code stream says was spent. Its totals run up over a session,
 * and one stream can hold several sessions: reading only the first result
 * recorded a five-session command at the price of its first session, and a
 * trace over 2 MB, which is any long run, was recorded at nothing.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseClaudeCodeStream } from "../src/traces/claude-code.js";
import { MAX_TRACE_BYTES, readTraceFile } from "../src/traces/index.js";
import { MAX_WORK_FILE_BYTES } from "../src/adapters/work-file.js";
import { agentCliAdapter } from "../src/adapters/resolve.js";
import type { CandidateRequest } from "../src/adapters/types.js";

const MODEL = "claude-opus-5-6";
let nextId = 0;

const init = (session: string) => ({ type: "system", subtype: "init", session_id: session, model: MODEL, apiKeySource: "none" });
const works = (session: string, model = MODEL) => ({ type: "assistant", session_id: session, message: { id: `m${nextId++}`, model, usage: { input_tokens: 5 }, content: [] } });
const denied = (...ids: string[]) => ids.map((id) => ({ tool_name: "Bash", tool_use_id: id, tool_input: {} }));

/** A result whose running totals stand at `cost`; tokens go up with it, so a wrong total shows in both. */
const result = (session: string, cost: number, extra: object = {}) => ({
  type: "result", subtype: "success", session_id: session, total_cost_usd: cost, permission_denials: [],
  modelUsage: { [MODEL]: { inputTokens: cost * 10, cacheCreationInputTokens: cost * 100, cacheReadInputTokens: cost * 1000, outputTokens: cost * 20, costUSD: cost, provider: "firstParty" } },
  ...extra,
});
/** What Claude prints when its process crashed, or the API refused it before anything ran. */
const zeroed = (session: string, extra: object = {}) => result(session, 0, { subtype: "error_during_execution", modelUsage: {}, ...extra });

const stream = (...events: object[]) => events.map((e) => JSON.stringify(e)).join("\n");
const totalsAt = (cost: number) => ({ prompt: cost * 110, completion: cost * 20, cached: cost * 1000, costUsd: cost });

test("a session woken again prints running totals: the last one counts, not the first and not their sum", () => {
  const t = parseClaudeCodeStream(stream(
    init("s1"), works("s1"), result("s1", 2), works("s1"), result("s1", 3, { subtype: "error_max_budget_usd" }),
  ));
  assert.deepEqual(t.usage, totalsAt(3));
  assert.equal(t.cost_usd, 3);
  assert.equal(t.usage_partial, undefined);
  assert.equal(t.ended, "max_budget");
  assert.equal(t.turns, 2);
});

test("several sessions in one stream add up, each at its own last total, also when they overlap", () => {
  const t = parseClaudeCodeStream(stream(
    init("s1"), works("s1"), result("s1", 1), init("s2"), works("s2"), works("s1"), result("s2", 4), result("s1", 3), init("s3"), works("s3"), result("s3", 1),
  ));
  assert.deepEqual(t.usage, totalsAt(3 + 4 + 1));
  assert.equal(t.provider, "anthropic-subscription");
  assert.equal(t.usage_partial, undefined);
});

test("a total that falls started over, so what stood before it still counts", () => {
  const t = parseClaudeCodeStream(stream(init("s1"), works("s1"), result("s1", 5), init("s1"), works("s1"), result("s1", 1), works("s1"), result("s1", 2)));
  assert.deepEqual(t.usage, totalsAt(5 + 2));
});

test("a session the provider refused before it ran adds nothing, and hides nothing", () => {
  const refusal = zeroed("s2", { subtype: "success", is_error: true, terminal_reason: "api_error", api_error_status: 429, result: "limit" });
  const t = parseClaudeCodeStream(stream(init("s1"), works("s1"), result("s1", 2), init("s2"), works("s2", "<synthetic>"), refusal));
  assert.deepEqual(t.usage, totalsAt(2));
  assert.equal(t.usage_partial, undefined, "no call was made that the totals miss");
  assert.equal(t.ended, "provider_error");
});

test("work no total covers makes the figure a lower bound: a session cut off, or a crash that printed zeros", () => {
  const cutOff = parseClaudeCodeStream(stream(init("s1"), works("s1"), result("s1", 2), init("s2"), works("s2")));
  const crashed = parseClaudeCodeStream(stream(init("s1"), works("s1"), result("s1", 2), works("s1"), zeroed("s1")));
  for (const t of [cutOff, crashed]) {
    assert.deepEqual(t.usage, totalsAt(2), "what is known is kept");
    assert.equal(t.usage_partial, true);
  }
  const nothingKnown = parseClaudeCodeStream(stream(init("s1"), works("s1"), zeroed("s1")));
  assert.equal(nothingKnown.usage, null, "zeros after real work are not a measured $0");
});

test("denied calls are counted once each, over every result", () => {
  const t = parseClaudeCodeStream(stream(
    init("s1"), works("s1"), result("s1", 1, { permission_denials: denied("a") }), works("s1"), result("s1", 2, { permission_denials: denied("a", "b") }),
    init("s2"), works("s2"), result("s2", 1, { permission_denials: denied("c") }),
  ));
  assert.equal(t.denials, 3);
});

test("a trace over the 2 MB a deliverable may have is read; one over the trace's own cap is refused", async () => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "cc-big-"));
  try {
    const file = path.join(workDir, ".eval-trace.jsonl");
    // Three-byte characters, so some straddle the pieces the file is read in.
    const filler = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "x", content: "文".repeat(MAX_WORK_FILE_BYTES) }] } };
    await fs.writeFile(file, stream(init("s1"), works("s1"), filler, result("s1", 3)));
    const read = await readTraceFile(workDir, "claude-code");
    assert.ok(read && "trace" in read);
    assert.equal(read.trace.cost_usd, 3);
    await fs.truncate(file, MAX_TRACE_BYTES + 1); // sparse: nothing is written
    const refused = await readTraceFile(workDir, "claude-code");
    assert.ok(refused && "error" in refused);
    assert.match(refused.error, /over 67108864; not read as claude-code/);
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
});

/** Runs a command that leaves this trace, as a candidate declaring only `trace: claude-code`. */
async function runLeaving(trace: string) {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "cc-cost-"));
  const source = path.join(workDir, "..", `${path.basename(workDir)}.jsonl`);
  await fs.writeFile(source, trace);
  const code = `require('fs').copyFileSync(${JSON.stringify(source)}, '.eval-trace.jsonl'); require('fs').writeFileSync('out.txt', 'x')`;
  const request: CandidateRequest = { stepId: "s", candidateId: "c", inputId: "i", inputText: "go", promptTemplate: "", temperature: 0, timeoutMs: 10_000, cli: { argv: [process.execPath, "-e", code], trace: "claude-code" } };
  try {
    return await agentCliAdapter.execute(request, { workDir, taskRoot: workDir });
  } finally {
    await Promise.all([fs.rm(source, { force: true }), fs.rm(workDir, { recursive: true, force: true })]);
  }
}

test("the trial is billed for every session, and a lower bound is not passed off as the cost", async () => {
  const whole = await runLeaving(stream(init("s1"), works("s1"), result("s1", 1), init("s2"), works("s2"), result("s2", 4)));
  assert.equal(whole.costUsd, 5);
  assert.equal(whole.costSource, "estimated");
  const cut = await runLeaving(stream(init("s1"), works("s1"), result("s1", 1), init("s2"), works("s2")));
  assert.equal(cut.costUsd, 1, "kept, so the budget sees it");
  assert.equal(cut.costSource, "none", "not observed in full, so it cannot make the candidate the cheaper one");
});
