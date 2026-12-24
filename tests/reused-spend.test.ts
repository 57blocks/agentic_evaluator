/**
 * What a run reused was paid for once, by the run that made it.
 *
 * A run's ledger keeps what its evidence cost, reused trials and verdicts
 * included, so adding ledgers up counted that money once per run that reused
 * it: runs that cost $0.39 showed as $1.44 spent.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { costedResults, newSpend, reusedCost } from "../src/canon/cost.js";
import type { EvaluationRow, TrialRow } from "../src/canon/rows.js";
import { buildWorkflowRecord } from "../src/canon/workflow.js";
import { bufferIo } from "../src/cli/io.js";
import { main } from "../src/cli/index.js";
import { formatEvent } from "../src/cli/print.js";
import { workspaceAt } from "../src/core/workspace.js";
import { listTasks, type RunView, type TaskView } from "../src/demo/catalog.js";
import { runMeta, spendLabel } from "../src/demo/client/lib/format.js";
import { carriedOf, ownSpend, spendOf, withCarried } from "../src/demo/spend.js";
import { buildStepReport } from "../src/report-model.js";
import { loadBundle, renderRunReport } from "../src/report-v2.js";
import { renderWorkflowReport } from "../src/report-workflow.js";
import { buildOverview } from "../src/server/overview.js";
import { fakeJudge, judgedTask, run } from "./helpers/judged-task.js";
import { workflowStepFixture } from "./helpers/workflow-fixture.js";

/** The fake judge's price for one call: 1,100 tokens at $1 per million. */
const CALL = 0.0011;
const near = (actual: number | null | undefined, expected: number, message = "cost"): void =>
  assert.ok(actual != null && Math.abs(actual - expected) < 1e-6, `${message}: ${actual}, expected ${expected}`);

const trial = (generation: number, retry: number, reused_from: string | null): TrialRow =>
  ({ cost: { generation, retry, source: "provider-reported" }, reused_from }) as TrialRow;
const cost = (usd: number, retry_usd = 0) => ({ usd, retry_usd, source: "provider-reported" as const, calls: 2 });
const verdict = (row: Partial<EvaluationRow>): EvaluationRow => row as EvaluationRow;

test("only what a row says it reused counts as reused: retries included, a lost vote and older rows left out", () => {
  assert.equal(reusedCost([trial(1, 0.25, "runs/r1"), trial(4, 0.5, null)], []), 1.25);
  assert.equal(reusedCost([], [verdict({ cost: cost(0.5, 0.1), reused_from: "runs/r1" }), verdict({ cost: cost(8) }), verdict({})]), 0.6);

  // One vote kept, one asked now; the row's retries are a third, failed vote's, paid now.
  const partly = verdict({ cost: cost(0.5, 0.3), votes: [{ cost: cost(0.2), reused_from: "runs/r1" }, { cost: cost(0.3) }] as EvaluationRow["votes"] });
  assert.equal(reusedCost([], [partly]), 0.2);

  // Every vote kept: the row says so, and is not counted again vote by vote.
  const votes = [{ cost: cost(0.2), reused_from: "runs/r1" }, { cost: cost(0.3), reused_from: "runs/r1" }] as EvaluationRow["votes"];
  assert.equal(reusedCost([], [verdict({ cost: cost(0.5), reused_from: "runs/r1", votes })]), 0.5);
  assert.equal(newSpend(0.1 + 0.2, 0.3), 0, "rounding never leaves a run a negative or stray spend");
});

