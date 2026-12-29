/**
 * Spec loader — protocol-style YAML in, the harness's `Suite` out.
 *
 * The YAML is the user-facing, versioned source of truth (protocol §4). It is
 * validated against `SPEC_SCHEMA`, then compiled into the internal `Suite` so
 * `run.ts` keeps its control flow.
 *
 * Specs may declare several independent steps; each compiles to its own Suite.
 * Independent eval does not pipe output forward. Steps with `input_from` form
 * the single-model e2e control chain (protocol §8).
 */

import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parse as parseYaml } from "yaml";
import { adapterIdOf } from "../adapters/types.js";
import { orderControlChain } from "../canon/e2e.js";
import { sha256 } from "../canon/hash.js";
import { endpointOf, endpointProblem, type EndpointDecl } from "../providers/index.js";
import type { CandidateDef, EligibilityDecl } from "../canon/types.js";
import { hasTraceRules, type TraceRules } from "../canon/trace-rules.js";
import type { CheckReport } from "../canon/headline.js";
import type { CheckConfig, JudgeMethod } from "../types.js";
import { workspaceForSpec, type Workspace } from "../core/workspace.js";
import { labelsOfItems, materializeItems, readItems } from "../core/items.js";
import { referencesCopyFor, restoreAnswerKey } from "../core/answer-key.js";
import { NO_JUDGE, type Suite } from "../types.js";
import { defaultSwissRounds, type Pairing, type PairingScheme } from "../canon/pairing.js";
import type { ReasoningEffort } from "../providers/types.js";
import { SPEC_SCHEMA } from "./schema.js";

const DEFAULT_TEMPERATURE = 0.3;
const DEFAULT_TIMEOUT_MS = 120_000;

export interface EvalStep {
  id: string;
  version: string;
  description?: string;
  /** `inputs` is filled from `items_file` by `loadWorkflow` when the spec leaves it out. */
  test_set: { id: string; inputs?: string[]; items_file?: string; fixture_dir?: string; labels_file?: string };
  candidate_ids: string[];
  required_checks?: string[];
  judged_dimensions?: string[];
  success_criteria?: { mandatory_checks: "all" };
  operating_mode?: string;
  /** "scorecard": report results per candidate and pick none (no gates, no operating mode). Default "pick". */
  decision?: "pick" | "scorecard";
  eligibility?: EligibilityDecl;
  maximum_completion_time_seconds?: number;
  /** A spend cap per trial, handed to command candidates (they enforce it). */
  max_cost_per_trial_usd?: number;
  /** Trials in flight for this step; execution.concurrency otherwise. */
  concurrency?: number;
  /** Whether a command's non-zero exit fails its trials on this step (over cli.exit_code). */
  exit_code?: "fail" | "ignore";
  /** This step's judging, over evaluators.judge (whose model it keeps). */
  judge?: StepJudge;
  /** Overrides x-harness.producer for this step. */
  producer?: "prompt" | "codegen";
  prompt_file?: string;
  rubric_file?: string;
  /** Prior step id whose output is this step's input during e2e control. Independent eval still uses test_set. */
  input_from?: string;
  /** What a chained step starts from: the previous output as text (default), or its files. */
  handoff?: "text" | "workdir";
}

/** Judging for one step (or the e2e arms): any field left out comes from evaluators.judge. */
export interface StepJudge {
  rubric_file?: string;
  methods?: string[];
  pairing?: PairingDecl;
  votes?: number;
  show?: string[];
  dimensions?: string[];
}

/** `judge.pairing` as written: a scheme name, or the scheme with its reference or rounds. */
export type PairingDecl = PairingScheme | { scheme: PairingScheme; reference?: string; rounds?: number };

