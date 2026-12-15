#!/usr/bin/env node
/**
 * Did the trial really run this stage's spec-kit skill? Read from the claude
 * event stream the candidate left (.eval-trace.jsonl).
 *
 * Holds when a session listed /speckit-<stage> and acted on it: a Skill call
 * naming it, or a Bash call into .specify/scripts/ (every spec-kit command
 * starts with one of its scripts; a slash command that expands into the
 * prompt shows no Skill call).
 *
 * Exit 0: held. Exit 2 (an evaluator error, never the candidate's failure):
 * it did not, so the trial does not measure spec-kit and is void. check-task's
 * probes (a reference or the untouched start) have no trace to check.
 */

import { existsSync, readFileSync } from "node:fs";

const meta = existsSync("meta.json") ? JSON.parse(readFileSync("meta.json", "utf-8")) : {};
const report = (code, evidence, reason) => {
  console.log(JSON.stringify(reason ? { evidence, reason } : { evidence }));
  process.exit(code);
};
// check-task probes a reference or the untouched start under the name "check-task".
if (typeof meta.candidate !== "string" || meta.candidate === "check-task") report(0, "no candidate (a reference or the untouched start): nothing to check");
const skill = `speckit-${meta.step}`;
if (!existsSync(".eval-trace.jsonl")) report(2, "no .eval-trace.jsonl: spec-kit's use cannot be confirmed", "arm unconfirmed: no trace");

const events = readFileSync(".eval-trace.jsonl", "utf-8").split("\n").filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter(Boolean);
const inits = events.filter((e) => e.type === "system" && e.subtype === "init");
if (inits.length === 0) report(2, "the trace has no session init line", "arm unconfirmed: no init");

const listed = inits.some((i) => [...(i.skills ?? []), ...(i.slash_commands ?? [])].includes(skill));
const calls = events.filter((e) => e.type === "assistant").flatMap((e) => (e.message?.content ?? []).filter((b) => b?.type === "tool_use"));
const skillCalls = calls.filter((c) => c.name === "Skill" && JSON.stringify(c.input ?? {}).includes("speckit-"));
const scriptCalls = calls.filter((c) => c.name === "Bash" && /\.specify\/scripts\//.test(String(c.input?.command ?? "")));
const nonBuiltin = [...new Set(inits.flatMap((i) => (i.plugins ?? []).filter((p) => p?.path !== "builtin").map((p) => p?.name ?? "?")))];

const facts = `${inits.length} session(s); /${skill} ${listed ? "listed" : "not listed"}; speckit Skill calls ${skillCalls.length}; .specify script calls ${scriptCalls.length}; non-builtin plugins: ${nonBuiltin.join(", ") || "none"}`;
if (!listed) report(2, facts, `/${skill} was not available to the session: void`);
if (skillCalls.length + scriptCalls.length === 0) report(2, facts, "the session never acted on spec-kit (no speckit Skill call, no .specify script): void");
if (nonBuiltin.length > 0) report(2, facts, `another plugin was loaded (${nonBuiltin.join(", ")}): void`);
report(0, facts);
