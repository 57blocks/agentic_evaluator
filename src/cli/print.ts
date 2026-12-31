/**
 * Render run events to a terminal.
 *
 * The only place in the codebase that formats a run for a human. Everything
 * upstream of here carries values; the sentence is built once, here, so that
 * changing how a run reads never means touching the driver.
 */

import { SCORECARD_PICK } from "../report-format.js";
import type { RunEvent, RunEventSink, StepPlan } from "../core/events.js";
import { reusedSuffix, summaryLines } from "./summary.js";
import { newSpend } from "../canon/cost.js";
import { estimateLines } from "../canon/cost-estimate.js";
import { haltCause } from "../canon/halt.js";
import { describePairing } from "../canon/pairing.js";

function usd(n: number, places = 4): string {
  return `$${n.toFixed(places)}`;
}

function planLines(p: StepPlan): string[] {
  const scheme = p.pairing ? `, ${describePairing(p.pairing)}` : "";
  // A tournament's count is a ceiling: rematches are skipped, absent outputs sit out.
  const upTo = p.pairing && p.pairing.scheme !== "reference" ? "up to " : "";
  const pairwise = p.pairs > 0 ? `${upTo}${p.pairs} pairs${scheme}${p.votes ? ` × ${p.votes} votes` : ""} (${upTo}${p.judgeCalls} judge calls, up to 3 attempts each)` : "off";
  const absolute = p.scoreCalls > 0 ? `${p.scoreCalls} calls` : "off";
  return [
    `\n▶ ${p.suiteId} / ${p.step} [${p.producer}] — ${p.candidates} candidates × ${p.inputs} inputs × ${p.trials} trials`,
    `  generations ${p.earlyStop ? `up to ${p.generations} (early stop on)` : p.generations} · pairwise ${pairwise} · absolute ${absolute}`,
    `  judge ${p.judge} · concurrency ${p.concurrency}${p.reuse ? " · reuse ON" : ""}${
      p.budgetUsd === null ? "" : ` · budget $${p.budgetUsd}`
    }`,
    `  benchmark ${p.benchmarkMode} · cache ${p.cacheMode} · directional ${p.directional ? "yes" : "no"}`,
  ];
}