/** Static shape of a validated spec (mirrors SPEC_SCHEMA; kept loose on purpose). */
export interface EvalSpec {
  protocol_version: string;
  run_name: string;
  description?: string;
  caveats?: string[];
  budget_usd?: number;
  workflow: {
    control_candidate?: string;
    /** End-to-end validation: which root inputs the chain runs on, and what grades its end product. */
    e2e?: {
      inputs?: string[];
      final_checks?: string[];
      steps?: Record<string, { max_cost_per_trial_usd?: number; maximum_completion_time_seconds?: number }>;
      judge?: { rubric_file: string; show?: string[]; dimensions?: string[] };
    };
    steps: EvalStep[];
  };
  candidates: CandidateDef[];
  evaluators: {
    required_checks?: Record<
      string,
      {
        kind: "tsc" | "command" | "findings-match";
        scaffold_dir?: string;
        line_tolerance?: number;
        require_category?: boolean;
        llm_fallback?: EndpointDecl & { model: string; judge?: "ambiguous" | "all" };
        argv?: string[];
        version_files?: string[];
        home?: "host" | "isolated";
        timeout_seconds?: number;
        description?: string;
        report?: CheckReport;
        trace?: TraceRules;
      }
    >;
    /** Absent when no step is judged: the checks decide. */
    judge?: EndpointDecl & {
      model: string;
      rubric_file: string;
      methods?: string[];
      pairing?: PairingDecl;
      votes?: number;
      show?: string[];
      generation_settings?: { max_tokens?: number; reasoning_effort?: ReasoningEffort };
    };
    human?: { rubric_file: string; instructions?: string; method?: "pairwise"; show?: string[]; dimensions?: string[] };
  };
  execution: {
    trials_per_case: number;
    concurrency?: number;
    benchmark_mode?: "capability-neutral" | "production-realistic";
    cache_mode?: "cold" | "warm" | "both";
    minimum_meaningful_difference?: number | null;
    /** Stop a candidate once a declared gate is out of its reach (canon/early-stop.ts). */
    early_stop?: boolean;
    /** Total time to wait out a network outage before calls are let fail (transport-gate.ts); 0 turns pausing off. */
    outage_wait_seconds?: number;
    /** Consecutive provider errors that halt the run (canon/halt.ts); null turns the halt off. */
    max_consecutive_provider_errors?: number | null;
    /** Consecutive timeouts, across two or more candidates, that halt the run (canon/halt.ts); null turns it off. */
    max_consecutive_timeouts?: number | null;
    /** Consecutive trials whose required check could not grade that halt the run (canon/halt.ts); null turns it off. */
    max_consecutive_evaluator_errors?: number | null;
  };
  "x-harness"?: {
    producer: "prompt" | "codegen";
    prompt_file?: string;
    default_temperature?: number;
    allow_same_vendor_judge?: boolean;
  };
}

export class SpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpecError";
  }
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
// Draft-07 documents validate fine under the 2020 validator once the $schema
// keyword is dropped; we pass the schema body only.
const { $schema: _dropped, ...schemaBody } = SPEC_SCHEMA as unknown as Record<string, unknown>;
const validateSpec = ajv.compile(schemaBody);

/** Vendor prefix of an OpenRouter model id ("anthropic/claude-x" → "anthropic"). */
/** A direct route's ids are bare ("claude-sonnet-5-5"); a gateway's carry the vendor ("anthropic/…"). */
function vendorOf(modelId: string, route: string | undefined): string {
  if (route === "anthropic" || route === "openai") return route;
  return modelId.split("/")[0] ?? modelId;
}

export function parseSpec(text: string, specPath: string): EvalSpec {
  // `merge`: `<<: *anchor` folds shared blocks (one candidate's cli, a
  // provider's env) into many, so a spec states them once.
  const data: unknown = parseYaml(text, { merge: true });
  if (!validateSpec(data)) {
    const issues = (validateSpec.errors ?? [])
      .map((e) => `${e.instancePath || "/"} ${e.message ?? ""}`.trim())
      .join("; ");
    throw new SpecError(`spec ${specPath} failed schema validation: ${issues}`);
  }
  return data as EvalSpec;
}

function specError(specPath: string, message: string): SpecError {
  return new SpecError(`spec ${specPath}: ${message}`);
}

function duplicateIds(ids: readonly string[]): string[] {
  return ids.filter((id, i, all) => all.indexOf(id) !== i);
}

/** Per-step producer / prompt / rubric win over x-harness and evaluators.judge. */
function stepOverrides(step: EvalStep, spec: EvalSpec): {
  producer: "prompt" | "codegen";
  promptFile: string | undefined;
  rubricFile: string;
} {
  const harness = spec["x-harness"]!;
  return {
    producer: step.producer ?? harness.producer,
    promptFile: step.prompt_file ?? harness.prompt_file,
    rubricFile: step.judge?.rubric_file ?? step.rubric_file ?? spec.evaluators.judge?.rubric_file ?? "",
  };
}

/** Semantic checks the schema cannot express. */
/** A step's inputs once its items file (if any) has been read; `checkSemantics` guarantees them. */
function inputsOf(step: EvalStep): string[] {
  return step.test_set.inputs ?? [];
}

