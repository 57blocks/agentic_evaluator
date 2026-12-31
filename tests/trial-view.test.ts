/**
 * One trial's page: found among the run's own rows, assembled from the files
 * the run kept, and honest about each one that is missing. The work dir was
 * the agent's, so nothing it left there is followed out of it.
 */

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadTrialView, type TrialKey, type TrialView } from "../src/core/trial-view.js";
import { workspaceAt } from "../src/core/workspace.js";
import { createDemoServer, listenDemo } from "../src/demo/server.js";
import { hashFor, parseRoute } from "../src/demo/client/app/routes.js";
import { trialUrl } from "../src/demo/client/lib/api.js";
import { clock, took } from "../src/demo/client/features/trial/Steps.js";

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const TRACE = [
  { type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "c1", name: "Bash", input: { command: "npm test" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "c1", content: "1 failing", is_error: true }] } },
].map((e) => JSON.stringify(e)).join("\n");

/** A row as a run writes it, down to what the page reads. */
const row = (candidate: string, input: string, trial: number, outcome: string, over: object = {}) => ({
  run: "r1", step: "fix", candidate, model_ref: "m", input, trial, completion_state: "success", truncated: false, task_outcome: outcome,
  outcome_reasons: [`tests: ${outcome === "success" ? "pass" : "fail"}`], checks: { tests: { state: outcome === "success" ? "pass" : "fail", version: "1", reason: "1 of 2" } },
  cost: { generation: 0.5, source: "estimated" }, tokens: { prompt: 1, completion: 1, cached: null }, ms: 1000, isolation: "none", agent: null, error: null, reused_from: null, ...over,
});

const ROWS = [
  row("org/a", "i1", 0, "success"),
  row("org/a", "i1", 1, "failure"),
  row("b", "i1", 0, "failure"),
  row("b", "i2", 0, "undetermined"),
  row("model", "i2", 0, "failure", { isolation: null }),
];

const COMMAND = { adapter: "agent-cli", cli: { command: "true" } };
const DEFS = { "org/a": COMMAND, b: COMMAND, model: { model: "m", system: "You are brief." } };

/** <ws>/tasks/t/runs/r1 with the rows above; `files` are relative to the run. */
async function runWith(t: TestContext, files: Record<string, string>, rows: object[] = ROWS): Promise<{ ws: string; dir: string }> {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "trial-view-"));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  const task = path.join(ws, "tasks", "t");
  const dir = path.join(task, "runs", "r1");
  const all: Record<string, string> = {
    [path.join(task, "spec.yaml")]: "run_name: t\n",
    [path.join(task, "inputs", "i1.txt")]: "fix the bug",
    [path.join(task, "inputs", "i2.txt")]: "edited since",
    [path.join(dir, "manifest.json")]: JSON.stringify({ spec: { path: "tasks/t/spec.yaml" }, test_set: { inputs: { i1: sha("fix the bug"), i2: sha("as it was") } }, candidates: DEFS, prompts: { step_file: "p.md", files: { "p.md": "Say it briefly:\n{{input}}" } } }),
    [path.join(dir, "scores.jsonl")]: rows.map((r) => JSON.stringify(r)).join("\n"),
    ...Object.fromEntries(Object.entries(files).map(([rel, text]) => [path.join(dir, rel), text])),
  };
  for (const [file, text] of Object.entries(all)) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
  return { ws, dir };
}

const key = (candidate: string, input: string, trial: number): TrialKey => ({ candidate, input, trial });
async function view(dir: string, k: TrialKey): Promise<TrialView> {
  const v = await loadTrialView(dir, k);
  assert.ok(v);
  return v;
}

test("a failed trial: its grade, its input and answer, and what the agent ran", async (t) => {
  const { dir } = await runWith(t, { "checks/org_a__i1__t1/.eval-trace.jsonl": TRACE, "raw/org_a__i1__t1.txt": "done!" });
  const v = await view(dir, key("org/a", "i1", 1));

  assert.equal(v.row.checks.tests?.reason, "1 of 2");
  assert.deepEqual([v.question?.text, v.question?.doubt, v.answer], ["fix the bug", null, { text: "done!", cut: 0 }]);
  assert.ok(v.work.kind === "steps");
  assert.deepEqual(v.work.steps.map((s) => s.kind === "call" && [s.brief, s.result?.text, s.failed]), [["npm test", "1 failing", true]]);
});

