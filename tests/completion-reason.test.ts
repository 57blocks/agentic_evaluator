/**
 * Why a trial did not complete travels with it: onto its row, where the
 * report reads it, and onto the line the terminal prints. A bare "malformed"
 * beside a passing check told nobody what to fix.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { toTrialRows } from "../src/canon/adapt.js";
import { formatEvent } from "../src/cli/print.js";
import type { RunRecord } from "../src/types.js";

const REASON = "left no files and printed nothing to stdout";

const record: RunRecord = {
  candidate: "variant", inputSlug: "example", trial: 0, text: "",
  promptTokens: 0, completionTokens: 0, costUsd: 0, ms: 35, status: "ok",
  completionState: "malformed", completionReason: REASON, finishReason: "stop",
};

function rowsOf(r: RunRecord) {
  return toTrialRows({
    runId: "r", step: "main", requiredChecks: [], checkId: "check", pairwiseId: "pairwise-swap", absoluteId: "absolute-1-5",
    versions: { check: null, pairwise: "v", absolute: "v" },
    records: [r], judgements: [], judgeFailures: [], skippedPairs: [], scores: [], scoreFailures: [],
  });
}

test("a trial's row says why it did not complete", () => {
  const [row] = rowsOf(record);
  assert.equal(row!.task_outcome, "failure");
  assert.deepEqual(row!.outcome_reasons, [`candidate completion state is malformed (${REASON})`]);
});

test("a non-zero exit still reads as the reason when the record carries none", () => {
  const [row] = rowsOf({ ...record, completionReason: undefined, finishReason: "exit 2" });
  assert.match(row!.outcome_reasons[0]!, /malformed \(.*exit.*2/);
});

test("the terminal line of a trial that did not complete says why", () => {
  const [line] = formatEvent({ type: "trial", step: "main", candidate: "variant", input: "example", trial: 0, state: "malformed", reason: REASON, ms: 35, check: "pass" });
  assert.match(line!, new RegExp(`malformed variant · example · t0 \\(0\\.0s\\) — ${REASON} · check pass`));
});

test("a completed trial's line is unchanged", () => {
  const [line] = formatEvent({ type: "trial", step: "main", candidate: "variant", input: "example", trial: 0, state: "success", ms: 35, check: "pass" });
  assert.equal(line, "  success  variant · example · t0 (0.0s) · check pass");
});

test("the reason is a field of the row, so a reused trial keeps it", () => {
  const [row] = rowsOf(record);
  assert.equal(row!.completion_reason, REASON);
  assert.equal("completion_reason" in rowsOf({ ...record, completionState: "success", completionReason: undefined })[0]!, false);
});