function checkSemantics(spec: EvalSpec, specPath: string): void {
  const steps = spec.workflow.steps;
  for (const step of steps) {
    if (step.test_set.inputs) continue;
    throw specError(
      specPath,
      step.test_set.items_file
        ? `step "${step.id}" test_set.items_file is read when the spec is loaded from disk (loadWorkflow), not compiled in memory`
        : `step "${step.id}" test_set needs inputs or items_file`,
    );
  }
  const stepDupes = duplicateIds(steps.map((s) => s.id));
  if (stepDupes.length > 0) throw specError(specPath, `duplicate step ids ${stepDupes.join(", ")}`);

  const byId = new Map(spec.candidates.map((c) => [c.id, c]));
  const dupes = duplicateIds(spec.candidates.map((c) => c.id));
  if (dupes.length > 0) throw specError(specPath, `duplicate candidate ids ${dupes.join(", ")}`);

  if (spec.workflow.control_candidate && !byId.has(spec.workflow.control_candidate)) {
    throw specError(specPath, `control_candidate "${spec.workflow.control_candidate}" is not a declared candidate`);
  }

  const harness = spec["x-harness"];
  if (!harness) throw specError(specPath, "x-harness.producer is required this milestone");

  const declaredChecks = new Set(Object.keys(spec.evaluators.required_checks ?? {}));
  const judge = spec.evaluators.judge;
  const wantsJudge = judge ? null : judgeWantedBy(spec);
  if (wantsJudge) throw specError(specPath, `evaluators.judge is not declared, and ${wantsJudge}: declare a judge, or take the judging out`);
  const judgeProblem = judge ? endpointProblem(judge, { priceRequired: judgeIsCalled(spec) }) : null;
  if (judgeProblem) throw specError(specPath, `evaluators.judge: ${judgeProblem}`);
  const judgeVendor = judge ? vendorOf(judge.model, judge.provider_route) : null;

  for (const step of steps) {
    const missing = step.candidate_ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw specError(specPath, `step "${step.id}" references unknown candidate ids ${missing.join(", ")}`);
    }

    const { producer, promptFile } = stepOverrides(step, spec);
    if (producer === "prompt" && !promptFile) {
      throw specError(specPath, `step "${step.id}" producer "prompt" needs prompt_file`);
    }

    for (const id of step.candidate_ids) {
      const c = byId.get(id)!;
      const adapter = adapterIdOf(c, producer);
      if (adapter === "agent-cli" && !c.cli?.argv?.length) {
        throw specError(specPath, `candidate "${c.id}" adapter agent-cli needs cli.argv`);
      }
      if (adapter !== "agent-cli" && !c.model) {
        throw specError(specPath, `candidate "${c.id}" adapter ${adapter} needs a model`);
      }
      // A command candidate's route is a label; any other is where agenteval calls the model.
      const problem = adapter === "agent-cli" ? null : endpointProblem(c);
      if (problem) throw specError(specPath, `candidate "${c.id}": ${problem}`);
      if (c.prompt_file && adapter !== "model-api") {
        throw specError(specPath, `candidate "${c.id}": prompt_file needs adapter model-api (step "${step.id}" uses ${adapter})`);
      }
    }

    const sameVendor = step.candidate_ids.filter((id) => {
      const c = byId.get(id)!;
      return judgeVendor !== null && c.model !== undefined && vendorOf(c.model, c.provider_route) === judgeVendor;
    });
    if (sameVendor.length > 0 && !harness.allow_same_vendor_judge) {
      throw specError(
        specPath,
        `step "${step.id}" judge ${judge?.model} shares a vendor with candidate(s) ${sameVendor.join(", ")}; ` +
          `the protocol requires a cross-vendor judge (set x-harness.allow_same_vendor_judge to override deliberately)`,
      );
    }

    const undeclared = (step.required_checks ?? []).filter((c) => !declaredChecks.has(c));
    if (undeclared.length > 0) {
      throw specError(specPath, `step "${step.id}" required_checks ${undeclared.join(", ")} have no evaluator definition`);
    }
  }

  checkControlChain(spec, specPath);
}

function checkControlChain(spec: EvalSpec, specPath: string): void {
  const steps = spec.workflow.steps;
  const indexOf = new Map(steps.map((s, i) => [s.id, i]));

  for (const step of steps) {
    if (!step.input_from) continue;
    const parent = indexOf.get(step.input_from);
    if (parent === undefined) {
      throw specError(specPath, `step "${step.id}" input_from "${step.input_from}" is not a declared step`);
    }
    if (parent >= indexOf.get(step.id)!) {
      throw specError(specPath, `step "${step.id}" input_from "${step.input_from}" must be an earlier step`);
    }
  }

  // The proposed combination is each chained step's pick; a scorecard step has none.
  const chained = new Set(steps.flatMap((s) => (s.input_from ? [s.id, s.input_from] : [])));
  const carded = steps.find((s) => s.decision === "scorecard" && chained.has(s.id));
  if (carded) {
    throw specError(specPath, `step "${carded.id}" has decision: scorecard but is in an input_from chain: the chain's proposed combination needs a pick on every chained step. Use decision: pick there, or drop input_from.`);
  }

  const chain = orderControlChain(steps.map((s) => ({ id: s.id, inputFrom: s.input_from })));
  if (!chain) {
    if (steps.some((s) => s.input_from)) {
      throw specError(specPath, "input_from must form a single linear chain (no forks or cycles)");
    }
    if (spec.workflow.e2e) {
      throw specError(specPath, "workflow.e2e needs a chain: no step declares input_from");
    }
    return;
  }

  const control = spec.workflow.control_candidate;
  if (!control) {
    throw specError(specPath, "input_from requires workflow.control_candidate for the single-model e2e control");
  }
  for (const id of chain) {
    if (!steps[indexOf.get(id)!].candidate_ids.includes(control)) {
      throw specError(specPath, `control_candidate "${control}" is not in step "${id}" candidate_ids`);
    }
  }
  checkE2eBlock(spec, specPath, steps[indexOf.get(chain[0])!]);
}

