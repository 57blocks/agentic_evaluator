/**
 * Judge a finished run again (`agenteval judge`): pairwise, with each step's
 * current judge config, on the files every trial left — generating nothing.
 *
 * A step that ran without a judge, or with the wrong one, need not be paid
 * for twice. Every trial's files are kept under its run (checks/<trial>/);
 * for a combined run, combined-from.json says which run that was. The judge
 * reads them through the step's `show`, and on a step with fixtures only the
 * files the candidate added or changed: a project's untouched starting code
 * says nothing about who did the task better. The step's pair verdicts are
 * replaced, and its rates, recommendation, ledger and report follow.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { MAX_ARTIFACT_BYTES } from "../adapters/agent-cli.js";
import { judgedFiles, renderArtifacts } from "../adapters/deliverable.js";
import type { ArtifactFile } from "../adapters/types.js";
import { pairRow } from "../canon/adapt.js";
import { buildLedger } from "../canon/cost.js";
import { judgeDiscrimination } from "../canon/discrimination.js";
import { short } from "../canon/hash.js";
import type { RunManifest } from "../canon/manifest.js";
import { directionality, ratesFor } from "../canon/rates.js";
import type { EvaluationRow, TrialRow } from "../canon/rows.js";
import type { WorkflowRecord } from "../canon/workflow.js";
import { evaluationCoverage, writeCanonBundle, type CanonSummary } from "../canon/write.js";
import { endpointUnpriced } from "../providers/index.js";
import { settingsForManifest } from "../evaluator-settings.js";
import { judgePair, judgePromptTemplateSha, PAIRWISE_EVALUATOR_ID, type JudgedPair } from "../judge.js";
import { readRubric } from "../paths.js";
import { NO_JUDGE } from "../types.js";
import { writeRunReport } from "../report-v2.js";
import { ABSOLUTE_EVALUATOR_ID } from "../score.js";
import { loadWorkflow } from "../spec/load-spec.js";
import { writeWorkflowFromSteps } from "./combine.js";
import { fixturePath, untouchedFiles } from "./fixture.js";
import { applyExitPolicy } from "./exit-policy.js";
import { AGENT_LOG, safeName } from "./generate.js";
import { askVotes } from "./judge-votes.js";
import { runPairing } from "./pairing-run.js";
import { describePairing, isCompleteDesign, type Match } from "../canon/pairing.js";
import { runsRootFor } from "./workspace.js";
import { sha256 } from "../canon/hash.js";
import { EvaluatorCallError, summarizeAttempts, type EvaluatorUsage } from "../canon/usage.js";

/** Files a trial dir holds that the candidate did not write. */
const NOT_THE_ANSWER = new Set([AGENT_LOG, "output.txt", "input.txt", "meta.json", ".eval-input.txt", ".eval-usage.json", "EVIDENCE_INCOMPLETE.txt", "node_modules", ".git"]);

async function filesIn(root: string): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  const entries = await fs.readdir(root, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const e of entries) {
    if (!e.isFile()) continue;
    const abs = path.join(e.parentPath, e.name);
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (rel.split("/").some((part) => NOT_THE_ANSWER.has(part)) || /^\.vitest/.test(e.name)) continue;
    out.set(rel, await fs.readFile(abs));
  }
  return out;
}

/** What the judge reads of one trial: shown files, minus those the fixture already had unchanged. */
export async function answerText(trialDir: string, show: readonly string[] | undefined, fixture: string | null): Promise<string> {
  // Left out as when the trial ran (agent-cli's collectFiles): binary files and dumps.
  const files: ArtifactFile[] = [...(await filesIn(trialDir))]
    .filter(([, bytes]) => bytes.length <= MAX_ARTIFACT_BYTES && !bytes.subarray(0, 8192).includes(0))
    .map(([rel, bytes]) => ({ path: rel, content: bytes.toString("utf-8") }));
  return renderArtifacts(judgedFiles(files, show && show.length > 0 ? show : ["**"], await untouchedFiles(files, fixture)));
}

/**
 * The text recorded in `raw/` when the trial finished, if it was cut by the
 * `judge.show` the step has now. It is what the agent left; the kept files are
 * what the check left of that (one that copies held-out tests into the tree
 * changes them). Null when the run used another `show`, or did not record one.
 */