/** One line per event, in the shape the harness has always printed. */
export function formatEvent(e: RunEvent): string[] {
  switch (e.type) {
    case "step.planned":
      return planLines(e.plan);
    case "workflow.planned": {
      const { chain, controlCandidate, perArm, judgedCases } = e.e2e;
      const judging = judgedCases ? `; the e2e judge compares the arms' deliveries, up to ${judgedCases} pair(s)` : " (no judge)";
      return [
        `\n  e2e control ${controlCandidate ?? "none"}: ${chain.join(" → ")} · ${perArm} generations${judging}`,
        `  e2e validation: one more arm of ${perArm} generations if the step recommendations propose a combination other than the control — up to ${perArm * 2} in total\n`,
      ];
    }
    case "cost.estimated":
      return estimateLines(e.estimate, e).map((line, i) => (i === 0 ? `  ${line}` : `    ${line}`)).concat("");
    case "preview.only":
      return ["Preview only. Re-run with --yes (or EVAL_YES=1) to execute."];
    case "phase": {
      const label = e.phase === "judging" ? "Judging (pairwise)" : e.phase === "scoring" ? "Scoring (absolute 1–5)" : "Generating";
      return [e.declared ? `\n▶ ${label}…\n` : `\n▶ ${label} — off by spec\n`];
    }
    case "trial": {
      const who = `${e.candidate} · ${e.input} · t${e.trial}`;
      if (e.reusedFrom) return [`  reuse  ${who}  ← ${e.reusedFrom}`];
      // One line says a candidate was stopped (candidate.stopped), not one per trial.
      if (e.state === "skipped" && e.skipReason === "early-stop") return [];
      // One line says the run was halted (run.halted), not one per trial.
      if (e.state === "skipped" && (e.skipReason === "provider-errors" || e.skipReason === "timeouts" || e.skipReason === "check-errors")) return [];
      if (e.state === "skipped") return [`  skip   ${who} — budget limit reached`];
      if (e.error) return [`  ${e.state.padEnd(8)} ${who}: ${e.error}`];
      // Part of the spend was seen, not all of it: a lower bound, as in the summary table.
      const isFloor = e.costSource === "none" && (e.costUsd ?? 0) > 0;
      const cost = e.costUsd === undefined ? "" : isFloor ? `, ≥${usd(e.costUsd)}` : `, ${usd(e.costUsd)} ${e.costSource ?? ""}`;
      const secs = e.ms === undefined ? "" : `${(e.ms / 1000).toFixed(1)}s`;
      const check = e.check === undefined ? "" : ` · check ${e.check}`;
      const why = e.reason ? ` — ${e.reason}` : "";
      return [`  ${e.state.padEnd(8)} ${who} (${secs}${cost})${why}${check}`];
    }
    case "judge":
      if (e.reusedFrom) return [`  reuse  judge ${e.a} vs ${e.b} · ${e.input}  ← ${e.reusedFrom}`];
      return e.ok
        ? [`  judge  ${e.a} vs ${e.b} · ${e.input}`]
        : [`  judge EVALUATOR_ERROR  ${e.a} vs ${e.b} · ${e.input}: ${e.error ?? ""}`];
    case "score":
      if (e.reusedFrom) return [`  reuse  score ${e.candidate} · ${e.input} · t${e.trial}  ← ${e.reusedFrom}`];
      return e.ok
        ? [`  score  ${e.candidate} · ${e.input} · t${e.trial}`]
        : [`  score EVALUATOR_ERROR  ${e.candidate} · ${e.input} · t${e.trial}: ${e.error ?? ""}`];
    case "budget.stopped":
      return [
        `⚠ budget limit ${usd(e.limitUsd ?? 0, 2)} reached after ${usd(e.spentUsd)} — skipped ${e.skipped.generation} generation(s), ${e.skipped.judging} judgement(s), ${e.skipped.scoring} scoring call(s); this run is partial (see GAPS.md)`,
      ];
    case "run.cancelled":
      return [
        `⚠ cancelled after ${e.dispatched} generation(s) in ${e.step}; ${e.skipped} never got a turn — this run is partial (see GAPS.md)`,
      ];
    case "candidate.stopped":
      return [`  stop   ${e.candidate} after ${e.afterTrials} trial(s): ${e.reason}; its remaining trials are not run (early stop)`];
    case "transport.paused":
      return [`  pause  ${e.consecutive} transport failures in a row — waiting ${Math.round(e.delayMs / 1000)}s before the next probe (${Math.round(e.pausedMs / 1000)}s waited in all)`];
    case "transport.resumed":
      return [`  resume network is back after ${Math.round(e.pausedMs / 1000)}s of waiting`];
    case "transport.gave_up":
      return [`⚠ network still down after ${Math.round(e.pausedMs / 1000)}s of waiting (${e.consecutive} failures in a row) — calls now fail as provider errors`];
    case "run.halted":
      return [
        `⚠ halted ${e.step} after ${e.consecutive} ${haltCause(e.reason)} — skipped ${e.skipped.generation} generation(s), ${e.skipped.judging} judgement(s), ${e.skipped.scoring} scoring call(s); this run is partial (see GAPS.md); fix the network and run --reuse`,
      ];
    case "trials.unanswered":
      return [
        `⚠ ${e.step}: no answer from the provider for ${e.candidates.map((c) => `${c.candidate} on ${c.unanswered} of ${e.inputs} input(s)`).join(", ")} — not counted against them, but the comparison misses those inputs; this run is partial, run --reuse to fill them in`,
      ];
    case "integrity.gaps":
      return [
        `⚠ ${e.gaps} wall-clock gap(s) > ${e.thresholdMs / 60000} min in the trace — host suspended? durations unreliable (see GAPS.md)`,
      ];
    case "step.done":
      return [
        ...summaryLines({
          step: e.step,
          candidates: e.candidates,
          trials: e.rows,
          chosen: e.chosen,
          closest: e.closest,
          firmness: e.firmness,
          firmnessReasons: e.firmnessReasons,
          evidence: e.evidence,
          earlyStopped: e.earlyStopped,
          gated: e.gated,
          ledgerTotal: e.ledgerTotal,
          ledgerSource: e.ledgerSource,
          reusedUsd: e.reusedUsd,
          pairing: e.pairing,
        }),
        `✔ ${e.dir}/ — ${e.trials} trials, ${e.evaluations} evaluator rows, ${e.traceEvents} trace events, ledger total ${usd(e.ledgerTotal)} (${e.ledgerSource}${e.reusedUsd ? `, ${usd(newSpend(e.ledgerTotal, e.reusedUsd))} of it new` : ""}), ${e.firmness === "scorecard" ? SCORECARD_PICK : `recommend ${e.chosen ?? (e.closest ? `none, closest ${e.closest}` : "none")} (${e.firmness})`}${e.html ? ", report.html" : ""}`,
      ];
    case "e2e.arm.start":
      return [`\n▶ ${e.armId} — ${Object.entries(e.assignment).map(([s, c]) => `${s}:${c}`).join(" → ")}`];
    case "e2e.arm.done":
      return [
        `✔ ${e.armId}${e.candidate ? ` ${e.candidate}` : ""}: ${e.success} success / ${e.failure} failure / ${e.undetermined} undetermined${e.lost ? ` — ${e.lost} cut short by the provider or the run stopping: this run is partial (see GAPS.md)` : ""}`,
      ];
    case "e2e.validated":
      return [`✔ e2e validation: ${e.verdict} (${e.firmness}) — ${e.reason}`];
    case "run.done": {
      const picks = e.steps.map((s) => `${s.id}:${s.chosen ?? "none"}`).join(", ");
      const j = e.e2eJudge;
      // The judge informs and the arms' rates decide, so its count is said beside the verdict, never as it.
      const judged = j
        ? ` · end-to-end judge: combination ${j.wins.proposed}, control ${j.wins.control}, tie ${j.wins.tie}${j.notJudged > 0 ? `, ${j.notJudged} not judged` : ""} (informs, does not decide)`
        : "";
      return [
        `✔ ${e.dir}/ — ${e.steps.length} ${e.chained ? "chained" : "independent"} steps · ${picks}${judged} · total ${usd(e.totalUsd)}${reusedSuffix(e.totalUsd, e.reusedUsd)}${e.html ? ", report.html" : ""}`,
      ];
    }
  }
}

/** A sink that writes to stdout. */
export function consoleSink(write: (line: string) => void = (l) => process.stdout.write(`${l}\n`)): RunEventSink {
  return (event) => {
    for (const line of formatEvent(event)) write(line);
  };
}