/** workflow.e2e: its inputs are the chain's first step's, and its final check is declared. */
function checkE2eBlock(spec: EvalSpec, specPath: string, root: EvalStep): void {
  const e2e = spec.workflow.e2e;
  if (!e2e) return;
  const unknown = (e2e.inputs ?? []).filter((i) => !inputsOf(root).includes(i));
  if (unknown.length > 0) {
    throw specError(specPath, `workflow.e2e.inputs ${unknown.join(", ")} are not inputs of "${root.id}", where the chain starts`);
  }
  const strangers = Object.keys(e2e.steps ?? {}).filter((id) => !spec.workflow.steps.some((s) => s.id === id && (s.input_from || s.id === root.id)));
  if (strangers.length > 0) {
    throw specError(specPath, `workflow.e2e.steps ${strangers.join(", ")} are not steps of the chain`);
  }
  const undeclared = (e2e.final_checks ?? []).filter((c) => !spec.evaluators.required_checks?.[c]);
  if (undeclared.length > 0) {
    throw specError(specPath, `workflow.e2e.final_checks ${undeclared.join(", ")} have no evaluator definition`);
  }
}

/**
 * Whether a run of this spec calls the judge: a step with a judging method,
 * a step picked by the judge's preference, or an end-to-end judge. A spec
 * must declare a judge even when none of these holds, and a judge nothing
 * calls bills nothing, so it needs no price. `agenteval judge` can still call
 * it on a recorded run, and asks for the price there (judge-run.ts).
 */
function judgeIsCalled(spec: EvalSpec): boolean {
  return (
    spec.workflow.e2e?.judge !== undefined ||
    spec.workflow.steps.some((s) => s.operating_mode === "judge-preference" || judgeMethodsOf(spec, s.judge).length > 0)
  );
}

/**
 * What in a spec with no `evaluators.judge` still asks for one, or null. A
 * step's own `judge` block counts unless it says `methods: []`: its rubric
 * and dimensions are for a judge to read.
 */
function judgeWantedBy(spec: EvalSpec): string | null {
  if (spec.workflow.e2e?.judge !== undefined) return "workflow.e2e.judge compares the two chains with one";
  for (const s of spec.workflow.steps) {
    if (s.operating_mode === "judge-preference") return `step "${s.id}" is picked by judge-preference`;
    if (s.judge !== undefined && !(Array.isArray(s.judge.methods) && s.judge.methods.length === 0)) return `step "${s.id}" declares its own judging`;
  }
  return null;
}

/** The judge's declared cap and effort, when it declares either. */
function judgeSettingsOf(spec: EvalSpec): Pick<Suite, "judgeSettings"> {
  const declared = spec.evaluators.judge?.generation_settings;
  if (!declared || (declared.max_tokens === undefined && declared.reasoning_effort === undefined)) return {};
  return {
    judgeSettings: {
      ...(declared.max_tokens !== undefined ? { maxTokens: declared.max_tokens } : {}),
      ...(declared.reasoning_effort !== undefined ? { reasoningEffort: declared.reasoning_effort } : {}),
    },
  };
}

const DEFAULT_CHECK_TIMEOUT_S = 120;
/** findings-match: lines a finding may sit from a defect and still match it. */
const DEFAULT_LINE_TOLERANCE = 3;
const ALL_JUDGE_METHODS: JudgeMethod[] = ["pairwise-swap", "absolute-1-5"];

/**
 * The step's pairing (its own `judge.pairing`, else `evaluators.judge.pairing`),
 * checked against the step's candidates. All-pairs compiles to nothing, so a
 * spec that says it explicitly runs and freezes exactly like one that does not;
 * so does any scheme on a step of two candidates, whose one pair every scheme
 * compares.
 *
 * A reference must be one of the step's candidates; left out, it is
 * `workflow.control_candidate`. Swiss rounds default to ⌈log₂ n⌉ and may not
 * exceed n − 1; an inherited count is capped there for a smaller step, one the
 * step declares itself is refused.
 *
 * The pairing is kept on a step that does not run pairwise-swap, for
 * `agenteval judge` to use on its runs; the manifest records it only where
 * pairwise-swap ran. An inherited pairing that does not fit such a step (a
 * reference it lacks) is dropped there rather than refused: nothing on the
 * step would compare a pair.
 */
function pairingOf(spec: EvalSpec, specPath: string, step: EvalStep): Pick<Suite, "judgePairing"> {
  const own = step.judge?.pairing;
  const decl = own ?? spec.evaluators.judge?.pairing;
  if (decl === undefined || !spec.evaluators.judge) return {};
  // Only a reference this step lacks is forgiven, and only on an inherited
  // pairing where no pair is compared: every other mistake in the
  // declaration is refused, or `agenteval judge` would quietly judge every pair.
  const lenient = own === undefined && !judgeMethodsOf(spec, step.judge).includes("pairwise-swap");
  const pairing = compilePairing(spec, specPath, step, decl, own !== undefined, lenient);
  return pairing ? { judgePairing: pairing } : {};
}

