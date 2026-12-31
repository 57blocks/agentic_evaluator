/**
 * `agenteval run <task>` and `agenteval plan <task>`.
 *
 * One implementation, because they differ in exactly one thing: whether the
 * plan is confirmed. `plan` is `run` that stops after saying what it would
 * cost, and that has to stay literally true — a preview you cannot trust is
 * worse than no preview, since it is the only thing standing between a typo
 * and a bill.
 */

import { runSuite } from "../../core/execute.js";
import { estimateRun } from "../../core/cost-history.js";
import { planWorkflow } from "../../core/plan.js";
import { loadWorkflow } from "../../spec/load-spec.js";
import { findWorkspace, resolveSpecPath, workspaceAt } from "../../core/workspace.js";
import { consoleSink } from "../print.js";
import { jsonSink } from "../json.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { numberFlag, rejectUnknown, stringFlag, UsageError, type ParsedArgs } from "../args.js";
import { processIo, type Io } from "../io.js";
import { liveView, type LiveView } from "../live.js";
import type { RunEvent } from "../../core/events.js";

const KNOWN = ["yes", "html", "json", "plain", "reuse", "reuse-from", "concurrency", "workspace", "no-e2e", "step", "candidate", "early-stop"];

export const RUN_HELP = `agenteval run <task> [options]

  Execute a task: generate, check, judge, score, choose.

  <task>              a task name (smoke-local), a directory, or a spec file

  --yes               actually execute. Without it, run only plans — the same
                      output as \`agenteval plan\`, and nothing is billed.
  --html              also write report.html
  --json              emit one JSON object per event on stdout, instead of lines
  --plain             print one line per event even on an interactive terminal
  --reuse             reuse a prior identical generation (matched on trial hash),
                      failures included: a refusal, a malformed answer, and a
                      timeout that had at least today's limit stay what they
                      were; a provider error is generated again. Judge
                      verdicts and 1–5 grades are reused too, when the judge
                      was already asked the same question; \`agenteval judge\`
                      asks the pairs again
  --reuse-from RUN[,RUN]
                      --reuse, but only from these runs (directory names under
                      runs/): resume your own round without picking up another
                      run's trials, a committed one included. A name that
                      matches no run reuses nothing from it
  --concurrency N     max LLM calls in flight; overrides the spec
  --step ID[,ID]      run only these steps (no end-to-end validation then):
                      re-run one step, or re-grade it with --reuse
  --candidate ID[,ID] run only these candidates (no end-to-end validation
                      then): re-run the ones a fix concerns
  --early-stop        stop running a candidate once a declared gate is out of
                      its reach even if every remaining trial passed (the
                      spec's execution.early_stop); it would be gated out
                      anyway, so the pick is unchanged
  --no-e2e            evaluate each step only: skip a chained workflow's
                      end-to-end validation (GAPS.md says it was skipped)
  --workspace DIR     workspace to resolve <task> and write runs under

  Exits 0 when the run completed, 3 when it completed but the budget stopped
  it early, consecutive provider errors or timeouts halted it (fix the
  network, then --reuse), the provider left a candidate without any answer on
  an input or cut an end-to-end case short (--reuse, once it is back), or its
  durations are unreliable, 1 on failure, 2 on a usage error.`;

export const PLAN_HELP = `agenteval plan <task> [options]

  Say what a run would do and about what it would cost, and do none of it. No
  key is needed and no model is called: the counts come from the spec, the cost
  from this task's earlier runs. A model that has not run on a step yet is
  priced from OpenRouter's public price list, when it can be reached.

  --json              print the plan as JSON
  --workspace DIR     workspace to resolve <task> under`;

/** The spec path a `<task>` argument names, in the workspace the flags select. */
export async function resolveTask(args: ParsedArgs): Promise<string> {
  const target = args.positional[0];
  if (target === undefined) throw new UsageError("which task? (try `agenteval ls`)");
  const dir = stringFlag(args.flags, "workspace");
  const ws = dir ? workspaceAt(dir) : await findWorkspace();
  return resolveSpecPath(ws, target);
}

