/**
 * Objective code check — writes parsed files into a work dir, drops the
 * scaffold's `tsconfig.json` next to them, and runs the repo's own `tsc --noEmit`.
 *
 * Result carries a protocol evaluator state (required-check contract, §5):
 *   pass            → compiler exit 0
 *   fail            → compiler exit non-zero (type errors)
 *   not_evaluated   → nothing to compile (no files parsed from the model output)
 *   evaluator_error → the checker itself could not run (tsc missing, killed, …)
 * plus `passed` for the legacy report path. The implementation version is
 * `tsc-<typescript version>+scaffold-<sha8 of scaffold tsconfig>` so a change
 * in either invalidates comparisons.
 *
 * The work dir lives under the run dir inside the repo tree, so Node's module
 * resolution walks up to the repo-root `node_modules` (react / zod installed as
 * devDependencies) — no extra install needed. Not sandboxed; Docker is deferred.
 */

import { execFile } from "node:child_process";
import { runProcess, type SpawnError } from "./proc.js";
import { withHome } from "./isolated-home.js";
import { referencesCopyFor } from "./core/answer-key.js";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { resolveTaskAsset, resolveTaskAssetSync } from "./paths.js";
import { looksLikePath } from "./script-path.js";
import { resolveUnder } from "./work-path.js";
import { sha256, short } from "./canon/hash.js";
import type { EvaluationState } from "./canon/types.js";
import type { AgentTrace } from "./canon/agent-trace.js";
import { hasTraceRules, type TraceRules } from "./canon/trace-rules.js";
import { measuresOf } from "./canon/measures.js";
import { partsOf, type CheckPart } from "./canon/parts.js";
import type { CheckConfig } from "./types.js";
import { findingsMatchVersion } from "./code-review/version.js";

/** Truncate captured compiler output so records / reports stay small. */
export const MAX_OUTPUT_CHARS = 8_000;
const TSC_TIMEOUT_MS = 120_000;

/**
 * Resolve typescript the way Node would, not from INSTALL_ROOT/node_modules:
 * an installed harness usually has its dependencies hoisted above it.
 */
const require = createRequire(import.meta.url);
function typescriptFile(rel: string): string {
  return path.join(path.dirname(require.resolve("typescript/package.json")), rel);
}

export const TSC_CHECK_ID = "tsc-noemit";

export interface CheckFile {
  path: string;
  content: string;
}

export interface CheckResult {
  state: EvaluationState;
  /** Legacy convenience: `state === "pass"`. */
  passed: boolean;
  exitCode: number;
  output: string;
  /** e.g. "tsc-6.0.2+scaffold-a1f3b2c4". */
  version: string;
  reason?: string;
  /**
   * How much of the deliverable a command check accepted, in [0, 1], when it
   * reports one (`{"score": 0.93}`). Never decides pass/fail; it separates
   * candidates the verdict alone cannot.
   */
  score?: number;
  /** Named counts a command check reported (`{"measures": {"comments": 3}}`); descriptive only (canon/measures.ts). */
  measures?: Record<string, number>;
  /** What a check looked for, each passed or not (`{"parts": [{"id": "D1", "pass": true}]}`); descriptive only (canon/parts.ts). */
  parts?: CheckPart[];
}

let cachedTscVersion: string | undefined;

