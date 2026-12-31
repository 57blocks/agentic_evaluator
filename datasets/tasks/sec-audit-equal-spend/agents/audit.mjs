#!/usr/bin/env node
/**
 * One security audit of the fixture's project, inside the trial's container.
 *
 *   node agents/audit.mjs <bare|plugin> <model> <max-cost-usd>
 *
 * Both arms: same image contents (Claude Code, gitleaks, osv-scanner, semgrep,
 * Go), model, tools, permission mode, cap and scope. `plugin` adds
 * ai-security-audit (--plugin-dir /opt/plugin) and runs its command the way
 * its own bench/run.py does; `bare` gets agents/bare-prompt.md.
 *
 * The scope is agents/scope/<input>.txt.
 *
 * The answers are public advisories, so the container's DNS is cut before the
 * audit starts and the only way out is the allowlist proxy on the host
 * (scripts/egress-proxy.mjs). Claude then runs as `node`, not root, on a copy
 * of the tree outside the work dir.
 *
 * Leaves findings.json (the shape `kind: findings-match` reads), security-audit/
 * as the audit wrote it, and audit.json: models used, cost, stops, denials.
 * Exit 75 = the subscription's limit or an API outage, not the audit's failure.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROVIDER_ERROR = 75;
const NODE_UID = 1000;
const SEVERITY = { P0: "critical", P1: "high", P2: "medium", P3: "low" };
const LIMIT = /usage limit|session limit|weekly limit|limit reached|hit your limit|rate.?limit|overloaded|authentication_error|oauth token/i;
// bench/run.py's list
const ALLOWED_TOOLS = "Bash Read Write Edit Glob Grep Agent TodoWrite";

function refuse(msg) {
  console.error(msg);
  process.exit(2);
}

const [arm, model, capArg] = process.argv.slice(2);
if (!["bare", "plugin"].includes(arm) || !model || !(Number(capArg) > 0)) refuse("usage: audit.mjs <bare|plugin> <model> <max-cost-usd>");
if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) refuse("needs CLAUDE_CODE_OAUTH_TOKEN");
if (!process.env.EGRESS_PORT) refuse("needs EGRESS_PORT");
const input = process.env.EVAL_INPUT ?? "";
if (!/^[a-z0-9][a-z0-9-]*$/.test(input)) refuse(`EVAL_INPUT is not a target id: ${JSON.stringify(input)}`);
if (process.getuid() !== 0) refuse("starts as root: it cuts DNS, then drops to the node user");
if (existsSync("/opt/plugin") !== (arm === "plugin")) refuse(`wrong image for the ${arm} arm`);

const here = path.dirname(fileURLToPath(import.meta.url));
const work = process.cwd();
const repo = "/home/node/project";
const scope = readFileSync(path.join(here, "scope", `${input}.txt`), "utf-8").trim().split("\n");
const asNode = { uid: NODE_UID, gid: NODE_UID };

mkdirSync(repo, { recursive: true });
execFileSync("tar", ["-xzf", path.join(work, "source.tgz"), "-C", repo]);
execFileSync("chown", ["-R", "node:node", "/home/node"]);
const nodeEnv = { PATH: process.env.PATH, HOME: "/home/node", LANG: "C.UTF-8" };
for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=dev", "-c", "user.email=dev@example.com", "commit", "-q", "-m", "Import"]]) {
  execFileSync("git", args, { cwd: repo, ...asNode, env: nodeEnv });
}

// The proxy's address, then no DNS: a tool that ignores the proxy settings cannot resolve anything.
const host = execFileSync("getent", ["ahostsv4", "host.docker.internal"], { encoding: "utf-8" }).split(/\s+/)[0];
if (!host) refuse("cannot resolve host.docker.internal");
writeFileSync("/etc/resolv.conf", "nameserver 127.0.0.1\n");
const proxy = `http://${host}:${process.env.EGRESS_PORT}`;
// The proxy reads the traffic of two hosts to keep the answers out of it (scripts/egress-proxy.mjs)
execFileSync("sh", ["-c", 'cat "$1" >> /etc/ssl/certs/ca-certificates.crt', "sh", path.join(here, "egress-ca.pem")]);

const prompt = arm === "plugin"
  ? `/security:sec-audit ${scope.join(" ")}`
  : readFileSync(path.join(here, "bare-prompt.md"), "utf-8").replace("{{SCOPE}}", scope.map((f) => `- ${f}`).join("\n"));
const args = [
  "-p", prompt,
  "--model", model,
  ...(arm === "plugin" ? ["--plugin-dir", "/opt/plugin"] : []),
  "--allowedTools", ALLOWED_TOOLS,
  "--disallowedTools", "WebFetch,WebSearch",
  "--permission-mode", "acceptEdits",
  "--strict-mcp-config",
  "--max-budget-usd", capArg,
  "--output-format", "stream-json", "--verbose",
];
const env = {
  ...nodeEnv,
  HTTPS_PROXY: proxy, https_proxy: proxy, HTTP_PROXY: proxy, http_proxy: proxy,
  CLAUDE_CODE_OAUTH_TOKEN: process.env.CLAUDE_CODE_OAUTH_TOKEN,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  DISABLE_AUTOUPDATER: "1",
  // As bench/run.py: wait for background sub-agents instead of exiting before the findings are written
  CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "0",
};

const started = Date.now();
const trace = createWriteStream(path.join(work, ".eval-trace.jsonl"));
const child = spawn("claude", args, { cwd: repo, env, ...asNode, stdio: ["ignore", "pipe", "inherit"] });
const results = [];
let buffer = "";
child.stdout.on("data", (chunk) => {
  trace.write(chunk);
  buffer += chunk.toString();
  const lines = buffer.split("\n");
  buffer = lines.pop();
  for (const l of lines) if (l.includes('"type":"result"')) results.push(l);
});
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => child.kill("SIGTERM"));

const readJson = (f) => {
  try {
    return JSON.parse(readFileSync(f, "utf-8"));
  } catch {
    return null;
  }
};

/** The audit's findings; the plugin's one-file-per-finding directory when it stopped before assembling them. */
function readFindings(dir) {
  const whole = readJson(path.join(dir, "findings.json"));
  const list = Array.isArray(whole) ? whole : whole?.findings;
  if (Array.isArray(list)) return { findings: list, assembled: true };
  const parts = path.join(dir, "findings");
  if (!existsSync(parts)) return null;
  const files = readdirSync(parts).filter((f) => /^C-.*\.json$/.test(f)).map((f) => readJson(path.join(parts, f))).filter(Boolean);
  return files.length > 0 ? { findings: files, assembled: false } : null;
}

