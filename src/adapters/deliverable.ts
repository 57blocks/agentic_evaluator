/**
 * What gets evaluated for a candidate: the thing it produced, not the thing it
 * said about what it produced.
 *
 * A model-api candidate answers in text, so the text IS the deliverable. A CLI
 * agent leaves files on disk and prints a summary ("Created utils.ts …") — judge
 * that summary and you are grading a claim, not the work. The codegen adapter is
 * untouched: it parses its artifacts out of the model text, which already
 * carries them.
 */

import { matchesShow } from "../canon/show.js";
import type { ArtifactFile, CandidateAdapterId } from "./types.js";

/** Renders artifacts the way the chained-workflow handoff does. */
export function renderArtifacts(artifacts: readonly ArtifactFile[]): string {
  return artifacts.map((f) => "```file:" + f.path + "\n" + f.content + "\n```").join("\n\n");
}

/**
 * `show` (`evaluators.judge.show`) narrows an agent's files to the ones worth
 * reading: a whole project carries lockfiles and logs that would crowd the
 * judge's context and say nothing about the work. The check still gets every
 * file; only this text, which the judge reads and the report shows, narrows.
 */
export function deliverableText(
  adapter: CandidateAdapterId,
  text: string,
  artifacts: readonly ArtifactFile[],
  show?: readonly string[],
): string {
  if (adapter !== "agent-cli" || artifacts.length === 0) return text;
  if (!show || show.length === 0) return renderArtifacts(artifacts);
  const shown = artifacts.filter((f) => matchesShow(f.path, show));
  return shown.length > 0 ? renderArtifacts(shown) : `(none of the ${artifacts.length} files left match judge.show: ${show.join(", ")})`;
}

/** What a step's check reads of an agent's work: nothing (no check), its files only, or `output.txt` too. */
export type CheckReads = "nothing" | "files" | "files-or-stdout";

/**
 * A command check runs a script that reads `output.txt`, which is stdout when
 * the agent left no file. The compiler and the findings matcher read files:
 * with none they do not run, and "not evaluated" would let an agent that only
 * claimed its work out of the denominators.
 */
export function checkReads(kind: "tsc" | "command" | "findings-match" | undefined): CheckReads {
  if (kind === undefined) return "nothing";
  return kind === "command" ? "files-or-stdout" : "files";
}

/**
 * Parseable units for completion classification. An agent on a checked step
 * that leaves nothing for the check to read did not complete, whatever its
 * exit code says — but only a step that gates on a check can make that claim.
 * Where the check reads stdout, a command that answers there has delivered
 * one unit. stderr is never an answer, though it is kept as the record.
 */
export function parsedUnitsFor(
  adapter: CandidateAdapterId,
  artifacts: readonly ArtifactFile[],
  reads: CheckReads,
  printedToStdout: boolean,
): number | undefined {
  if (adapter === "codegen") return artifacts.length;
  if (adapter !== "agent-cli" || reads === "nothing") return undefined;
  if (artifacts.length > 0) return artifacts.length;
  return reads === "files-or-stdout" && printedToStdout ? 1 : 0;
}

/** Why zero units is a failure, in the producer's terms; undefined keeps the classifier's generic reason. */
export function noUnitsReasonFor(adapter: CandidateAdapterId, reads: CheckReads): string | undefined {
  if (adapter !== "agent-cli" || reads === "nothing") return undefined;
  return reads === "files" ? "left no files, and this step's check reads files, not stdout" : "left no files and printed nothing to stdout";
}