/** TypeScript version from the harness's own installed package; "unknown" if absent. */
async function tscVersion(): Promise<string> {
  if (cachedTscVersion) return cachedTscVersion;
  try {
    const raw = await fs.readFile(typescriptFile("package.json"), "utf-8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    cachedTscVersion = typeof parsed.version === "string" ? parsed.version : "unknown";
  } catch {
    cachedTscVersion = "unknown";
  }
  return cachedTscVersion;
}

async function scaffoldSha(scaffoldDir: string): Promise<string> {
  const tsconfig = await fs.readFile(path.join(scaffoldDir, "tsconfig.json"), "utf-8");
  return sha256(tsconfig);
}

export async function checkVersion(scaffoldDir: string): Promise<string> {
  const [ts, sc] = await Promise.all([tscVersion(), scaffoldSha(scaffoldDir)]);
  return `tsc-${ts}+scaffold-${short(sc)}`;
}

/**
 * A check's version as the manifest and `--reuse` see it: the kind's own
 * version, plus the trace rules when it has any, so editing a rule is a
 * changed check (regraded on reuse, visible in the evidence) exactly like
 * editing the script is.
 */
export async function requiredCheckVersion(check: CheckConfig, taskRoot: string): Promise<string> {
  const base =
    check.kind === "tsc"
      ? await checkVersion(await resolveTaskAsset(taskRoot, check.scaffoldDir))
      : check.kind === "findings-match"
        ? findingsMatchVersion(check)
        : await commandCheckVersion(check.argv, check.versionFiles, taskRoot, check.home);
  return withTraceRules(base, check.trace);
}

/** `<version>+trace-<sha8 of the rules>`; unchanged when there are none. */
export function withTraceRules(version: string, rules: TraceRules | undefined): string {
  return hasTraceRules(rules) ? `${version}+trace-${short(sha256(canonicalJson(rules)))}` : version;
}

/** Keys sorted at every level, so the same rules written in another order hash alike. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    // An absent key and an undefined one are the same rule, as JSON.stringify would have it.
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * The candidate's files, each resolved inside `workDir`; or the check's own
 * verdict when one of them would land outside it. That is the candidate's
 * doing — a deliverable that names `../../.zshrc` is not acceptable output —
 * so it fails the check rather than erroring the evaluator, and nothing is
 * written before every path has been looked at.
 */
export function placeFiles(
  workDir: string,
  files: readonly CheckFile[],
  version: string,
): { placed: Array<{ dest: string; content: string }> } | { failed: CheckResult } {
  const placed: Array<{ dest: string; content: string }> = [];
  for (const f of files) {
    const dest = resolveUnder(workDir, f.path);
    if (dest === null) {
      return {
        failed: {
          state: "fail",
          passed: false,
          exitCode: -1,
          output: `candidate file path escapes the work dir: ${f.path}`,
          version,
          reason: "file path escapes the work dir",
        },
      };
    }
    placed.push({ dest, content: f.content });
  }
  return { placed };
}

export async function writePlaced(placed: ReadonlyArray<{ dest: string; content: string }>): Promise<void> {
  await Promise.all(
    placed.map(async (f) => {
      await fs.mkdir(path.dirname(f.dest), { recursive: true });
      await fs.writeFile(f.dest, f.content, "utf-8");
    }),
  );
}

/** Run `tsc --noEmit` on `files`, using the scaffold's tsconfig. Never throws. */
export async function runCheck(params: {
  files: readonly CheckFile[];
  /** Absolute (or cwd-relative) dir holding `tsconfig.json`. */
  scaffoldDir: string;
  /** Dir to materialize files + tsconfig into and run the compiler from. */
  workDir: string;
}): Promise<CheckResult> {
  const { files, scaffoldDir, workDir } = params;
  const version = await checkVersion(scaffoldDir);

  if (files.length === 0) {
    return {
      state: "not_evaluated",
      passed: false,
      exitCode: -1,
      output: "no source files parsed from model output — nothing to compile",
      version,
      reason: "no files parsed",
    };
  }

  const laid = placeFiles(workDir, files, version);
  if ("failed" in laid) return laid.failed;
  try {
    await fs.mkdir(workDir, { recursive: true });
    await writePlaced(laid.placed);
    const tsconfig = await fs.readFile(path.join(scaffoldDir, "tsconfig.json"), "utf-8");
    await fs.writeFile(path.join(workDir, "tsconfig.json"), tsconfig, "utf-8");
  } catch (err) {
    return {
      state: "evaluator_error",
      passed: false,
      exitCode: -1,
      output: err instanceof Error ? err.message : String(err),
      version,
      reason: "could not materialize work dir",
    };
  }

  const result = await runTsc(workDir);
  return { ...result, version };
}

/** Spawn the harness's own tsc via node (no npx: deterministic binary, no npm noise). */
function runTsc(workDir: string): Promise<Omit<CheckResult, "version">> {
  let tscJs: string;
  try {
    tscJs = typescriptFile(path.join("lib", "tsc.js"));
  } catch {
    return Promise.resolve({
      state: "evaluator_error",
      passed: false,
      exitCode: -1,
      output: "",
      reason: "typescript is not installed next to the harness",
    });
  }
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [tscJs, "--noEmit", "-p", "tsconfig.json"],
      { cwd: workDir, timeout: TSC_TIMEOUT_MS, maxBuffer: 20 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const output = `${stdout ?? ""}${stderr ?? ""}`.trim().slice(0, MAX_OUTPUT_CHARS);
        if (!error) {
          resolve({ state: "pass", passed: true, exitCode: 0, output });
          return;
        }
        const e = error as NodeJS.ErrnoException & { killed?: boolean; code?: unknown };
        if (typeof e.code === "number") {
          // The compiler ran and reported diagnostics.
          resolve({ state: "fail", passed: false, exitCode: e.code, output });
          return;
        }
        const reason = e.killed ? "tsc timed out or was killed" : e.code === "ENOENT" ? "tsc not found" : e.message;
        resolve({ state: "evaluator_error", passed: false, exitCode: -1, output: output || reason, reason });
      },
    );
  });
}

