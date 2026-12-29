/**
 * Standalone model-eval harness — types.
 *
 * Fully self-contained: imports nothing from `src/`. The pipeline is treated
 * as a black box — we only read frozen upstream inputs (text) and score model
 * outputs.
 */

import type { AgentActivity } from "./canon/agent-trace.js";
import type { TraceRules } from "./canon/trace-rules.js";
import type { InputLabels } from "./canon/about.js";
import type { CheckReport } from "./canon/headline.js";
import type { CheckPart } from "./canon/parts.js";
import type {
  CandidateDef,
  CompletionState,
  CostSource,
  EligibilityDecl,
  EvaluationState,
  Isolation,
  SuccessCriteria,
} from "./canon/types.js";
import type { ModelEndpoint } from "./providers/types.js";
import type { EvaluatorSettings } from "./evaluator-settings.js";
import type { Pairing } from "./canon/pairing.js";

/** Project tier passed to the real doc agents (PM / TRD). */
export type EvalTier = "S" | "M" | "L";

/**
 * How a suite turns an input into a candidate output.
 * - "prompt"  — hand-copied template + thin `llm.ts` client (original MVP mode).
 * - "agent"   — the pipeline's REAL agent (PMAgent / TRDAgent), model swapped
 *               per candidate. Requires `USE_OPENROUTER=1` before importing.
 * - "codegen" — standalone code generation via `llm.ts`, then an objective
 *               `tsc --noEmit` gate on the parsed files (see `check`).
 */
export type ProducerKind = "prompt" | "agent" | "codegen";

/** The two judging methods a step can declare. */
export type JudgeMethod = "pairwise-swap" | "absolute-1-5";

/**
 * The step's required check. Three kinds:
 *
 *   tsc            — compile the produced files against a scaffold tsconfig.
 *   command        — run a user-declared program in the trial's work dir. This
 *                    is how a step that is not codegen gets a deterministic
 *                    gate at all: without one, every trial outcome stays
 *                    `undetermined`.
 *   findings-match — pair a code review's findings.json with the item's known
 *                    defects (src/code-review/), built in.
 *
 * One per step today. A step declaring two required checks is rejected by the
 * loader rather than silently gated on one of them.
 */
export type CheckConfig =
  | {
      /** Evaluator id, as declared in the spec (e.g. "tsc-noemit"). */
      id: string;
      kind: "tsc";
      /** Task-relative dir holding a `tsconfig.json` copied into each work dir. */
      scaffoldDir: string;
      /** Rules over the trace a command candidate leaves, judged after the compile (src/canon/trace-rules.ts). */
      trace?: TraceRules;
    }
  | {
      id: string;
      kind: "command";
      /** Program and arguments, run with cwd = the trial work dir. */
      argv: string[];
      /** Task-relative files hashed into the evaluator version. */
      versionFiles: string[];
      timeoutMs: number;
      /** `isolated`: the check runs with an empty HOME (src/isolated-home.ts). */
      home?: "isolated";
      trace?: TraceRules;
    }
  | {
      id: string;
      kind: "findings-match";
      /** Lines a finding may sit from a defect's range and still match it (default 3). */
      lineTolerance: number;
      /** A deterministic match also needs the finding's category to equal the defect's. */
      requireCategory: boolean;
      /** The model that decides ambiguous locations and unflagged claims; none: they stay undecided. */
      llmFallback?: {
        model: string;
        endpoint: ModelEndpoint;
        /** "all": it judges every finding against every defect, and location is only a hint. Absent: ambiguous locations only. */
        judge?: "ambiguous" | "all";
      };
      trace?: TraceRules;
    };

/** One eval suite = one pipeline step, several candidates, a few fixed inputs. */
/** `evaluators.human`, resolved for one step (docs/design/human-review.md). */
export interface HumanReviewConfig {
  /** Task-relative rubric the reviewer reads; its hash versions every verdict. */
  rubricFile: string;
  method: "pairwise";
  /** Globs, relative to a trial's work dir, of the files to review; empty → output.txt. */
  show: string[];
  /** Dimensions to give a verdict on; defaults to the step's judged_dimensions. */
  dimensions: string[];
  /** What this review asks, in the task author's words. Not part of the rubric, so rewording it keeps earlier verdicts comparable. */
  instructions?: string;
}

/** `Suite.judge` of a spec that declares no judge: its steps are decided by their checks. */
export const NO_JUDGE = "none";

