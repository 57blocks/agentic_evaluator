#!/usr/bin/env node
/**
 * spec-kit's whole flow in one trial, with Claude Code.
 *
 *   node agents/speckit-chain.mjs <snapshot> <model> <max-cost-usd>
 *
 * <snapshot> names a directory next to this file: what `specify init --here
 * --integration claude --script sh --non-interactive` wrote (spec-kit 1.4.9),
 * for `speckit-1.4.9-lean` followed by `specify preset add lean`. The two
 * arms differ in nothing else: same prompts, same model, same starting tree.
 * <snapshot> `none` is the arm without spec-kit: no snapshot, one session told
 * to build the product from the same given files.
 *
 * agenteval lays the input's starting tree into the work dir (the given PRD,
 * design decisions, API contract and UI anchors). This lays the snapshot over
 * it and runs the flow the way spec-kit's README says, one `claude -p`
 * session per command:
 *
 *   /speckit-constitution  /speckit-specify  /speckit-plan  /speckit-tasks
 *   /speckit-implement
 *
 * Tokens are reported, not dollars (reports_usage: tokens). A session's count
 * is its last result's `modelUsage`: the whole session, subagents included
 * (each result's `usage` is one turn of the main thread only). What each
 * command used is kept in .eval-phases.json and the running total in
 * .eval-usage.json, both rewritten after every session, so a trial cut short
 * still reports what it used. Every session's event stream goes to
 * .eval-trace.jsonl, which checks/arm-check.mjs reads. Exit 75 when the
 * provider's usage limit cut the trial short (cli.provider_error_exit).
 */

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [snapshotName, model, capArg] = process.argv.slice(2);
const refuse = (msg) => { console.error(msg); process.exit(2); };
if (!snapshotName || !model || !capArg) refuse("usage: speckit-chain.mjs <snapshot> <model> <max-cost-usd>");
if (!/^claude-/.test(model)) refuse("this wrapper runs Claude models only");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BARE = snapshotName === "none";
const SNAPSHOT = path.join(HERE, snapshotName);
if (!BARE && !existsSync(path.join(SNAPSHOT, ".claude", "skills", "speckit-specify", "SKILL.md"))) refuse(`no spec-kit snapshot at ${SNAPSHOT}`);
const cap = Number(capArg);
const cwd = process.cwd();

// A clean claude config per trial: no personal MCP servers, plugins, rules,
// hooks or memory. The session gets a fixed set of variables, so no key of
// the evaluator's (the judge's, another provider's) reaches it: what a shell
// needs, proxy and certificate settings, and the sign-in token.
const claudeHome = mkdtempSync(path.join(os.tmpdir(), "speckit-claude-"));
const PASSED = /^(PATH|HOME|USER|LOGNAME|SHELL|TERM|TMPDIR|TZ|LANG|LC_[A-Z_]+|(HTTPS?|ALL|NO)_PROXY|NODE_EXTRA_CA_CERTS|SSL_CERT_(FILE|DIR)|CLAUDE_CODE_OAUTH_TOKEN)$/i;
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => PASSED.test(k))),
  CLAUDE_CONFIG_DIR: claudeHome,
  npm_config_cache: path.join(claudeHome, "npm-cache"),
};
if (!env.CLAUDE_CODE_OAUTH_TOKEN) refuse("a Claude model needs CLAUDE_CODE_OAUTH_TOKEN (run `claude setup-token`, put it in .env.local)");

const git = (...a) => spawnSync("git", ["-c", "user.name=agentic-evaluator", "-c", "user.email=eval@localhost", ...a], { cwd, env, stdio: "ignore", timeout: 120_000 });

// ── Starting state ──────────────────────────────────────────────────────
if (!BARE) cpSync(SNAPSHOT, cwd, { recursive: true, force: false, errorOnExist: false });
mkdirSync(path.join(cwd, ".claude"), { recursive: true });
writeFileSync(path.join(cwd, ".claude", "settings.local.json"), JSON.stringify({ permissions: { allow: ["Bash"] } }, null, 2) + "\n");
if (!existsSync(path.join(cwd, ".git"))) git("init", "-q");
writeFileSync(path.join(cwd, ".git", "info", "exclude"), ".claude/settings.local.json\n.eval-trace.jsonl\n.eval-usage.json\n.eval-phases.json\n");
git("add", "-A");
git("commit", "-q", "--allow-empty", "-m", "speckit-bench: start");

