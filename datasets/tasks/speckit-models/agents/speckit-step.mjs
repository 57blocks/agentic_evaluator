#!/usr/bin/env node
/**
 * One spec-kit stage with Claude Code.
 *
 *   node agents/speckit-step.mjs <model> <max-cost-usd>
 *
 * agenteval lays the stage's starting tree into the work dir (a fixture, or
 * the previous step's files when EVAL_CHAINED=1) and names the step
 * (EVAL_STEP). This lays spec-kit 1.4.9's Claude integration over it
 * (agents/speckit-1.4.9/, the output of `specify init --integration claude
 * --script sh`, never overwriting what the tree already has) and runs the
 * stage's skill the way its README says, one `claude -p` session per command:
 *
 *   specify    /speckit-constitution, then /speckit-specify
 *   plan       /speckit-plan
 *   tasks      /speckit-tasks
 *   implement  /speckit-implement, then /speckit-converge; when converge
 *              appends tasks, /speckit-implement once more
 *
 * Tokens are reported, not dollars (reports_usage: tokens). Every session's
 * event stream goes to .eval-trace.jsonl; checks/arm-check.mjs reads it to
 * confirm the stage's skill was really used.
 */

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [model, capArg] = process.argv.slice(2);
const refuse = (msg) => { console.error(msg); process.exit(2); };
if (!model || !capArg) refuse("usage: speckit-step.mjs <model> <max-cost-usd>");
if (!/^claude-/.test(model)) refuse("this task runs Claude models only (the subscription)");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT = path.join(HERE, "speckit-1.4.9");
const STAGES = ["specify", "plan", "tasks", "implement"];
const stage = process.env.EVAL_STEP ?? "";
if (!STAGES.includes(stage)) refuse(`unknown step ${JSON.stringify(stage)} (expected one of ${STAGES.join(", ")})`);
const cap = Number(capArg);
const cwd = process.cwd();
const MINUTES = 60_000;

// A clean claude config per trial: no personal MCP servers, plugins, rules,
// hooks or memory. Only the subscription token crosses over.
const claudeHome = mkdtempSync(path.join(os.tmpdir(), "speckit-claude-"));
const SECRETS = ["OPENROUTER_API_KEY", "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRETS.includes(k))),
  CLAUDE_CONFIG_DIR: claudeHome,
  npm_config_cache: path.join(claudeHome, "npm-cache"),
};
if (!env.CLAUDE_CODE_OAUTH_TOKEN) refuse("a Claude model needs CLAUDE_CODE_OAUTH_TOKEN (run `claude setup-token`, put it in .env.local)");

function run(cmd, args, timeoutMin) {
  const r = spawnSync(cmd, args, { cwd, env, stdio: ["ignore", "inherit", "inherit"], timeout: timeoutMin * MINUTES });
  if (r.error && r.error.code !== "ETIMEDOUT") throw r.error;
  return r.error ? 124 : (r.status ?? 1);
}
const git = (...a) => run("git", ["-c", "user.name=agentic-evaluator", "-c", "user.email=eval@localhost", ...a], 2);

// ── Starting state ──────────────────────────────────────────────────────
cpSync(SNAPSHOT, cwd, { recursive: true, force: false, errorOnExist: false });
mkdirSync(path.join(cwd, ".claude"), { recursive: true });
writeFileSync(path.join(cwd, ".claude", "settings.local.json"), JSON.stringify({ permissions: { allow: ["Bash"] } }, null, 2) + "\n");
// The previous step's trace and usage are not this step's.
for (const f of [".eval-trace.jsonl", ".eval-usage.json"]) rmSync(path.join(cwd, f), { force: true });
if (!existsSync(path.join(cwd, ".git"))) git("init", "-q");
writeFileSync(path.join(cwd, ".git", "info", "exclude"), ".claude/settings.local.json\n.eval-trace.jsonl\n.eval-usage.json\n");
git("add", "-A");
git("commit", "-q", "--allow-empty", "-m", `speckit-models: ${stage} starts`);

// ── Prompts ─────────────────────────────────────────────────────────────
// What a developer who already has the PRD, the design decisions, the API
// contract and the UI anchors would type. The contract and anchors are given,
// not left to the plan: the held-out tests are written against them. The
// wording is the same for every input and every model.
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
  converge: "/speckit-converge",
};
const UNATTENDED =
  "This is an unattended evaluation run: nobody is in the session, nobody will answer, do not stop to wait. " +
  "Where the command would ask a question, take the option you would recommend and record it as an assumption; leave no [NEEDS CLARIFICATION] marker. " +
  "If it asks for a feature directory, use specs/001-app. If it asks whether to continue with unchecked checklist items, continue. " +
  "Run only this one /speckit command, not the next one. When done, git commit the changes.";

