/**
 * Judge verdicts and grades an earlier run already paid for (`--reuse`).
 *
 * A run resumed with `--reuse` keeps its trials but used to buy every verdict
 * on them again: the same question to the same judge, billed each time, and
 * free to come back as a tie where it had been a win, so a resumed run could
 * recommend somebody else on unchanged evidence.
 *
 * A row is reused only on an exact `verdict_key` (canon/verdict-key.ts). Rows
 * written before the key existed carry none and are judged again once.
 * `agenteval judge` never comes here: asking again is what it is for.
 */

import fs from "node:fs/promises";
import path from "node:path";
import type { ScoredRecord } from "../canon/adapt.js";
import type { EvaluationRow } from "../canon/rows.js";
import type { EvaluatorUsage } from "../canon/usage.js";
import { PAIRWISE_EVALUATOR_ID, type JudgedPair } from "../judge.js";
import { ABSOLUTE_EVALUATOR_ID } from "../score.js";
import type { DimensionVerdict, Winner } from "../types.js";
import { displayPath } from "../paths.js";

interface Found {
  row: EvaluationRow;
  /** The run directory it was read from, as a trial's `reused_from` is written. */
  from: string;
}

export interface VerdictReuse {
  pair(key: string, of: { inputSlug: string; a: string; b: string }): JudgedPair | null;
  score(key: string, of: { candidate: string; inputSlug: string; trial: number }): ScoredRecord | null;
}

function usageOf(row: EvaluationRow): EvaluatorUsage {
  return {
    calls: row.cost?.calls ?? 0,
    costUsd: row.cost?.usd ?? 0,
    retryCostUsd: row.cost?.retry_usd ?? 0,
    costSource: row.cost?.source ?? "none",
    ms: row.ms ?? 0,
  };
}

/** Null when the row lacks a round's verdict: half a verdict is not one to reuse. */
function pairFrom({ row, from }: Found, key: string, of: { inputSlug: string; a: string; b: string }): JudgedPair | null {
  const overall = row.overall_detail;
  if (!overall) return null;
  const dimensions: Record<string, DimensionVerdict> = Object.fromEntries(
    Object.entries(row.dimension_detail ?? {}).map(([k, d]) => [k, { forward: d.forward, reverse: d.reverse, resolved: d.resolved as Winner, reason: d.reason ?? "" }]),
  );
  return { ...of, dimensions, overall: { ...overall, reason: row.evidence ?? "" }, usage: usageOf(row), verdictKey: key, reusedFrom: from };
}

function scoreFrom({ row, from }: Found, key: string, of: { candidate: string; inputSlug: string; trial: number }): ScoredRecord | null {
  if (typeof row.overall !== "number") return null;
  const detail = Object.entries(row.score_detail ?? {});
  return {
    ...of,
    dimensions: Object.fromEntries(detail.map(([k, d]) => [k, d.score])),
    overall: row.overall,
    reasons: {
      dimensions: Object.fromEntries(detail.flatMap(([k, d]) => (d.reason === undefined ? [] : [[k, d.reason]]))),
      overall: row.reason ?? null,
    },
    usage: usageOf(row),
    verdictKey: key,
    reusedFrom: from,
  };
}

/** Every keyed verdict under `dirs`; the first directory holding a key wins, so pass the newest run first. */
export async function loadVerdicts(dirs: readonly string[]): Promise<VerdictReuse> {
  const found = new Map<string, Found>();
  for (const dir of dirs) {
    const raw = await fs.readFile(path.join(dir, "evaluations.jsonl"), "utf-8").catch(() => "");
    for (const line of raw.split("\n")) {
      if (!line.includes('"verdict_key"')) continue;
      const row = parseRow(line);
      // An evaluator error is not a verdict: whatever stopped the judge may be gone now.
      if (!row?.verdict_key || row.state !== "pass") continue;
      const id = `${row.evaluator}:${row.verdict_key}`;
      if (!found.has(id)) found.set(id, { row, from: displayPath(dir) });
    }
  }
  return {
    pair: (key, of) => {
      const hit = found.get(`${PAIRWISE_EVALUATOR_ID}:${key}`);
      return hit ? pairFrom(hit, key, of) : null;
    },
    score: (key, of) => {
      const hit = found.get(`${ABSOLUTE_EVALUATOR_ID}:${key}`);
      return hit ? scoreFrom(hit, key, of) : null;
    },
  };
}

/** A line cut short by a crash is not a row. */
function parseRow(line: string): EvaluationRow | null {
  try {
    return JSON.parse(line) as EvaluationRow;
  } catch {
    return null;
  }
}