// ── Prompts ─────────────────────────────────────────────────────────────
// What a developer who already has the PRD, the design decisions, the API
// contract and the UI anchors would type. Both arms get exactly these.
const GIVEN =
  "Already decided and not to be changed: docs/PRD.md (requirements and acceptance criteria), docs/DESIGN.md (decisions DEC-001 onwards, including the stack and how the app runs locally), " +
  "_contracts/api-routes.json (the API: paths, methods, request and response fields, error codes) and UI_CONTRACT.md (page routes and data-testid anchors).";
const PROMPTS = {
  constitution:
    "/speckit-constitution Write the project's principles: build only what docs/PRD.md asks for; the stack and constraints are those of docs/DESIGN.md; " +
    "the API is _contracts/api-routes.json and the page anchors are UI_CONTRACT.md, neither may be changed; every acceptance criterion gets an automated test; one command starts the app locally.",
  specify:
    "/speckit-specify Write the feature specification for the product described in docs/PRD.md. Cover every page, rule and acceptance criterion of the PRD, " +
    "and keep the PRD's AC ids on the requirements or scenarios they belong to. " + GIVEN,
  plan:
    "/speckit-plan " + GIVEN + " Follow the stack and the local run commands of docs/DESIGN.md. The plan's contracts must match _contracts/api-routes.json endpoint by endpoint.",
  tasks: "/speckit-tasks Every acceptance criterion needs a test task; each task names the endpoint or page it implements.",
  implement: "/speckit-implement",
  // The arm without spec-kit: the same given files and the same demands the
  // constitution and specify prompts make, in one request.
  build:
    "Build the product described in docs/PRD.md: every page, rule and acceptance criterion. " + GIVEN +
    " Follow the stack and the local run commands of docs/DESIGN.md. Build only what the PRD asks for; every acceptance criterion gets an automated test; one command starts the app locally.",
};
const FLOW = BARE ? ["build"] : ["constitution", "specify", "plan", "tasks", "implement"];
const UNATTENDED = BARE
  ? "This is an unattended evaluation run: nobody is in the session, nobody will answer, do not stop to wait. " +
    "Where you would ask a question, take the option you would recommend and record it as an assumption. When done, git commit the changes."
  : "This is an unattended evaluation run: nobody is in the session, nobody will answer, do not stop to wait. " +
    "Where the command would ask a question, take the option you would recommend and record it as an assumption; leave no [NEEDS CLARIFICATION] marker. " +
    "If it asks for a feature directory, use specs/001-app. If it asks whether to continue with unchecked checklist items, continue. " +
    "Run only this one /speckit command, not the next one. When done, git commit the changes.";

// ── Sessions ────────────────────────────────────────────────────────────
const used = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const phases = [];
let spentUsd = 0;
let usageLimited = false;
// Kept in memory and rewritten whole: a build's own git housekeeping can
// delete an untracked file mid-trial.
let traceText = "";
// The sign-in token is in the session's environment; a command that printed
// it must not carry it into the trace.
// Whatever this wrapper saves or prints goes through redact().
const TOKEN = env.CLAUDE_CODE_OAUTH_TOKEN;
const redact = (s) => String(s).split(TOKEN).join("[redacted]");
const writeTrace = () => writeFileSync(path.join(cwd, ".eval-trace.jsonl"), redact(traceText));
const writePhases = () => writeFileSync(path.join(cwd, ".eval-phases.json"), JSON.stringify({ snapshot: snapshotName, model, phases }, null, 2) + "\n");
const writeUsage = () => writeFileSync(path.join(cwd, ".eval-usage.json"), JSON.stringify({
  prompt_tokens: used.input, completion_tokens: used.output, cache_read_tokens: used.cacheRead, cache_write_tokens: used.cacheWrite,
}, null, 2) + "\n");

/**
 * What one session used. Its last result's `modelUsage` is the session's own
 * total, subagents included, per model. Without it (an older claude), the sum
 * of every result's `usage`, which leaves subagents out.
 */
