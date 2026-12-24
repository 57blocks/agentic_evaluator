/**
 * Immutable run manifest (protocol §7 step 3): exactly what was tested.
 * Written before the first generation so an interrupted run still says what
 * it was attempting.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { INSTALL_ROOT } from "../paths.js";
import type { Suite } from "../types.js";
import { DEFAULT_MAX_PAUSE_MS } from "../transport-gate.js";
import { DEFAULT_MAX_CONSECUTIVE_EVALUATOR_ERRORS, DEFAULT_MAX_CONSECUTIVE_PROVIDER_ERRORS, DEFAULT_MAX_CONSECUTIVE_TIMEOUTS } from "./halt.js";
import type { CandidateDef, EligibilityThresholds } from "./types.js";
import { stepEligibility } from "./select.js";
import { readLabels, type InputLabels } from "./about.js";
import type { CheckReport } from "./headline.js";
import { settingsForManifest } from "../evaluator-settings.js";
import type { Pairing } from "./pairing.js";

const execFileAsync = promisify(execFile);

/**
 * The prompt templates a run sent, frozen at its start: the step's file and
 * the text of every template — the step's and each candidate's own — keyed
 * by file. What a report shows as "the prompt" is then what the model saw,
 * not the file as it is now.
 */
export interface RunPrompts {
  step_file: string | null;
  files: Record<string, string>;
}

export interface RunManifest {
  protocol_version: string;
  run_id: string;
  run_name: string;
  /** `description`: what the step's candidates do; absent on runs made before it existed. */
  step: { id: string; version: string | null; description?: string | null };
  spec: { path: string | null; sha256: string | null };
  /** The spec's description; absent on runs made before it existed (see canon/about.ts). */
  description?: string | null;
  /** The spec's caveats; absent on runs made before they existed (see canon/about.ts). */
  caveats?: string[];
  test_set: {
    id: string | null;
    inputs: Record<string, string>;
    /** Tags and split per input, from test_set.labels_file, frozen at the start of the run. */
    labels?: InputLabels | null;
  };
  candidates: Record<string, CandidateDef>;
  control_candidate: string | null;
  judge: {
    model: string;
    provider_route: string | null;
    methods: string[];
    /** Which pairs pairwise-swap compared (canon/pairing.ts); absent means every pair, and in older manifests. */
    pairing?: Pairing;
    /** Verdicts asked for on each pair (canon/votes.ts); absent means one, and in older manifests. */
    votes?: number;
    /**
     * The `judge.show` this run's `raw/` texts were cut by; absent when none
     * was declared, and in older manifests. `agenteval judge` leaves it be.
     */
    show?: string[];
    /** Declared cap and reasoning effort; absent when the spec left the defaults, and in older manifests. */
    generation_settings?: { max_tokens?: number; reasoning_effort?: string };
  };
  evaluators: {
    required_checks: string[];
    check_version: string | null;
    rubric_sha256: string;
    /** What a pass of the required check means (its spec `description`). */
    check_description?: string | null;
    /** The required check's spec `report`; null when it declares none (a built-in kind may still have its own). */
    check_report?: CheckReport | null;
    producer_template_sha256: string;
    judge_template_sha256: string;
    score_template_sha256: string;
  };
  /** Absent on runs made before it existed; null when the step sends no template (codegen, agent-cli). */
  prompts?: RunPrompts | null;
  success_criteria: { mandatory_checks: "all" } | null;
  operating_mode: string | null;
  /** Present only on a scorecard step: results per candidate, no gates, no pick. Absent means pick. */
  decision?: "scorecard";
  /** Resolved gates actually used; frozen so a later default change cannot rewrite this run. */
  eligibility: EligibilityThresholds;
  minimum_meaningful_difference: number | null;
  execution: {
    trials_per_case: number;
    concurrency: number;
    timeout_ms: number;
    benchmark_mode: string;
    cache_mode: string;
    /** Absent in manifests written before early stop existed: it was off. */
    early_stop?: boolean;
    /** Absent in manifests written before the outage gate and the halt existed. */
    outage_wait_seconds?: number;
    max_consecutive_provider_errors?: number | null;
    /** Absent in manifests written before timeouts could halt a run. */
    max_consecutive_timeouts?: number | null;
    /** Absent in manifests written before check errors could halt a run. */
    max_consecutive_evaluator_errors?: number | null;
  };
  harness: { name: string; version: string; git_sha: string | null; node: string };
  started_at: string;
  finished_at: string | null;
}

export interface ManifestInputs {
  runId: string;
  startedAt: string;
  concurrency: number;
  inputShas: Record<string, string>;
  rubricSha: string;
  producerTemplateSha: string;
  judgeTemplateSha: string;
  scoreTemplateSha: string;
  checkVersion: string | null;
  prompts?: RunPrompts | null;
}