export interface Suite {
  suiteId: string;
  /** Step name, free text (e.g. "prd"). Purely a label. */
  step: string;
  /**
   * How outputs are produced. Defaults to "prompt" for backward compatibility
   * with the original single-file suite (which had no `producer` field).
   */
  producer?: ProducerKind;
  /**
   * Project tier for "agent" producers (PM / TRD). Ignored by other producers.
   */
  tier?: EvalTier;
  /**
   * Path (repo-relative) to the prompt template; `{{input}}` is substituted.
   * Required only for the "prompt" producer — "agent" builds its own prompt and
   * "codegen" uses the input as the task spec, so both leave this unset.
   */
  promptFile?: string;
  /** Path to the judge rubric markdown. */
  rubricFile: string;
  /** OpenRouter model IDs under test. */
  candidates: string[];
  /** Judge model ID — MUST differ in family from the candidates. `NO_JUDGE` when the spec declares none. */
  judge: string;
  /** Where the judge is called; OpenRouter when absent. */
  judgeEndpoint?: ModelEndpoint;
  /** `evaluators.judge.generation_settings`: the judge's token cap and reasoning effort. */
  judgeSettings?: EvaluatorSettings;
  /**
   * Judging methods this step actually runs. Declared in the spec as
   * `evaluators.judge.methods`; both when omitted. Turning off
   * `absolute-1-5` is the documented escape from a grader that has no
   * per-dimension thresholds and returns a wall of 5s.
   */
  judgeMethods?: JudgeMethod[];
  /**
   * Which pairs `pairwise-swap` compares (canon/pairing.ts): `judge.pairing`
   * on the step or `evaluators.judge`. Absent means every pair, as before the
   * key existed; set only for the other schemes, so an all-pairs suite is
   * unchanged. Kept on a step that does not run pairwise-swap too, for
   * `agenteval judge`; read `judgeMethods` before acting on it.
   */
  judgePairing?: Pairing;
  /** `judge.votes`: how many times each pair is judged, the majority deciding (canon/votes.ts). Absent is once. */
  judgeVotes?: number;
  /**
   * `evaluators.judge.show`: for command candidates, the files the judge reads
   * (globs relative to the work dir). Every file when omitted.
   */
  judgeShow?: string[];
  /** Input case slugs; each maps to `eval/inputs/<slug>.txt`. */
  inputs: string[];
  /** Repeats per (candidate, input) to average cost/latency. Default 2. */
  trials?: number;
  /** Sampling temperature for candidates. Default 0.3. */
  temperature?: number;
  /** Per-call timeout in ms. Default 120000. Raise for slow reasoning models. */
  timeoutMs?: number;
  /** Objective `tsc` gate config. Present only on the "codegen" producer. */
  check?: CheckConfig;
  /**
   * Rubric dimension keys the judge scores each pair on (one verdict per key,
   * plus an overall). Keys must match the rubric's numbered items. When absent
   * or empty the judge only produces the overall verdict.
   */
  dimensions?: string[];
  /** Blind human review of the deliverables (evaluators.human); informs, never decides. */
  human?: HumanReviewConfig;

  // ── Canonical (protocol v0.4) fields, populated by the YAML spec loader. ──
  // Optional so a test can build a minimal Suite; `defOf` fills in a
  // model-api definition (id = model) when `candidateDefs` is absent.