export async function recordedText(stepDir: string, trialName: string, show: readonly string[] | undefined): Promise<string | null> {
  if (!show || show.length === 0) return null;
  const manifest = await fs.readFile(path.join(stepDir, "manifest.json"), "utf-8").then((t) => JSON.parse(t) as RunManifest, () => null);
  if (JSON.stringify(manifest?.judge?.show) !== JSON.stringify(show)) return null;
  return fs.readFile(path.join(stepDir, "raw", `${trialName}.txt`), "utf-8").catch(() => null);
}

async function readJsonl<T>(file: string): Promise<T[]> {
  const raw = await fs.readFile(file, "utf-8").catch(() => "");
  return raw.split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as T);
}

/** Where a trial's files were kept: under the run that produced it. */
async function trialDirFor(runsRoot: string, stepDir: string, step: string, t: TrialRow, provenance: Map<string, string>): Promise<string | null> {
  const name = `${safeName(t.candidate)}__${t.input}__t${t.trial}`;
  const from = provenance.get(`${t.candidate} · ${t.input} · ${t.trial}`);
  const roots = from ? [path.join(runsRoot, from, safeName(step)), path.join(runsRoot, from)] : [stepDir];
  for (const r of roots) {
    const d = path.join(r, "checks", name);
    if (await fs.stat(d).then((s) => s.isDirectory(), () => false)) return d;
  }
  return null;
}

export interface JudgeRunResult {
  steps: Array<{ id: string; pairs: number; failed: number; costUsd: number; chosen: string | null; firmness: string }>;
}