async function harnessVersion(): Promise<{ name: string; version: string; git_sha: string | null }> {
  let name = "agentic-evaluator";
  let version = "0.0.0";
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(INSTALL_ROOT, "package.json"), "utf-8")) as {
      name?: string;
      version?: string;
    };
    name = pkg.name ?? name;
    version = pkg.version ?? version;
  } catch {
    // keep defaults
  }
  let git_sha: string | null = null;
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--short", "HEAD"], { cwd: INSTALL_ROOT });
    git_sha = stdout.trim() || null;
  } catch {
    git_sha = null;
  }
  return { name, version, git_sha };
}

export async function buildManifest(suite: Suite, m: ManifestInputs): Promise<RunManifest> {
  const harness = await harnessVersion();
  return {
    protocol_version: suite.protocolVersion ?? "0.3",
    run_id: m.runId,
    run_name: suite.runName ?? suite.suiteId,
    step: { id: suite.stepId ?? suite.step, version: suite.stepVersion ?? null, description: suite.stepDescription ?? null },
    spec: { path: suite.specPath ?? null, sha256: suite.specSha ?? null },
    description: suite.description ?? null,
    caveats: suite.caveats ?? [],
    test_set: {
      id: suite.testSetId ?? null,
      inputs: m.inputShas,
      // An items file's labels were read at load: the file is hidden by now.
      labels: suite.labels ?? (suite.labelsFile && suite.taskRoot ? await readLabels(suite.taskRoot, suite.labelsFile) : null),
    },
    candidates: suite.candidateDefs ?? {},
    control_candidate: suite.controlCandidate ?? null,
    judge: {
      model: suite.judge,
      provider_route: suite.judgeEndpoint?.route ?? "openrouter",
      methods: suite.judgeMethods ?? ["pairwise-swap", "absolute-1-5"],
      // Only where pairs were compared: a step without pairwise-swap keeps its pairing for `agenteval judge`.
      ...(suite.judgePairing && (suite.judgeMethods ?? ["pairwise-swap"]).includes("pairwise-swap") ? { pairing: suite.judgePairing } : {}),
      ...(suite.judgeVotes && (suite.judgeMethods ?? ["pairwise-swap"]).includes("pairwise-swap") ? { votes: suite.judgeVotes } : {}),
      ...(suite.judgeShow ? { show: [...suite.judgeShow] } : {}),
      ...(suite.judgeSettings ? { generation_settings: settingsForManifest(suite.judgeSettings) } : {}),
    },
    evaluators: {
      required_checks: suite.requiredChecks ?? [],
      check_version: m.checkVersion,
      rubric_sha256: m.rubricSha,
      check_description: suite.checkDescription ?? null,
      check_report: suite.checkReport ?? null,
      producer_template_sha256: m.producerTemplateSha,
      judge_template_sha256: m.judgeTemplateSha,
      score_template_sha256: m.scoreTemplateSha,
    },
    prompts: m.prompts ?? null,
    success_criteria: suite.successCriteria ?? null,
    operating_mode: suite.operatingMode ?? null,
    ...(suite.decision ? { decision: suite.decision } : {}),
    eligibility: stepEligibility(suite),
    minimum_meaningful_difference: suite.mmd ?? null,
    execution: {
      trials_per_case: suite.trials ?? 2,
      concurrency: m.concurrency,
      timeout_ms: suite.timeoutMs ?? 120_000,
      benchmark_mode: suite.benchmarkMode ?? "capability-neutral",
      cache_mode: suite.cacheMode ?? "cold",
      early_stop: suite.earlyStop === true,
      outage_wait_seconds: suite.outageWaitSeconds ?? DEFAULT_MAX_PAUSE_MS / 1000,
      max_consecutive_provider_errors: suite.maxConsecutiveProviderErrors === undefined ? DEFAULT_MAX_CONSECUTIVE_PROVIDER_ERRORS : suite.maxConsecutiveProviderErrors,
      max_consecutive_timeouts: suite.maxConsecutiveTimeouts === undefined ? DEFAULT_MAX_CONSECUTIVE_TIMEOUTS : suite.maxConsecutiveTimeouts,
      max_consecutive_evaluator_errors: suite.maxConsecutiveEvaluatorErrors === undefined ? DEFAULT_MAX_CONSECUTIVE_EVALUATOR_ERRORS : suite.maxConsecutiveEvaluatorErrors,
    },
    harness: { ...harness, node: process.version },
    started_at: m.startedAt,
    finished_at: null,
  };
}