  /** Candidate definitions keyed by id. `candidates` holds the ids. */
  candidateDefs?: Record<string, CandidateDef>;
  protocolVersion?: string;
  runName?: string;
  budgetUsd?: number;
  stepId?: string;
  stepVersion?: string;
  testSetId?: string;
  /** Required-check ids for the step (e.g. ["tsc-noemit"]). Empty → no gates. */
  requiredChecks?: string[];
  successCriteria?: SuccessCriteria;
  operatingMode?: string;
  /** Set only for a step that reports a scorecard and picks no candidate (no gates applied). */
  decision?: "scorecard";
  /** Declared eligibility gates; resolved and frozen into the run manifest. */
  eligibility?: EligibilityDecl;
  /** Predeclared minimum meaningful difference; null/undefined → directional only. */
  mmd?: number | null;
  /** Stop a candidate once a declared gate is out of its reach (canon/early-stop.ts). */
  earlyStop?: boolean;
  /** Total time to wait out a network outage (transport-gate.ts); default 600, 0 turns pausing off. */
  outageWaitSeconds?: number;
  /** Consecutive provider errors that halt the run (canon/halt.ts); default 10, null turns the halt off. */
  maxConsecutiveProviderErrors?: number | null;
  /** Consecutive timeouts, across two or more candidates, that halt the run (canon/halt.ts); default 10, null turns it off. */
  maxConsecutiveTimeouts?: number | null;
  /** Consecutive trials whose required check could not grade that halt the run; null turns it off. */
  maxConsecutiveEvaluatorErrors?: number | null;
  controlCandidate?: string;
  benchmarkMode?: "capability-neutral" | "production-realistic";
  cacheMode?: "cold" | "warm" | "both";
  concurrency?: number;
  /** Prior step id for the single-model e2e control handoff. Independent eval ignores this. */
  inputFrom?: string;
  /**
   * What a chained step starts from in the e2e arms: the previous step's
   * output rendered as text (default), or its files laid into the work dir
   * (`workdir`), for agents whose next stage needs the project itself.
   */
  handoff?: "text" | "workdir";
  /**
   * `test_set.fixture_dir`, relative to the task: `<fixtureDir>/<input>/` is
   * laid into an agent-cli candidate's work dir before it starts, so an input
   * can be a project at a moment in time rather than only a text.
   */
  fixtureDir?: string;
  /**
   * `max_cost_per_trial_usd`: the spend cap a command candidate is handed
   * (`{{max_cost_usd}}`, EVAL_MAX_COST_USD) and enforces itself — agenteval
   * cannot stop an agent's spending mid-run, only hand it the limit.
   */
  maxCostPerTrialUsd?: number;
  /** `steps[].exit_code`: over every command candidate's `cli.exit_code` on this step. */
  exitCode?: "fail" | "ignore";
  /**
   * `workflow.e2e.inputs`: the root inputs the end-to-end arms run on, when
   * not every input of the chain's first step (a whole chain can cost a day).
   */
  e2eInputs?: string[];
  /**
   * `workflow.e2e.final_checks`: what grades the chain's end product. It
   * replaces the last step's own check in the arms only — a step evaluated on
   * its own inputs (one task) and a chain's delivery (every task) are graded
   * differently.
   */
  e2eFinalCheck?: CheckConfig;
  /** `workflow.e2e.judge`: compare the two arms' deliveries (informs, never decides). */
  e2eJudge?: E2eJudgeConfig;
  /** `workflow.e2e.steps.<id>`: this step's spend cap and time limit in the arms only. */
  e2eLimits?: { maxCostPerTrialUsd?: number; timeoutMs?: number };
  /** spec `description`: what this evaluation decides and tests. */
  description?: string;
  /** The step's required check's `description`: what a pass means. */
  checkDescription?: string;
  /** The step's own `description`: what its candidates do. */
  stepDescription?: string;
  /** The step's required check's `report`: the measures a scorecard leads with. */
  checkReport?: CheckReport;
  /** spec `caveats`: what to read the numbers with. */
  caveats?: string[];
  /** `test_set.labels_file`, task-relative: tags and split per input. */
  labelsFile?: string;
  /** Tags and split per input, read from `test_set.items_file` when the spec was loaded. */
  labels?: InputLabels;
  /** `test_set.items_file`, task-relative: hidden with references/ while a run is in flight. */
  itemsFile?: string;
  /** sha256 of the spec file as loaded, and its repo-relative path. */
  specSha?: string;
  specPath?: string;
  /**
   * Absolute path to the task directory that owns this spec — the directory
   * the spec file sits in. Inputs, rubric, checks, scaffold and runs resolve
   * against it, so a task can be copied or archived whole.
   */
  taskRoot: string;
}

/** One candidate run against one input, one trial. */
export interface RunRecord {
  candidate: string;
  inputSlug: string;
  trial: number;
  text: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  /** Billed by transport retries that preceded this attempt; kept out of costUsd. */
  retryCostUsd?: number;
  /** How many transport retries it took (protocol §7: not candidate attempts). */
  transportRetries?: number;
  ms: number;
  status: "ok" | "error";
  error?: string;
  /** Objective check result. codegen → `tsc --noEmit` passed; taskbreakdown →
   *  the parsed tasks covered every PRD requirement id. Undefined for producers
   *  with no objective check (prd/trd). */
  checkPassed?: boolean;
  /** Objective check detail (codegen → tsc output; taskbreakdown → coverage
   *  summary), truncated. */
  checkOutput?: string;
  /** Why the check failed, when the check said so. */
  checkReason?: string;
  /** What share of the deliverable a command check accepted, in [0, 1], when it reported one. */
  checkScore?: number;
  /** Named counts a command check reported beside its verdict (canon/measures.ts), when it reported any. */
  checkMeasures?: Record<string, number>;
  /** What the check looked for on this trial, each passed or not (canon/parts.ts), when it reported any. */
  checkParts?: CheckPart[];

