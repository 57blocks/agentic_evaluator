/**
 * `agenteval check-task`: what can be known about a task before a run is paid.
 *
 * A run tells you which candidate won; it cannot tell you the task was able
 * to tell them apart. This answers that first, for free — no key, no model
 * call, nothing written outside the task's `runs/`:
 *
 *   inputs      how many, empty or duplicated, and how far a pass rate can
 *               move by chance at that size
 *   check       an empty answer must fail; each reference answer must pass
 *   candidates  a declared script that does not exist; a command running on
 *               the host where it can read the answer key
 *   step        a step that can never qualify anyone
 *
 * Findings are `blocking` (the run would measure the wrong thing), `warning`
 * (it would be weaker than it looks) or `ok`.
 */

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { adapterIdOf } from "../adapters/types.js";
import { describeMissingKey, missingModelKeys } from "./model-keys.js";
import { sha256 } from "../canon/hash.js";
import { directionality } from "../canon/rates.js";
import { resolveEligibility, stepEligibility } from "../canon/select.js";
import { inputsToClearGate, minDetectableGap, wilson } from "../canon/stats.js";
import { matchesShow } from "../canon/review.js";
import { dimensionGuides } from "../canon/review-guide.js";
import { describeTraceRules, hasTraceRules } from "../canon/trace-rules.js";
import { fixturePath, isDir } from "./fixture.js";
import { commandReportsSpend } from "./cost-history.js";
import { e2eChain, e2eRootInputs } from "./plan.js";
import { readInput } from "./generate.js";
import { envRefs } from "../adapters/agent-cli.js";
import type { CandidateDef } from "../canon/types.js";
import { taskInputPath } from "../paths.js";
import { looksLikePath } from "../script-path.js";
import { loadWorkflow, restoreAnswerKeyOf } from "../spec/load-spec.js";
import type { Suite } from "../types.js";
import { probeCheck } from "./preflight-check.js";

export type Severity = "blocking" | "warning" | "ok";

export interface Finding {
  severity: Severity;
  /** Stable id, e.g. "check.null", for scripts and the authoring skill. */
  code: string;
  message: string;
}

export interface PreflightReport {
  spec: string;
  steps: Array<{ step: string; findings: Finding[] }>;
  blocking: number;
  warnings: number;
}

/** Trials per case when the spec does not say (matches the run default). */
const DEFAULT_TRIALS = 2;

interface LoadedInput {
  slug: string;
  text: string;
}

async function loadInputs(suite: Suite): Promise<LoadedInput[]> {
  return Promise.all(
    suite.inputs.map(async (slug) => ({ slug, text: await fs.readFile(taskInputPath(suite.taskRoot, slug), "utf-8") })),
  );
}

function inputFindings(suite: Suite, inputs: readonly LoadedInput[]): Finding[] {
  const out: Finding[] = [];
  const empty = inputs.filter((i) => i.text.trim() === "").map((i) => i.slug);
  if (empty.length > 0) out.push({ severity: "blocking", code: "inputs.empty", message: `empty input(s): ${empty.join(", ")}` });

  const seen = new Map<string, string>();
  const dupes: string[] = [];
  for (const i of inputs) {
    const key = sha256(i.text.trim());
    const first = seen.get(key);
    if (first) dupes.push(`${i.slug} = ${first}`);
    else seen.set(key, i.slug);
  }
  if (dupes.length > 0) out.push({ severity: "warning", code: "inputs.duplicate", message: `same text as another input: ${dupes.join(", ")}` });

  const n = inputs.length;
  const trials = suite.trials ?? DEFAULT_TRIALS;
  const dir = directionality(n, suite.mmd);
  const gap = minDetectableGap(n);
  const size =
    `${n} input${n === 1 ? "" : "s"} × ${trials} trial${trials === 1 ? "" : "s"}` +
    (gap === null
      ? ""
      : `: the smallest gap between two candidates that can come out firm is ${Math.round(gap * 100)} points, and only if every input that differs goes the same way; real gaps need more`);
  out.push(
    dir.directional
      ? { severity: "warning", code: "inputs.count", message: `${size}; results will be directional (${dir.reasons.join("; ")})` }
      : { severity: "ok", code: "inputs.count", message: size },
    ...gateFindings(suite, n),
  );
  return out;
}

/**
 * A gate the set is too small to back: even a candidate that passes every
 * input has a 95% interval reaching below it, so the pick can never be firm.
 */