test("walking the failures follows the run's order, from a success too", async (t) => {
  const { dir } = await runWith(t, {});
  const [passed, first, last] = [await view(dir, key("org/a", "i1", 0)), await view(dir, key("org/a", "i1", 1)), await view(dir, key("model", "i2", 0))];

  assert.deepEqual(passed.notPassed, { total: 4, position: null, previous: null, next: key("org/a", "i1", 1) });
  assert.deepEqual(first.notPassed, { total: 4, position: 1, previous: null, next: key("b", "i1", 0) });
  assert.deepEqual([last.notPassed.position, last.notPassed.previous, last.notPassed.next], [4, key("b", "i2", 0), null]);
  assert.deepEqual(first.sameInput.map((s) => [s.candidate, s.trial, s.outcome]), [["org/a", 0, "success"], ["org/a", 1, "failure"], ["b", 0, "failure"]]);
});

test("an input edited since the run says so; the copy kept with the trial is preferred", async (t) => {
  const { dir } = await runWith(t, { "checks/model__i2__t0/input.txt": "as it was" });

  assert.deepEqual((await view(dir, key("b", "i2", 0))).question, { text: "edited since", cut: 0, system: null, doubt: "input-changed" });
  const sent = "Say it briefly:\nas it was";
  assert.deepEqual((await view(dir, key("model", "i2", 0))).question, { text: sent, cut: 0, system: "You are brief.", doubt: null });
});

test("a model's question is the whole prompt it was sent, or says what is missing from it", async (t) => {
  const { dir } = await runWith(t, {});
  const manifest = JSON.parse(await fs.readFile(path.join(dir, "manifest.json"), "utf-8"));
  const doubtWith = async (over: object) => {
    await fs.writeFile(path.join(dir, "manifest.json"), JSON.stringify({ ...manifest, ...over }));
    const q = (await view(dir, key("model", "i2", 0))).question;
    return [q?.text, q?.doubt];
  };

  assert.deepEqual(await doubtWith({}), ["Say it briefly:\nedited since", "input-changed"]);
  assert.deepEqual(await doubtWith({ prompts: null }), ["edited since", "no-template"]);
});

test("without the trace the names of the calls are shown, and without those the reason", async (t) => {
  const { dir } = await runWith(t, {
    "traces/b__i1__t0.json": JSON.stringify({ tool_calls: [{ name: "Read", ms: 5, failed: null }] }),
    "checks/b__i2__t0/AGENT_OUTPUT.log": "it crashed\n",
  });
  const [names, none, model] = [await view(dir, key("b", "i1", 0)), await view(dir, key("b", "i2", 0)), await view(dir, key("model", "i2", 0))];

  assert.ok(names.work.kind === "names");
  assert.deepEqual(names.work.calls, [{ name: "Read", ms: 5, failed: null }]);
  assert.ok(none.work.kind === "none" && /cli\.trace/.test(none.work.why));
  assert.equal(none.log?.text, "it crashed\n");
  assert.ok(model.work.kind === "none" && /one model call/.test(model.work.why));
});

test("a trace an older version refused for its size is read here; the row's own error is given when there is none", async (t) => {
  const long = [TRACE, ...Array.from({ length: 30 }, () => JSON.stringify({ type: "tool_progress", pad: "x".repeat(100_000) }))].join("\n");
  const rows = [row("b", "i1", 0, "failure", { agent_error: ".eval-trace.jsonl is 3000000 bytes, over 2097152" }), row("b", "i1", 1, "failure", { agent_error: "a.jsonl was a symlink" })];
  const { dir } = await runWith(t, { "checks/b__i1__t0/.eval-trace.jsonl": long }, rows);

  const read = (await view(dir, key("b", "i1", 0))).work;
  assert.ok(long.length > 2 * 1024 * 1024 && read.kind === "steps" && read.steps.length === 1 && read.otherEvents === 30);
  const none = (await view(dir, key("b", "i1", 1))).work;
  assert.ok(none.kind === "none" && /was a symlink/.test(none.why));
});

