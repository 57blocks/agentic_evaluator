/**
 * `agenteval summary`: several tasks' runs on one page. The pure part is
 * tested on hand-made cells; the command on committed runs.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { EXIT } from "../src/cli/exit-codes.js";
import { UsageError } from "../src/cli/args.js";
import { bufferIo } from "../src/cli/io.js";
import { main } from "../src/cli/index.js";
import { closestCandidate, renderSummary, type SummaryCandidate, type SummaryCell } from "../src/report-summary.js";

const cand = (id: string, outcomes: Array<"success" | "failure" | "undetermined">, over: Partial<SummaryCandidate> = {}): SummaryCandidate => ({
  id, model: `vendor/${id}`, checkPass: outcomes.filter((o) => o === "success").length, checkExecuted: outcomes.length,
  checkScore: null, winRate: null, record: { wins: 0, losses: 0, ties: 0 }, costPerSuccess: 0.5, p50: 60_000, chosen: false, gated: false,
  trials: outcomes.map((outcome, trial) => ({ input: "in-1", trial, outcome, reason: outcome === "failure" ? "recall 0.3 < 0.5" : "" })),
  ...over,
});

const cell = (label: string, candidates: SummaryCandidate[], over: Partial<SummaryCell> = {}): SummaryCell => ({
  label, description: null, runName: `${label}-run`, startedAt: "2026-12-01 10:00", link: `${label}/report.html`,
  chosen: candidates.find((c) => c.chosen)?.id ?? null, firmness: "directional", firmnessLabel: "directional", modeLabel: "lowest cost",
  separated: true, inputs: 1, trialsPer: candidates[0]?.trials.length ?? 0, candidates, error: null, ...over,
});

test("the summary has a row per task with its pick, and a pill per trial under each candidate", () => {
  const html = renderSummary("Which approach", [
    cell("small", [cand("agent", ["success", "success"], { chosen: true }), cand("hybrid", ["success", "failure"], { gated: true })]),
    cell("large", [cand("agent", ["failure", "failure"], { gated: true }), cand("fanout", ["success", "success"], { chosen: true })]),
  ]);

  assert.match(html, /<h1>Which approach<\/h1>/);
  assert.match(html, /href="small\/report\.html"/);
  assert.equal((html.match(/class="pill pass" title="[^"]*">✓/g) ?? []).length, 5, "one pass pill per successful trial");
  assert.equal((html.match(/class="pill miss" title="in-1 · trial \d+ · recall 0\.3 &lt; 0\.5">✗/g) ?? []).length, 3, "a failed trial says why on hover");
  assert.match(html, /2 tasks/);
});

test("a passed trial carries what its check said, so the number behind a pass is one hover away", () => {
  const said = cand("a", ["success"], { chosen: true, trials: [{ input: "in-1", trial: 0, outcome: "success", reason: "core recall 0.54 >= 0.5" }] });

  const html = renderSummary("t", [cell("x", [said, cand("b", ["failure"])])]);

  assert.match(html, /class="pill pass" title="in-1 · trial 0 · core recall 0\.54 &gt;= 0\.5">✓/);
});

test("a task where every candidate is gated out says so, and names the closest by passes", () => {
  const none = cell("hard", [cand("a", ["failure", "failure", "failure", "success"], { gated: true }), cand("b", ["success", "success", "success", "failure"], { gated: true })], { firmness: "needs-review", firmnessLabel: "needs review" });

  assert.equal(closestCandidate(none)?.id, "b");

  const html = renderSummary("t", [none]);

  assert.match(html, /no candidate qualifies/);
  assert.match(html, /closest: b 3\/4/);
});

test("a scorecard task and a level field are not shown as a recommendation", () => {
  const html = renderSummary("t", [
    cell("card", [cand("a", ["success"]), cand("b", ["success"])], { firmness: "scorecard", firmnessLabel: "scorecard" }),
    cell("level", [cand("a", ["success"], { chosen: true }), cand("b", ["success"], { costPerSuccess: 2 })], { separated: false }),
  ]);

  assert.match(html, /no pick \(scorecard\)/);
  assert.match(html, /cheapest of the tied leaders/);
  assert.equal((html.match(/pill pass">recommended/g) ?? []).length, 0);
});

test("a candidate with many trials shows its count, not a wall of pills", () => {
  const many = Array.from({ length: 40 }, (_, i) => (i < 30 ? "success" : "failure") as "success" | "failure");

  const html = renderSummary("t", [cell("big", [cand("a", many, { chosen: true }), cand("b", many)])]);

  assert.doesNotMatch(html, />✓</);
  assert.match(html, /30\/40/);
});

test("a run that could not be read is listed with its error, never dropped", () => {
  const html = renderSummary("t", [cell("ok", [cand("a", ["success"], { chosen: true }), cand("b", ["failure"])]), cell("broken", [], { error: "scores.jsonl: no such file", link: null })]);

  assert.match(html, /broken/);
  assert.match(html, /scores\.jsonl: no such file/);
});

// ── the command, on committed runs ───────────────────────────────────────────

const KYC_TASK = "datasets/tasks/kyc-ubo-v2";
const KYC_FIRST = path.join(KYC_TASK, "runs/kyc-ubo-v2-2026-10-20T02-54-50-806Z");

async function run(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const io = bufferIo();
  const code = await main(argv, io);
  return { code, out: io.stdout, err: io.stderr };
}

test("summary writes one page for a task (its latest finished run) and a named run, linking each report", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agenteval-summary-"));
  const out = path.join(dir, "summary.html");

  const r = await run(["summary", KYC_TASK, KYC_FIRST, "--out", out, "--title", "KYC twice"]);
  const html = await fs.readFile(out, "utf-8");

  assert.equal(r.code, EXIT.ok, r.err);
  assert.match(html, /<h1>KYC twice<\/h1>/);
  assert.match(html, /kyc-ubo-v2-combined-2026-10-21T00-51-45-005Z/, "a task resolves to its latest finished run");
  assert.match(html, /kyc-ubo-v2-2026-10-20T02-54-50-806Z/);
  assert.doesNotMatch(html, /Spent/, "runs that share trials are not summed into one spend");
  assert.match(html, new RegExp(`href="[^"]*${"kyc-ubo-v2-2026-10-20T02-54-50-806Z"}/report\\.html"`));
  assert.match(r.out, /2 tasks/);
});

test("summary needs an explicit --out and at least one target, and refuses to overwrite a page it did not write", async () => {
  await assert.rejects(run(["summary", KYC_TASK]), UsageError);
  await assert.rejects(run(["summary", "--out", "x.html"]), UsageError);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agenteval-summary-"));
  const theirs = path.join(dir, "report.html");
  await fs.writeFile(theirs, "<html>someone's report</html>");

  await assert.rejects(run(["summary", KYC_TASK, "--out", theirs]), /not a summary page/);
  assert.equal(await fs.readFile(theirs, "utf-8"), "<html>someone's report</html>");
});
