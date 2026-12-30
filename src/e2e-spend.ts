/**
 * What a chained run's end-to-end pass cost, read back from what it left.
 *
 * `workflow.json` says it for a finished run. A run cut off before that file
 * still left one file per arm that finished, and runs recorded before the
 * ledger had a line for the judge on the deliveries kept its cost only in
 * `e2e-validation.json`. The files are read from disk, so a figure that is not
 * a cost counts as none.
 */

import fs from "node:fs/promises";
import path from "node:path";
import type { WorkflowArm, WorkflowLedger } from "./canon/workflow.js";

/** The parts of `workflow.json` that say what the end-to-end pass cost. */
export interface RecordedE2e {
  ledger?: Partial<Pick<WorkflowLedger, "e2e_total" | "e2e_judging">>;
  e2e_control?: Pick<WorkflowArm, "cost_usd"> | null;
  e2e_proposed?: Pick<WorkflowArm, "cost_usd"> | null;
}

const ARM_FILES = ["e2e-control", "e2e-proposed"].map((id) => path.join(id, `${id}.json`));

const usd = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

async function readJson<T>(file: string): Promise<T | null> {
  return fs.readFile(file, "utf-8").then((raw) => JSON.parse(raw) as T).catch(() => null);
}

/** What the judge on the two arms' deliveries cost; 0 when it did not run. */
export async function deliveryJudgeCost(root: string): Promise<number> {
  const file = await readJson<{ judge?: { cost_usd?: unknown } | null }>(path.join(root, "e2e-validation.json"));
  return usd(file?.judge?.cost_usd);
}

async function armsCost(root: string, record: RecordedE2e | null): Promise<number> {
  if (record?.ledger?.e2e_total !== undefined) return usd(record.ledger.e2e_total);
  if (record) return usd(record.e2e_control?.cost_usd) + usd(record.e2e_proposed?.cost_usd);
  const arms = await Promise.all(ARM_FILES.map((f) => readJson<{ totals?: { cost_usd?: unknown } }>(path.join(root, f))));
  return arms.reduce((n, a) => n + usd(a?.totals?.cost_usd), 0);
}

/** The whole pass: both arms, and the judge on their deliveries. `record` is null for a run that wrote no `workflow.json`. */
export async function e2eSpend(root: string, record: RecordedE2e | null): Promise<number> {
  const arms = await armsCost(root, record);
  // No arm, nothing to judge: spares every unchained run a look for the file.
  if (arms === 0) return 0;
  return arms + (record?.ledger?.e2e_judging !== undefined ? usd(record.ledger.e2e_judging) : await deliveryJudgeCost(root));
}