function gateFindings(suite: Suite, n: number): Finding[] {
  const e = stepEligibility(suite);
  const low = wilson(n, n)?.low ?? 0;
  const gates: Array<[string, number | null]> = [
    ["minimum_required_check_pass_rate", e.minimum_required_check_pass_rate],
    ["minimum_reliability", e.minimum_reliability],
    ["minimum_all_trials_pass_rate", e.minimum_all_trials_pass_rate],
  ];
  return gates
    .filter((g): g is [string, number] => g[1] !== null && low + 1e-12 < g[1])
    .map(([name, gate]) => {
      const need = inputsToClearGate(gate);
      const fix =
        need === null
          ? "a gate of 1 can never be firm; declare one such as 0.95 (needs 73 inputs) or 0.9 (needs 35)"
          : `it needs at least ${need} inputs, or a lower gate`;
      return {
        severity: "warning",
        code: "eligibility.unreachable",
        message: `${name} ${gate}: a candidate passing ${n === 1 ? "its one input" : `all ${n} inputs`} still has a 95% interval down to ${low.toFixed(3)}, so the pick cannot be firm; ${fix}`,
      };
    });
}

/** `${NAME}` in cli.env that this environment (with .env.local) does not set. */
function cliEnvFindings(id: string, env: Record<string, string>): Finding[] {
  const missing = [...new Set(Object.values(env).flatMap(envRefs))].filter((n) => process.env[n] === undefined);
  return missing.length === 0
    ? []
    : [{ severity: "blocking", code: "candidate.env-missing", message: `${id}: cli.env needs ${missing.join(", ")}, which is not set (export it, or put it in .env.local)` }];
}

/** Spend reporting and the per-trial cap a command is handed. */
function usageFindings(suite: Suite, id: string, def: CandidateDef): Finding[] {
  const out: Finding[] = [];
  if (def.cli?.reports_usage === "tokens" && !def.model && !def.price) {
    out.push({ severity: "warning", code: "candidate.unpriced", message: `${id}: reports tokens but has no model or price, so its cost stays unobserved` });
  }
  if (def.cli?.argv.some((a) => a.includes("{{max_cost_usd}}")) && suite.maxCostPerTrialUsd === undefined) {
    out.push({ severity: "blocking", code: "candidate.no-cost-cap", message: `${id}: argv uses {{max_cost_usd}} but step ${suite.step} declares no max_cost_per_trial_usd` });
  }
  return out;
}

function candidateFindings(suite: Suite): Finding[] {
  const out: Finding[] = [];
  const onHost: string[] = [];
  for (const [id, def] of Object.entries(suite.candidateDefs ?? {})) {
    if (adapterIdOf(def, suite.producer ?? "prompt") !== "agent-cli" || !def.cli) continue;
    // Same rule the adapter uses to resolve a declared script against the task.
    const missing = def.cli.argv.filter(
      (arg) => !path.isAbsolute(arg) && !arg.includes("{{") && looksLikePath(arg) && !existsSync(path.resolve(suite.taskRoot, arg)),
    );
    for (const arg of missing) {
      out.push({ severity: "blocking", code: "candidate.script-missing", message: `${id}: declared script ${arg} not found in ${suite.taskRoot}` });
    }
    if (!def.cli.image) onHost.push(id);
    out.push(...cliEnvFindings(id, def.cli.env ?? {}), ...usageFindings(suite, id, def));
  }
  if (onHost.length > 0 && suite.check) {
    out.push({
      severity: "warning",
      code: "candidate.host-reads-answers",
      message: `${onHost.join(", ")} run on this machine without an image: they can read the task's checks/ and rubrics/ (references/ is unreadable while a run is in flight, which stops an agent that looks, not one that breaks out). Give them cli.image to keep all of it out of reach.`,
    });
  }
  return out;
}

/**
 * A key this environment lacks, and settings a route does not send. `run`
 * refuses to start without any key it needs; here a missing OpenRouter key is
 * only a warning, since `check-task` is often run where none is set.
 */
function endpointFindings(suite: Suite): Finding[] {
  const out: Finding[] = missingModelKeys(suite).map((k) =>
    k.route === "openrouter"
      ? { severity: "warning", code: "endpoint.key-missing", message: `${describeMissingKey(k)}; \`agenteval run\` will refuse to start without it` }
      : { severity: "blocking", code: "endpoint.key-missing", message: describeMissingKey(k) },
  );
  for (const [id, def] of Object.entries(suite.candidateDefs ?? {})) {
    if (adapterIdOf(def, suite.producer ?? "prompt") === "agent-cli") continue;
    const g = def.generation_settings ?? {};
    const unsent = def.provider_route === "anthropic" ? (["temperature", "top_p"] as const).filter((k) => g[k] !== undefined) : [];
    if (unsent.length > 0) {
      out.push({ severity: "warning", code: "endpoint.setting-not-sent", message: `${id}: ${unsent.join(", ")} declared but not sent; the Anthropic API rejects sampling settings, use reasoning_effort instead` });
    }
  }
  return out;
}