// ── Sessions ────────────────────────────────────────────────────────────
const used = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
let spentUsd = 0;
let usageLimited = false;
// Kept in memory and rewritten whole: a build's own git housekeeping can
// delete an untracked file mid-trial.
let traceText = "";
const writeTrace = () => writeFileSync(path.join(cwd, ".eval-trace.jsonl"), traceText);

/** One claude session. Returns true when it ended cleanly. */
function session(name) {
  const budget = Math.max(1, Math.round((cap - spentUsd) * 100) / 100);
  const r = spawnSync("claude", [
    "-p", PROMPTS[name],
    "--output-format", "stream-json", "--verbose",
    "--model", model,
    "--max-budget-usd", String(budget),
    "--append-system-prompt", UNATTENDED,
    "--permission-mode", "acceptEdits",
    "--allowedTools", "Read", "Edit", "Write", "Glob", "Grep", "Skill", "Bash",
  ], { cwd, env, encoding: "utf-8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 512 * 1024 * 1024 });
  const stdout = r.stdout ?? "";
  traceText += stdout.endsWith("\n") || stdout === "" ? stdout : stdout + "\n";
  writeTrace();
  const events = stdout.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
  // A session whose background work finishes after its reply prints one result
  // per turn: each carries that turn's usage, total_cost_usd is cumulative.
  const results = events.filter((e) => e?.type === "result");
  const out = results[results.length - 1];
  if (!out) {
    console.error(`${name}: claude printed no result: ${stdout.slice(-1000)}`);
    return false;
  }
  if (/hit your .{0,40}limit|usage limit reached/i.test(String(out.result ?? ""))) {
    console.error(`usage-limit: ${String(out.result).slice(0, 200)}`);
    usageLimited = true;
  }
  for (const { usage: u = {} } of results) {
    used.input += u.input_tokens ?? 0;
    used.output += u.output_tokens ?? 0;
    used.cacheRead += u.cache_read_input_tokens ?? 0;
    used.cacheWrite += u.cache_creation_input_tokens ?? 0;
  }
  spentUsd += typeof out.total_cost_usd === "number" ? out.total_cost_usd : 0;
  console.log(`${name}: ${out.subtype ?? "?"}, ${out.num_turns ?? "?"} turns. ${String(out.result ?? "").slice(0, 1200)}`);
  return r.status === 0 && out.is_error !== true;
}

/** Unchecked tasks left in the feature's tasks.md (converge appends what is still missing). */
function openTasks() {
  let dir = null;
  try { dir = JSON.parse(readFileSync(path.join(cwd, ".specify", "feature.json"), "utf-8")).feature_directory; } catch { /* fall through */ }
  if (!dir && existsSync(path.join(cwd, "specs"))) dir = path.join("specs", readdirSync(path.join(cwd, "specs"))[0] ?? "");
  const file = dir ? path.join(cwd, dir, "tasks.md") : null;
  if (!file || !existsSync(file)) return 0;
  return (readFileSync(file, "utf-8").match(/^\s*- \[ \] /gm) ?? []).length;
}

let status = 1;
try {
  let ok;
  if (stage === "specify") {
    ok = session("constitution") && !usageLimited && session("specify");
  } else if (stage === "implement") {
    ok = session("implement");
    if (ok && !usageLimited) {
      session("converge");
      const left = openTasks();
      console.log(`after converge: ${left} open task(s)`);
      if (left > 0 && !usageLimited) ok = session("implement");
    }
  } else {
    ok = session(stage);
  }
  status = usageLimited ? 75 : ok ? 0 : 1;
  writeFileSync(path.join(cwd, ".eval-usage.json"), JSON.stringify({
    prompt_tokens: used.input, completion_tokens: used.output, cache_read_tokens: used.cacheRead, cache_write_tokens: used.cacheWrite,
  }, null, 2) + "\n");
} finally {
  if (traceText) writeTrace();
  if (stage === "implement") {
    // A trial must not leave a dev server running (a vite on 5173 once failed
    // every later build's grade): stop every process whose cwd is in the tree.
    const cwds = spawnSync("lsof", ["-a", "-d", "cwd", "-Fpn"], { encoding: "utf-8" }).stdout ?? "";
    const tree = realpathSync(cwd); // lsof reports /private/var/…, not /var/…
    let pid = 0;
    for (const line of cwds.split("\n")) {
      if (line.startsWith("p")) pid = Number(line.slice(1));
      else if (line.startsWith("n") && pid !== process.pid && (line.slice(1) === tree || line.slice(1).startsWith(tree + path.sep))) {
        try { process.kill(pid, "SIGTERM"); console.error(`stopped pid ${pid} left running in ${line.slice(1)}`); } catch { /* already gone */ }
      }
    }
    for (const p of ["server/dist", "client/dist", "dist"]) rmSync(path.join(cwd, p), { recursive: true, force: true });
  }
  rmSync(claudeHome, { recursive: true, force: true });
}
process.exit(status);