function compilePairing(spec: EvalSpec, specPath: string, step: EvalStep, decl: PairingDecl, own: boolean, lenient: boolean): Pairing | null {
  const where = own ? `step "${step.id}" judge.pairing` : "evaluators.judge.pairing";
  const d = typeof decl === "string" ? { scheme: decl } : decl;
  const n = step.candidate_ids.length;
  const stray = (key: "reference" | "rounds", scheme: PairingScheme): void => {
    if (d.scheme !== scheme && d[key] !== undefined) throw specError(specPath, `${where}: ${key} belongs to scheme ${scheme}, not ${d.scheme}`);
  };
  stray("reference", "reference");
  stray("rounds", "swiss");
  let pairing: Pairing;
  switch (d.scheme) {
    case "all-pairs":
      return null;
    case "knockout":
      pairing = { scheme: "knockout" };
      break;
    case "reference": {
      const reference = d.reference ?? spec.workflow.control_candidate;
      if (!reference) throw specError(specPath, `${where}: scheme reference needs a reference candidate, or a workflow.control_candidate to default to`);
      if (!step.candidate_ids.includes(reference)) {
        // A real candidate this step happens not to have; a name no candidate has is a typo, refused.
        if (lenient && spec.candidates.some((c) => c.id === reference)) return null;
        throw specError(specPath, `${where}: reference "${reference}"${d.reference ? "" : " (the control candidate)"} is not in step "${step.id}" candidate_ids`);
      }
      pairing = { scheme: "reference", reference };
      break;
    }
    case "swiss": {
      let rounds = d.rounds ?? defaultSwissRounds(n);
      if (n > 2 && rounds > n - 1) {
        if (own) throw specError(specPath, `${where}: ${rounds} Swiss rounds for ${n} candidates; at most ${n - 1} (use all-pairs to compare every pair)`);
        rounds = n - 1;
      }
      pairing = { scheme: "swiss", rounds };
      break;
    }
  }
  return n <= 2 ? null : pairing;
}

/**
 * Declared methods, or both when the spec is silent.
 *
 * An **absent** `methods` key means the spec has no opinion, and both methods
 * run — that is what every spec written before the key existed means. An
 * **empty list** is an opinion: run neither. Collapsing the two (as this did)
 * billed a full judging pass on a step that had asked for none, and left no
 * way to declare a check-only step.
 */
/** How often each pair is judged; once, the default, is left out so an older suite reads the same. */
function votesOf(spec: EvalSpec, step: EvalStep): Pick<Suite, "judgeVotes"> {
  const votes = step.judge?.votes ?? spec.evaluators.judge?.votes ?? 1;
  return votes > 1 ? { judgeVotes: votes } : {};
}

function judgeMethodsOf(spec: EvalSpec, own?: StepJudge): JudgeMethod[] {
  // No judge declared: there is nobody to run either method.
  if (!spec.evaluators.judge) return [];
  const declared = own?.methods ?? spec.evaluators.judge.methods;
  if (!declared) return [...ALL_JUDGE_METHODS];
  return ALL_JUDGE_METHODS.filter((m) => declared.includes(m));
}

/**
 * The step's required check, resolved against the evaluator definitions.
 *
 * One per step: the trial record carries a single check result, so a second
 * one would be silently dropped. Rejecting it is better than gating on
 * whichever happened to be found first.
 */
function compileCheck(
  spec: EvalSpec,
  specPath: string,
  stepId: string,
  requiredChecks: readonly string[],
): CheckConfig | undefined {
  if (requiredChecks.length === 0) return undefined;
  if (requiredChecks.length > 1) {
    throw specError(
      specPath,
      `step "${stepId}" declares ${requiredChecks.length} required checks (${requiredChecks.join(", ")}); one per step is supported`,
    );
  }
  const id = requiredChecks[0];
  const def = spec.evaluators.required_checks?.[id];
  if (!def) throw specError(specPath, `step "${stepId}" required check "${id}" has no evaluator definition`);
  if (def.trace !== undefined && !hasTraceRules(def.trace)) {
    throw specError(specPath, `required check "${id}" declares trace: {} with no rule in it`);
  }
  for (const r of def.trace?.tool_used ?? []) {
    if (r.min === undefined && r.max === undefined) {
      throw specError(specPath, `required check "${id}": trace rule for ${r.name} needs min, max or both`);
    }
    if (r.min !== undefined && r.max !== undefined && r.min > r.max) {
      throw specError(specPath, `required check "${id}": trace rule for ${r.name} has min ${r.min} above max ${r.max}`);
    }
  }
  for (const r of def.trace?.tool_order ?? []) {
    if (r.first === r.then) throw specError(specPath, `required check "${id}": trace rule orders ${r.first} before itself`);
  }
  const trace = def.trace ? { trace: def.trace } : {};
  const matcherOptions = (["line_tolerance", "require_category", "llm_fallback"] as const).filter((k) => def[k] !== undefined);
  if (def.kind !== "findings-match" && matcherOptions.length > 0) {
    throw specError(specPath, `required check "${id}" is kind: ${def.kind}; ${matcherOptions.join(", ")} belong${matcherOptions.length === 1 ? "s" : ""} to kind: findings-match`);
  }
  if (def.kind === "findings-match") return findingsMatchCheck(id, def, specPath, trace);
  if (def.kind === "tsc") {
    return { id, kind: "tsc", scaffoldDir: def.scaffold_dir ?? "scaffold", ...trace };
  }
  if (!def.argv || def.argv.length === 0) {
    throw specError(specPath, `required check "${id}" is kind: command and must declare argv`);
  }
  return {
    id,
    kind: "command",
    argv: [...def.argv],
    versionFiles: [...(def.version_files ?? [])],
    timeoutMs: (def.timeout_seconds ?? DEFAULT_CHECK_TIMEOUT_S) * 1000,
    ...(def.home === "isolated" ? { home: "isolated" as const } : {}),
    ...trace,
  };
}

