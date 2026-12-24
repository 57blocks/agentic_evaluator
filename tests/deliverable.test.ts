import { test } from "node:test";
import assert from "node:assert/strict";
import { checkReads, deliverableText, noUnitsReasonFor, parsedUnitsFor, renderArtifacts } from "../src/adapters/deliverable.js";

const FILES = [{ path: "utils.ts", content: "export const a = 1;" }];

test("a CLI agent is judged on the files it left, not on what it said", () => {
  const said = "Created `utils.ts` in the working directory.";
  assert.equal(deliverableText("agent-cli", said, FILES), renderArtifacts(FILES));
  assert.match(deliverableText("agent-cli", said, FILES), /export const a = 1;/);
});

test("a CLI agent that left nothing keeps its printed reply as the record", () => {
  assert.equal(deliverableText("agent-cli", "nothing to do", []), "nothing to do");
});

test("model-api and codegen text is untouched", () => {
  assert.equal(deliverableText("model-api", "prose answer", []), "prose answer");
  assert.equal(deliverableText("codegen", "```file:a.ts\nx\n```", FILES), "```file:a.ts\nx\n```");
});

test("an agent that left no file and printed nothing did not complete a checked step", () => {
  assert.equal(parsedUnitsFor("agent-cli", [], "files-or-stdout", false), 0);
  assert.equal(parsedUnitsFor("agent-cli", FILES, "files-or-stdout", false), 1);
});

test("an agent that only printed its answer completed, where the check reads stdout", () => {
  assert.equal(parsedUnitsFor("agent-cli", [], "files-or-stdout", true), 1);
  assert.equal(parsedUnitsFor("agent-cli", FILES, "files-or-stdout", true), 1);
});

test("a check that reads files is not satisfied by a printed claim", () => {
  assert.equal(parsedUnitsFor("agent-cli", [], "files", true), 0);
  assert.equal(parsedUnitsFor("agent-cli", FILES, "files", true), 1);
});

test("only a command check reads stdout; the compiler and the findings matcher read files", () => {
  assert.equal(checkReads("command"), "files-or-stdout");
  assert.equal(checkReads("tsc"), "files");
  assert.equal(checkReads("findings-match"), "files");
  assert.equal(checkReads(undefined), "nothing");
});

test("an agent with nothing to show is told so in its own terms, not a parser's", () => {
  assert.equal(noUnitsReasonFor("agent-cli", "files-or-stdout"), "left no files and printed nothing to stdout");
  assert.equal(noUnitsReasonFor("agent-cli", "files"), "left no files, and this step's check reads files, not stdout");
  assert.equal(noUnitsReasonFor("codegen", "files"), undefined);
});

test("an agent step with no check is not judged on what it left", () => {
  assert.equal(parsedUnitsFor("agent-cli", [], "nothing", false), undefined);
});

test("codegen still counts its parsed files regardless of the step's checks", () => {
  assert.equal(parsedUnitsFor("codegen", FILES, "nothing", false), 1);
  assert.equal(parsedUnitsFor("model-api", FILES, "files", false), undefined);
});

const PROJECT = [
  { path: ".ab/tasks.json", content: "{}" },
  { path: "package-lock.json", content: "lock" },
  { path: "server/src/index.ts", content: "listen()" },
  { path: "AGB_EVAL_LOG.txt", content: "log" },
];

test("judge.show narrows an agent's files to the ones the judge reads", () => {
  const text = deliverableText("agent-cli", "", PROJECT, [".ab/tasks.json", "server/src/**"]);

  assert.equal(text, renderArtifacts([PROJECT[0]!, PROJECT[2]!]));
});

test("judge.show leaves out what the fixture already held unchanged, in one order on every machine", () => {
  const files = [{ path: "b.md", content: "b" }, { path: "a.md", content: "a" }, { path: "Z.md", content: "z" }];

  assert.equal(deliverableText("agent-cli", "", files, ["*.md"], new Set(["b.md"])), renderArtifacts([files[2]!, files[1]!]));
  assert.match(deliverableText("agent-cli", "", files, ["b.md"], new Set(["b.md"])), /every file left that matches judge\.show is as the fixture had it/);
});

test("no judge.show, or an empty one, keeps every file", () => {
  assert.equal(deliverableText("agent-cli", "", PROJECT), renderArtifacts(PROJECT));
  assert.equal(deliverableText("agent-cli", "", PROJECT, []), renderArtifacts(PROJECT));
});

test("judge.show that matches nothing says so instead of leaving the answer empty", () => {
  assert.match(deliverableText("agent-cli", "", PROJECT, ["docs/**"]), /none of the 4 files left match judge\.show: docs\/\*\*/);
});