function stepFindings(suite: Suite): Finding[] {
  const checks = suite.requiredChecks ?? [];
  if (checks.length === 0 && suite.operatingMode !== "judge-preference") {
    return [{
      severity: "blocking",
      code: "step.no-checks",
      message: `no required checks and operating mode ${suite.operatingMode ?? "(none)"}: every trial is undetermined, so no candidate can qualify. Declare a check, or use judge-preference.`,
    }];
  }
  return [];
}

/**
 * `trace:` rules on the check apply to candidates that declare `cli.trace`.
 * Declared for a step where none does, they never run; a rule that counts
 * failed calls cannot be judged on a format that records no verdict (ATIF),
 * and would leave every such trial undetermined.
 */
function traceRuleFindings(suite: Suite): Finding[] {
  const rules = suite.check?.trace;
  if (!hasTraceRules(rules)) return [];
  const id = suite.check!.id;
  const defs = suite.candidateDefs ?? {};
  const traced = suite.candidates.filter((c) => defs[c]?.cli?.trace !== undefined);
  if (traced.length === 0) {
    return [{ severity: "warning", code: "check.trace-unused", message: `${id} declares trace rules but no candidate on this step declares cli.trace: the rules never apply` }];
  }
  const out: Finding[] = [{ severity: "ok", code: "check.trace-rules", message: `${id} ${describeTraceRules(rules)}; applied to ${traced.join(", ")}` }];
  if (rules.max_repeated_failures !== undefined) {
    const atif = traced.filter((c) => defs[c]?.cli?.trace === "atif");
    if (atif.length > 0) {
      out.push({ severity: "warning", code: "check.trace-unjudgeable", message: `${id} max_repeated_failures cannot be judged for ${atif.join(", ")}: an ATIF trace records no verdict on tool calls, so every such trial would be undetermined` });
    }
  }
  return out;
}

/**
 * A step's reference files, as (input, path within the answer, bytes):
 * references/<step>/<input>/... when that exists, else references/<input>/...
 * (the layout check-task's oracle probe reads).
 */
async function referenceFilesOf(suite: Suite): Promise<Array<{ input: string; rel: string; bytes: number }>> {
  const root = path.join(suite.taskRoot, "references");
  const entries = await fs.readdir(root, { withFileTypes: true, recursive: true }).catch(() => []);
  const out: Array<{ input: string; rel: string; bytes: number }> = [];
  for (const e of entries.filter((x) => x.isFile())) {
    const parts = path.relative(root, path.join(e.parentPath, e.name)).split(path.sep);
    const perStep = parts[0] === suite.step && parts.length > 2;
    const [input, ...rest] = perStep ? parts.slice(1) : parts;
    if (input === undefined || rest.length === 0) continue;
    // A per-step layout's files belong to that step alone.
    if (!perStep && suite.inputs.length > 0 && !suite.inputs.includes(input)) continue;
    out.push({ input, rel: rest.join("/"), bytes: (await fs.stat(path.join(e.parentPath, e.name))).size });
  }
  return out;
}

/** evaluators.human: the rubric exists, and `show` picks something out of a correct answer. */
async function reviewFindings(suite: Suite): Promise<Finding[]> {
  const human = suite.human;
  if (!human) return [];
  const out: Finding[] = [];
  const rubricPath = path.resolve(suite.taskRoot, human.rubricFile);
  if (!existsSync(rubricPath)) {
    out.push({ severity: "blocking", code: "review.rubric-missing", message: `human review rubric ${human.rubricFile} not found in ${suite.taskRoot}` });
  } else {
    const guides = dimensionGuides(await fs.readFile(rubricPath, "utf-8"), human.dimensions);
    const bare = human.dimensions.filter((d) => guides[d] === undefined);
    if (bare.length > 0) {
      out.push({ severity: "warning", code: "review.dimension-unexplained", message: `${human.rubricFile} does not explain ${bare.join(", ")}: a reviewer would see the bare name. Add a "1. **${bare[0]}** — …" item or a "## ${bare[0]}" section` });
    }
  }
  if (!human.instructions) {
    out.push({ severity: "warning", code: "review.instructions-missing", message: "evaluators.human has no instructions: the review page cannot say what this task is about. Add one or two plain sentences" });
  }
  if (human.show.length > 0) {
    const files = (await referenceFilesOf(suite)).map((f) => f.rel);
    if (files.length > 0 && !files.some((f) => matchesShow(f, human.show))) {
      out.push({ severity: "warning", code: "review.show-empty", message: `human review show [${human.show.join(", ")}] matches no file in references/: a reviewer would see nothing to compare` });
    }
  }
  return out;
}