/* ── command checks ─────────────────────────────────────────────────────────
 *
 * A declared program is how a step that is not codegen gets a deterministic
 * gate. The contract is deliberately small so a check can be a ten-line
 * script:
 *
 *   work dir     the trial's own directory, already holding the candidate's
 *                parsed artifacts (if any), plus:
 *                  output.txt  the deliverable text
 *                  input.txt   this test case's input
 *                  meta.json   { step, candidate, input, trial }
 *                  trace.json  how the agent worked (src/canon/agent-trace.ts),
 *                              only when the candidate declared `cli.trace`
 *                              and its trace was read; never written otherwise,
 *                              so a reference dir may supply its own
 *   cwd          the work dir
 *   exit 0       pass
 *   exit 1       fail — the candidate did not satisfy the check
 *   anything else, a spawn failure, or a timeout → evaluator_error, which is
 *                NEVER counted as a candidate failure (protocol §5)
 *   stdout       optional JSON {"evidence": "...", "reason": "...", "score": 0.93};
 *                plain text is kept verbatim as the evidence instead. `score`
 *                (a number in [0, 1]: held-out tests passed, requirements
 *                covered) is kept beside the verdict, and so is `measures`
 *                ({"comments": 3}: named finite numbers, canon/measures.ts);
 *                anything else there is ignored, never an evaluator error
 *
 * The command runs on this host with the caller's privileges. Until the
 * Docker sandbox lands, only declare checks you would run yourself.
 */

const COMMAND_EXIT_PASS = 0;
const COMMAND_EXIT_FAIL = 1;
/** The agent's trace in the check's work dir, as the canonical model. */
export const TRACE_FILE = "trace.json";

/**
 * argv is written relative to the repo (`["node", "checks/x.mjs"]`) but the
 * command runs with cwd = the trial work dir, so those paths must be resolved
 * before spawning. A declared script that does not exist is an evaluator
 * error, caught here: node exits 1 for "cannot find module", which would
 * otherwise be indistinguishable from the check failing the candidate — and
 * that is exactly how a broken path once marked every candidate as failed.
 */
function resolveArgv(
  argv: readonly string[],
  taskRoot: string,
): { argv: string[]; missing: string[] } {
  const missing: string[] = [];
  const resolved = argv.map((arg) => {
    if (path.isAbsolute(arg) || !looksLikePath(arg)) return arg;
    const abs = resolveTaskAssetSync(taskRoot, arg);
    if (existsSync(abs)) return abs;
    missing.push(arg);
    return arg;
  });
  return { argv: resolved, missing };
}

