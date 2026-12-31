/**
 * What a run evaluated, in words: the spec's description, what its required
 * check's pass means, and each input's tags and split.
 *
 * A run freezes these into manifest.json when it starts. A run made before
 * they existed is described from the task's current spec instead, and the
 * report says so: the words may have changed since, the numbers have not.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { parseSpec } from "../spec/load-spec.js";
import type { RunManifest } from "./manifest.js";
import type { CandidateDef } from "./types.js";
import { sha256 } from "./hash.js";
import { taskInputPath } from "../paths.js";
import { labelsOfItems, readItems } from "../core/items.js";
import { checkReportFor, type CheckReport } from "./headline.js";

export interface InputLabel {
  tags: string[];
  split?: string;
}

export type InputLabels = Record<string, InputLabel>;

export interface RunAbout {
  description: string | null;
  /** What this step's candidates do (the step's own description). */
  stepDescription: string | null;
  checkDescription: string | null;
  labels: InputLabels | null;
  /** "frozen": from this run's manifest. "current-spec": from the task's spec as it is now. */
  source: "frozen" | "current-spec" | "none";
  /** What the required check's scorecard leads with: its spec `report`, else its kind's own (canon/headline.ts). */
  checkReport: CheckReport | null;
  /** The spec's caveats: what to read the numbers with. */
  caveats: string[];
  /** Set when the run froze its descriptions before caveats existed, so these are the spec's as it is now. */
  caveatsFromCurrentSpec?: true;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Keep tags and split per input; refuse anything else, naming the input. Other keys (e.g. archetype) are ignored. */
export function parseLabels(json: unknown, file: string): InputLabels {
  if (!isRecord(json)) throw new Error(`${file}: expected an object of { "<input>": { "tags": [...], "split": "..." } }`);
  const out: InputLabels = {};
  for (const [input, value] of Object.entries(json)) {
    if (!isRecord(value) || !Array.isArray(value.tags) || !value.tags.every((t) => typeof t === "string")) {
      throw new Error(`${file}: input "${input}" needs "tags": an array of strings`);
    }
    if (value.split !== undefined && typeof value.split !== "string") throw new Error(`${file}: input "${input}" has a "split" that is not a string`);
    out[input] = { tags: [...value.tags], ...(typeof value.split === "string" ? { split: value.split } : {}) };
  }
  return out;
}

/** Tags and split from a test set's items file; null when it cannot be read (hidden by a run, gone). */
function labelsOfItemsFile(taskRoot: string, file: string): InputLabels | null {
  try {
    return labelsOfItems(readItems(taskRoot, file));
  } catch {
    return null;
  }
}

export async function readLabels(taskRoot: string, file: string): Promise<InputLabels> {
  const full = path.join(taskRoot, file);
  return parseLabels(JSON.parse(await fs.readFile(full, "utf-8")), file);
}

const frozen = (m: RunManifest): boolean =>
  m.description !== undefined || m.step.description !== undefined || m.test_set.labels !== undefined || m.evaluators.check_description !== undefined;

const exists = (p: string): Promise<boolean> => fs.stat(p).then(() => true, () => false);

/** The task dir holding the spec: <task>/runs/<run>/ for a step run, <task>/runs/<run>/<step>/ inside a workflow run. */
async function taskRootOf(dir: string, specName: string): Promise<string | null> {
  for (const up of [["..", ".."], ["..", "..", ".."]]) {
    const root = path.resolve(dir, ...up);
    if (await exists(path.join(root, specName))) return root;
  }
  return null;
}

/** A workflow run's description: its steps share one spec, so the first step that has a manifest says it. */
export async function aboutOfWorkflow(root: string, stepIds: readonly string[]): Promise<RunAbout | null> {
  for (const id of stepIds) {
    const stepDir = path.join(root, id);
    const raw = await fs.readFile(path.join(stepDir, "manifest.json"), "utf-8").catch(() => null);
    if (raw === null) continue;
    const about = await aboutOfRun(stepDir, JSON.parse(raw) as RunManifest);
    return about.description ? about : null;
  }
  return null;
}

/** What each step of a workflow run does, in step order; a step with no description is left out. */
export async function stepDescriptionsOf(root: string, stepIds: readonly string[]): Promise<Array<{ id: string; description: string }>> {
  const out: Array<{ id: string; description: string }> = [];
  for (const id of stepIds) {
    const stepDir = path.join(root, id);
    const raw = await fs.readFile(path.join(stepDir, "manifest.json"), "utf-8").catch(() => null);
    if (raw === null) continue;
    const about = await aboutOfRun(stepDir, JSON.parse(raw) as RunManifest);
    if (about.stepDescription) out.push({ id, description: about.stepDescription });
  }
  return out;
}

export interface RunPromptsAbout {
  /** The step's template file; null when the step sends none. */
  stepFile: string | null;
  /** Template text by file: the step's and each candidate's own. */
  files: Record<string, string>;
  /** "frozen": from this run's manifest. "current-spec": read from the task's files as they are now. */
  source: "frozen" | "current-spec" | "none";
  /**
   * The run's first input, read from the task, so a report can show the
   * request a template became. `matchesRun` says the file still hashes to
   * what the manifest froze; null when the task's files are not at hand.
   */
  sampleInput: { id: string; text: string; matchesRun: boolean } | null;
}