test("a workspace's total counts reused evidence once, in the run that paid for it", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  const first = await run(ws, dir);
  const again = await run(ws, dir, "--reuse");
  const spec = path.join(dir, "spec.yaml");
  await fs.writeFile(spec, (await fs.readFile(spec, "utf-8")).replace("    methods:", "    votes: 3\n    methods:"));
  const voted = await run(ws, dir, "--reuse");
  assert.equal(judge.calls(), 9 + 12, "nine calls, none, then two more votes on three pairs");

  const { tasks } = await listTasks({ ws: workspaceAt(ws) });
  const views = new Map(tasks[0]!.runs.map((r) => [r.id, r]));
  near(ownSpend(views.get(first.name)!), 9 * CALL, "first run");
  assert.equal(views.get(first.name)!.reusedUsd, undefined);
  near(views.get(again.name)!.totalUsd, 9 * CALL, "the evidence still cost what it cost");
  assert.equal(ownSpend(views.get(again.name)!), 0);
  near(views.get(voted.name)!.totalUsd, 21 * CALL);
  near(ownSpend(views.get(voted.name)!), 12 * CALL, "only the missing votes");

  near(tasks[0]!.spentUsd, 21 * CALL, "the task's total is what was billed");
  near((await buildOverview(workspaceAt(ws))).spend.totalUsd, 21 * CALL, "the home page's too");
  const io = bufferIo();
  await main(["ls", "--workspace", ws], io);
  assert.match(io.stdout, /3 run\(s\), spent \$0\.0231/);
});

test("when the run that paid is gone, its cost stays in the total, with the run that carries its results", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  const first = await run(ws, dir);
  const again = await run(ws, dir, "--reuse");
  await fs.rename(path.join(dir, "runs", first.name), path.join(ws, "elsewhere"));

  const { tasks } = await listTasks({ ws: workspaceAt(ws) });
  assert.deepEqual(tasks[0]!.runs.map((r) => r.id), [again.name]);
  near(tasks[0]!.spentUsd, 9 * CALL);
  assert.equal(ownSpend(tasks[0]!.runs[0]!), 0, "the run itself still paid nothing");
  const { spend } = await buildOverview(workspaceAt(ws));
  near(spend.totalUsd, 9 * CALL);
  near(spend.carriedUsd, 9 * CALL);
  const io = bufferIo();
  await main(["ls", "--workspace", ws], io);
  assert.match(io.stdout, /spent \$0\.0099 \(\$0\.0099 of it by runs not listed/);
});

test("each result counts once, however many runs carry it and whichever run it was copied from", () => {
  const row = (id: string, usd: number, reused_from: string | null = null): TrialRow =>
    ({ step: "s", trial_hash: id, ms: 7, cost: { generation: usd, source: "provider-reported" }, reused_from }) as TrialRow;
  const loaded = (id: string, trials: TrialRow[], combinedFrom: string[] | null = null) => ({
    view: { id, startedAt: id, combinedFrom, totalUsd: trials.reduce((n, x) => n + x.cost.generation, 0), reusedUsd: reusedCost(trials, []) } as unknown as RunView,
    results: costedResults(trials, []),
  });
  // r2 is gone. It had copied `a` from r1 and paid for `b`, so r3's rows name r2 for both.
  const r1 = loaded("r1", [row("a", 4)]);
  const r3 = loaded("r3", [row("a", 4, "runs/r2"), row("b", 2, "runs/r2"), row("c", 1)]);
  const r4 = loaded("r4", [row("a", 4, "runs/r3"), row("b", 2, "runs/r3")]);
  const both = loaded("r5", [row("b", 2, "runs/r2"), row("z", 9, "runs/r0")], ["r3", "r4"]);

  const runs = withCarried([both, r4, r3, r1]);
  assert.deepEqual(runs.map((r) => [r.id, r.carriedUsd]), [["r5", undefined], ["r4", undefined], ["r3", 2], ["r1", undefined]]);
  assert.equal(spendOf(runs), 4 + 2 + 1);
  assert.equal(carriedOf(runs), 2);
  assert.equal(
    spendLabel({ budgetUsd: null, runs, spentUsd: spendOf(runs) } as unknown as TaskView)?.text,
    "$7.00 over 3 runs · $2.00 from unlisted runs · 1 combined run not counted",
  );

  const cutOff = { ...r1, view: { ...r1.view, totalUsd: null } };
  assert.equal(spendOf(withCarried([cutOff, r3])), 7, "a run listed without a ledger counts nothing, so its results count where they were reused");
});