type CheckDecl = NonNullable<EvalSpec["evaluators"]["required_checks"]>[string];

/** kind: findings-match, compiled: the matcher is built in, so it takes options and no program. */
function findingsMatchCheck(id: string, def: CheckDecl, specPath: string, trace: { trace?: TraceRules }): CheckConfig {
  const foreign = (["argv", "version_files", "scaffold_dir", "timeout_seconds", "home"] as const).filter((k) => def[k] !== undefined);
  if (foreign.length > 0) {
    throw specError(specPath, `required check "${id}" is kind: findings-match, which is built in: drop ${foreign.join(", ")}`);
  }
  const llm = def.llm_fallback;
  if (llm) {
    const problem = endpointProblem(llm);
    if (problem) throw specError(specPath, `required check "${id}" llm_fallback: ${problem}`);
  }
  return {
    id,
    kind: "findings-match",
    lineTolerance: def.line_tolerance ?? DEFAULT_LINE_TOLERANCE,
    requireCategory: def.require_category ?? false,
    ...(llm ? { llmFallback: { model: llm.model, endpoint: endpointOf(llm), ...(llm.judge === "all" ? { judge: "all" as const } : {}) } } : {}),
    ...trace,
  };
}

/** workflow.e2e, compiled: the same on every step (the chain reads it off its first and last). */
function e2eOf(spec: EvalSpec, specPath: string, stepId: string): Pick<Suite, "e2eInputs" | "e2eFinalCheck" | "e2eJudge" | "e2eLimits"> {
  const e2e = spec.workflow.e2e;
  if (!e2e) return {};
  const finalCheck = e2e.final_checks ? compileCheck(spec, specPath, "workflow.e2e", e2e.final_checks) : undefined;
  const limits = e2e.steps?.[stepId];
  return {
    ...(limits
      ? {
          e2eLimits: {
            ...(limits.max_cost_per_trial_usd !== undefined ? { maxCostPerTrialUsd: limits.max_cost_per_trial_usd } : {}),
            ...(limits.maximum_completion_time_seconds !== undefined ? { timeoutMs: limits.maximum_completion_time_seconds * 1000 } : {}),
          },
        }
      : {}),
    ...(e2e.inputs ? { e2eInputs: [...e2e.inputs] } : {}),
    ...(finalCheck ? { e2eFinalCheck: finalCheck } : {}),
    ...(e2e.judge
      ? {
          e2eJudge: {
            rubricFile: e2e.judge.rubric_file,
            ...(e2e.judge.show?.length ? { show: [...e2e.judge.show] } : {}),
            dimensions: [...(e2e.judge.dimensions ?? [])],
          },
        }
      : {}),
  };
}

/** A command candidate's version_files, hashed into its config (and so its trial identity). */
function withVersionSha(c: CandidateDef, taskRoot: string): CandidateDef {
  const files = c.cli?.version_files;
  if (!c.cli || !files || files.length === 0) return c;
  const parts = [...files].sort().map((rel) => {
    let content = "<missing>";
    try {
      content = readFileSync(path.resolve(taskRoot, rel), "utf-8");
    } catch {
      // A missing file hashes as missing; check-task names it.
    }
    return `${rel}:${sha256(content)}`;
  });
  return { ...c, cli: { ...c.cli, version_sha: sha256(parts.join("\n")) } };
}

