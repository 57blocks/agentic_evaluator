/**
 * What earlier runs of a task cost, read from the task's own `runs/`, and the
 * estimate for the next one (canon/cost-estimate.ts does the arithmetic).
 *
 * Trials a run reused, and rows a combined run copied, are the same spend seen
 * twice: each is counted where it was first found. Rows are read from disk, so
 * a figure that is not a number is not a cost.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { adapterIdOf, modelRefOf } from "../adapters/types.js";
import { estimateCost, type CostEstimate, type CostHistory, type EstimatedCandidate, type EstimatedChain, type EstimatedStep, type JudgingKind, type PastTrial } from "../canon/cost-estimate.js";
import type { AgentCliConfig, CandidateDef } from "../canon/types.js";
import { PAIRWISE_EVALUATOR_ID } from "../judge.js";
import { catalogPrice, priceFromSpec } from "../pricing.js";
import { ABSOLUTE_EVALUATOR_ID } from "../score.js";
import type { Suite } from "../types.js";
import { e2eArmChain, e2eChain, e2eRootInputs, planE2e, planStep } from "./plan.js";
import { runsRootFor } from "./workspace.js";

/** `plan` waits this long for the public price list, and does without it after. */
const PRICE_LIST_TIMEOUT_MS = 3_000;
const KIND: Readonly<Record<string, JudgingKind>> = { [PAIRWISE_EVALUATOR_ID]: "pairwise", [ABSOLUTE_EVALUATOR_ID]: "absolute" };