/**
 * evaluators.judge.show: it picks something out of a correct answer, and how
 * much of it the judge would read (a whole project can overrun its context).
 */
async function judgeShowFindings(suite: Suite): Promise<Finding[]> {
  const show = suite.judgeShow;
  if (!show || show.length === 0 || (suite.judgeMethods ?? []).length === 0) return [];
  const files = await referenceFilesOf(suite);
  const bytesByInput = new Map<string, number>();
  for (const f of files.filter((x) => matchesShow(x.rel, show))) {
    bytesByInput.set(f.input, (bytesByInput.get(f.input) ?? 0) + f.bytes);
  }
  if (files.length === 0) return [];
  if (bytesByInput.size === 0) {
    return [{ severity: "warning", code: "judge.show-empty", message: `judge show [${show.join(", ")}] matches no file in references/: the judge would read nothing` }];
  }
  const sizes = [...bytesByInput].map(([input, bytes]) => `${input} ${Math.round(bytes / 1024)} KB`).join(", ");
  return [{ severity: "ok", code: "judge.show", message: `judge reads per answer: ${sizes} (about 1 token per 4 bytes)` }];
}

/** fixture_dir: every input has its directory, and an agent is there to start from it. */
async function fixtureFindings(suite: Suite): Promise<Finding[]> {
  if (!suite.fixtureDir) return [];
  const missing: string[] = [];
  for (const slug of suite.inputs) {
    const dir = fixturePath(suite, slug);
    if (dir && !(await isDir(dir))) missing.push(slug);
  }
  const out: Finding[] = [];
  if (missing.length > 0) {
    out.push({ severity: "blocking", code: "inputs.fixture-missing", message: `no fixture under ${suite.fixtureDir}/ for ${missing.join(", ")}: those candidates would start from an empty work dir` });
  }
  const notAgents = suite.candidates.filter((c) => (suite.candidateDefs?.[c]?.adapter ?? "") !== "agent-cli");
  if (notAgents.length > 0) {
    out.push({ severity: "warning", code: "inputs.fixture-unused", message: `${notAgents.join(", ")} ${notAgents.length === 1 ? "is not a command" : "are not commands"}: only agent-cli candidates start from the fixture` });
  }
  return out;
}

/** test_set.items_file: how many items it holds, written out where checks read them. */
function itemsFindings(suite: Suite): Finding[] {
  if (!suite.itemsFile) return [];
  return [{ severity: "ok", code: "items.file", message: `${suite.inputs.length} inputs from ${suite.itemsFile}, written out as inputs/ and references/` }];
}

async function preflightStep(suite: Suite, opts: { keep?: boolean }): Promise<Finding[]> {
  const findings: Finding[] = [
    ...stepFindings(suite),
    ...traceRuleFindings(suite),
    ...candidateFindings(suite),
    ...endpointFindings(suite),
    ...(await reviewFindings(suite)),
    ...(await judgeShowFindings(suite)),
    ...(await fixtureFindings(suite)),
    ...itemsFindings(suite),
  ];
  if (suite.inputFrom) {
    // Evaluated on its own inputs like any step; only the e2e arms hand it the previous step's output.
    findings.push({ severity: "ok", code: "inputs.from-step", message: `in the end-to-end arms its input is step ${suite.inputFrom}'s ${suite.handoff === "workdir" ? "work dir" : "output"}; on its own it is evaluated on the inputs below` });
  }
  const inputs = await loadInputs(suite);
  findings.push(...inputFindings(suite, inputs));
  if (suite.check) findings.push(...(await probeCheck(suite, inputs, opts)));
  return findings;
}

/**
 * workflow.e2e.final_checks, probed like a step's check: the chain's starting
 * state (the first step's fixture, nothing delivered) must fail, and
 * references/e2e/<input>/ — a delivered end product — must pass.
 */