function compileOneStep(spec: EvalSpec, specPath: string, specSha: string, taskRoot: string, step: EvalStep): Suite {
  const harness = spec["x-harness"]!;
  const { producer, promptFile, rubricFile } = stepOverrides(step, spec);
  const wanted = new Set(step.candidate_ids);
  const candidateDefs: Record<string, CandidateDef> = {};
  for (const c of spec.candidates) {
    if (wanted.has(c.id)) candidateDefs[c.id] = { ...withVersionSha(c, taskRoot), adapter: adapterIdOf(c, producer) };
  }
  const requiredChecks = step.required_checks ?? [];
  const check = compileCheck(spec, specPath, step.id, requiredChecks);

  return {
    suiteId: spec.run_name,
    step: step.id,
    producer,
    promptFile,
    rubricFile,
    candidates: [...step.candidate_ids],
    judge: spec.evaluators.judge?.model ?? NO_JUDGE,
    ...(spec.evaluators.judge ? { judgeEndpoint: endpointOf(spec.evaluators.judge) } : {}),
    ...judgeSettingsOf(spec),
    judgeMethods: judgeMethodsOf(spec, step.judge),
    ...pairingOf(spec, specPath, step),
    ...votesOf(spec, step),
    ...((step.judge?.show ?? spec.evaluators.judge?.show)?.length ? { judgeShow: step.judge?.show ?? spec.evaluators.judge?.show } : {}),
    inputs: [...inputsOf(step)],
    trials: spec.execution.trials_per_case,
    temperature: harness.default_temperature ?? DEFAULT_TEMPERATURE,
    timeoutMs: step.maximum_completion_time_seconds
      ? step.maximum_completion_time_seconds * 1000
      : DEFAULT_TIMEOUT_MS,
    check,
    dimensions: step.judge?.dimensions ?? step.judged_dimensions ?? [],
    human: spec.evaluators.human
      ? {
          rubricFile: spec.evaluators.human.rubric_file,
          method: spec.evaluators.human.method ?? "pairwise",
          show: spec.evaluators.human.show ?? [],
          dimensions: spec.evaluators.human.dimensions ?? step.judged_dimensions ?? [],
          ...(spec.evaluators.human.instructions ? { instructions: spec.evaluators.human.instructions.trim() } : {}),
        }
      : undefined,

    candidateDefs,
    protocolVersion: spec.protocol_version,
    runName: spec.run_name,
    budgetUsd: spec.budget_usd,
    stepId: step.id,
    stepVersion: step.version,
    testSetId: step.test_set.id,
    requiredChecks,
    // A required check has no use but deciding success: undeclared criteria mean all of them.
    successCriteria: step.success_criteria ?? (requiredChecks.length > 0 ? { mandatory_checks: "all" as const } : undefined),
    operatingMode: step.operating_mode,
    ...(step.decision === "scorecard" ? { decision: "scorecard" as const } : {}),
    eligibility: step.eligibility,
    mmd: spec.execution.minimum_meaningful_difference ?? null,
    ...(spec.execution.early_stop ? { earlyStop: true } : {}),
    ...(spec.execution.outage_wait_seconds !== undefined ? { outageWaitSeconds: spec.execution.outage_wait_seconds } : {}),
    ...(spec.execution.max_consecutive_provider_errors !== undefined ? { maxConsecutiveProviderErrors: spec.execution.max_consecutive_provider_errors } : {}),
    ...(spec.execution.max_consecutive_timeouts !== undefined ? { maxConsecutiveTimeouts: spec.execution.max_consecutive_timeouts } : {}),
    ...(spec.execution.max_consecutive_evaluator_errors !== undefined ? { maxConsecutiveEvaluatorErrors: spec.execution.max_consecutive_evaluator_errors } : {}),
    controlCandidate: spec.workflow.control_candidate,
    benchmarkMode: spec.execution.benchmark_mode ?? "capability-neutral",
    cacheMode: spec.execution.cache_mode ?? "cold",
    concurrency: step.concurrency ?? spec.execution.concurrency,
    specSha,
    specPath,
    taskRoot,
    inputFrom: step.input_from,
    ...(step.handoff ? { handoff: step.handoff } : {}),
    ...(step.max_cost_per_trial_usd !== undefined ? { maxCostPerTrialUsd: step.max_cost_per_trial_usd } : {}),
    ...(step.exit_code ? { exitCode: step.exit_code } : {}),
    ...e2eOf(spec, specPath, step.id),
    ...(step.test_set.fixture_dir ? { fixtureDir: step.test_set.fixture_dir } : {}),
    ...(spec.description ? { description: spec.description } : {}),
    ...(step.description ? { stepDescription: step.description } : {}),
    ...(requiredChecks[0] && spec.evaluators.required_checks?.[requiredChecks[0]]?.description
      ? { checkDescription: spec.evaluators.required_checks[requiredChecks[0]].description }
      : {}),
    ...(requiredChecks[0] && spec.evaluators.required_checks?.[requiredChecks[0]]?.report
      ? { checkReport: spec.evaluators.required_checks[requiredChecks[0]].report }
      : {}),
    ...(spec.caveats ? { caveats: [...spec.caveats] } : {}),
    ...(step.test_set.labels_file ? { labelsFile: step.test_set.labels_file } : {}),
  };
}

/**
 * Compile every workflow step into its own Suite. Independent eval has no
 * handoff; `input_from` is for the e2e control pass.
 *
 * `taskRoot` is the directory the spec lives in — every asset it names
 * resolves there, and its runs are written there. It is passed in rather than
 * derived, so a caller compiling a spec it holds in memory (a test, a future
 * editor) states where that spec would live instead of guessing.
 */