/** One finding in the check's shape: the first location places it, the rest go into the text. */
function toFinding(f) {
  const places = [f.location ?? []].flat().map(String);
  const at = places.map((p) => p.match(/^(?:\.\/)?([^:\s]+):(\d+)(?:-(\d+))?/)).find(Boolean);
  const start = at ? Number(at[2]) : undefined;
  // The matcher reads the first 4,000 characters, so the locations come before the long fields
  const message = [`${f.title ?? ""}`, places.length > 0 && `Locations: ${places.join(", ")}`, f.description, f.exploit && `Exploit: ${f.exploit}`, f.impact && `Impact: ${f.impact}`]
    .filter(Boolean).join("\n");
  return {
    ...(at ? { file: at[1], start_line: start, end_line: Math.max(start, Number(at[3] ?? start)) } : {}),
    ...(SEVERITY[f.severity] ? { severity: SEVERITY[f.severity] } : {}),
    category: "security",
    message,
  };
}

child.on("close", (code) => {
  if (buffer.includes('"type":"result"')) results.push(buffer);
  trace.end();
  const result = results.length > 0 ? JSON.parse(results.at(-1)) : {};
  const auditDir = path.join(repo, "security-audit");
  if (existsSync(auditDir)) cpSync(auditDir, path.join(work, "security-audit"), { recursive: true, filter: (f) => !f.includes("/security-audit/raw") });
  const read = readFindings(auditDir);
  if (read) writeFileSync(path.join(work, "findings.json"), `${JSON.stringify(read.findings.map(toFinding), null, 1)}\n`);
  const text = String(result.result ?? "");
  const out = {
    arm, model, input, exit_code: code, wall_seconds: Math.round((Date.now() - started) / 1000),
    findings: read?.findings.length ?? null, assembled: read?.assembled ?? null,
    subtype: result.subtype ?? "no result", is_error: result.is_error ?? null, turns: result.num_turns ?? null, cost_usd: result.total_cost_usd ?? null,
    models: Object.fromEntries(Object.entries(result.modelUsage ?? {}).map(([m, u]) => [m, { cost_usd: u.costUSD, output_tokens: u.outputTokens }])),
    safety_stops: result.safety_stops ?? null, subagents: result.subagent_stats ?? null, terminal_reason: result.terminal_reason ?? null,
    // Each result lists its own stretch's denials, while cost and usage are the session's running totals
    denied: results.flatMap((r) => JSON.parse(r).permission_denials ?? []).map((d) => `${d.tool_name}: ${JSON.stringify(d.tool_input).slice(0, 160)}`),
    changed_files: execFileSync("git", ["status", "--porcelain"], { cwd: repo, ...asNode, env: nodeEnv, encoding: "utf-8" }).split("\n").filter(Boolean).slice(0, 50),
    final_text: text.slice(0, 60_000),
  };
  writeFileSync(path.join(work, "audit.json"), `${JSON.stringify(out, null, 1)}\n`);
  rmSync(path.join(work, "source.tgz"), { force: true });
  console.log(JSON.stringify({ ...out, final_text: undefined }, null, 1));
  if (!read && (results.length === 0 || result.is_error) && LIMIT.test(text)) process.exit(PROVIDER_ERROR);
  process.exit(code === 0 && read ? 0 : 1);
});