export async function judgeRun(
  specPath: string,
  runId: string,
  opts: { steps?: string[]; html?: boolean; concurrency?: number; judge?: typeof judgePair } = {},
): Promise<JudgeRunResult> {
  const judge = opts.judge ?? judgePair;
  const suites = await loadWorkflow(specPath);
  const runsRoot = runsRootFor(suites[0]!.taskRoot);
  const root = path.join(runsRoot, path.basename(runId));
  if (!(await fs.stat(root).then((s) => s.isDirectory(), () => false))) throw new Error(`no run ${runId} under ${runsRoot}`);
  const nested = await fs.stat(path.join(root, "workflow.json")).then(() => true, () => false);
  const wanted = suites.filter((s) => (opts.steps ? opts.steps.includes(s.step) : (s.judgeMethods ?? []).includes("pairwise-swap")));
  const unknown = (opts.steps ?? []).filter((id) => !suites.some((s) => s.step === id));
  if (unknown.length > 0) throw new Error(`no step ${unknown.join(", ")} in ${specPath}`);
  if (wanted.some((s) => s.judge === NO_JUDGE)) throw new Error("evaluators.judge is not declared; declare a judge before judging a recorded run");
  // A judge the spec's own steps never call may be declared without a price; this command calls it.
  const unpriced = wanted[0]?.judgeEndpoint ? endpointUnpriced(wanted[0].judgeEndpoint) : null;
  if (unpriced) throw new Error(`evaluators.judge: ${unpriced}; declare it before judging a recorded run`);
  const result: JudgeRunResult = { steps: [] };

  for (const suite of wanted) {
    const stepDir = nested ? path.join(root, safeName(suite.step)) : root;
    const manifest = JSON.parse(await fs.readFile(path.join(stepDir, "manifest.json"), "utf-8")) as RunManifest;
    // Under the spec's current exit-code policy (cli.exit_code), recorded runs included.
    const trials = applyExitPolicy(await readJsonl<TrialRow>(path.join(stepDir, "scores.jsonl")), suite);
    const kept = (await readJsonl<EvaluationRow>(path.join(stepDir, "evaluations.jsonl"))).filter((e) => e.evaluator !== PAIRWISE_EVALUATOR_ID);
    const provenance = new Map<string, string>(
      (await fs.readFile(path.join(stepDir, "combined-from.json"), "utf-8").then((t) => JSON.parse(t) as { trials: { trial: string; from: string }[] }, () => ({ trials: [] }))).trials.map((x) => [x.trial, x.from]),
    );
    const rubricFile = suite.rubricFile;
    const rubric = await readRubric(suite);
    const dims = suite.dimensions ?? [];
    const version = `${suite.judge}+rubric-${short(sha256(rubric))}+tpl-${short(judgePromptTemplateSha(rubric, dims))}`;

    // One output per (candidate, input): the first trial that completed, as a run's judging does.
    // The trial number travels with the text: the verdicts are written onto
    // the trial that was actually judged, which is not always the first
    // successful one (its files may not have been kept).
    const answers = new Map<string, Map<string, { text: string; trial: number }>>();
    for (const t of trials) {
      if (t.completion_state !== "success") continue;
      const byCandidate = answers.get(t.input) ?? new Map<string, { text: string; trial: number }>();
      answers.set(t.input, byCandidate);
      if (byCandidate.has(t.candidate)) continue;
      const dir = await trialDirFor(runsRoot, stepDir, suite.step, t, provenance);
      if (!dir) continue;
      const text =
        (await recordedText(stepDir, `${safeName(t.candidate)}__${t.input}__t${t.trial}`, suite.judgeShow)) ??
        (await answerText(dir, suite.judgeShow, fixturePath(suite, t.input)));
      if (text.trim() !== "") byCandidate.set(t.candidate, { text, trial: t.trial });
    }
    // The step's pairing picks the pairs, as a run's judging does; a pair
    // with a side that left nothing to judge is simply not compared here.
    type Outcome = { p: Match; j: JudgedPair | null; error?: string; usage?: EvaluatorUsage };
    const played = await runPairing<Outcome>({
      pairing: suite.judgePairing,
      candidates: suite.candidates,
      inputs: suite.inputs,
      available: (c, input) => answers.get(input)?.has(c) ?? false,
      limit: opts.concurrency ?? 4,
      winnerOf: (o) => o.j?.overall.resolved ?? null,
      judge: async (p): Promise<Outcome> => {
        // A failed call was still billed for its attempts; the row keeps that.
        const usageOf = (err: unknown): EvaluatorUsage | undefined => (err instanceof EvaluatorCallError ? summarizeAttempts(err.attempts) : undefined);
        const ask = (): Promise<JudgedPair> =>
          judge({
            judgeModel: suite.judge,
            judgeEndpoint: suite.judgeEndpoint,
            settings: suite.judgeSettings,
            rubric,
            dimensions: dims,
            inputSlug: p.input,
            a: p.a,
            aText: answers.get(p.input)!.get(p.a)!.text,
            b: p.b,
            bText: answers.get(p.input)!.get(p.b)!.text,
            timeoutMs: 240_000,
            traceContext: { phase: "judge-run", step: suite.step },
          });
        try {
          return { p, j: await askVotes({ want: suite.judgeVotes ?? 1, ask, onLost: (err) => usageOf(err) ?? summarizeAttempts([]) }) };
        } catch (err) {
          const usage = usageOf(err);
          return { p, j: null, error: err instanceof Error ? err.message : String(err), ...(usage ? { usage } : {}) };
        }
      },
    });
    const judged = played.judged.map((x) => x.result!);
    const pairs = judged.map((x) => x.p);

    const run = manifest.run_id;
    const pairRows: EvaluationRow[] = judged.map(({ p, j, error, usage }) => {
      if (!j) {
        return {
          run,
          step: suite.step,
          evaluator: PAIRWISE_EVALUATOR_ID,
          version,
          state: "evaluator_error",
          subject: { kind: "pair", a: p.a, b: p.b, input: p.input },
          reason: error ?? "judge failed",
          ...(usage ? { cost: { usd: usage.costUsd, retry_usd: usage.retryCostUsd, source: usage.costSource, calls: usage.calls }, ms: usage.ms } : {}),
        };
      }
      return pairRow(j, { run, step: suite.step, evaluator: PAIRWISE_EVALUATOR_ID, version });
    });

    // Each judged output carries its record against the others.
    const firstOk = new Map<string, number>();
    for (const [input, byCandidate] of answers) {
      for (const [candidate, answer] of byCandidate) firstOk.set(`${candidate}|${input}`, answer.trial);
    }
    const newTrials = trials.map((t) => {
      if (firstOk.get(`${t.candidate}|${t.input}`) !== t.trial) return { ...t, judge: { ...t.judge, pairwise: null } };
      const mine = judged.filter(({ p, j }) => j && p.input === t.input && (p.a === t.candidate || p.b === t.candidate));
      const pairwise = mine.map(({ p, j }) => {
        const side = p.a === t.candidate ? "a" : "b";
        const resolved: "win" | "loss" | "tie" = j!.overall.resolved === "tie" ? "tie" : j!.overall.resolved === side ? "win" : "loss";
        return { vs: p.a === t.candidate ? p.b : p.a, resolved };
      });
      return { ...t, judge: { ...t.judge, pairwise: pairwise.length > 0 ? pairwise : null } };
    });
    const evaluations = [...kept, ...pairRows];
    const candidates = suite.candidates.filter((c) => newTrials.some((t) => t.candidate === c));
    const previous = await fs.readFile(path.join(stepDir, "summary.json"), "utf-8").then((t) => JSON.parse(t) as CanonSummary, () => null);
    const summary: CanonSummary = {
      ...(previous ?? ({} as CanonSummary)),
      run,
      step: suite.step,
      inputs: suite.inputs,
      candidates: candidates.map((c) => ratesFor(c, newTrials)),
      directionality: directionality(suite.inputs.length, suite.mmd),
      judge_discrimination: judgeDiscrimination(newTrials),
      evaluation_coverage: evaluationCoverage(evaluations),
      // This judging played every round it scheduled: the run's own cut no longer applies.
      pairing_cut: undefined,
    };
    const methods = [...new Set([...(manifest.judge.methods ?? []), "pairwise-swap"])];
    const newManifest: RunManifest = {
      ...manifest,
      // The settings these verdicts were made under, not the ones the run started with.
      judge: {
        model: suite.judge,
        provider_route: manifest.judge.provider_route,
        methods,
        ...(suite.judgePairing ? { pairing: suite.judgePairing } : {}),
        ...(suite.judgeVotes ? { votes: suite.judgeVotes } : {}),
        ...(manifest.judge.show ? { show: manifest.judge.show } : {}),
        ...(suite.judgeSettings ? { generation_settings: settingsForManifest(suite.judgeSettings) } : {}),
      },
      evaluators: { ...manifest.evaluators, rubric_sha256: sha256(rubric), judge_template_sha256: judgePromptTemplateSha(rubric, dims) },
    };
    const ledger = buildLedger(newTrials, evaluations, PAIRWISE_EVALUATOR_ID, ABSOLUTE_EVALUATOR_ID);
    const combinedNote = await fs.readFile(path.join(stepDir, "GAPS.md"), "utf-8").then((g) => g.split("\n").filter((l) => l.startsWith("- **combined run**")), () => []);
    const recommendation = await writeCanonBundle(stepDir, { manifest: newManifest, trials: newTrials, evaluations, ledger, summary });
    const failed = pairRows.filter((r) => r.state !== "pass").length;
    const costUsd = pairRows.reduce((n, r) => n + (r.cost?.usd ?? 0) + (r.cost?.retry_usd ?? 0), 0);
    await fs.appendFile(
      path.join(stepDir, "GAPS.md"),
      [
        "",
        ...combinedNote,
        `- **judged after the run**: \`agenteval judge\` compared ${pairs.length} pair(s)${isCompleteDesign(suite.judgePairing) ? "" : ` (${describePairing(suite.judgePairing)})`} with ${suite.judge} on the files each trial left${suite.fixtureDir ? ", minus those unchanged from the fixture" : ""}; ${failed} judge call(s) failed.`,
        "",
      ].join("\n"),
      "utf-8",
    );
    if (opts.html) await writeRunReport(stepDir);
    result.steps.push({ id: suite.step, pairs: pairs.length, failed, costUsd, chosen: recommendation.chosen, firmness: recommendation.firmness });
  }

  if (nested && result.steps.length > 0) {
    const record = JSON.parse(await fs.readFile(path.join(root, "workflow.json"), "utf-8")) as WorkflowRecord;
    await writeWorkflowFromSteps(root, suites, record.run_id ?? path.basename(root), record.run_name ?? suites[0]!.runName ?? "", opts.html === true, record);
  }
  return result;
}