/** Whether a command says what it spends: by its declaration, or in the trace it leaves. */
export function commandReportsSpend(cli: Pick<AgentCliConfig, "reports_usage" | "trace">): boolean {
  return cli.reports_usage === undefined || cli.reports_usage === false ? cli.trace === "claude-code" : true;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

function parse(raw: string): Json | null {
  try {
    return obj(JSON.parse(raw));
  } catch {
    return null; // a line cut short by a crash
  }
}
const readText = (file: string): Promise<string> => fs.readFile(file, "utf-8").catch(() => "");
const readJson = async (file: string): Promise<Json | null> => parse(await readText(file));
const readRows = async (file: string): Promise<Json[]> => (await readText(file)).split("\n").map((l) => (l === "" ? null : parse(l))).filter((r) => r !== null);

/** Keeps what is seen for the first time; `false` for a copy. */
type FirstSeen = (...identity: unknown[]) => boolean;
function firstSeen(): FirstSeen {
  const seen = new Set<string>();
  return (...identity) => {
    const key = JSON.stringify(identity);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
}

function trialOf(row: Json, isNew: FirstSeen): PastTrial | null {
  const cost = obj(row.cost);
  const tokens = obj(row.tokens);
  if (!str(row.step) || !str(row.candidate)) return null;
  if (row.completion_state === "provider_error" || row.completion_state === "cancelled") return null;
  if (!isNew("trial", row.step, row.trial_hash, row.ms, cost.generation)) return null;
  return {
    step: str(row.step),
    candidate: str(row.candidate),
    model: str(row.model_ref),
    input: str(row.input),
    usd: cost.source === "none" || typeof cost.generation !== "number" ? null : num(cost.generation) + num(cost.retry),
    tokens: { prompt: num(tokens.prompt), completion: num(tokens.completion) },
  };
}

function verdictsOf(row: Json, judge: string, isNew: FirstSeen): CostHistory["verdicts"][number][] {
  const kind = KIND[str(row.evaluator)];
  if (!kind || !judge) return [];
  const asked = Array.isArray(row.votes) && row.votes.length > 0 ? row.votes.map(obj) : [row];
  return asked.flatMap((v, nth) => {
    const cost = obj(v.cost);
    const usd = num(cost.usd) + num(cost.retry_usd);
    return usd > 0 && isNew("verdict", kind, row.subject, v.ms, usd, row.votes ? nth : 0) ? [{ step: str(row.step), kind, judge, usd }] : [];
  });
}

/** `modelRefOf` for a candidate as a manifest on disk has it, whatever is missing there. */
function recordedModel(id: string, def: Json): string {
  const argv = obj(def.cli).argv;
  const command = Array.isArray(argv) ? str(argv[0]) : "";
  return str(def.model) || (command ? `cli:${command}` : id);
}

interface RunCosts extends Omit<CostHistory, "runs"> {}
const NOTHING: RunCosts = { trials: [], armTrials: [], verdicts: [], deliveries: [] };

async function readStepDir(dir: string, isNew: FirstSeen): Promise<{ costs: RunCosts; models: Map<string, string>; judge: string }> {
  const manifest = await readJson(path.join(dir, "manifest.json"));
  if (!manifest) return { costs: NOTHING, models: new Map(), judge: "" };
  const [rows, evaluations] = await Promise.all([readRows(path.join(dir, "scores.jsonl")), readRows(path.join(dir, "evaluations.jsonl"))]);
  const judge = str(obj(manifest.judge).model);
  const step = str(obj(manifest.step).id);
  const models = new Map(Object.entries(obj(manifest.candidates)).map(([id, def]) => [`${step}\0${id}`, recordedModel(id, obj(def))]));
  const trials = rows.flatMap((r) => trialOf(r, isNew) ?? []);
  return { costs: { ...NOTHING, trials, verdicts: evaluations.flatMap((r) => verdictsOf(r, judge, isNew)) }, models, judge };
}

/** The steps an arm ran, for candidates whose model that run's own steps name. */
async function readArm(root: string, arm: string, models: ReadonlyMap<string, string>): Promise<Omit<PastTrial, "tokens">[]> {
  const file = await readJson(path.join(root, arm, `${arm}.json`));
  const cases = Array.isArray(file?.cases) ? file.cases.map(obj) : [];
  return cases.flatMap((c) =>
    (Array.isArray(c.steps) ? c.steps.map(obj) : []).flatMap((s) => {
      const model = models.get(`${str(s.id)}\0${str(s.candidate)}`);
      const usd = num(s.cost_usd);
      // Older records do not say whether a $0 was free or unseen; the step's own trials do.
      if (model === undefined || s.cost_source === "none" || (usd === 0 && s.cost_source === undefined)) return [];
      return [{ step: str(s.id), candidate: str(s.candidate), model, input: str(c.input), usd }];
    }),
  );
}

async function readRun(root: string, isNew: FirstSeen): Promise<RunCosts> {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const dirs = [root, ...entries.filter((e) => e.isDirectory()).map((e) => path.join(root, e.name))];
  const steps = await Promise.all(dirs.map((d) => readStepDir(d, isNew)));
  const models = new Map(steps.flatMap((s) => [...s.models]));
  const armTrials = models.size === 0 ? [] : (await Promise.all(["e2e-control", "e2e-proposed"].map((a) => readArm(root, a, models)))).flat();
  const judged = obj((await readJson(path.join(root, "e2e-validation.json")))?.judge);
  const cases = Array.isArray(judged.cases) ? judged.cases.length : 0;
  const perCase = cases > 0 ? num(judged.cost_usd) / cases : 0;
  return {
    trials: steps.flatMap((s) => s.costs.trials),
    verdicts: steps.flatMap((s) => s.costs.verdicts),
    armTrials,
    deliveries: perCase > 0 ? Array.from({ length: cases }, () => ({ judge: str(judged.model), usd: perCase })) : [],
  };
}

/** Every run under the task's `runs/`, `before` a given run id when one is named. */
export async function loadCostHistory(runsRoot: string, only: (runId: string) => boolean = () => true): Promise<CostHistory> {
  const entries = await fs.readdir(runsRoot, { withFileTypes: true }).catch(() => []);
  const isNew = firstSeen();
  const runs = await Promise.all(entries.filter((e) => e.isDirectory() && only(e.name)).map((e) => readRun(path.join(runsRoot, e.name), isNew)));
  return {
    runs: runs.filter((r) => r.trials.length > 0).length,
    trials: runs.flatMap((r) => r.trials),
    armTrials: runs.flatMap((r) => r.armTrials),
    verdicts: runs.flatMap((r) => r.verdicts),
    deliveries: runs.flatMap((r) => r.deliveries),
  };
}

/** A model's price without having run it: the spec's own, else the public list when it is called through OpenRouter. */
async function priceOf(def: CandidateDef): Promise<EstimatedCandidate["price"]> {
  if (def.price) return priceFromSpec(def.price);
  if (!def.model || (def.provider_route ?? "openrouter") !== "openrouter") return undefined;
  return (await catalogPrice(def.model, PRICE_LIST_TIMEOUT_MS)) ?? undefined;
}

type PriceOf = (def: CandidateDef) => Promise<EstimatedCandidate["price"]>;

/** Each model's price asked for once: without a network, one wait and not one per step. */
function askedOnce(): PriceOf {
  const asked = new Map<string, ReturnType<PriceOf>>();
  return (def) => {
    const key = JSON.stringify([def.id, def.model]);
    const price = asked.get(key) ?? priceOf(def);
    asked.set(key, price);
    return price;
  };
}

async function candidateOf(suite: Suite, id: string, h: CostHistory, ask: PriceOf): Promise<EstimatedCandidate> {
  const def: CandidateDef = suite.candidateDefs?.[id] ?? { id };
  const model = modelRefOf(def);
  const isCommand = adapterIdOf(def, suite.producer ?? "prompt") === "agent-cli";
  const onStep = h.trials.filter((t) => t.step === suite.step);
  // Only a model with nothing of its own there, and others to borrow from, needs a price.
  const needsPrice = !isCommand && onStep.length > 0 && !onStep.some((t) => t.candidate === id && t.model === model);
  const price = needsPrice ? await ask(def) : undefined;
  return { id, model, reportsSpend: !isCommand || !def.cli || commandReportsSpend(def.cli), ...(price ? { price } : {}) };
}

async function stepOf(suite: Suite, h: CostHistory, ask: PriceOf, inputs: readonly string[] = suite.inputs): Promise<EstimatedStep> {
  const plan = planStep(suite);
  const judge = suite.judge;
  return {
    step: suite.step,
    candidates: await Promise.all(suite.candidates.map((id) => candidateOf(suite, id, h, ask))),
    inputs,
    trials: plan.trials,
    judging: [
      { kind: "pairwise", judge, verdicts: plan.pairs * (suite.judgeVotes ?? 1) },
      { kind: "absolute", judge, verdicts: plan.scoreCalls },
    ],
  };
}

async function chainOf(suites: readonly Suite[], h: CostHistory, ask: PriceOf): Promise<EstimatedChain | null> {
  const plan = planE2e(suites);
  const chain = e2eChain(suites);
  if (!plan || !chain || plan.controlCandidate === null) return null;
  const inputs = e2eRootInputs(chain[0]!);
  const steps = e2eArmChain(chain).map((s) => ({ ...s, trials: chain[0]!.trials ?? 2 }));
  return {
    steps: await Promise.all(steps.map((s) => stepOf(s, h, ask, inputs))),
    control: plan.controlCandidate,
    judged: plan.judgedCases ? { judge: chain[0]!.judge, cases: plan.judgedCases } : null,
  };
}

/**
 * What running these steps is likely to cost. Reads the task's earlier runs;
 * calls no model. Null when it could not be worked out: it is said before a
 * run and must never be what stops one.
 */
export async function estimateRun(suites: readonly Suite[], opts: { e2e?: boolean; history?: CostHistory } = {}): Promise<CostEstimate | null> {
  try {
    const history = opts.history ?? (await loadCostHistory(runsRootFor(suites[0]!.taskRoot)));
    const ask = askedOnce();
    const steps = await Promise.all(suites.map((s) => stepOf(s, history, ask)));
    return estimateCost(steps, opts.e2e === false ? null : await chainOf(suites, history, ask), history);
  } catch {
    return null;
  }
}