test("votes that look alike are still counted apart", () => {
  const vote = (reused_from?: string) => ({ cost: cost(0.5), ms: 3, ...(reused_from ? { reused_from } : {}) });
  const row = (votes: object[]) => verdict({ evaluator: "judge", verdict_key: "k", cost: cost(0.5 * votes.length), votes: votes as EvaluationRow["votes"] });
  const first = costedResults([], [row([vote(), vote(), vote()])]);
  const later = costedResults([], [row([vote("runs/r1"), vote("runs/r1"), vote("runs/r1"), vote(), vote()])]);
  assert.equal(new Set(first.map((r) => r.id)).size, 3);
  assert.deepEqual(later.filter((r) => r.reused).map((r) => r.id), first.map((r) => r.id));
});

test("a run says what it paid and what it reused: terminal, dashboard report and offline page", async (t) => {
  const judge = await fakeJudge(t);
  const { ws, dir } = await judgedTask(t, judge.url);
  const first = await run(ws, dir);
  const again = await run(ws, dir, "--reuse");

  assert.match(again.stdout, /total \$0\.0099 \(estimated\): \$0\.0000 new, \$0\.0099 reused from earlier runs/);
  assert.match(again.stdout, /ledger total \$0\.0099 \(estimated, \$0\.0000 of it new\)/);
  assert.doesNotMatch(first.stdout, / new| reused from/);

  const bundle = await loadBundle(path.join(dir, "runs", again.name));
  const { verdict: v, ledgerNote } = buildStepReport(bundle);
  assert.equal(v.spend, 0);
  near(v.reused, 9 * CALL);
  assert.match(ledgerNote, /what this evidence cost to make: \$0\.0000 new, \$0\.0099 reused from earlier runs/);
  assert.match(renderRunReport(bundle), /\$0\.0000 new, \$0\.0099 reused from earlier runs/);

  const original = await loadBundle(path.join(dir, "runs", first.name));
  near(buildStepReport(original).verdict.spend, 9 * CALL);
  assert.doesNotMatch(renderRunReport(original), /reused from earlier runs/);
});

test("a multi-step run says it for the whole workflow", () => {
  const record = buildWorkflowRecord({ protocolVersion: "0.3", runId: "r-1", runName: "r", steps: [workflowStepFixture()], control: null, proposed: null, validation: null });
  const total = record.ledger.total;
  const note = `$${(total - 1).toFixed(4)} new, $1.0000 reused from earlier runs`;

  assert.ok(renderWorkflowReport(record, "", null, [], { steps: [], candidates: [], reusedUsd: 1 }).includes(note));
  assert.doesNotMatch(renderWorkflowReport(record, ""), /reused from earlier runs/);
  const done = { type: "run.done" as const, runId: "r", dir: "runs/r", steps: [], totalUsd: total, html: false };
  assert.ok(formatEvent({ ...done, reusedUsd: 1 }).join("\n").includes(note));
  assert.doesNotMatch(formatEvent(done).join("\n"), /reused/);
});

test("reused evidence is not an overrun: the budget never charged the run for it", () => {
  const runs = [{ totalUsd: 1.2, reusedUsd: 0.9, combinedFrom: null }, { totalUsd: 0.9, combinedFrom: null }] as unknown as RunView[];
  const task = { budgetUsd: 1, runs, spentUsd: spendOf(runs) } as unknown as TaskView;

  assert.deepEqual(spendLabel(task), { text: "$1.20 over 2 runs · cap $1 per run", over: false });
  const line = runMeta({ id: "r", startedAt: "2026-12-24T00:00:00Z", totalUsd: 1.2, reusedUsd: 0.9, steps: [] } as unknown as RunView);
  assert.ok(line.includes("$1.2000 · $0.3000 new, rest reused"), line);
});