/** One input of the run as the task holds it now, checked against the hash the manifest froze. */
export async function inputOfRun(dir: string, m: RunManifest, id: string): Promise<RunPromptsAbout["sampleInput"]> {
  const sha = m.test_set?.inputs?.[id];
  if (!sha || !m.spec.path) return null;
  const taskRoot = await taskRootOf(dir, path.basename(m.spec.path));
  if (!taskRoot) return null;
  const text = await fs.readFile(taskInputPath(taskRoot, id), "utf-8").catch(() => null);
  return text === null ? null : { id, text, matchesRun: sha256(text) === sha };
}

/** The run's first input. */
async function sampleInputOf(dir: string, m: RunManifest): Promise<RunPromptsAbout["sampleInput"]> {
  const id = Object.keys(m.test_set?.inputs ?? {})[0];
  return id ? inputOfRun(dir, m, id) : null;
}

/**
 * The templates a run sent. A run made before the manifest froze them is
 * described from the task's files as they are now, and the report says so.
 */
export async function promptsOfRun(dir: string, m: RunManifest): Promise<RunPromptsAbout> {
  const sampleInput = await sampleInputOf(dir, m);
  if (m.prompts !== undefined) {
    return m.prompts === null
      ? { stepFile: null, files: {}, source: "frozen", sampleInput }
      : { stepFile: m.prompts.step_file, files: m.prompts.files, source: "frozen", sampleInput };
  }
  const none: RunPromptsAbout = { stepFile: null, files: {}, source: "none", sampleInput };
  if (!m.spec.path) return none;
  const taskRoot = await taskRootOf(dir, path.basename(m.spec.path));
  if (!taskRoot) return none;
  try {
    const specFile = path.join(taskRoot, path.basename(m.spec.path));
    const spec = parseSpec(await fs.readFile(specFile, "utf-8"), specFile);
    const step = spec.workflow.steps.find((s) => s.id === m.step.id);
    const harness = spec["x-harness"];
    const producer = step?.producer ?? harness?.producer ?? "prompt";
    const stepFile = producer === "prompt" ? (step?.prompt_file ?? harness?.prompt_file ?? null) : null;
    const own = Object.values(m.candidates as Record<string, CandidateDef>).map((c) => c.prompt_file);
    const files: Record<string, string> = {};
    for (const file of [stepFile, ...own]) {
      if (!file || file in files) continue;
      const text = await fs.readFile(path.join(taskRoot, file), "utf-8").catch(() => null);
      if (text !== null) files[file] = text;
    }
    return Object.keys(files).length > 0 ? { stepFile, files, source: "current-spec", sampleInput } : none;
  } catch {
    return none;
  }
}

/** The task's spec as it is now, for what a run did not freeze; null when it cannot be found or read. */
async function currentSpecOf(dir: string, m: RunManifest): Promise<{ spec: ReturnType<typeof parseSpec>; taskRoot: string } | null> {
  if (!m.spec?.path) return null;
  const taskRoot = await taskRootOf(dir, path.basename(m.spec.path));
  if (!taskRoot) return null;
  const specFile = path.join(taskRoot, path.basename(m.spec.path));
  try {
    return { spec: parseSpec(await fs.readFile(specFile, "utf-8"), specFile), taskRoot };
  } catch {
    return null;
  }
}

/** The run's own record when it has one; otherwise the task's current spec. */
export async function aboutOfRun(dir: string, m: RunManifest): Promise<RunAbout> {
  const builtIn = checkReportFor(m.evaluators.check_report, m.evaluators.check_version);
  if (frozen(m)) {
    const current = m.caveats === undefined ? ((await currentSpecOf(dir, m))?.spec.caveats ?? []) : [];
    return {
      description: m.description ?? null,
      stepDescription: m.step.description ?? null,
      checkDescription: m.evaluators.check_description ?? null,
      labels: m.test_set.labels ?? null,
      source: "frozen",
      checkReport: builtIn,
      caveats: m.caveats ?? current,
      ...(current.length > 0 ? { caveatsFromCurrentSpec: true as const } : {}),
    };
  }
  const none: RunAbout = { description: null, stepDescription: null, checkDescription: null, labels: null, source: "none", checkReport: builtIn, caveats: [] };
  const found = await currentSpecOf(dir, m);
  if (!found) return none;
  const { spec, taskRoot } = found;
  try {
    const step = spec.workflow.steps.find((s) => s.id === m.step.id);
    const checkId = step?.required_checks?.[0];
    const labelsFile = step?.test_set.labels_file;
    const itemsFile = step?.test_set.items_file;
    const about: RunAbout = {
      description: spec.description ?? null,
      stepDescription: step?.description ?? null,
      checkDescription: (checkId && spec.evaluators.required_checks?.[checkId]?.description) || null,
      labels: labelsFile ? await readLabels(taskRoot, labelsFile).catch(() => null) : itemsFile ? labelsOfItemsFile(taskRoot, itemsFile) : null,
      source: "current-spec",
      checkReport: checkReportFor((checkId && spec.evaluators.required_checks?.[checkId]?.report) || null, m.evaluators.check_version),
      caveats: spec.caveats ?? [],
    };
    return about.description || about.stepDescription || about.checkDescription || about.labels || about.caveats.length > 0 ? about : none;
  } catch {
    return none;
  }
}