test("a link the agent left in place of its trace is not followed", async (t) => {
  const { ws, dir } = await runWith(t, { "checks/b__i1__t0/keep.txt": "" });
  await fs.writeFile(path.join(ws, "secret.jsonl"), TRACE.replace("npm test", "the answer key"));
  await fs.symlink(path.join(ws, "secret.jsonl"), path.join(dir, "checks/b__i1__t0/.eval-trace.jsonl"));
  await fs.symlink(path.join(ws, "secret.jsonl"), path.join(dir, "checks/b__i1__t0/input.txt"));
  const v = await view(dir, key("b", "i1", 0));

  assert.ok(v.work.kind === "none" && /symlink/.test(v.work.why));
  assert.equal(v.question?.text, "fix the bug");
  assert.doesNotMatch(JSON.stringify(v), /answer key/);
});

test("a combined run reads the trial from the run it came from", async (t) => {
  const { dir } = await runWith(t, { "combined-from.json": JSON.stringify({ trials: [{ trial: "b · i1 · 0", from: "r0" }] }) });
  const source = path.join(dir, "..", "r0");
  await fs.mkdir(path.join(source, "checks/b__i1__t0"), { recursive: true });
  await fs.mkdir(path.join(source, "raw"));
  await fs.writeFile(path.join(source, "checks/b__i1__t0/.eval-trace.jsonl"), TRACE);
  await fs.writeFile(path.join(source, "raw/b__i1__t0.txt"), "from r0");
  const v = await view(dir, key("b", "i1", 0));

  assert.deepEqual([v.work.kind, v.answer?.text], ["steps", "from r0"]);
});

test("the server answers for a trial of a listed run, and for nothing else", async (t) => {
  const { ws } = await runWith(t, { "checks/org_a__i1__t1/.eval-trace.jsonl": TRACE });
  const server = createDemoServer(await workspaceAt(ws));
  const base = await listenDemo(server, 0);
  t.after(() => server.close());
  const get = async (url: string) => {
    const res = await fetch(base + url);
    return { status: res.status, body: await res.text() };
  };

  const hit = await get(trialUrl("run/r1", key("org/a", "i1", 1)));
  assert.equal(hit.status, 200);
  assert.equal((JSON.parse(hit.body) as TrialView).work.kind, "steps");
  assert.equal((await get(trialUrl("run/r1", key("org/a", "i1", 9)))).status, 404);
  assert.equal((await get(trialUrl("run/r1", key("../../r1", "i1", 1)))).status, 404);
  assert.equal((await get("/api/trial/run/r1?candidate=b&input=i1")).status, 400);
  assert.equal((await get("/api/trial/run/r1?candidate=b&input=i1&trial=-1")).status, 400);
  assert.equal((await get(`/api/trial/${encodeURIComponent("run/r1/../../../..")}?candidate=b&input=i1&trial=0`)).status, 404);
  assert.equal((await get(`/api/trial/run/r1%2F..%2F..?candidate=b&input=i1&trial=0`)).status, 403);
});

test("a trial's address survives a candidate id with a slash, and is not taken for a report", () => {
  const route = { view: "trial", runId: "r 1", dir: "run/r 1/step", candidate: "org/a:free", input: "i&1", trial: 2 } as const;

  assert.deepEqual(parseRoute(hashFor(route)), route);
  assert.deepEqual(parseRoute("#run=r1&trial=run/r1&candidate=a&input=i&n=x"), { view: "run", runId: "r1" });
});

test("times read as a clock, and durations in the unit that fits", () => {
  assert.deepEqual([7_000, 750_000, 3_729_000].map(clock), ["0:07", "12:30", "1:02:09"]);
  assert.deepEqual([12, 800, 61_000].map(took), ["<0.1 s", "0.8 s", "1 min 1 s"]);
});
