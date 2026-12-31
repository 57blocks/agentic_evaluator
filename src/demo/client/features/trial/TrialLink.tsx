/**
 * From a row of a table to the trial behind it. Nothing in an export: the
 * trial's page needs the live dashboard, and a saved report has no router.
 */

import { hashFor } from "@/app/routes";
import type { TrialKey } from "@/lib/api";
import { isSnapshot } from "@/lib/snapshot";

export function TrialLink({ runId, dir, trial }: { runId: string; dir: string; trial: TrialKey }) {
  if (isSnapshot()) return null;
  return (
    <a
      data-export-omit
      href={hashFor({ view: "trial", runId, dir, candidate: trial.candidate, input: trial.input, trial: trial.trial })}
      aria-label={`Open ${trial.candidate} on ${trial.input}, trial ${trial.trial + 1}`}
      className="ml-1.5 text-xs font-medium whitespace-nowrap text-brand underline-offset-2 hover:underline"
    >
      Open ›
    </a>
  );
}