/**
 * Version = the argv plus the contents of every declared version file, and
 * the task's answer key when it has one: the harness hands `references/` to
 * every check, so a key that changed is a check that changed, and `--reuse`
 * grades again. While a run hides the key, its private copy is hashed.
 */
export async function commandCheckVersion(
  argv: readonly string[],
  versionFiles: readonly string[],
  taskRoot: string,
  home?: "isolated",
): Promise<string> {
  const parts = await Promise.all(
    [...versionFiles].sort().map(async (rel) => {
      const content = await fs
        .readFile(resolveTaskAssetSync(taskRoot, rel), "utf-8")
        .catch(() => "<missing>");
      return `${rel}:${sha256(content)}`;
    }),
  );
  const key = await treeHash(referencesCopyFor(taskRoot) ?? path.join(path.resolve(taskRoot), "references"));
  const all = key === null ? parts : [...parts, `references/:${key}`];
  const base = `cmd-${short(sha256(argv.join(" ")))}+files-${short(sha256(all.join("\n")))}`;
  // A different environment is a different ruler: regraded on --reuse.
  return home === "isolated" ? `${base}+home-isolated` : base;
}

/** Every file under `dir`, by relative path and content; null when there is no such directory. */
async function treeHash(dir: string): Promise<string | null> {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => null);
  if (entries === null) return null;
  const files = entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort();
  const parts = await Promise.all(files.map(async (f) => `${path.relative(dir, f)}:${sha256(await fs.readFile(f, "utf-8"))}`));
  return sha256(parts.join("\n"));
}

/**
 * The harness's own files go into a dir the candidate just wrote to. A
 * symlink the candidate left under one of these names would send the write
 * elsewhere on the host, so whatever is there is removed first (the link, not
 * its target) and a fresh regular file written; the candidate has exited.
 */
export async function writeFresh(file: string, content: string): Promise<void> {
  await fs.rm(file, { force: true });
  await fs.writeFile(file, content, { encoding: "utf-8", flag: "wx" });
}

/** A check's score is kept only as a finite number in [0, 1]; anything else is no score. */
function scoreOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : undefined;
}

/** Pull evidence (and a score and measures, when reported) out of the check's stdout, JSON or not. */
function evidenceOf(stdout: string): { evidence: string; reason?: string; score?: number; measures?: Record<string, number>; parts?: CheckPart[] } {
  const text = stdout.trim();
  if (!text.startsWith("{")) return { evidence: text.slice(0, MAX_OUTPUT_CHARS) };
  try {
    const parsed = JSON.parse(text) as { evidence?: unknown; reason?: unknown; score?: unknown; measures?: unknown; parts?: unknown };
    const score = scoreOf(parsed.score);
    const measures = measuresOf(parsed.measures);
    const parts = partsOf(parsed.parts);
    return {
      evidence: typeof parsed.evidence === "string" ? parsed.evidence.slice(0, MAX_OUTPUT_CHARS) : text.slice(0, MAX_OUTPUT_CHARS),
      ...(typeof parsed.reason === "string" ? { reason: parsed.reason } : {}),
      ...(score === undefined ? {} : { score }),
      ...(measures === undefined ? {} : { measures }),
      ...(parts === undefined ? {} : { parts }),
    };
  } catch {
    return { evidence: text.slice(0, MAX_OUTPUT_CHARS) };
  }
}

