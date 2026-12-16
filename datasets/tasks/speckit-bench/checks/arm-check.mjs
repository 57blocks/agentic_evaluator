#!/usr/bin/env node
/**
 * Did the trial really run the arm it is named for? Read from what the
 * candidate left: the skills in the work dir, the phase record
 * (.eval-phases.json) and the claude event stream (.eval-trace.jsonl).
 *
 * Holds when
 *   - the work dir's /speckit-specify skill is the arm's (the lean preset's
 *     says `source: preset:lean`, core's does not);
 *   - every session listed the five flow commands;
 *   - no other plugin was loaded.
 * The arm without spec-kit (`bare-…`) holds when the work dir has no spec-kit
 * skill, no session listed one, and no other plugin was loaded.
 * A flow that stopped early (a command failed or ran out of budget) is the
 * candidate's own result, not void; the evidence says where it stopped.
 *
 * Exit 0: held. Exit 2 (an evaluator error, never the candidate's failure):
 * the trial does not measure the arm and is void. check-task's probes (a
 * reference or the untouched start) have no trace to check.
 */

import { existsSync, readFileSync } from "node:fs";

const meta = existsSync("meta.json") ? JSON.parse(readFileSync("meta.json", "utf-8")) : {};
const report = (code, evidence, reason) => {
  console.log(JSON.stringify(reason ? { evidence, reason } : { evidence }));
  process.exit(code);
};
if (typeof meta.candidate !== "string" || meta.candidate === "check-task") report(0, "no candidate (a reference or the untouched start): nothing to check");

const bare = /^bare\b/.test(meta.candidate);
const FLOW = bare ? ["build"] : ["constitution", "specify", "plan", "tasks", "implement"];
const wantLean = /^lean\b/.test(meta.candidate);
const skillFile = ".claude/skills/speckit-specify/SKILL.md";
if (bare && existsSync(skillFile)) report(2, `candidate ${meta.candidate} has ${skillFile} in its work dir`, "wrong arm: void");
if (!bare) {
  if (!existsSync(skillFile)) report(2, `no ${skillFile} in the work dir`, "arm unconfirmed: no spec-kit skills");
  const isLean = /source:\s*preset:lean/.test(readFileSync(skillFile, "utf-8"));
  if (isLean !== wantLean) report(2, `candidate ${meta.candidate} ran with the ${isLean ? "lean preset's" : "core"} skills`, "wrong arm: void");
}

if (!existsSync(".eval-trace.jsonl")) report(2, "no .eval-trace.jsonl: spec-kit's use cannot be confirmed", "arm unconfirmed: no trace");
const events = readFileSync(".eval-trace.jsonl", "utf-8").split("\n").filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter(Boolean);
const inits = events.filter((e) => e.type === "system" && e.subtype === "init");
if (inits.length === 0) report(2, "the trace has no session init line", "arm unconfirmed: no init");
const listedBy = (i) => [...(i.skills ?? []), ...(i.slash_commands ?? [])];
const unlisted = bare ? [] : FLOW.filter((s) => !inits.every((i) => listedBy(i).includes(`speckit-${s}`)));
const speckitSeen = bare ? [...new Set(inits.flatMap((i) => listedBy(i).filter((n) => /^speckit[-.]/.test(n))))] : [];
const nonBuiltin = [...new Set(inits.flatMap((i) => (i.plugins ?? []).filter((p) => p?.path !== "builtin").map((p) => p?.name ?? "?")))];

const phases = existsSync(".eval-phases.json") ? JSON.parse(readFileSync(".eval-phases.json", "utf-8")).phases ?? [] : [];
const ran = phases.map((p) => p.phase);
const notRun = FLOW.filter((s) => !ran.includes(s));
const perPhase = phases.map((p) => `${p.phase} ${Math.round((p.ms ?? 0) / 60000)}min out ${p.tokens?.output ?? "?"} $${p.list_price_usd ?? "?"}`).join("; ");

const facts = `${bare ? "no spec-kit" : wantLean ? "lean preset skills" : "core skills"}; ${inits.length} session(s); phases: ${perPhase || "none recorded"}; non-builtin plugins: ${nonBuiltin.join(", ") || "none"}${notRun.length ? `; the flow stopped before ${notRun[0]}` : ""}`;
if (speckitSeen.length) report(2, facts, `the arm without spec-kit had ${speckitSeen[0]} available: void`);
if (unlisted.length) report(2, facts, `/speckit-${unlisted[0]} was not available to every session: void`);
if (nonBuiltin.length > 0) report(2, facts, `another plugin was loaded (${nonBuiltin.join(", ")}): void`);
report(0, facts);