async function e2eFindings(suites: readonly Suite[], opts: { keep?: boolean }): Promise<Finding[] | null> {
  const chain = e2eChain(suites);
  const last = chain?.[chain.length - 1];
  if (!chain) return null;
  const verdict = e2eVerdictFindings(chain);
  if (!last?.e2eFinalCheck) return verdict.length > 0 ? verdict : null;
  const root = chain[0]!;
  const probe: Suite = { ...root, step: "e2e", check: last.e2eFinalCheck, requiredChecks: [last.e2eFinalCheck.id] };
  const inputs = await Promise.all(e2eRootInputs(root).map(async (slug) => ({ slug, text: await readInput(slug, root.taskRoot).catch(() => "") })));
  return [...verdict, ...(await probeCheck(probe, inputs, opts))];
}

/**
 * A cost or speed comparison of the two arms concludes only against a declared
 * difference (canon/e2e.ts); without one the second arm is paid for and the
 * verdict is keep-control whatever it measures. Said before the money is spent.
 */
export function e2eVerdictFindings(chain: readonly Suite[]): Finding[] {
  const root = chain[0];
  if (!root?.controlCandidate) return [];
  const modes = new Set(chain.map((s) => s.operatingMode));
  const mode = modes.size === 1 ? chain[0]!.operatingMode : undefined;
  return [...(mode === "lowest-cost" ? silentControlFindings(chain, root.controlCandidate) : []), ...undeclaredGapFindings(root, mode)];
}

/** Spend nobody reports cannot be compared (canon/e2e-cost.ts), so both arms would be paid for and settle nothing. */
function silentControlFindings(chain: readonly Suite[], control: string): Finding[] {
  const silent = chain.filter((s) => {
    const def = s.candidateDefs?.[control];
    return def?.cli && adapterIdOf(def, s.producer ?? "prompt") === "agent-cli" && !commandReportsSpend(def.cli);
  });
  if (silent.length === 0) return [];
  return [{
    severity: "warning",
    code: "e2e.control-unpriced",
    message: `the end-to-end arms are compared on cost, and the control ${control} does not report what it spends (${silent.map((s) => s.step).join(", ")}): unless the gates decide it, the verdict would be not-validated. Declare cli.reports_usage, or a trace that totals its cost`,
  }];
}

function undeclaredGapFindings(root: Suite, mode: Suite["operatingMode"]): Finding[] {
  if ((root.mmd ?? null) !== null) return [];
  if (mode !== "lowest-cost" && mode !== "fastest-within-cost-ceiling") return [];
  return [{
    severity: "warning",
    code: "e2e.no-mmd",
    message: `the end-to-end comparison cannot conclude: operating mode ${mode} compares the two chains on ${mode === "lowest-cost" ? "cost" : "time"}, and no execution.minimum_meaningful_difference is declared, so the verdict will be keep-control however large the measured difference; declare one to let the combination be adopted`,
  }];
}

/**
 * `steps` checks only those steps, as `run --step` runs only those: a chain's
 * later step can be checked before the earlier ones have anything to hand it.
 * The end-to-end probe is of the whole chain, so it is left out then.
 */
export async function preflightTask(specPath: string, opts: { keep?: boolean; steps?: readonly string[] } = {}): Promise<PreflightReport> {
  // A run that was killed outright leaves references/ (and an items file)
  // unreadable (answer-key.ts); put them back before the spec reads them.
  const recovered = await restoreAnswerKeyOf(specPath);
  const all = await loadWorkflow(specPath);
  const nameOf = (s: Suite): string => s.stepId ?? s.step;
  // An empty list would check nothing and report no findings, which reads as a pass.
  if (opts.steps && opts.steps.length === 0) throw new Error(`--step names no step (steps: ${all.map(nameOf).join(", ")})`);
  const unknown = (opts.steps ?? []).filter((id) => !all.some((s) => nameOf(s) === id));
  if (unknown.length > 0) throw new Error(`no step ${unknown.join(", ")} in ${specPath} (steps: ${all.map(nameOf).join(", ")})`);
  const suites = opts.steps ? all.filter((s) => opts.steps!.includes(nameOf(s))) : all;
  const steps: PreflightReport["steps"] = [];
  for (const suite of suites) steps.push({ step: nameOf(suite), findings: await preflightStep(suite, opts) });
  const e2e = opts.steps ? null : await e2eFindings(suites, opts);
  if (e2e) steps.push({ step: "e2e", findings: e2e });
  if (recovered) {
    steps[0]!.findings.unshift({ severity: "warning", code: "references.restored", message: "the answer key (references/, or the items file) was left unreadable by an interrupted run; made readable again" });
  }
  const found = steps.flatMap((s) => s.findings);
  return {
    spec: specPath,
    steps,
    blocking: found.filter((f) => f.severity === "blocking").length,
    warnings: found.filter((f) => f.severity === "warning").length,
  };
}
