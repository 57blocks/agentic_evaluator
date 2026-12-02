/**
 * A judge that reasons can spend its whole token cap thinking and return
 * nothing. Asking again under the same cap buys the same nothing three times:
 * the call is given up on at once, the error names the setting, and the cap
 * (with the reasoning effort) is the spec's to declare.
 */

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { judgePair } from "../src/judge.js";
import { scoreOne } from "../src/score.js";
import { EvaluatorCallError } from "../src/canon/usage.js";
import { compileSpec, parseSpec } from "../src/spec/load-spec.js";
import { sha256 } from "../src/canon/hash.js";

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };

afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
});

/** Answer every request with `reply(n)`, keeping each request body. */
function mockFetch(reply: (n: number) => unknown): { bodies: Record<string, unknown>[] } {
  const seen: { bodies: Record<string, unknown>[] } = { bodies: [] };
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    seen.bodies.push(JSON.parse(init?.body ?? "{}") as Record<string, unknown>);
    return new Response(JSON.stringify(reply(seen.bodies.length)), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return seen;
}

const USAGE = { prompt_tokens: 900, completion_tokens: 8000, cost: 0.02 };
const SPENT_ON_THINKING = { choices: [{ finish_reason: "length", message: { content: "" } }], usage: USAGE };
const CUT_MID_JSON = { choices: [{ finish_reason: "length", message: { content: '{"overall": {"winner": "A", "rea' } }], usage: USAGE };
const verdict = (winner: string) => ({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ overall: { winner, reason: "clearer" } }) } }], usage: USAGE });
const grade = { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ overall: { score: 4, reason: "sound" } }) } }], usage: USAGE };

const PAIR = {
  judgeModel: "x/judge",
  timeoutMs: 5_000,
  rubric: "be fair",
  dimensions: [],
  inputSlug: "in-1",
  a: "cand-a",
  aText: "alpha",
  b: "cand-b",
  bText: "beta",
};
const ONE = { judgeModel: "x/judge", timeoutMs: 5_000, rubric: "be fair", dimensions: [], text: "alpha" };

test("a judge reply that came back empty at the token cap is not asked for again", async () => {
  process.env.OPENROUTER_API_KEY = "or-key";
  const seen = mockFetch(() => SPENT_ON_THINKING);

  await assert.rejects(judgePair(PAIR), (err: unknown) => {
    assert.ok(err instanceof EvaluatorCallError);
    assert.match(err.message, /8000-token cap/);
    assert.match(err.message, /evaluators\.judge\.generation_settings\.max_tokens/);
    assert.equal(err.attempts.length, 1, "the one billed attempt is kept");
    return true;
  });
  assert.equal(seen.bodies.length, 1);
});

test("a judge reply cut mid-JSON at the token cap is not asked for again", async () => {
  process.env.OPENROUTER_API_KEY = "or-key";
  const seen = mockFetch(() => CUT_MID_JSON);

  await assert.rejects(judgePair(PAIR), /8000-token cap/);
  assert.equal(seen.bodies.length, 1);
});

test("a scorer reply that came back empty at the token cap is not asked for again", async () => {
  process.env.OPENROUTER_API_KEY = "or-key";
  const seen = mockFetch(() => SPENT_ON_THINKING);

  await assert.rejects(scoreOne(ONE), (err: unknown) => {
    assert.ok(err instanceof EvaluatorCallError);
    assert.match(err.message, /4000-token cap/);
    assert.equal(err.attempts.length, 1);
    return true;
  });
  assert.equal(seen.bodies.length, 1);
});

test("a judge on Anthropic's own API, which calls the cap max_tokens, is not asked again either", async () => {
  process.env.ANTHROPIC_API_KEY = "ant-key";
  const seen = mockFetch(() => ({ model: "claude-x", stop_reason: "max_tokens", content: [{ type: "text", text: '{"overall": {"winner": "A", "rea' }], usage: { input_tokens: 900, output_tokens: 8000 } }));
  const judgeEndpoint = { route: "anthropic" as const, price: { input: 2, output: 10 } };

  await assert.rejects(judgePair({ ...PAIR, judgeModel: "claude-x", judgeEndpoint }), /8000-token cap/);
  assert.equal(seen.bodies.length, 1);
});

test("the judge and the scorer send the declared cap and reasoning effort", async () => {
  process.env.OPENROUTER_API_KEY = "or-key";
  const settings = { maxTokens: 32000, reasoningEffort: "low" as const };
  const seen = mockFetch((n) => (n === 1 ? verdict("A") : n === 2 ? verdict("B") : grade));

  await judgePair({ ...PAIR, settings });
  await scoreOne({ ...ONE, settings });

  assert.deepEqual(seen.bodies.map((b) => b.max_tokens), [32000, 32000, 32000]);
  assert.deepEqual(seen.bodies.map((b) => b.reasoning), [{ effort: "low" }, { effort: "low" }, { effort: "low" }]);
});

test("without declared settings the caps stay 8000 for a comparison and 4000 for a grade", async () => {
  process.env.OPENROUTER_API_KEY = "or-key";
  const seen = mockFetch((n) => (n === 1 ? verdict("A") : n === 2 ? verdict("B") : grade));

  await judgePair(PAIR);
  await scoreOne(ONE);

  assert.deepEqual(seen.bodies.map((b) => b.max_tokens), [8000, 8000, 4000]);
});

const CODEGEN = "tasks/codegen-w38/spec.yaml";
const JUDGE_LINE = "    model: google/gemini-3.1-pro-preview";

async function compileWithJudge(extra: string) {
  const text = (await fs.readFile(CODEGEN, "utf-8")).replace(JUDGE_LINE, `${JUDGE_LINE}\n${extra}`);
  return compileSpec(parseSpec(text, "x.yaml"), "x.yaml", sha256(text), path.dirname(path.resolve(CODEGEN)));
}

test("evaluators.judge.generation_settings reaches the suite", async () => {
  const suite = await compileWithJudge("    generation_settings: { max_tokens: 32000, reasoning_effort: low }");
  assert.deepEqual(suite.judgeSettings, { maxTokens: 32000, reasoningEffort: "low" });
});

test("a judge takes no sampling settings: its temperature is the harness's", async () => {
  await assert.rejects(compileWithJudge("    generation_settings: { temperature: 0.7 }"), /schema validation/);
});
