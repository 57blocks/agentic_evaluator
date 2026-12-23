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
import type { DimensionDetail, EvaluationRow, VoteDetail } from "../canon/rows.js";
import type { EvaluatorUsage } from "../canon/usage.js";
import { PAIRWISE_EVALUATOR_ID, type JudgedPair } from "../judge.js";
import { ABSOLUTE_EVALUATOR_ID } from "../score.js";
import type { DimensionVerdict } from "../types.js";
import { displayPath } from "../paths.js";

interface Found {
  row: EvaluationRow;
  /** The run directory it was read from, as a trial's `reused_from` is written. */
  from: string;
}

export interface VerdictReuse {
  /** Every vote on record for that question, in the order they were cast; empty when it was never asked. */
  pair(key: string, of: { inputSlug: string; a: string; b: string }): JudgedPair[];
  score(key: string, of: { candidate: string; inputSlug: string; trial: number }): ScoredRecord | null;
}

function usageOf({ cost, ms }: Pick<EvaluationRow, "cost" | "ms">): EvaluatorUsage {
  return { calls: cost?.calls ?? 0, costUsd: cost?.usd ?? 0, retryCostUsd: cost?.retry_usd ?? 0, costSource: cost?.source ?? "none", ms: ms ?? 0 };
}

const verdictOf = (d: DimensionDetail): DimensionVerdict => ({ forward: d.forward, reverse: d.reverse, resolved: d.resolved, reason: d.reason ?? "" });

/** A row's votes; a pair judged once is its own only vote. None when the row lacks a round: half a verdict is not one to reuse. */
function votesOf(row: EvaluationRow): Array<Pick<VoteDetail, "overall" | "dimensions"> & Pick<EvaluationRow, "cost" | "ms">> {
  if (row.votes) return row.votes;
  if (!row.overall_detail) return [];
  return [{ overall: { ...row.overall_detail, reason: row.evidence }, dimensions: row.dimension_detail ?? {}, cost: row.cost, ms: row.ms }];
}

function pairFrom({ row, from }: Found, key: string, of: { inputSlug: string; a: string; b: string }): JudgedPair[] {
  return votesOf(row).map((v) => ({
    ...of,
    dimensions: Object.fromEntries(Object.entries(v.dimensions).map(([k, d]) => [k, verdictOf(d)])),
    overall: verdictOf(v.overall),
    usage: usageOf(v),
    verdictKey: key,
    reusedFrom: from,
  }));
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

/**
 * Every keyed verdict under `dirs`, newest run first. A verdict asked for in
 * its own run wins over a copy a later `--reuse` made: `agenteval judge` may
 * have asked again since, and the copy would bring the old answer back.
 */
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
      const held = found.get(id);
      if (!held || (held.row.reused_from !== undefined && row.reused_from === undefined)) found.set(id, { row, from: displayPath(dir) });
    }
  }
  return {
    pair: (key, of) => {
      const hit = found.get(`${PAIRWISE_EVALUATOR_ID}:${key}`);
      return hit ? pairFrom(hit, key, of) : [];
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