function sessionTokens(results) {
  const mine = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const perModel = results[results.length - 1]?.modelUsage;
  if (perModel && Object.keys(perModel).length > 0) {
    for (const u of Object.values(perModel)) {
      mine.input += u.inputTokens ?? 0;
      mine.output += u.outputTokens ?? 0;
      mine.cacheRead += u.cacheReadInputTokens ?? 0;
      mine.cacheWrite += u.cacheCreationInputTokens ?? 0;
    }
    return { tokens: mine, models: Object.keys(perModel), counted: "modelUsage" };
  }
  for (const { usage: u = {} } of results) {
    mine.input += u.input_tokens ?? 0;
    mine.output += u.output_tokens ?? 0;
    mine.cacheRead += u.cache_read_input_tokens ?? 0;
    mine.cacheWrite += u.cache_creation_input_tokens ?? 0;
  }
  return { tokens: mine, models: [], counted: "usage (subagents not included)" };
}

/** One claude session. Returns true when it ended cleanly. */
function session(name) {
  const budget = Math.max(1, Math.round((cap - spentUsd) * 100) / 100);
  const started = Date.now();
  const r = spawnSync("claude", [
    "-p", PROMPTS[name],
    "--output-format", "stream-json", "--verbose",
    "--model", model,
    "--max-budget-usd", String(budget),
    "--append-system-prompt", UNATTENDED,
    "--permission-mode", "acceptEdits",
    "--allowedTools", "Read", "Edit", "Write", "Glob", "Grep", "Skill", "Bash",
  ], { cwd, env, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 512 * 1024 * 1024 });
  if (r.stderr) process.stderr.write(redact(r.stderr));
  const stdout = r.stdout ?? "";
  traceText += stdout.endsWith("\n") || stdout === "" ? stdout : stdout + "\n";
  writeTrace();
  const events = stdout.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
  // A session whose background work finishes after its reply prints one result
  // per turn; the last carries the session's totals.
  const results = events.filter((e) => e?.type === "result");
  const out = results[results.length - 1];
  if (!out) {
    console.error(`${name}: claude printed no result: ${redact(stdout).slice(-1000)}`);
    phases.push({ phase: name, ok: false, ms: Date.now() - started });
    writePhases();
    return false;
  }
  if (/hit your .{0,40}limit|usage limit reached/i.test(String(out.result ?? ""))) {
    console.error(`usage-limit: ${redact(out.result).slice(0, 200)}`);
    usageLimited = true;
  }
  const { tokens: mine, models, counted } = sessionTokens(results);
  for (const k of Object.keys(used)) used[k] += mine[k];
  writeUsage();
  const cost = typeof out.total_cost_usd === "number" ? out.total_cost_usd : 0;
  spentUsd += cost;
  const ok = r.status === 0 && out.is_error !== true;
  phases.push({ phase: name, ok, ms: Date.now() - started, turns: out.num_turns ?? null, tokens: mine, models, counted, list_price_usd: Math.round(cost * 10000) / 10000 });
  writePhases();
  console.log(`${name}: ${out.subtype ?? "?"}, ${out.num_turns ?? "?"} turns. ${redact(out.result ?? "").slice(0, 1200)}`);
  return ok;
}

let status = 1;
try {
  let ok = true;
  for (const name of FLOW) {
    ok = session(name);
    if (!ok || usageLimited) break;
  }
  status = usageLimited ? 75 : ok ? 0 : 1;
  writeUsage();
} finally {
  if (traceText) writeTrace();
  // A trial must not leave a dev server running (it would hold the port the
  // next build's grade needs): stop every process whose cwd is in the tree.
  const cwds = spawnSync("lsof", ["-a", "-d", "cwd", "-Fpn"], { encoding: "utf-8" }).stdout ?? "";
  const tree = realpathSync(cwd); // lsof reports /private/var/…, not /var/…
  let pid = 0;
  for (const line of cwds.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid !== process.pid && (line.slice(1) === tree || line.slice(1).startsWith(tree + path.sep))) {
      try { process.kill(pid, "SIGTERM"); console.error(`stopped pid ${pid} left running in ${line.slice(1)}`); } catch { /* already gone */ }
    }
  }
  rmSync(claudeHome, { recursive: true, force: true });
}
process.exit(status);