  // ── Canonical (protocol v0.4) fields. `candidate` above holds the candidate
  // id. ──
  modelRef?: string;
  /** Provider route + upstream provider, e.g. "openrouter/anthropic". */
  deploymentRef?: string;
  trialHash?: string;
  completionState?: CompletionState;
  /** Why the trial did not complete, in the classifier's words; absent on a completed trial and in older records. */
  completionReason?: string;
  truncated?: boolean;
  costSource?: CostSource;
  /** How the candidate's command ran. agent-cli only; undefined elsewhere. */
  isolation?: Isolation;
  cachedTokens?: number;
  finishReason?: string;
  checkState?: EvaluationState;
  checkVersion?: string;
  /** runId this record's output was reused from (EVAL_REUSE), if any. */
  reusedFrom?: string;
  /** agent-cli with `cli.trace`: what the trace showed the agent doing. */
  agent?: AgentActivity;
  /** agent-cli with `cli.trace`: the trace was left but could not be read. */
  traceError?: string;
}

/** Which side of a pairwise comparison won, in candidate (a/b) space. */
export type Winner = "a" | "b" | "tie";

/**
 * One de-biased verdict for a single axis (a rubric dimension, or the overall).
 * `forward` and `reverse` are the two order-swapped rounds already mapped into
 * a/b space; `resolved` is a win only when both rounds agree, else "tie".
 */
/** The judge on a workflow's end product; the model is evaluators.judge.model. */
export interface E2eJudgeConfig {
  rubricFile: string;
  /** Files of the last step the judge reads; all when absent. */
  show?: string[];
  dimensions: string[];
}

export interface DimensionVerdict {
  forward: Winner;
  reverse: Winner;
  resolved: Winner;
  reason?: string;
}

/**
 * One pairwise judgement (already de-biased via order swap), scored on every
 * rubric dimension plus an overall. `overall` drives ranking; `dimensions` is
 * keyed by the rubric dimension key.
 */
export interface Judgement {
  inputSlug: string;
  a: string;
  b: string;
  /** Per-rubric-dimension verdict, keyed by dimension. Empty when the suite
   *  declared no dimensions. */
  dimensions: Record<string, DimensionVerdict>;
  /** Overall verdict — the ranking driver (same rule as the old `resolved`). */
  overall: DimensionVerdict;
}

/**
 * One output's ABSOLUTE (reference-free) grade, keyed back to its run cell.
 * Complements the pairwise `Judgement`: instead of "who won", it records "how
 * good is THIS output, 1–5", so second place reads as ~4 rather than "0 wins".
 */
export interface ScoreRecord {
  candidate: string;
  inputSlug: string;
  trial: number;
  /** 1–5 per rubric dimension — only the keys the scorer actually returned. */
  dimensions: Record<string, number>;
  /** 1–5 overall. */
  overall: number;
  /** Why the grader gave those scores; absent on runs recorded before v0.4.1. */
  reasons?: { dimensions: Record<string, string>; overall: string | null };
}

/** Aggregated per-candidate result. */
export interface Scorecard {
  candidate: string;
  /** Overall pairwise win rate → 0..100. Null when the candidate has no
   *  comparisons (e.g. produced no output). Drives ranking. */
  winRate: number | null;
  /** Per-dimension win rate → 0..100, keyed by rubric dimension. A dimension
   *  with no comparisons for this candidate is null. */
  dimensionWinRates: Record<string, number | null>;
  avgCostUsd: number;
  avgMs: number;
  /** Successful runs / total runs. */
  okRate: number;
  trials: number;
  /**
   * Fraction (0..1) of OK runs whose objective check passed (codegen → files
   * compiled with `tsc --noEmit`; taskbreakdown → tasks covered every PRD
   * requirement id). Null for producers with no objective check (prd/trd — the
   * report hides the column) and when there were no OK runs to measure.
   */
  objectivePassRate?: number | null;
  /**
   * Mean ABSOLUTE overall score (1–5) across this candidate's OK outputs, or
   * null when none were scored. Unlike winRate (relative), this carries
   * MAGNITUDE — a strong second place lands near the leader instead of at 0.
   */
  absoluteScore?: number | null;
  /** Mean absolute score (1–5) per rubric dimension; null per dimension when
   *  unscored. */
  dimensionScores?: Record<string, number | null>;
}

export interface Report {
  suiteId: string;
  step: string;
  judge: string;
  generatedAt: string; // ISO 8601
  candidates: string[];
  inputs: string[];
  scorecards: Scorecard[];
  judgements: Judgement[];
  /** Absolute per-output grades (1–5). Optional — present only once a suite has
   *  been scored; older reports omit it. */
  scores?: ScoreRecord[];
}