export async function runCommandCheck(params: {
  argv: readonly string[];
  versionFiles: readonly string[];
  timeoutMs: number;
  files: readonly CheckFile[];
  /** The deliverable text, for checks that grade prose or JSON rather than files. */
  output: string;
  input: string;
  meta: { step: string; candidate: string; input: string; trial: number; fixture?: string; chained?: boolean };
  /**
   * The agent's trace, already read into the canonical model; written as
   * `trace.json` so a check can grade the path taken (tests actually run, no
   * tool off limits), not only the deliverable. Absent for model candidates
   * and for a command that declared no trace.
   */
  trace?: AgentTrace;
  workDir: string;
  /** Task dir the check's argv and version files resolve against. */
  taskRoot: string;
  /** `isolated`: run with an empty HOME (src/isolated-home.ts). */
  home?: "isolated";
}): Promise<CheckResult> {
  const taskRoot = params.taskRoot;
  const version = await commandCheckVersion(params.argv, params.versionFiles, taskRoot, params.home);
  const laid = placeFiles(params.workDir, params.files, version);
  if ("failed" in laid) return laid.failed;
  try {
    await fs.mkdir(params.workDir, { recursive: true });
    await Promise.all([
      writePlaced(laid.placed),
      writeFresh(path.join(params.workDir, "output.txt"), params.output),
      writeFresh(path.join(params.workDir, "input.txt"), params.input),
      writeFresh(path.join(params.workDir, "meta.json"), JSON.stringify(params.meta, null, 2)),
    ]);
    // After the files: a trace the run read wins over one a reference carried.
    if (params.trace) await writeFresh(path.join(params.workDir, TRACE_FILE), JSON.stringify(params.trace, null, 2));
  } catch (err) {
    return {
      state: "evaluator_error",
      passed: false,
      exitCode: -1,
      output: err instanceof Error ? err.message : String(err),
      version,
      reason: "could not materialize work dir",
    };
  }

  const { argv: resolvedArgv, missing } = resolveArgv(params.argv, taskRoot);
  if (missing.length > 0) {
    return {
      state: "evaluator_error",
      passed: false,
      exitCode: -1,
      output: `declared check path(s) not found under the repo: ${missing.join(", ")}`,
      version,
      reason: "check program not found",
    };
  }

  const [program, ...args] = resolvedArgv;
  let ran;
  try {
    // Its own process group: a check that starts a server (a smoke test)
    // cannot leave it running past a timeout.
    // While a run hides the task's references/, a check reads its private copy.
    const references = referencesCopyFor(taskRoot);
    const env = references ? { ...process.env, EVAL_REFERENCES_DIR: references } : process.env;
    ran = await withHome(params.home, env, (homed) =>
      runProcess(program, args, { cwd: params.workDir, env: homed, timeoutMs: params.timeoutMs, tailBytes: 20 * 1024 * 1024 }),
    );
  } catch (err) {
    const e = err as SpawnError;
    const why = e.code === "ENOENT" ? `check program not found: ${program}` : `check could not start: ${e.message}`;
    return { state: "evaluator_error", passed: false, exitCode: -1, output: why, version, reason: why };
  }
  const { evidence, reason, score, measures, parts } = evidenceOf(ran.stdout);
  const scored = { ...(score === undefined ? {} : { score }), ...(measures === undefined ? {} : { measures }), ...(parts === undefined ? {} : { parts }) };
  const errText = ran.stderr.trim().slice(0, MAX_OUTPUT_CHARS);
  if (!ran.timedOut && ran.exitCode === COMMAND_EXIT_PASS) {
    return { state: "pass", passed: true, exitCode: COMMAND_EXIT_PASS, output: evidence, version, ...(reason ? { reason } : {}), ...scored };
  }
  if (!ran.timedOut && ran.exitCode === COMMAND_EXIT_FAIL) {
    return { state: "fail", passed: false, exitCode: COMMAND_EXIT_FAIL, output: evidence || errText, version, ...(reason ? { reason } : {}), ...scored };
  }
  const why = ran.timedOut ? `check timed out after ${params.timeoutMs}ms` : `check exited with ${String(ran.exitCode ?? "a signal")}`;
  return {
    state: "evaluator_error",
    passed: false,
    exitCode: ran.exitCode ?? -1,
    output: errText || evidence || why,
    version,
    reason: why,
  };
}