export async function cmdPlan(args: ParsedArgs, io: Io): Promise<ExitCode> {
  rejectUnknown(args.flags, ["json", "workspace"]);
  const spec = await resolveTask(args);
  const suites = await loadWorkflow(spec);
  const reuse = process.env.EVAL_REUSE === "1";
  const estimate = await estimateRun(suites);
  const plan = { ...planWorkflow(suites, { reuse }), estimate };
  if (args.flags.json) {
    io.out(`${JSON.stringify(plan, null, 2)}\n`);
    return EXIT.ok;
  }
  const emit = consoleSink((line) => io.out(`${line}\n`));
  for (const step of plan.steps) emit({ type: "step.planned", plan: step });
  if (plan.e2e) emit({ type: "workflow.planned", e2e: plan.e2e });
  emit({ type: "cost.estimated", estimate, budgetUsd: suites[0]?.budgetUsd ?? null, reuse });
  emit({ type: "preview.only" });
  return EXIT.ok;
}

export async function cmdRun(args: ParsedArgs, io: Io): Promise<ExitCode> {
  rejectUnknown(args.flags, KNOWN);
  const spec = await resolveTask(args);

  const concurrency = numberFlag(args.flags, "concurrency");
  if (concurrency !== undefined) {
    if (concurrency < 1) throw new UsageError("--concurrency must be at least 1");
    process.env.EVAL_CONCURRENCY = String(Math.floor(concurrency));
  }
  if (args.flags.reuse) process.env.EVAL_REUSE = "1";
  const reuseFrom = stringFlag(args.flags, "reuse-from");
  if (reuseFrom !== undefined) {
    const names = reuseFrom.split(",").map((n) => n.trim()).filter(Boolean);
    if (names.length === 0 || names.some((n) => n.includes("/") || n.includes("\\") || n.includes(".."))) {
      throw new UsageError("--reuse-from takes run directory names, comma-separated, not paths");
    }
    process.env.EVAL_REUSE = "1";
    process.env.EVAL_REUSE_FROM = names.join(",");
  }

  // Watch for the things that make a finished run less than a whole one.
  let partial = false;
  const watch = (e: RunEvent): void => {
    if (e.type === "budget.stopped" || e.type === "integrity.gaps" || e.type === "run.halted" || e.type === "trials.unanswered") partial = true;
    if (e.type === "e2e.arm.done" && (e.lost ?? 0) > 0) partial = true;
  };
  const write = (line: string): void => io.out(`${line}\n`);
  const live = wantsLiveView(args, io) ? liveView() : null;
  const render = live?.sink ?? (args.flags.json ? jsonSink(write) : consoleSink(write));
  const onEvent = (e: RunEvent): void => {
    watch(e);
    render(e);
  };

  const report = await runWithView(live, () =>
    runSuite(spec, args.flags.html === true, {
      yes: args.flags.yes === true,
      onEvent,
      skipE2e: args.flags["no-e2e"] === true,
      earlyStop: args.flags["early-stop"] === true,
      ...(stringFlag(args.flags, "step") ? { steps: stringFlag(args.flags, "step")!.split(",").map((s) => s.trim()).filter(Boolean) } : {}),
      ...(stringFlag(args.flags, "candidate") ? { candidates: stringFlag(args.flags, "candidate")!.split(",").map((s) => s.trim()).filter(Boolean) } : {}),
    }),
  );
  if (report === null && args.flags.yes !== true) return EXIT.ok; // planned, as asked
  return partial ? EXIT.partial : EXIT.ok;
}

/**
 * The redrawn view is for a person watching an executing run. A preview is a
 * handful of lines, and anything that is not the process's own interactive
 * stdout — a pipe, a test's buffer, `--json` — must get lines it can read back.
 */
function wantsLiveView(args: ParsedArgs, io: Io): boolean {
  if (args.flags.json || args.flags.plain || args.flags.yes !== true) return false;
  return io === processIo && process.stdout.isTTY === true;
}

/** Give the terminal back even when the run throws. */
async function runWithView<T>(live: LiveView | null, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } finally {
    await live?.close();
  }
}
