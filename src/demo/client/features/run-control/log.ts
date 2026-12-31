/**
 * One line per run event — the same wording the terminal prints.
 *
 * The dashboard and the CLI read the same event stream, so they say the same
 * things about it. A skipped trial, a budget stop and a cancelled run each
 * get their own sentence rather than a generic "failed", because the run is
 * incomplete for a different reason in each case.
 */

import { estimateLines } from "../../../../canon/cost-estimate.js";
import type { RunEvent } from "../../../../core/events.js";
import { newSpendNote, SCORECARD_PICK } from "../../../../report-format.js";

/** After a total that includes reused results: what this run paid itself. */
const reused = (totalUsd: number, reusedUsd?: number): string => {
  const note = newSpendNote(totalUsd, reusedUsd);
  return note === "" ? "" : ` (${note})`;
};

export function eventLine(event: RunEvent): string {
  switch (event.type) {
    case "step.planned":
      return `▶ ${event.plan.step} — ${event.plan.generations} generation(s)`;
    case "phase":
      return `▶ ${event.phase}${event.declared ? "" : " — not declared in the spec, skipped"}`;
    case "trial":
      return trialLine(event);
    case "judge":
      return `  judge ${event.a} vs ${event.b} · ${event.input}${event.reusedFrom ? ` — reused from ${event.reusedFrom}` : event.ok ? "" : ` — failed: ${event.error ?? ""}`}`;
    case "score":
      return `  score ${event.candidate} · ${event.input} · t${event.trial}${event.reusedFrom ? ` — reused from ${event.reusedFrom}` : event.ok ? "" : ` — failed: ${event.error ?? ""}`}`;
    case "budget.stopped":
      return `⚠ Budget reached at $${event.spentUsd.toFixed(4)}; this run is incomplete`;
    case "run.cancelled":
      return `⚠ Cancelled: ${event.step} dispatched ${event.dispatched}, ${event.skipped} never started`;
    case "candidate.stopped":
      return `⚠ Stopped ${event.candidate} after ${event.afterTrials} trial(s): ${event.reason}`;
    case "transport.paused":
      return `  paused: ${event.consecutive} transport failures in a row, probing again in ${Math.round(event.delayMs / 1000)}s`;
    case "transport.resumed":
      return `  resumed after ${Math.round(event.pausedMs / 1000)}s of waiting for the network`;
    case "transport.gave_up":
      return `⚠ Network still down after ${Math.round(event.pausedMs / 1000)}s; calls now fail as provider errors`;
    case "run.halted":
      return `⚠ Halted ${event.step} after ${event.consecutive} ${event.reason === "timeouts" ? "consecutive timeouts" : event.reason === "evaluator_errors" ? "consecutive check errors" : "consecutive provider errors"}; ${event.skipped.generation} generation(s) never started — this run is incomplete`;
    case "trials.unanswered":
      return `⚠ ${event.step}: no answer from the provider for ${event.candidates.map((c) => `${c.candidate} on ${c.unanswered} of ${event.inputs} input(s)`).join(", ")} — this run is incomplete`;
    case "integrity.gaps":
      return `⚠ The trace has ${event.gaps} long gap(s); this run's durations are unreliable`;
    case "step.done":
      return `✔ ${event.step} — ${event.trials} trial(s), ledger $${event.ledgerTotal.toFixed(4)}${reused(event.ledgerTotal, event.reusedUsd)}, ${event.firmness === "scorecard" ? SCORECARD_PICK : `recommended ${event.chosen ?? "none"} (${event.firmness})`}`;
    case "e2e.arm.start":
      return `▶ ${event.armId}`;
    case "e2e.arm.done":
      return `✔ ${event.armId}: ${event.success} success / ${event.failure} failure / ${event.undetermined} undetermined${event.lost ? ` (${event.lost} cut short by the provider or the run stopping)` : ""}`;
    case "e2e.validated":
      return `✔ End-to-end validation: ${event.verdict} (${event.firmness}) — ${event.reason}`;
    case "run.done":
      return `✔ Done — total $${event.totalUsd.toFixed(4)}${reused(event.totalUsd, event.reusedUsd)}`;
    case "preview.only":
      return "Preview only.";
    case "cost.estimated":
      return `  ${estimateLines(event.estimate, event)[0]}`;
    case "workflow.planned":
      return `▶ End to end: ${event.e2e.chain.join(" → ")}, ${event.e2e.perArm} generation(s) per arm`;
  }
}

function trialLine(event: Extract<RunEvent, { type: "trial" }>): string {
  const who = `${event.candidate} · ${event.input} · t${event.trial}`;
  if (event.reusedFrom) return `  reused ${who}`;
  if (event.state === "skipped") {
    const why = event.skipReason === "early-stop" ? "early stop" : event.skipReason === "provider-errors" ? "run halted on provider errors" : event.skipReason === "timeouts" ? "run halted on timeouts" : event.skipReason === "check-errors" ? "run halted on check errors" : "budget reached";
    return `  skipped ${who} — ${why}`;
  }
  const check = event.check ? ` · check ${event.check}` : "";
  const error = event.error ? `: ${event.error}` : "";
  return `  ${event.state} ${who}${check}${error}`;
}
