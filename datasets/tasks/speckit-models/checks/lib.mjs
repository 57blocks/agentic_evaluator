/**
 * What the speckit-models planning checks share.
 *
 * Contract (agenteval src/check.ts): cwd holds the candidate's files plus
 * input.txt and meta.json; print {"evidence", "reason"?, "score"?}; exit 0
 * pass, 1 fail, 2 the check itself broke (the trial is void).
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const cwd = process.cwd();
let armFacts = "";

export function finish(code, evidence, extra = {}) {
  process.stdout.write(JSON.stringify({ evidence: armFacts ? `arm: ${armFacts}. ${evidence}` : evidence, ...extra }));
  process.exit(code);
}
// A failure of the check itself is not the candidate's: void the trial.
process.on("uncaughtException", (err) => finish(2, `the check failed: ${String(err?.stack ?? err).slice(0, 600)}`, { reason: "check error" }));

/** First, did the trial really run this stage's spec-kit skill (arm-check.mjs)? If not it is void. */
export function confirmArm() {
  const r = spawnSync(process.execPath, [path.join(HERE, "arm-check.mjs")], { cwd, encoding: "utf-8", timeout: 60_000 });
  let out = null;
  try { out = JSON.parse((r.stdout ?? "").trim().split("\n").pop() ?? ""); } catch { /* reported below */ }
  const facts = out?.evidence ?? `arm check printed nothing (exit ${r.status})`;
  if (r.status !== 0) finish(2, `arm: ${facts}`, { reason: out?.reason ?? "arm unconfirmed" });
  armFacts = facts;
}

const read = (file) => { try { return readFileSync(path.join(cwd, file), "utf-8"); } catch { return null; } };

/** The feature directory spec-kit recorded (.specify/feature.json), else the only one under specs/. */
export function featureDir() {
  try {
    const dir = JSON.parse(read(".specify/feature.json") ?? "").feature_directory;
    if (typeof dir === "string" && existsSync(path.join(cwd, dir))) return dir;
  } catch { /* fall through */ }
  const specs = path.join(cwd, "specs");
  const dirs = existsSync(specs) ? readdirSync(specs).filter((d) => statSync(path.join(specs, d)).isDirectory()) : [];
  return dirs.length === 1 ? path.join("specs", dirs[0]) : null;
}

export const featureFile = (name) => { const d = featureDir(); return d ? read(path.join(d, name)) : null; };

/** Every text file under the feature directory, concatenated (plan.md, contracts/, data-model.md…). */
export function featureText() {
  const dir = featureDir();
  if (!dir) return "";
  const walk = (d) => readdirSync(path.join(cwd, d), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : /\.(md|ya?ml|json|txt)$/.test(e.name) ? [read(path.join(d, e.name)) ?? ""] : []);
  return walk(dir).join("\n");
}

/** The given API contract: [{ method, endpoint }]. */
export function endpoints() {
  try { return JSON.parse(read("_contracts/api-routes.json") ?? "").endpoints ?? []; } catch { return []; }
}

/** "POST /api/tasks/:taskId/transitions" is named, whatever the parameter style (:id, {id}, [id]). */
export function namesEndpoint(text, { method, endpoint }) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pathRe = endpoint.split("/").map((seg) => (seg.startsWith(":") || /^\{\w+\}$/.test(seg) ? "(?::\\w+|\\{\\w+\\}|\\[\\w+\\]|<\\w+>)" : esc(seg))).join("/");
  return new RegExp(`\\b${method}\\b[^\\n]{0,40}${pathRe}(?![\\w/])`, "i").test(text);
}

/**
 * spec-kit's setup script copies the template into the feature directory
 * before the model writes a word. A document still equal to it is no output.
 */
export function isUntouchedTemplate(text, templateName) {
  const template = read(path.join(".specify", "templates", templateName));
  const norm = (s) => s.replace(/\s+/g, " ").trim();
  return template !== null && norm(text) === norm(template);
}

/** Template text spec-kit's templates ship and a finished document must not keep. */
export function leftovers(text) {
  const marks = text.match(/\[NEEDS CLARIFICATION[^\]]*\]|\[REMOVE IF UNUSED\]|\[(?:FEATURE(?: NAME)?|DATE|Brief Title|PROJECT_NAME|PRINCIPLE_\d+_NAME|###-feature-name)\]/g) ?? [];
  return [...new Set(marks)];
}

/** Passes; the score is the share of units that hold, each miss named. */
export function finishScored(summary, units) {
  const held = units.filter((u) => u.ok);
  const missed = units.filter((u) => !u.ok).map((u) => u.name);
  finish(0, `${summary}. ${held.length}/${units.length} hold` + (missed.length ? `; missing: ${missed.join(", ")}` : ""), { score: units.length ? held.length / units.length : 1 });
}