export function compileWorkflow(spec: EvalSpec, specPath: string, specSha: string, taskRoot: string): Suite[] {
  checkSemantics(spec, specPath);
  return spec.workflow.steps.map((step) => compileOneStep(spec, specPath, specSha, taskRoot, step));
}

/** First step only — existing single-step callers. Use `compileWorkflow` for all steps. */
export function compileSpec(spec: EvalSpec, specPath: string, specSha: string, taskRoot: string): Suite {
  return compileWorkflow(spec, specPath, specSha, taskRoot)[0];
}

/**
 * Record a spec path the way a reader can act on it: relative to the
 * workspace it belongs to, so a manifest says `tasks/code-reactive/spec.yaml`
 * rather than a path that only existed on the machine that ran it.
 */
function specPathFor(ws: Workspace, abs: string): string {
  const rel = path.relative(ws.root, abs);
  return rel.startsWith("..") ? abs : rel;
}

/** What a step's items file contributed, merged onto its Suite. */
type ItemsExtras = Pick<Suite, "labels" | "itemsFile">;

/**
 * Fill each `items_file` step's inputs from the file, write its items out as
 * inputs/ and references/ (src/core/items.ts), and keep its tags and split
 * for the Suite. A new spec object: the parsed one is not touched.
 */
async function resolveItems(spec: EvalSpec, specPath: string, taskRoot: string): Promise<{ spec: EvalSpec; extras: Map<string, ItemsExtras> }> {
  const extras = new Map<string, ItemsExtras>();
  const withItems = spec.workflow.steps.filter((s) => s.test_set.items_file);
  if (withItems.length === 0) return { spec, extras };
  if (spec.workflow.steps.length > 1) {
    throw specError(specPath, `test_set.items_file supports single-step tasks for now; this spec has ${spec.workflow.steps.length} steps`);
  }
  // While this process's own run hides references/, the files are already out.
  const hiddenByUs = referencesCopyFor(taskRoot) !== null;
  const steps: EvalStep[] = [];
  for (const step of spec.workflow.steps) {
    const file = step.test_set.items_file;
    if (!file) {
      steps.push(step);
      continue;
    }
    if (step.test_set.labels_file) {
      throw specError(specPath, `step "${step.id}" declares both items_file and labels_file: the items file carries tags and split`);
    }
    let items;
    try {
      items = readItems(taskRoot, file);
    } catch (err) {
      throw specError(specPath, err instanceof Error ? err.message : String(err));
    }
    const ids = items.map((i) => i.id);
    const missing = (step.test_set.inputs ?? []).filter((id) => !ids.includes(id));
    if (missing.length > 0) throw specError(specPath, `step "${step.id}" inputs ${missing.join(", ")} are not in ${file}`);
    try {
      if (!hiddenByUs) await materializeItems(taskRoot, file, items);
    } catch (err) {
      throw specError(specPath, err instanceof Error ? err.message : String(err));
    }
    extras.set(step.id, { labels: labelsOfItems(items), itemsFile: file });
    steps.push({ ...step, test_set: { ...step.test_set, inputs: step.test_set.inputs ?? ids } });
  }
  return { spec: { ...spec, workflow: { ...spec.workflow, steps } }, extras };
}

/**
 * Make a task's answer key readable again after a run that was killed
 * outright: references/ and any items file the spec names. Done before a
 * spec is loaded by the commands that own the task (run, check-task), never
 * by a reader such as the dashboard's catalog, which would undo a live run's
 * hiding. True when something was put back.
 */
export async function restoreAnswerKeyOf(specPath: string): Promise<boolean> {
  const abs = path.resolve(specPath);
  const text = await fs.readFile(abs, "utf-8").catch(() => null);
  let files: string[] = [];
  if (text !== null) {
    try {
      files = itemsFilesOf(parseSpec(text, specPath));
    } catch {
      // A broken spec is reported by the load that follows.
    }
  }
  return restoreAnswerKey(path.dirname(abs), files);
}

/** Every items file a spec names, task-relative. */
export function itemsFilesOf(spec: EvalSpec): string[] {
  return [...new Set(spec.workflow.steps.flatMap((s) => (s.test_set.items_file ? [s.test_set.items_file] : [])))];
}

export async function loadWorkflow(specPath: string): Promise<Suite[]> {
  if (/\.json$/i.test(specPath)) {
    throw new SpecError(
      `${specPath}: legacy suites/*.json is no longer supported; write tasks/<name>/spec.yaml instead (agenteval init <name> creates one)`,
    );
  }
  const abs = path.resolve(specPath);
  const ws = await workspaceForSpec(abs);
  const text = await fs.readFile(abs, "utf-8");
  const taskRoot = path.dirname(abs);
  const { spec, extras } = await resolveItems(parseSpec(text, specPath), specPath, taskRoot);
  return compileWorkflow(spec, specPathFor(ws, abs), sha256(text), taskRoot).map((suite) => ({ ...suite, ...extras.get(suite.step) }));
}

export async function loadSpec(specPath: string): Promise<Suite> {
  return (await loadWorkflow(specPath))[0];
}
