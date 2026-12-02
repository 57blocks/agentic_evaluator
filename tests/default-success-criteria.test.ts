/**
 * A step that declares required checks and no `success_criteria` used to have
 * every trial come back undetermined ("0/0, 2 undetermined") beside checks
 * that had run and given a verdict, with a reason that said no check was
 * declared. A required check has no other use than deciding success, so the
 * step is read as `mandatory_checks: all`.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { compileSpec, parseSpec } from "../src/spec/load-spec.js";
import { decideTaskOutcome } from "../src/canon/success.js";
import { sha256 } from "../src/canon/hash.js";
import type { EvaluationResult } from "../src/canon/types.js";

const CODEGEN = "tasks/codegen-w38/spec.yaml";
const CRITERIA_LINES = "      success_criteria:\n        mandatory_checks: all\n";

async function compileCodegen(edit: (text: string) => string) {
  const original = await fs.readFile(CODEGEN, "utf-8");
  assert.ok(original.includes(CRITERIA_LINES), "the sample spec declares success_criteria where this test expects it");
  const text = edit(original);
  return compileSpec(parseSpec(text, "x.yaml"), "x.yaml", sha256(text), path.dirname(path.resolve(CODEGEN)));
}

test("a step with required checks and no success_criteria requires all of them", async () => {
  const suite = await compileCodegen((text) => text.replace(CRITERIA_LINES, ""));

  assert.deepEqual(suite.requiredChecks, ["tsc-noemit"]);
  assert.deepEqual(suite.successCriteria, { mandatory_checks: "all" });
});

test("a step with no required checks still has no success criteria", async () => {
  const suite = await compileCodegen((text) =>
    text.replace(CRITERIA_LINES, "").replace("      required_checks: [tsc-noemit]\n", "      required_checks: []\n"),
  );

  assert.deepEqual(suite.requiredChecks, []);
  assert.equal(suite.successCriteria, undefined);
});

const pass: EvaluationResult = { evaluator: "tsc-noemit", version: "v", state: "pass" };

test("required checks without criteria say the criteria are missing, not the checks", () => {
  const decision = decideTaskOutcome({ criteria: undefined, requiredChecks: ["tsc-noemit"], completion: "success", checks: [pass] });

  assert.equal(decision.outcome, "undetermined");
  assert.match(decision.reasons[0], /no success_criteria/);
  assert.doesNotMatch(decision.reasons[0], /no required checks declared/);
});
