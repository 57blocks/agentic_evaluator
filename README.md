# agenteval

English · [简体中文](README.zh-CN.md)

[![npm](https://img.shields.io/npm/v/@57block/agenteval)](https://www.npmjs.com/package/@57block/agenteval)

Pick the right model — or agent, or combination of both — for each step of
your AI workflow, with evidence you can check.

You give agenteval a task: some test inputs, the candidates to compare, and how
to judge them. It runs every candidate on every input, grades the results with
deterministic checks and (optionally) a judge model, and tells you which
candidate to use, why, what it cost, and what it could not observe.

- **Compare** models on one prompt, coding agents on one job, or one agent
  across several models.
- **Grade** with a check you write (any program that exits 0 or 1), a
  TypeScript compile, and/or a judge model from a different vendor.
- **Decide** by explicit gates and an operating mode (`lowest-cost`,
  `highest-assurance`, …), not by eyeballing a leaderboard.
- **Validate workflows**: chain steps, then test the per-step picks end to end
  against a single-model baseline.
- **Keep the evidence**: every run writes its scores, costs, gaps and a
  self-contained `report.html` beside the task. A local dashboard browses them.

## Where to start

| you want to | do this | needs |
|---|---|---|
| see what a finished evaluation looks like | from a clone: `agenteval dash --workspace datasets` ([Datasets](#datasets)) | nothing: no key, no spend |
| build an evaluation for a decision of your own | `agenteval install-skill`, then `/agenteval-new-task` in Claude Code ([Build a task with Claude Code](#build-a-task-with-claude-code)) | Claude Code; a key only when you choose to run |
| try the tool in a minute | `agenteval init my-task && agenteval run my-task --yes --html` ([Quick start](#quick-start-free-offline)) | nothing: offline, free |
| write a task by hand, file by file | [Tutorial](#tutorial-compare-two-models-on-your-own-prompt) | an OpenRouter key, under a cent |
| pick between prompts, or providers, for one model | [Comparing prompts on one model](#comparing-prompts-on-one-model), [Calling a provider directly](#calling-a-provider-directly) | a key for each route |

Whichever path: `agenteval plan <task>` and `agenteval check-task <task>` are
free and say what a run would do before anything is billed, and
`agenteval run` without `--yes` only prints that preview.

## Install

Published on npm as [`@57block/agenteval`](https://www.npmjs.com/package/@57block/agenteval).
Requires Node.js 22 or newer.

```bash
npm install -g @57block/agenteval   # installs the `agenteval` command
agenteval --version
```

Or without installing: `npx @57block/agenteval <command>`. To update, run the
install again; to remove it, `npm uninstall -g @57block/agenteval`.

### API key

Models are called through [OpenRouter](https://openrouter.ai) by default, with
one key: `OPENROUTER_API_KEY`. You only need it for tasks that call models;
`plan`, `init` and offline tasks never do. A candidate can also call Anthropic,
OpenAI or an OpenAI-compatible server directly, with that provider's key (see
[Calling a provider directly](#calling-a-provider-directly)).

```bash
export OPENROUTER_API_KEY=sk-or-...                   # this shell
echo 'export OPENROUTER_API_KEY=sk-or-...' >> ~/.zshrc  # every new shell
echo 'OPENROUTER_API_KEY=sk-or-...' > .env.local       # this directory only
```

A variable already set in your environment wins over `.env.local`, which is
read from the directory you run in. Keep `.env.local` out of git
(`echo .env.local >> .gitignore`). To check the key works:
`agenteval models <task>` sends each model one tiny request (a fraction of a
cent); `--catalog-only` checks the ids and prices without a key.

An agent candidate's own key (e.g. `ANTHROPIC_API_KEY` for Claude Code) is read
by the agent, not by agenteval. On the host it inherits your environment; in a
container, name it in the spec: `env: { ANTHROPIC_API_KEY: "" }` (`""` passes
the host's value through).

## Quick start (free, offline)

```bash
mkdir my-evals && cd my-evals

agenteval init my-task              # creates tasks/my-task/, runnable as-is
agenteval plan my-task              # what a run would do and cost — no key, no model calls
agenteval run my-task --yes --html  # run it
agenteval dash                      # browse tasks and runs at http://127.0.0.1:4173
```

The generated task compares two local stand-in commands and grades them with
a TypeScript compile, so it costs nothing. The run prints where it wrote its
evidence — open `report.html` there, or use the dashboard.

### A real one (about a cent)

```bash
export OPENROUTER_API_KEY=sk-or-...
agenteval init real --models        # two cheap models, a tsc gate, a judge
agenteval run real --yes --html
```

Two models from different vendors write the same small function; `tsc` gates
what they wrote and a judge from a third vendor compares the ones that compile.
The recommendation comes from the gates and the operating mode (here: lowest
cost); the judge's preference is reported beside it, and the report says when
the two disagree. Budget is capped at $0.05.

From here, edit `tasks/<name>/spec.yaml`: swap the models or use your own
agent, add inputs, and raise the trials. See [Writing a task](#writing-a-task).

## Build a task with Claude Code

The fastest way to an evaluation you can trust is to let Claude Code build it
with you. `agenteval install-skill` adds the `/agenteval-new-task` skill to
your workspace; the skill interviews you, writes the files, and proves the
task with the free checks before anything is billed.

```bash
mkdir my-evals && cd my-evals        # or your project: any directory works
agenteval install-skill              # adds .claude/skills/agenteval-new-task/
claude                               # open Claude Code here
```

Then, in Claude Code, start with the decision you need to make:

```
/agenteval-new-task which model should triage our support tickets, and is a cheaper one good enough?
```

What happens next:

1. **The decision.** One sentence on the choice the task informs, what one
   input is, and what a candidate is (a model, or an agent command).
2. **Inputs.** It asks for real cases first (logs, past failures, cases you
   write) and synthesizes only from examples you give it. You read every
   input and sign off.
3. **How right is decided.** A check script, reference answers it must pass,
   and a judge where a script can't see the quality. It runs
   `agenteval check-task` and shows you the check grading real answers; you
   sign off again.
4. **Candidates, gates, budget.** Then the plan, the cost, and one question:
   run it? Nothing is billed without your yes.

You end up with `tasks/<name>/` (spec, inputs, check, references, rubric) and,
once you run it, a report that opens with what the task evaluates. Bring three
to five real examples and a sentence on what makes a case hard; that is what
makes the task worth its numbers. For a pipeline (*which model should run each
stage?*), say so: the skill builds one step at a time with its own sign-offs.

The skill is a copy: after upgrading agenteval, run
`agenteval install-skill --force` to get the new version (it replaces any
edits you made to the copy).

## Tutorial: compare two models on your own prompt

This builds a task from scratch: two models summarise two short texts, a check
script you write rejects summaries that are too long, and a judge compares the
rest. One run costs well under a cent. Every file below is complete — copy
them as they are, then change them.

```
my-evals/
  tasks/summary/
    spec.yaml            what to run and how to decide
    prompts/summary.md   the prompt; {{input}} is replaced by each input
    inputs/release.txt   test case 1
    inputs/incident.txt  test case 2
    rubrics/summary.md   what the judge compares
    checks/length.mjs    the pass/fail gate
```

`prompts/summary.md`:

```
Summarise the text below for a busy reader in at most three sentences.
Keep every number that matters. Reply with the summary only.

{{input}}
```

`inputs/release.txt` and `inputs/incident.txt` hold one text each — paste in
any paragraph you like. Each input is one test case, and every candidate
answers every input.

`rubrics/summary.md` — one numbered item per dimension the judge compares; the
bold names must match `judged_dimensions` in the spec:

```markdown
# summary rubric

Judge two summaries of the same text.

1. **faithfulness** — says nothing the text does not; numbers are right.
2. **coverage** — keeps what a busy reader needs: the main change or event,
   its impact, and the key numbers.
3. **concision** — no filler; shorter wins when both are equally faithful
   and complete.
```

`checks/length.mjs` — runs in each trial's working directory, where
`output.txt` is the candidate's answer. Exit 0 passes, exit 1 fails the
candidate; the JSON it prints is kept as evidence:

```js
import fs from "node:fs";

const text = fs.readFileSync("output.txt", "utf8").trim();
const words = text.split(/\s+/).filter(Boolean).length;
const sentences = text.split(/[.!?](?:\s|$)/).filter((s) => s.trim()).length;
const ok = text.length > 0 && words <= 80 && sentences <= 3;

console.log(JSON.stringify({
  evidence: `${sentences} sentence(s), ${words} words`,
  ...(ok ? {} : { reason: "longer than three sentences or 80 words" }),
}));
process.exit(ok ? 0 : 1);
```

`spec.yaml`:

```yaml
protocol_version: "0.3"
run_name: summary
budget_usd: 0.05                  # hard ceiling for the whole run

workflow:
  control_candidate: deepseek-flash
  steps:
    - id: summarise
      version: "1"
      producer: prompt            # send prompt_file to each model
      prompt_file: prompts/summary.md
      rubric_file: rubrics/summary.md
      test_set:
        id: summaries-v1
        inputs: [release, incident]         # inputs/release.txt, inputs/incident.txt
      candidate_ids: [deepseek-flash, gpt-5-nano]
      required_checks: [length]
      judged_dimensions: [faithfulness, coverage, concision]
      success_criteria:
        mandatory_checks: all     # a trial succeeds when every required check passes (the default when a step has required checks)
      operating_mode: lowest-cost # among those that pass the gates, pick the cheapest
      eligibility:                # gates: fall below one and you are out, with the reason
        minimum_reliability: 1.0
        minimum_required_check_pass_rate: 1.0
      maximum_completion_time_seconds: 120

candidates:
  - id: deepseek-flash
    model: deepseek/deepseek-v4-flash
    provider_route: openrouter
  - id: gpt-5-nano
    model: openai/gpt-5-nano
    provider_route: openrouter

evaluators:
  required_checks:
    length:
      kind: command
      argv: [node, checks/length.mjs]
      version_files: [checks/length.mjs]    # editing the check changes its version
      timeout_seconds: 30
  judge:
    model: google/gemini-2.5-flash          # must be a third vendor
    provider_route: openrouter
    rubric_file: rubrics/summary.md
    methods: [pairwise-swap]                # compare pairs, in both orders

execution:
  trials_per_case: 1
  concurrency: 2

x-harness:                                  # required; repeats the producer
  producer: prompt
  prompt_file: prompts/summary.md
```

Then, from `my-evals/`:

```bash
agenteval models summary --catalog-only   # are the model ids right? free
agenteval plan summary                    # 4 generations, 4 judge calls, $0.05 ceiling; free
agenteval run summary --yes --html        # billed: well under a cent
```

What you get: each model answers each input; `length` passes or fails each
answer; the judge compares the two models' answers on each input; the
recommendation is the cheapest model that passed every gate. The terminal ends
with a table like

```
  candidate       success  check  duels     cost    p50
  deepseek-flash      2/2    2/2    1/2  $0.0001   4.8s
  gpt-5-nano          2/2    2/2    0/2  $0.0010  12.6s
  → deepseek-flash (directional) · total $0.0052
```

— `success` is trials that passed the check, `duels` is pairwise wins,
`cost` is generation cost per success. Open `report.html` in the run directory
it prints, or `agenteval dash`. [Reading a run](#reading-a-run) explains the
words in it.

To let the judge alone decide, see [Judge-only grading](#judge-only-grading).
To put your own program in as a candidate, see
[Command candidates](#command-candidates).

## Samples

The package ships eight sample tasks. Copy one — or all of them — into your
workspace and run it by name:

```bash
mkdir -p tasks
cp -R "$(npm root -g)/@57block/agenteval/examples/tasks/custom-check" tasks/   # one
cp -R "$(npm root -g)/@57block/agenteval/examples/tasks/"* tasks/             # or all eight
agenteval ls                                                        # what you now have
agenteval run custom-check --yes --html
```

Copying keeps their runs in your workspace instead of in the global install.

| sample | shows | needs | cost |
|---|---|---|---|
| `custom-check` | grading with your own check script; wrapping any program as a candidate | nothing | free |
| `chain-offline` | a two-step workflow and its end-to-end validation | nothing | free |
| `docker-sandbox` | the same agent run in a Docker container and on the host; each trial records which | Docker running | free |
| `compare-models` | two real models, a deterministic gate plus a pairwise judge | `OPENROUTER_API_KEY` | capped at $0.50 |
| `compare-prompts` | one model with three prompts (the step's, its own `prompt_file`, a `system`) on eight changelogs, picked by judge preference | `OPENROUTER_API_KEY` | capped at $3 |
| `compare-agents` | Claude Code, OpenCode and pi on the same coding job, graded by behavioural tests | the three agents and their keys; `OPENROUTER_API_KEY` for the judge | agents bill their own providers; judge capped at $1 |
| `compare-agent-models` | one agent (OpenCode) with three models — the model's effect, agent held fixed | OpenCode; `OPENROUTER_API_KEY` | billed by OpenRouter; judge capped at $1 |
| `compare-setups` | concrete agent + model combinations head to head | the three agents and their keys; `OPENROUTER_API_KEY` | agents bill their own providers; judge capped at $1 |

Before a billed sample, look first — both are free:

```bash
agenteval models compare-models --catalog-only   # every model id listed, and its price
agenteval plan compare-models                    # how many calls, the likely cost, and the budget ceiling
```

The agent samples run those agents **unsandboxed on your machine** — read the
warnings in their `spec.yaml` and see [Safety](#safety) first. What an agent
spends on its own provider is invisible to agenteval and its budget.

## Datasets

The repository (not the npm package) holds four evaluation datasets in
[`datasets/`](datasets/README.md): Medicare claim denials, KYC beneficial
owners, contract terms, and agb's own flow. Each has an answer key, the rules
behind it where rules decide the answer, and one finished run, so you can read
its results without paying for a run. From a clone:

```bash
agenteval dash --workspace datasets        # browse the four sets and their reports
open datasets/tasks/*/runs/*/report.html   # or open the reports directly
```

[`datasets/README.md`](datasets/README.md) says what each set evaluates, where
its answers come from, and what its run found.

## Code review

`agenteval code-review` builds a dataset for evaluating code reviewers from a
repository's own history: PRs that shipped a bug a later commit fixed
(escaped), and PRs no fix traced a bug to (clean). It reads the clone and
never writes to it. Item and finding shapes: [docs/design/code-review.md](docs/design/code-review.md).

```bash
agenteval code-review mine ~/src/app --since 2025-06-01 --github owner/app --out mined
# read mined/candidates.md; set "confirmed": true|false in mined/candidates.json
agenteval code-review pick-clean ~/src/app --mined mined --count 20 --out mined
agenteval code-review build ~/src/app --mined mined --clean mined --task tasks/app-review \
  --pin-files main CLAUDE.md docs/review   # optional: the same repo rules in every fixture
```

- **`mine`** — SZZ over the branch's first-parent history: for each fix
  commit (`fix:`, `fix(scope):`, or `--fix-pattern`), the lines it removed
  from code files (not tests, docs, data or lockfiles) are blamed at its
  parent with `-w -M -C`. A pair is kept when the fix removed at most
  `--max-removed-lines` (40), one commit owns at least `--min-owner-share`
  (0.6) of the blamed lines, that commit is not `chore`/`style`/`ci`, and it
  landed through a different PR than the fix. `--github` maps commits to PRs
  with `gh api`; without it each commit is its own unit. Writes
  `candidates.json` (every blamed commit, and a reason per dropped fix) and
  `candidates.md`, a table to read while confirming. Mining again keeps
  `confirmed` marks (a marked pair it no longer finds is reported, and the
  earlier file kept as `candidates.previous.json`). `--prescreen MODEL` (`--prescreen-limit N`) asks a model
  whether each candidate is a real defect: a first pass for the reader, never
  the label.
- **`pick-clean`** — merged PRs in the mined window that no scanned fix
  blamed, minus bots, housekeeping and escaped PRs, drawn with a seed
  (`--seed`, recorded in `clean.json`) and size-matched by changed lines to
  the confirmed escaped PRs. Clean means only "no fix traced a bug to it":
  read its measure as defect claims per clean PR, not a false-positive rate.
- **`build`** — one item per PR in `<task>/items.jsonl` and
  `<task>/fixtures/<id>/`: `repo.bundle` (the PR's base as a root commit plus
  its commits, nothing after its head, so the fix is out of reach) and
  `pr.json`. Only `"confirmed": true` goes in; `--include-unconfirmed` adds
  unreviewed ones (not those pre-screened `not_defect`) and says so in their
  provenance. A candidate's `label` may also say `"knowable": true|false`
  (could a reviewer have known from the PR alone?), which tags the item
  `knowable`, `not-knowable` or, when its defects differ, `partly-knowable`,
  so the report slices them apart; and `"confirmed_by": "<who>"` when
  something other than a person set `confirmed`, so the item's provenance
  reads "confirmed by <who>" and not "human-confirmed". Defect lines are line
  numbers in the PR head. Rebase, squash and
  merge-commit PRs are handled; a PR GitHub lists only part of, or whose
  commits lack the introducer, is skipped with the reason in
  `code-review-build.json`, as are defects whose lines could not be found at
  the PR head (they keep their file). Same inputs, same fixture bytes:
  fixtures are part of trial identity, so a rebuild does not re-run trials.
  `pr.json` takes the PR's title, body, creation time and base branch from
  GitHub as they are when you build. Someone editing the PR's title or body
  later changes the fixture on the next build, and its trials then run
  again. Keep the built `fixtures/` rather than rebuilding when that matters.
  `--pin-files REV PATH...` lays those paths (files or directories), as REV
  has them, over every tree of every fixture, base and PR commits alike. A
  reviewer that reads repo rules (CLAUDE.md, CONTRIBUTING.md, a review
  guide) then reads today's rules on every item, and the PR's diff is
  unchanged. A pinned path is replaced whole, so a file REV no longer has is
  gone from older trees too. A PR that itself edited a pinned path loses
  that part of its diff; `code-review-build.json` lists it under
  `pinned_edited`.

## Concepts

- **Workspace** — a directory with a `tasks/` folder. Commands find it by
  walking up from where you stand; with none found, the current directory is
  the workspace. `--workspace DIR` names one explicitly.
- **Task** — `tasks/<name>/`, self-contained: `spec.yaml` plus the inputs,
  prompts, rubrics, agents and checks it refers to, and its own `runs/`. Copy
  the directory anywhere and it still runs.
- **Step** — one thing being evaluated, e.g. "write release notes". A task has
  one or more.
- **Candidate** — what competes on a step: a model (`model: vendor/name`) with
  its route, settings and, on a prompt step, its own prompt; or a command
  (`adapter: agent-cli`), such as `claude -p` or your own script. Two prompts
  on one model are two candidates.
- **Input** — a test case, `inputs/<id>.txt`. Every candidate runs every input,
  `trials_per_case` times.
- **Required check** — the deterministic gate that decides success or failure:
  a `tsc` compile, or any program you write.
- **Judge** — an optional model that compares outputs pairwise (in both orders)
  and/or scores them 1–5 against a rubric.
- **Recommendation** — per step: which candidates passed the eligibility gates,
  and which one the step's `operating_mode` picks among them.

## Commands

Every command takes `--help`.

| command | does | needs a key? |
|---|---|---|
| `agenteval init <name>` | create a runnable offline task (`--models`: a small real one) | no |
| `agenteval ls` | list tasks, their runs, and what the runs spent | no |
| `agenteval check-task <task>` | before a run: can the task tell right from wrong? (inputs, check, candidates) | no |
| `agenteval plan <task>` | what a run would do and is likely to cost: generations, judge calls, budget | no |
| `agenteval models <task>` | check each model id is listed and reachable, and its price | yes (`--catalog-only`: no) |
| `agenteval run <task> --yes` | execute (without `--yes` it only prints the plan) | if the task calls models |
| `agenteval review <run>` | review a run blind in the dashboard; verdicts go to `runs/<run>/reviews/` | no |
| `agenteval report <run>` | re-render a run's `report.html` (run id or path) | no |
| `agenteval summary <task\|run>... --out FILE` | several tasks on one page: each task's recommendation, and every candidate's trials on every task as one mark per trial, linking each run's report. A task means its latest finished run; a workflow run adds a row per step. Nothing is totalled across tasks, and nothing is written into a run | no |
| `agenteval diff <before> <after>` | did the conclusion change between two runs: the pick, who entered or left the gates, each pass rate split into shared and new inputs, and which shared inputs flipped — same answer graded differently, or a new answer (`--step`, `--json`); in the dashboard, Compare on a run or task page | no |
| `agenteval calibrate <run> --labels FILE` | does the judge's 1–5 score separate answers a person called right from the ones they called wrong: AUC with an input-resampled 95% interval, per judged dimension and per label group, and how often the labels overrule the check | no |
| `agenteval replay <run>...` | decide finished runs again under baseline rules (leaderboard, weighted cost, within q of best) and with grader errors blamed on the model; names the gate each pick fails | no |
| `agenteval code-review mine\|pick-clean\|build` | build a code-review dataset from a repo's history: PRs that shipped a bug a later fix traced back to, size-matched clean PRs, and their fixtures ([Code review](#code-review)) | only for `mine --prescreen` |
| `agenteval install-skill` | add the `/agenteval-new-task` skill for Claude Code to this workspace | no |
| `agenteval dash` | serve the dashboard on http://127.0.0.1:4173 | only to start runs from it |

`<task>` is a task name in the workspace (`my-task`), a task directory
(`./somewhere/my-task`), or a path to a `spec.yaml`.

Useful `run` options: `--html` (write `report.html`), `--json` (one JSON event
per line, for scripts), `--reuse` (reuse identical earlier trials instead of
paying for them again — whole, including their check results, so do not use it
right after changing a check), `--concurrency N`. On an interactive terminal `run --yes` shows a live progress
block; piped, redirected or with `--plain` it prints one line per event.

`plan` reads the spec and counts; it calls no model and needs no key. Per step:

```
▶ <task> / <step> [<producer>] — <candidates> candidates × <inputs> inputs × <trials> trials
  generations N · pairwise P pairs (2P judge calls, up to 3 attempts each) · absolute S calls
  judge <model> · concurrency C · budget $B
  benchmark <mode> · cache <mode> · directional yes|no
```

`pairwise off` and `absolute off` mean no judge call will be made. Then what it
is likely to cost, from this task's earlier runs:

```
  expected cost about $67 (likely $47 to $100)
    may reach its $50 budget before it finishes
    from 1468 earlier trial(s) of these candidates
```

Each candidate and each judge is priced at what it cost on that step before,
and a chain's end-to-end arms are included. A model that has not run on a step
yet is priced on the other candidates' tokens there and OpenRouter's public
price list, which is only a rough guess; the line says so. What nothing on
record can price is named under `not included`, never counted as $0: a command
that does not report its spend, or a judge that has not judged the step. A task
that has never run has nothing to go by, so run it on a few inputs first. The
range is set so that nine in ten of our own recorded runs fell inside it; for a
chain, or with few earlier trials, it is wide, and the figure can be out by a
factor of two. `budget_usd` is still the only ceiling.

Exit codes: `0` done · `1` failed · `2` usage error · `3` finished but partial
(the budget or a halt stopped it, the provider left a candidate without any
answer on an input or cut an end-to-end case short, or the machine slept and
durations are unreliable).

## Writing a task

The [tutorial](#tutorial-compare-two-models-on-your-own-prompt) has a complete
spec; this section is the reference. Run `agenteval plan <task>` after every
edit — it validates the spec and names the field it rejects.

**Before you pay for a run**, run `agenteval check-task <task>`. It calls no
model and needs no key. `--step ID[,ID]` checks only those steps, which lets
a chain be checked one step at a time, as `run --step` builds it:

- **Inputs**: it counts them and flags empty or duplicated ones. It also
  says how far a pass rate can move by chance at that size. With 1 input × 2
  trials the swing is about ±71 points, so aim for 10 or more inputs.
- **Check**: it feeds the required check an empty answer, which must fail.
  It also feeds it a correct answer, which must pass. Put correct answers in
  `references/<input>/` as the files a good candidate would leave, with an
  optional `output.txt`, or in `references/<input>.txt` as the deliverable
  text. A check that passes nothing-at-all, or rejects a correct answer,
  blocks.
- **Candidates**: a declared script that does not exist blocks. A command
  that runs without `image:` gets a warning, because it can read
  `checks/`, `rubrics/` and `references/`.

It exits 1 when anything blocks, and `--json` prints the findings for
scripts.

**Building a task with Claude Code.** `agenteval install-skill` adds the
`/agenteval-new-task` skill, with this README beside it as `reference.md`;
see [Build a task with Claude Code](#build-a-task-with-claude-code).

**Rules `plan` enforces**

- `protocol_version`, `run_name`, `workflow`, `candidates`, `evaluators` and
  `execution` are required.
- `protocol_version` must be `"0.3"`, the only value accepted. The "v0.4" in
  the package description is the protocol whose vocabulary agenteval
  implements; the value a spec declares has not moved with it.
- `evaluators.judge` may be left out when the checks decide every step. A
  spec with none runs no judging method, and is refused if a step is picked
  by `judge-preference`, declares its own `judge` block (other than
  `methods: []`), or `workflow.e2e.judge` is set. `agenteval judge` on its
  runs is refused too.
- The judge's vendor (the part before `/` in the model id) must differ from
  every candidate's, so a judge cannot favour its own vendor's output.
- `x-harness.producer` is required, and must name the producer the steps use
  (see below); with `producer: prompt` it also needs `prompt_file`.
- A step's `required_checks` names checks declared under
  `evaluators.required_checks`, at most one per step.
- Candidate ids are yours to choose; every id in `candidate_ids` must be
  declared under `candidates`.

**Producers** — how a candidate's answer is made:

- `prompt` — each model gets `prompt_file` with `{{input}}` replaced by the
  input's text. Its answer is the deliverable (`output.txt` in the check's
  directory). Use it for models answering in text.
- `codegen` — for code: models are asked for files in ```` ```file:<name> ````
  blocks, which are parsed out and written to disk, so a `tsc` check can
  compile them. Command candidates (below) also use `codegen`: the files they
  leave behind are their deliverable. No `prompt_file` needed.

**Operating modes** — how the pick is made among candidates that passed every
gate: `lowest-cost` (cheapest per success), `fastest-within-cost-ceiling`
(fastest median time under `eligibility.cost_ceiling_per_success_usd`),
`highest-assurance` (highest success rate), `judge-preference` (the judge's
favourite).

**Eligibility gates** — `minimum_reliability` (share of trials that succeeded),
`minimum_required_check_pass_rate`, `minimum_all_trials_pass_rate`,
`maximum_p95_ms`. A candidate below any gate is removed, and the report says
which gate and by how much.

`minimum_all_trials_pass_rate` is pass^k: the share of inputs on which *every*
trial succeeded. Use it with `trials` above 1 when one wrong answer in k is a
wrong answer (security, compliance): a candidate right 9 times in 10 on every
input has reliability 0.9 but pass^2 near 0.8. Off unless declared.

**Scorecard** — `decision: scorecard` on a step (default `pick`) reports
every candidate's results and picks none: no gate, no operating mode, no
early stop. The report leads with the scorecard — per candidate, the
required check's pass rate with its 95% interval (per input), the check's
measures (or its headline numbers, when it declares a `report`), cost and
p50/p95, over every input and per tag and split — then
the per-input comparison, then every failed trial with the check's reason.
`recommendation.json` has `chosen: null` and `firmness: "scorecard"`, and
every view prints "no pick (scorecard)". For a question that is not yet a
choice: how often each prompt version catches an escaped bug, and how noisy
it is. A scorecard step cannot be in an `input_from` chain, whose proposed
combination needs a pick on every step.

### Calling a provider directly

A candidate is more than a model id: its route, settings and prompt are part
of it. The same model through OpenRouter and through its own API are two
candidates, so their cost and latency can be compared.

```yaml
candidates:
  - id: sonnet-or                       # through OpenRouter (the default)
    model: anthropic/claude-sonnet-5-5
  - id: sonnet-direct                   # Anthropic's API; reads ANTHROPIC_API_KEY
    model: claude-sonnet-5-5
    provider_route: anthropic
    price: { input: 2, output: 10, cache_read: 0.2, cache_write: 2.5 }
    generation_settings: { reasoning_effort: low }
  - id: gpt-direct                      # OpenAI's API; reads OPENAI_API_KEY
    model: gpt-5.5
    provider_route: openai
    price: { input: 5, output: 30 }
  - id: deepseek-direct                 # any Chat Completions server
    model: deepseek-v4-pro
    provider_route: openai-compatible
    base_url: https://api.deepseek.com/v1
    api_key_env: DEEPSEEK_API_KEY       # omit for a local server with no key
    price: { input: 1.6, output: 3.2 }
  - id: sonnet-terse                    # a prompt variant of the same model
    model: anthropic/claude-sonnet-5-5
    prompt_file: prompts/summary-terse.md
    system: Answer in at most three sentences.
```

- **`price`** (USD per million tokens) is required on a direct route: those
  APIs report tokens, not cost. The cost is recorded as `estimated`.
- **`generation_settings`** — `temperature`, `max_tokens`, `top_p`, `seed`,
  `stop`, `reasoning_effort` (`low` … `max`). A setting is sent only when
  declared. The Anthropic API accepts no sampling settings, so `temperature`
  and `top_p` are not sent there (`check-task` warns); use `reasoning_effort`.
  OpenAI gets a temperature only when the candidate declares one.
- **`prompt_file` / `system`** — this candidate's template over the step's,
  and a system prompt. Both are part of each trial's identity, so `--reuse`
  never serves one variant's output to another.
- The judge takes the same `provider_route`, `base_url`, `api_key_env` and
  `price`, and the cross-vendor rule reads the vendor from a direct route.
  Its `price` is needed only when something calls it: with `methods: []` on
  every step, no `judge-preference` step and no end-to-end judge, a judge on a
  direct route may leave it out. `agenteval judge` on a recorded run asks for
  it then.
- The judge's `generation_settings` takes `max_tokens` and `reasoning_effort`
  only; its sampling is the harness's. A reply may take 8000 tokens for a
  comparison and 4000 for a grade unless `max_tokens` says otherwise (it then
  applies to both). A reasoning model can spend the whole cap thinking and
  return nothing: such a reply is not asked for again, since the same cap
  would stop it again, and the failed call names the setting to raise.

  ```yaml
  judge:
    model: google/gemini-2.5-pro
    generation_settings: { max_tokens: 32000, reasoning_effort: low }
  ```
- A key is never sent where the spec did not say: `base_url` on the
  `anthropic` or `openai` route (a gateway) needs an explicit `api_key_env`,
  and a `base_url` that is sent a key must be https unless it is loopback.
- `check-task` blocks when a direct route's key is not set.
  `agenteval models` checks only the models called through OpenRouter.

### Comparing prompts on one model

A prompt is part of a candidate, so two prompts on the same model are two
candidates, and a run picks between them the way it picks between models:
the required check gates, the judge compares. The sample `compare-prompts`
([Samples](#samples)) is this on the release-notes task: eight changelogs,
two trials each, capped at $3.

```yaml
workflow:
  steps:
    - id: prd
      producer: prompt
      prompt_file: prompts/prd.md             # the step's template, for any candidate without its own
      candidate_ids: [prd-original, prd-flag-ambiguity, prd-system]
      operating_mode: judge-preference

candidates:
  - id: prd-original
    model: anthropic/claude-sonnet-5
  - id: prd-flag-ambiguity                     # another template, same model
    model: anthropic/claude-sonnet-5
    prompt_file: prompts/prd-flag-ambiguity.md
  - id: prd-system                             # the step's template plus a system prompt
    model: anthropic/claude-sonnet-5
    system: Before writing, list every ambiguity in the brief and say how you resolved it.
```

- A candidate's `prompt_file` replaces the step's template for that candidate;
  `system` goes with every call. Both enter the trial's identity, so `--reuse`
  never serves one variant's output to another, and a candidate that declares
  neither keeps the hash its old trials carry.
- Only a prompt step (`producer: prompt`) takes a candidate-level
  `prompt_file`; `check-task` refuses it on a codegen or agent-cli step. To
  vary what a command candidate is told, make the variant its own command
  (a second `agents/` script, or `claude -p` with another system prompt) and
  declare it as a second agent-cli candidate.
- Prompt, route and settings can vary together: one candidate may set
  `prompt_file`, `provider_route` and `generation_settings` at once, and a
  run may mix such candidates with plain models.
- What a run looks like: sonnet-5 with three prompts on the ten briefs of a
  PRD task, a Gemini pairwise judge, $3.02. The template that asks for every
  ambiguity to be flagged beat the original 8–0 (2 ties) and the system-prompt
  variant 5–0 (5 ties); both variants passed the check 10/10, the original
  9/10. The pick was directional: judge preference, no minimum meaningful
  difference declared.

### Importing a Harbor job

A finished [Harbor](https://harborframework.com) job — one `result.json` and
`agent/trajectory.json` per trial — can be read as an agenteval task with one
run, nothing re-run:

```bash
agenteval import-harbor ~/harbor-jobs/2026-10-27__14-22-13 --into tasks/tb-agents --html
agenteval report tasks/tb-agents <run>       # or open it in the dashboard
```

Each (agent, model) Harbor ran becomes a command candidate, each Harbor task
an input, the verifier's reward the required check (`--threshold`, default
1). A missing reward is an evaluator error, never the candidate's failure
(Harbor's own mean counts it as 0); Harbor's own exceptions (environment,
verifier) are infrastructure, the agent's (timeout, non-zero exit) are the
candidate's. Cost is what the agent reported to Harbor, `estimated`; the
trajectory feeds the agent-activity table. The pick uses the ordinary
selection (`--mode`, default `highest-assurance`) and is written into the
task's spec, which carries the Harbor wrapper `tasks/harbor-spike` uses. A
custom Harbor agent is named by what it calls itself (`agent_info.name`), not
by its import path. The
task can be run afresh with `agenteval run` once one question is settled:
`check-task` blocks it today, because `reward.mjs` treats a trial Harbor
never started as an evaluator error (by design: a missing reward is never
the candidate's failure), while the preflight expects an empty answer to
fail.

### Judge-only grading

With no check, no trial can succeed or fail — the outcome is *undetermined* —
so the `minimum_reliability` and `minimum_required_check_pass_rate` gates would
remove every candidate. To let the judge alone decide:

```yaml
      required_checks: []
      judged_dimensions: [faithfulness, coverage, concision]
      operating_mode: judge-preference   # no eligibility, no success_criteria
# ...
evaluators:
  required_checks: {}
  judge: { model: google/gemini-2.5-flash, provider_route: openrouter,
           rubric_file: rubrics/summary.md, methods: [pairwise-swap] }
```

The judge's favourite is recommended, and the `success` column reads `0/2`:
without a check nothing was measured as right or wrong. Such a verdict is at
most *directional*.

### Human review

A required check says whether an answer is right. It cannot say which of two
right answers is better. For that, review a run blind, in the dashboard:

```yaml
evaluators:
  human:
    instructions: >-                        # what you ask of them, in plain words
      Two plans for the same product. Which would you rather hand to your team?
    rubric_file: rubrics/review.md          # what each point means, and the full rules
    show: [".ab/tasks.json", "*.md"]        # files to compare, in each trial's work dir
    dimensions: [coverage, granularity]     # optional; defaults to judged_dimensions
```

```bash
agenteval review <run>                      # opens the dashboard on the review page
```

The page is written for someone who has never seen this tool. It opens with
your `instructions` and how to review, then shows one pair per screen: what
was asked, and two candidates' answers as **Left** and **Right**. Model names,
cost, time, check results and the input's name are not shown, and the server
does not send candidate names until you reveal. For each pair the reviewer
gives an overall verdict (left, right, tie or both bad), optional verdicts per
dimension, and a note. Shortcuts: `a`/`b`/`t`/`x`, Enter to save, `j`/`k`
to move between pairs. The page stands alone, without the dashboard's links to
the run, and its own words are in the language of your `instructions` (English
or Chinese).

- Write `instructions` in the reviewer's language, one or two sentences: what
  the two answers are, and the question to decide. Do not name the candidates
  or say what you expect. Rewording them later keeps earlier verdicts
  comparable; editing the rubric starts a new rubric version.
- Beside each dimension the page shows what the rubric says about it, from a
  `1. **Name** — …` item or a `## name` section. A rubric in another language
  can keep the dimension's key in brackets: `1. **分类正确（grouping）** — …`
  shows as 分类正确. `check-task` warns when a dimension has no such text, or
  when `instructions` is missing.

Each verdict is saved as you give it, to `runs/<run>/reviews/<you>-<hash>.jsonl`,
one file per reviewer (the hash is of the name). A reload resumes where
you stopped. Pairs where one side failed its check are hidden unless you tick
the box. **Show who wrote what** names the candidates, and makes your verdicts
read-only.

The review page offers every pair, whatever the judge's `pairing`: a judge
that compared only some pairs is checked against you on those it did compare.

`report.html` and the dashboard then show a **Human win rate** column. If a
judge also ran, they also show how often the judge agreed with you. Below 90%
agreement, `GAPS.md` in the report calls the judge uncalibrated. Human
verdicts inform the report and do not change the recommendation. Review works
on runs made before the `human` block was added: it reads the task's current
spec, and stamps the rubric's hash on every verdict.

### Command candidates

Any program can compete:

```yaml
  - id: my-agent
    adapter: agent-cli
    cli:
      argv: [node, agents/run.mjs, "{{input}}"]
```

It runs in a fresh, empty work dir. `{{input}}` is replaced by the test case
(also written to `.eval-input.txt`) and `{{workdir}}` by the work dir's path.
The files it leaves behind are its deliverable; if it leaves none, its stdout
is, and a `kind: command` check reads it as `output.txt`. A command on a
checked step that leaves nothing for the check to read did not complete
(`malformed`, with the reason): no file and nothing on stdout, or no file
where the check reads files only (`tsc`, `findings-match`). What it wrote to
stderr is kept in the log, never read as the answer. It must exit 0: a non-zero exit is recorded as a failed attempt (with the
exit code as the reason), even if it left files behind. Relative paths resolve
against the task directory. The judge reads every file it left; when that is
a whole project, `evaluators.judge.show` (globs such as `[README.md, "src/**"]`)
narrows what the judge reads, and what the report shows, to those files, minus
any the input's fixture already held and the command left as they were. The
check still gets every file. Use `x-harness: { producer: codegen }`. Add
`image:` to run it in Docker (see [Safety](#safety)); `agenteval init` and the
`custom-check` sample are working examples.

`--reuse` matches a trial on the candidate's declaration, not on the code its
command runs: fix a bug in `agents/run.sh` and the old result still comes
back. List the files that make the command what it is under
`cli.version_files` (task-relative, like a check's): their content is hashed
into the trial's identity, so editing one makes every trial of that candidate
a new one.

```yaml
    cli:
      argv: [sh, agents/run.sh, chat, --model, deepseek-v4-pro]
      version_files: [agents/run.sh, agents/chat.mjs]
```

agenteval cannot see what a command spends, so its cost is recorded as
unobserved: `unobserved` in the tables, `null` per success, named in
`GAPS.md`. An end-to-end arm with such a step can lose on cost, when what was
seen is already too dear, but never win on it; short of that a `lowest-cost`
chain is `not-validated`. A command that knows its spend can report it. Declare
`reports_usage: true` under `cli:` and have the command write
`.eval-usage.json` in its work dir:

```json
{ "cost_usd": 0.0727, "prompt_tokens": 60180, "completion_tokens": 4070 }
```

Declare it only for a command you trust to write that file. The agent under
evaluation can write to its work dir too, so an agent you run directly could
price itself. A wrapper that copies the figure from a harness it ran, as
`tasks/harbor-spike` does with Harbor, is the intended use. The figure is
recorded as `estimated`, and `GAPS.md` names the candidates that reported
their own cost.

An agent tool's own cost figure assumes its own vendor's prices (claude
prices any model it does not know at Opus rates). To have agenteval do the
pricing, declare `reports_usage: tokens`, have the command report tokens only,
and give the candidate the `model` it runs (an OpenRouter id, priced from the
OpenRouter catalog) or a `price` (USD per million tokens) for a direct
provider:

```yaml
  - id: deepseek-v4-pro
    adapter: agent-cli
    price: { input: 1.32, output: 3.96, cache_read: 0.044 }   # or: model: deepseek/deepseek-v4-pro-0813
    cli:
      argv: [node, agents/run.mjs, deepseek-v4-pro, "{{max_cost_usd}}"]
      reports_usage: tokens
      env: { ANTHROPIC_API_KEY: "${DEEPSEEK_API_KEY}" }
```

```json
{ "prompt_tokens": 1200, "completion_tokens": 3400, "cache_read_tokens": 81000, "cache_write_tokens": 9000 }
```

A command that exits non-zero fails its trial whatever the check says. When
the command is a harness with verdicts of its own (its gates, its verifier),
declare `exit_code: ignore` on the step (or on the candidate's `cli`): the
exit code is kept as evidence and the check decides. `combine` and `judge`
apply it to runs recorded before it was declared.

A command whose provider can fail it (a subscription's usage limit, an
outage) can say so: declare `provider_error_exit: 75` under `cli:` and have
the command exit with that code. The trial is then a provider error: not
graded, out of the denominators, counted toward the run's halt and generated
again by `--reuse`, whatever `exit_code` says. Undeclared, no exit code
excuses a trial.

A command run on this machine inherits your HOME, and with it your personal
setup: skills under `~/.agents` or `~/.codex`, your git identity, shell rc
files. A harness that lists installed skills will offer yours to the
candidate, and nobody else can reproduce the trial. Declare `home: isolated`
under `cli:` and each trial gets an empty HOME of its own, without the
variables that point back into yours (`CODEX_HOME`, the XDG dirs, what
pnpm/npm export about the script that started agenteval). The Playwright
browsers, the pnpm store, npm's cache and Docker's client config are kept, so
nothing is downloaded again; a git identity (`agenteval`) is written so the
agent can commit. A command check takes the same `home: isolated`, so a
check that runs the harness's own linter sees what the candidate saw. Both
are part of the identity: changing one generates (or regrades) again. It
keeps your setup out of the trial; it is not a sandbox, since the command can
still read any path it names. `cli.image` is the boundary for that.

A command can also leave its **trace**: how the agent worked between input
and output. Declare `trace: atif` under `cli:` and have the command leave
`.eval-trace.json`, an ATIF document (Harbor's Agent Trajectory Interchange
Format, which Harbor writes for every trial as `agent/trajectory.json`;
`tasks/harbor-spike` copies it). agenteval reads it into turns, tool calls
and per-turn tokens: counts on each row of `scores.jsonl` (`agent`), the
turn list under `traces/`, and an "Agent activity" table in the report. A
field the format has no notion of (ATIF records no retries) is null, never
0; a trace that cannot be read is named on the row (`agent_error`); a
command stopped on its time limit still has its trace read, marked
`killed`. Declaring `trace` does not change a trial's identity, so `--reuse`
still serves earlier runs. Without it, `GAPS.md` says the agent's activity
was not observed. The file itself stays in the trial's folder under `checks/`,
and a trial's page in the [dashboard](#dashboard) shows it step by step.

A command that runs `claude -p` directly declares `trace: claude-code` and
tees `--output-format stream-json --verbose` into `.eval-trace.jsonl`
(`tasks/agb-flow/agents/agb-step.mjs` does). That stream also carries retries,
permission denials, context compactions and each tool call's verdict, and
its closing totals serve as the usage report, so `reports_usage` is not
needed; its cost is claude's own estimate, recorded as `estimated`. The
deployment label comes from the stream too: `cli/anthropic-subscription`
for a subscription login, `cli/anthropic` for an API key.

One stream can hold several closing results: a session its background
subagents wake again prints one each time, and a command can run several
sessions. Each session's last total counts, and the sessions add up. When the
agent went on working after its last total (it was stopped, or crashed), what
is known is kept as a lower bound and the cost source is `none`. A trace over
64 MB is not read.

An agent its provider refused or failed (a usage limit, an outage) did not
fail the task: the trial is a `provider_error`, as for a model candidate. It
is not graded, does not count against the candidate, and runs again on
`--reuse`, also when the command then hung until its time limit. Claude's
stream says so by itself; a request the API rejected as malformed or too
large (400, 413, 422) stays the agent's own failure, since it may have built
it that way. ATIF v1 has no field for how a run ended, so a wrapper says it
in the document's root `extra`: `ended` (`finished`, `max_turns`,
`max_budget`, `error` or `provider_error`) and, with the last one,
`provider_error` with the provider's words.

`prompt_tokens` is input not read from or written to a cache. A step's
`max_cost_per_trial_usd` is handed to the command as `{{max_cost_usd}}` and
`EVAL_MAX_COST_USD`, with the model's price as `EVAL_MODEL_PRICE` (JSON, per
million tokens) so a wrapper can convert the cap into its tool's units;
agenteval cannot stop an agent mid-run, so the command enforces it. `${NAME}`
in `env` is read from the environment (or `.env.local`) when the command
starts, so the spec and the run's records never hold the secret;
`check-task` blocks when one is not set.

### Check scripts

A `kind: command` check runs in the trial's work dir: the candidate's files,
plus `output.txt` (the deliverable), `input.txt` (the test case) and
`meta.json` (`{step, candidate, input, trial}`). For a `prompt` model
`output.txt` is its answer as text; for code and command candidates it holds
the files as ```` ```file: ```` blocks, so read the files themselves.

When a command candidate declares `cli.trace` and finished, `trace.json` is
there too: how the agent worked, in the same shape the report reads
(`turns`, `tool_calls[{name, ms, failed}]`, `retries`, `ended`, …). A check
can then grade the path as well as the result: that the tests were actually
run, that no tool off limits was used, that the agent did not loop on one
failing call. Apply such rules only when `trace.json` is there and grade the
deliverable alone when it is not: a model candidate never has one, and
`check-task` probes the check with an empty answer and no trace, so a check
that cannot do without one blocks its own task. That the trace was missing
is already on the trial's row. For the oracle probe, a reference dir may
carry its own `trace.json`, which is copied in with the rest.

The common rules need no script. A check of either kind can carry `trace:`
rules, judged after the check itself on every candidate that declares
`cli.trace`:

```yaml
evaluators:
  required_checks:
    task-tests:
      kind: command
      argv: [node, checks/task-tests.mjs]
      trace:
        tool_used:                     # per tool: at least min, at most max calls
          - { name: Bash, min: 1 }     #   the agent actually ran something
          - { name: WebFetch, max: 0 } #   and never went to the web
        tool_order:                    # first call of one before first call of the other
          - { first: Edit, then: Bash }
        max_tool_calls: 60
        max_turns: 40
        max_repeated_failures: 3       # no tool failing more than 3 times in a row
```

A rule the trace breaks fails a passing check, and the evidence names it
(`trace rule: Bash called 0 times, min 1`). A candidate without `cli.trace`
is graded on the deliverable alone and its evidence says so; one that
declared a trace and left none is `not_evaluated`, undetermined rather than
failed. `max_repeated_failures` needs a format that records whether a call
failed: Claude Code's stream does, ATIF does not, and `check-task` warns
when a rule cannot be judged for a candidate, or when no candidate on the
step declares a trace at all. The rules are part of the check's version, so
editing them on a command check regrades reused trials on `--reuse` like
editing the script does, without running the agents again.

Exit `0` passes, exit `1` fails the candidate; anything else — a crash, a
timeout — is recorded as an evaluator error, never blamed on the candidate.
Print `{"evidence": "...", "reason": "..."}` and both are kept with the trial.
Add `"score"` (a number from 0 to 1) when the check measures how much of the
deliverable it accepted — held-out tests passed, requirements covered — and
not only whether it passed: `{"evidence": "held-out 41/44", "score": 0.93}`.
Pass/fail still decides success and the gates. The score is shown under the
required-check column, and in `highest-assurance` it breaks a tie between
candidates with the same pass rate, before the judge; it decides only when
every compared candidate has one.
Add `"measures"` to report counts that are neither a verdict nor a share —
comments a review posted, claims it made: `{"evidence": "...", "measures":
{"comments": 3, "defect_claims": 1}}`. Names are lower snake case (up to 40
characters), values finite numbers; anything else is dropped, never an
error. Measures are descriptive only: no gate, mode or score reads them.
The report shows them per candidate, over every input and per tag and split:
the mean over each input's graded trials, then the mean over inputs, with a
95% t-interval over the per-input means. A measure only some inputs report
is averaged over those inputs. `agenteval diff` prints each candidate's
means in both runs.
Add `"parts"` when the verdict is made of several things the check looked
for, each passed or not — the fields of a form, the known defects of a PR:
`{"parts": [{"id": "deadline", "pass": false, "label": "the appeal
deadline", "tags": ["hard"]}]}`. An `id` names the same part on every trial
of that input; `label` and `tags` are optional. Parts are descriptive too.
The report lists every part with each candidate's passes over graded
trials, and gives a pass rate per part tag, with a 95% interval counted per
part. An input's tags cannot give that: an input holding two kinds of part
would count both under each of its tags.

A check with more than a few measures can say which ones a scorecard leads
with, in a `report` block:

```yaml
evaluators:
  required_checks:
    triage-check:
      kind: command
      report:
        headline:
          - { label: Fields right, measure: fields_right, of: fields, by_slice: true }
          - { label: Notes per answer, measure: notes }
        slice_groups:
          - { title: Difficulty, tags: [normal, hard] }
        parts:
          title: Every field
          tag_groups:
            - { title: Difficulty, tags: [normal, hard] }
        input_groups:
          - { tag: claim, title: Claims, pass: every field right }
          - { tag: empty, title: Empty forms, pass: nothing invented }
```

Each headline becomes a column of the scorecard, in place of every measure
on one line (they all stay in the measures section):

- With `of`, it is a share: the measure summed over graded trials, out of
  the other measure summed, shown as `13/39 · 33%`. Its 95% interval is
  Wilson's, counted per input.
- Without `of`, it is the mean over inputs, with its t-interval.
- `measure` and `of` each take one name, or a list that is summed.
- `tag` keeps only the inputs carrying that tag. A headline no candidate
  has a value for (a tag the test set does not use) is left out.
- `by_slice: true` adds a table of that headline per tag and split.
  `slice_groups` orders those tags under titles; tags in no group are
  folded under "Other slices".

- `parts` titles the parts section and orders the parts' tags in groups.
- `input_groups` splits the per-input table by tag, each table under what
  a pass means there. Use it when a pass is not the same thing on every
  kind of input.

Under the columns, the scorecard says for each headline whether any two
candidates differ: an exact two-sided sign test over inputs at 0.05, not
adjusted for the number of pairs. "No difference shown" means the test set
could not show one, not that there is none.
`version_files` hashes the script into the check's version, so editing it
shows up in the evidence. `kind: tsc` with `scaffold_dir: scaffold` instead
compiles the produced TypeScript against `scaffold/tsconfig.json`.

### Code review checks (`findings.json`, `kind: findings-match`)

A reviewer under test leaves `findings.json` in its work dir: an array, or
`{"findings": [...]}`. A command candidate writes the file itself. A model
candidate on a `codegen` step returns it as a ```` ```file: findings.json ````
block. A `prompt` step yields only text, so it has no `findings.json`. Each
finding:

```json
{"file": "src/a.ts", "start_line": 40, "end_line": 42,
 "category": "calculation", "severity": "high",
 "message": "…", "blocking": true, "producer": "security-reviewer"}
```

`message` is required. No `file` makes it a PR-level finding. Lines are in
the PR head version of the file, and `end_line` defaults to `start_line`.
`severity` is one of critical, high, medium or low. `category` comes from
the taxonomy below or is free text. A finding that breaks these rules is
dropped and counted, never an error.

The item's `expected` in `items.jsonl` (written to `references/<id>.txt`)
says what the review should find:

```json
{"kind": "defect", "source": "escaped",
 "defects": [{"file": "src/a.ts", "start_line": 40, "end_line": 42,
              "category": "calculation", "severity": "high",
              "description": "…", "fix_commit": "abc1234", "fix_diff": "…"}]}
```

or `{"kind": "clean", "note": "…"}`. Categories: calculation, logic, crash,
state, data, security, privacy, accessibility, concurrency, resource, ui,
other. Tag items `escaped`, `seeded` or `clean`, plus category and severity,
so the report's slices read each kind separately.

The matcher is built in, with no script to write:

```yaml
evaluators:
  required_checks:
    caught:
      kind: findings-match
      line_tolerance: 3          # default 3
      require_category: false    # default false
      llm_fallback:              # optional
        model: google/gemini-3.1-pro-preview
        provider_route: openrouter
        judge: ambiguous         # default; `all` makes location a hint (below)
```

- On a defect item, a finding catches a defect when the files are equal
  (compared after NFC normalization, with no leading `./`) and the line
  ranges overlap, widened by `line_tolerance` on each side. With
  `require_category`, the categories must also be equal (case aside). A
  finding on the defect's file but away from its lines, or one with no lines
  or no file, is ambiguous. Only ambiguous findings go to `llm_fallback`, in
  one call per item. Without a fallback they stay unmatched. The item passes
  when every defect is caught, and the evidence states a partial catch.
- `llm_fallback.judge: all` puts every finding to the fallback against every
  defect, still in one call per item, and only its matches catch. A comment
  that merely sits on the defect's lines no longer counts (a naming nit on
  the faulty line is not a catch), and one in another file that names the
  fault does. Use it when defect ranges are wide, as mined ones are: a fix's
  lines can span a whole rule. The `caught_on_location` measure keeps what
  location alone would have said, so the two readings can be compared. The
  grade then rests on the fallback: calibrate it before trusting the rate.
- A defect is one fix. `code-review build` writes an entry per file a fix
  touched, so entries that share a `fix_commit` are one defect with several
  places. It is caught when a finding catches any place, and the fallback
  sees it once, with all its places. Entries without a `fix_commit` are
  separate defects.
- On a clean item, the review passes when no finding claims a defect. A
  finding with `blocking: true` is a claim, and one with `blocking: false`
  is not. When `blocking` is absent, the fallback classifies the finding.
  With no fallback it counts as a claim, and the evidence says so.
- No `findings.json` fails the trial ("no review"). It never passes as a
  clean review. A `findings.json` that is not JSON also fails. A missing or
  malformed `expected`, or a fallback that still fails after 3 attempts, is
  an evaluator error.
- The evidence names each defect's location, or its places when a fix
  touched several, and says whether it was caught on location or by the
  LLM, and by which finding. Every decision is also
  written to `findings-match.json` in the trial's kept work dir. The record
  keeps defect locations but never a description or fix, because a later
  trial can read `runs/`.
- The version covers the options and the fallback's model, route and
  prompts. Changing any of them regrades reused trials on `--reuse`, from the
  `findings.json` each trial left.
- `check-task` hands the check the review a perfect reviewer would leave:
  each known defect becomes a blocking finding on its own lines, and a clean
  item gets `[]`. The check must pass that review and fail an empty one, and
  neither probe calls the fallback.

The check reports these measures:

| measure | items | what it counts |
|---|---|---|
| `findings`, `invalid_findings` | all, when a review came | valid findings, and dropped ones |
| `no_review` | all, when none came | 1: the trial left no readable `findings.json` |
| `defects`, `caught` | defect | known defects (one per fix), and how many were caught (0 when the trial left no review) |
| `matched_deterministic`, `matched_llm` | defect | findings that matched a defect on location, or through the LLM (each finding counted once) |
| `caught_on_location` | defect, with `judge: all` | defects some finding sits on, whatever it says |
| `unmatched_findings` | defect | findings that matched no defect |
| `knowable_defects`, `knowable_caught` | defect, when the answer key says | defects a reviewer could have known, and how many of those were caught |
| `defect_claims` | clean, when a review came | findings that claim a defect |

`findings-match` has a `report` of its own (declare one to replace it). A
scorecard (`decision: scorecard`) leads with these numbers per candidate:

- **Knowable defects caught**: `knowable_caught` out of
  `knowable_defects`. Left out when no defect says whether it was knowable.
- **Defects caught**: `caught` out of `defects`, over every trial.
- **Defect claims per clean item**: the mean of `defect_claims`.
- **Precision on defect items**: matched findings (`matched_*`) out of
  those plus `unmatched_findings`. It uses the defect-only measures, not
  `findings`, because clean items report `findings` too. Without a
  fallback, it is a lower bound.
- **Findings per review**: the mean of `findings`.

Defects caught and defect claims are also shown by source (escaped,
seeded, clean).

The check reports each defect as a part (`D1`, `D2` … in the answer key's
order), tagged with its category, severity and, when the answer key says,
`knowable` or `not-knowable`. **Every known defect** in the report lists
them all with each candidate's catches over its trials, and gives the catch
rate per category, severity and knowability from the defects themselves.
The item's own tags would count an item's every defect under each tag, so
they stay folded under "Other slices".

**Defect claims on clean items** ranks the clean items by how many claims
they drew and, on opening a row, shows the comments that were counted. It
is read from the `findings-match.json` each trial leaves, so it needs
`checks/` beside the run. Clean means no later fix traced a bug to the PR,
not that it has none, so read the noisiest ones before calling them false
alarms.

The per-input table is split in two, because a pass means different
things: on a defect item, every known defect caught; on a clean item, no
finding claims a defect.

A review that never came (a crash, unreadable JSON) fails its trial. On a
defect item every defect counts as missed. On a clean item it reports no
`defect_claims` and no `findings`, so "claims per clean item" and "findings
per review" are means over the reviews that exist: a reviewer that crashes
half the time does not look half as noisy.

**What a reviewer under test can read.** An item's id is the input it is
handed and its fixture's directory, so `build` names clean items like any
other. Two things are not sealed when candidates run on the host without
`cli.image`:

- The check leaves `findings-match.json` in each trial's kept directory
  under `runs/`. It holds no description or fix, but it does hold each
  defect's file and lines and whether the item is clean, and a later trial
  could read it.
- `code-review-build.json` and whatever `--mined` directory sits inside the
  task say which items are clean and what the defects are.

`check-task` warns about candidates that run without an image. Give them
`cli.image`, or keep the mining directory outside the task, when the
reviewer is not yours to trust.

The fallback reads text written by the reviewer it is grading. Each finding
reaches it as one JSON object on one line, so a comment cannot pose as the
answer key, a verdict or another finding, and a message is cut at 4,000
characters. This narrows what a reviewer can do to the grader; it does not
make an LLM immune to being talked round, which is one more reason to
calibrate it against people.

The fallback's calls do not count toward the run's cost or `budget_usd`.
`agenteval calibrate` cannot yet check the fallback against human labels.
It calibrates the absolute judge's 1–5 scores, and refuses a run without
them. Its labels are per answer, while the fallback decides per finding
and defect pair. Three things are missing to enforce the ≥ 90% agreement
gate before the fallback is trusted:

- labels per finding and defect pair;
- a calibrate mode that reads the decisions in `findings-match.json`;
- a gate that uses the result.

### Saying what a task evaluates

A report opens with what was evaluated, so a reader who never saw the spec
knows what the numbers mean. Four optional fields carry it:

```yaml
description: "Which model triages a denied Medicare SNF claim correctly? 30 synthetic claims …"
workflow:
  steps:
    - id: triage
      description: "Decide why a claim was denied and what to do next."
      test_set:
        id: claim-denials
        labels_file: checks/manifest.json   # { "cd-001": { "tags": ["hard", "span-dates"], "split": "holdout" } }
evaluators:
  required_checks:
    triage-check:
      kind: command
      description: "Root cause, next action and deadline match the answer key."
```

Add `caveats`, a list at the top of the spec, for what a reader must keep
in mind (a judge nobody calibrated, labels no person confirmed). The report
lists them under the description as **Read these numbers with care**.

`description` heads the report as **What it evaluates**; a step's
`description` stands beside the step's id wherever it appears (a workflow's
step cards, a step's report), so name steps for what they do and say it there;
a check's `description` replaces its version hash under **How success is
decided**; with `labels_file`, the report adds **Results by input tag**: the
required check's passes per candidate for each tag and split. All of these
and a check's `report` are frozen into the run's `manifest.json`. `agenteval report` on a run made before they existed
reads them from the task's current spec and says so on the page.

### A test set as one file

When each input is a text and its answer fits in a line, write the whole set
as one JSONL file instead of `inputs/`, `references/`, a labels file and an id
list:

```yaml
test_set:
  id: revenue-questions
  items_file: items.jsonl      # inputs: [q-001, q-007] beside it runs a subset
```

```jsonl
{"id":"q-001","input":"What was enterprise net revenue in Q3 FY2026?","expected":{"q3_net_revenue_usd":4210000},"tags":["ordinary"],"split":"dev"}
{"id":"q-002","input_file":"packets/q-002.txt","expected":{"q3_net_revenue_usd":3980000},"tags":["source-conflict"],"split":"holdout"}
```

Each line needs an `id` and exactly one of `input` (a string, or any JSON
value) and `input_file` (a task-relative file, read as it stands: for inputs
too long to read inside a line). `expected`, `tags` and `split` are optional;
other keys, such as `provenance`, are ignored.

Loading the spec writes the items out as `inputs/<id>.txt` and
`references/<id>.txt` — a string as itself plus a newline, anything else as
JSON indented by two plus a newline — so checks, review and the report read
the files they always have. The items file is the source: edit it, and the
files written from it are rewritten. A written file changed by hand after
the items file is never reverted in silence, and a reference whose line has
no `expected` is never deleted: in both cases loading fails and names it. While candidates run, the
items file is unreadable along with `references/`, because it holds the
answers. For now an items file is for single-step tasks, and it replaces
`labels_file`.

`expected` is the reference answer in the sense `check-task` uses: it is
handed to the check as the deliverable text (`output.txt`), and the check must
pass it. During a run the check reads it as the answer key, from
`$EVAL_REFERENCES_DIR/<id>.txt`. For a `prompt` model the two line up — its
answer is text. A command candidate's deliverable is the files it leaves, so
its check reads those during a run and `output.txt` when `check-task` probes
it with the reference.

### Workflows

A task can have several steps, each evaluated on its own inputs. Add
`input_from: <earlier step id>` to chain them: the run then also executes the
whole chain twice — once with `control_candidate` on every step, once with each
step's recommended candidate — and reports whether the combination beats the
single model. The `chain-offline` sample shows this.

In the chain, a step's input is the previous step's output, rendered as text.
For agents whose next stage needs the project itself, add `handoff: workdir`
to the chained step: its work dir then starts with the files the previous step
left, and its input text stays the root input's.

An input can also be a starting state: with `fixture_dir: fixture` under
`test_set`, `fixture/<input>/` is copied into a command candidate's work dir
before it starts (its contents are part of the trial's identity, so editing a
fixture is a new trial). Several steps can then share input names, one
fixture each; `references/<step>/<input>` takes precedence over
`references/<input>`. A command candidate is told where it is through
`EVAL_STEP`, `EVAL_INPUT` and `EVAL_CHAINED` (`1` when its work dir was handed
over), so one command can serve every step; a check finds the fixture's path
as `fixture` in `meta.json`.

A whole chain can be far costlier than any one step. `workflow.e2e` bounds it:

```yaml
workflow:
  control_candidate: opus
  e2e:
    inputs: [demo-todo]        # run the chain on these root inputs only
    final_checks: [app-gates]  # grade the chain's end product with this check
```

`e2e.steps.<step>` (`max_cost_per_trial_usd`, `maximum_completion_time_seconds`)
raises a step's limits in the arms only, where it may do far more than on
its own inputs. `final_checks` replaces the last step's own check in the chain only: a step
evaluated on its own inputs (one task, say) and a chain's delivery (every
task) usually need different checks. `e2e.judge` (`rubric_file`, and
optionally `show` and `dimensions`) compares the two arms' deliveries case by
case, pairwise; like a step's judge it informs, and the gates decide.

The two arms are compared on what the operating mode ranks: cost per
successful workflow, median time, or in `highest-assurance` reliability. Arms
level on reliability are then told apart by the `"score"` the chain's last
check reports, as a step's candidates are: two builds that both came up are
not equal when one passes 45 of 46 held-out tests and the other 6 of 37. That
takes a score on every case in both arms; level on both, the control is kept.
A declared `minimum_meaningful_difference` between 0 and 1 applies to both: a
smaller gap in reliability counts as level and goes on to the score, and a
smaller gap in the score keeps the control.
In the other modes the score does not decide, but a combination adopted with a
lower one is reported as such.

A chain cut short by the provider (a usage limit, an outage) or by the run
stopping (budget, halt, cancel) is not the arm's failure. It is left out of
reliability, and the arms are compared over the cases both of them finished.
When the missing cases decide whether an arm passes the gates, the verdict is
`not-validated`; otherwise it stands, but never as firm. Either way the run
says how many cases are missing and why, and exits `3`. `run --reuse` keeps
the steps' results and runs both arms again.

The report's **Where the chains stopped** section says which step to look at:
for each arm, how many cases passed every step, and the rest grouped by the
step they stopped at and the reason its check gave. A check that prints a
short `"reason"` naming the mistake, not the case, makes those groups useful.
It is where a chain stopped, not always the cause: what a step's own check
misses shows up at a later step.

Steps differ in what to judge and how hard they are to run. A step can carry
its own `judge` block (`rubric_file`, `methods`, `pairing`, `votes`, `show`,
`dimensions`; the judge model stays `evaluators.judge.model`) and its own
`concurrency`. `--concurrency` on the command line overrides both.

### Comparing fewer pairs

`pairwise-swap` compares every pair of candidates on every input, two judge
calls a pair. That grows with the square of the field: 12 candidates on 7
inputs is 462 pairs and 924 calls. `pairing` (on `evaluators.judge`, or on a
step's own `judge` block, which wins) picks fewer:

| `pairing` | pairs an input, n candidates | 12 candidates × 7 inputs |
|---|---|---|
| `all-pairs` (default) | n(n−1)/2 | 462 |
| `reference`, or `{ scheme: reference, reference: <id> }` | n − 1 | 77 |
| `swiss`, or `{ scheme: swiss, rounds: R }` | at most R · ⌊n/2⌋ | 168 (R = 4) |
| `knockout` | n − 1 | 77 |

```yaml
evaluators:
  judge:
    model: google/gemini-2.5-flash
    rubric_file: rubrics/summary.md
    methods: [pairwise-swap]
    pairing: { scheme: swiss, rounds: 4 }
```

- **reference** compares each candidate with one reference candidate. Leave
  `reference` out and it is `workflow.control_candidate`. Pick a reference you
  expect to be among the strongest, not a weak baseline: every candidate that
  beats a weak reference on every input gets the same score, and the pick then
  falls to the tie-breaks. When the reference is the control candidate (the
  default), it also wins exact ties, as the control always does, so a judge
  that ties often favours it. A run that leaves the reference out (`run
  --candidate`) judges no pairs, and records each one as not judged and why.
  On an input where the reference has no output, or one early stop skipped,
  every pair there goes unjudged.
- **swiss** plays `rounds` rounds per input, ⌈log₂ n⌉ by default, at most
  n − 1. In simulation (12 candidates, 7 inputs, a noisy judge) the default
  found the best candidate 75% of the time against 77% for all-pairs, at 36%
  of the cost; the order of the whole field needed about n/2 rounds to come
  close. Treat that as a guide, not a guarantee: it depends on the judge. A
  count set on `evaluators.judge` is capped at n − 1 for a smaller step; one a
  step sets itself is refused above it. Round one pairs the top half of the
  seeding with the bottom half. Each later round pairs candidates with similar
  records who have not met yet. With an odd field, one candidate sits each
  round out; round one's bye moves one place up the candidate list per input,
  so nobody sits out every input's first round. Past about n/2 rounds a round
  may not pair everyone without a rematch; it then keeps rematches to the
  fewest it finds and does not judge them (the judge would read the same two
  outputs again), and the two sit that round out. So even n − 1 rounds need
  not compare every pair.
- **knockout** is single elimination with byes for the top seeds. A tied
  match sends the higher seed through, and so does a match the judge failed
  to decide, so a judge that often disagrees with itself across the order
  swap turns many matches into seed draws. A knockout finds a winner when
  the judge is decisive; it says little about the order below the final. A
  candidate that lost its only match to the champion has no verdict against
  anyone else, so the fit leaves it near the middle of the field. Of the
  cheaper schemes, Swiss is the safer default.
- Tournaments (swiss, knockout) are seeded in an order shuffled per input,
  the same every time for the same input name. Seeding every input in list
  order would let list position sway the result.
- A candidate with no output on an input sits that input's tournament out. It
  is not charged a loss.
- `pairing` takes effect only where `pairwise-swap` runs, and on
  `agenteval judge`, which compares pairs on any step. An inherited pairing a
  step cannot satisfy (a reference it lacks) is ignored on a step that runs
  no pairwise judging. A step of two candidates has one pair, so every scheme
  is all-pairs there.
- If a budget stop, halt or cancel ends judging mid-tournament, the rounds
  left are never scheduled; `GAPS.md` names each input cut short and the
  rounds it played.
- A combined run (`agenteval combine`) with any source that compared only some
  pairs, and still contributes a verdict, is ranked on the Bradley-Terry fit.

Each match is still judged in both orders. Under any scheme but `all-pairs`,
candidates face different opponents, so a raw win rate would favour an easy
draw. The judge's standing becomes a **Bradley-Terry score** instead: the
expected share of wins against the rest of the field, fitted from every
verdict, with a tie counting half, and a weak prior that keeps an unbeaten or
winless candidate's strength finite. `judge-preference` ranks on that score,
the `highest-assurance` judge tie-break uses it, and the report's judge
column, its per-dimension table's order and the end-of-run summary show it.
Under `judge-preference`, when the pick and the runner-up never met, the
recommendation says whether the fit or a tie-break put them in that order.
`GAPS.md` and the manifest
(`judge.pairing`) record the scheme. `plan` counts the pairs the scheme
compares, an upper bound when a candidate has no output on an input or a
Swiss round skips a rematch.
`agenteval judge` uses the same pairing.

A judge asked the same question twice does not always give the same answer: on
our recorded runs about 6% of repeats changed the overall verdict, always
between a win and a tie, never to the opposite winner. `votes: 3` beside `pairing` (1, 3, 5, 7 or 9;
default 1) judges every pair that many times. A candidate wins the pair, or a
dimension, with more than half of the votes; anything less is a tie. It
multiplies the pairwise bill by the same number, and `plan` counts it. The
report and `GAPS.md` then say how often the judge gave the same answer every
time, moved between a win and a tie, or named both candidates, and each duel
shows its votes. With one vote they say this was not measured. Raising `votes`
and running `--reuse` asks only for the votes still missing.

A long run that dies part way is resumed with `agenteval run <task> --yes
--reuse`: every trial is journaled the moment it finishes
(`trials.partial.jsonl`), and `--reuse` takes finished trials from there as
well as from completed runs, so only the unfinished ones run again. The
judge's verdicts and 1–5 grades are kept the same way: one is reused when the
judge was already asked the same question, meaning the same outputs, rubric and
dimensions put to the same model, endpoint and settings, and it is asked again
when any of those changed or the judge failed. A reused row names its run in
`reused_from`, and `GAPS.md` counts them. Runs recorded before this have no key
to match on, so their pairs are judged once more. To get a second opinion
instead, `agenteval judge <task> <run>` always asks the pairs again.

A run's ledger keeps what its evidence cost to make, reused results included,
so cost per success means the same in both runs. What was *spent* counts them
once: `budget_usd` never charges a run for what it reuses, and `agenteval ls`
and the dashboard's totals count it in the run that paid, or, when that run is
not listed (deleted, or cut off), in the run that carries its results. A chained
run's total includes its end-to-end arms and the judge on what they
delivered. The terminal and the report show both amounts, as in
`$0.2117 new, $0.1517 reused from earlier runs`.

### How much to trust a result

Every verdict carries a confidence:

- **firm** — all of:
  - `execution.minimum_meaningful_difference` is declared (the smallest gap
    you consider real). Its unit follows the operating mode: in
    `highest-assurance` it is a share (0–1) — reliability, required-check pass
    rate and check score within it of the best count as equal, so the next
    tier (the judge, then cost) decides; in `lowest-cost` it is dollars per
    success and in `fastest-within-cost-ceiling` milliseconds, the saving a
    candidate must make over the step's `control_candidate` to replace it;
  - every eligibility gate still holds at the low end of the chosen
    candidate's 95% (Wilson) interval, counted per input. 30 of 30 is
    consistent with a true rate of 0.89, so a gate of 1.0 is never firm;
    a perfect record clears 0.95 from 73 inputs and 0.9 from 35;
  - in `highest-assurance`, the chosen candidate beats the runner-up on an
    exact sign test over inputs (an end-to-end verdict tests whichever decided
    it: success, or the last check's score);
  - the candidates that passed the gates were run on the same inputs and
    trials. A budget stop, a halt or a cancel leaves trials unstarted one at
    a time, so the last input can reach one candidate and not the others;
    the reasons then say who ran what, and `--reuse` finishes the rest;
  - the mode is not `judge-preference`.
- **directional** — otherwise: enough to look at the evidence, not to decide.
  Most small runs are directional, and `judge-preference` always is; the report
  lists why, and its "How sure" section shows the intervals. `run` prints the
  same evidence under each step's table, and `agenteval report <run>` prints
  it for a finished run.
- **needs review** — no candidate passed the gates, so nothing was recommended.
- **scorecard** — the step declared `decision: scorecard`: nothing was picked
  by design, and the page compares instead of deciding.

Raise `trials_per_case` to see how stable a candidate is; add inputs to see how
general.

## Reading a run

Every run prints the directory it wrote, `tasks/<task>/runs/<runId>/`. Open
`report.html` there, or find the run in `agenteval dash`. Read it top down:

1. **The verdict** — the recommended candidate, the operating mode that picked
   it, and its confidence (firm / directional / needs review; see
   [How much to trust a result](#how-much-to-trust-a-result)).
2. **Selection** — each eligibility gate in order: who it removed, with the
   number that removed them, and who was left. *Gated* means removed by a gate.
3. **Candidates** — per candidate: trials that succeeded, checks passed,
   pairwise record, cost per success, median time.
   **Per input** below it puts the candidates side by side on each input:
   required-check passes k/n and the check's measures, inputs where the
   candidates differ first; open a row for its trials, with what the check
   said and the opening of each answer.
4. **Judge** — what the judge preferred, per dimension, with its reasons. It is
   reported beside the recommendation, not inside it: unless the mode is
   `judge-preference`, the judge does not choose, and the report says when it
   disagrees with the pick.
5. **Evidence** — every trial's answer exactly as the judge saw it, and the
   check's evidence and reason.
6. **Not observed** — what this run could not measure, recorded as unknown
   rather than guessed (`GAPS.md`).

Words you will meet:

- **success / failure / undetermined** (a trial) — succeeded means every
  required check passed; with no check it is undetermined. A candidate that
  exits non-zero, times out or returns nothing failed to *complete*
  (`malformed`, `timeout`, `refusal`), which is also a failure. One its
  provider failed (`provider_error`) is undetermined, not a failure.
- **evaluator error** — a check or the judge itself broke; never counted
  against the candidate.
- **control candidate** — `control_candidate`: the baseline. In a single step
  it breaks ties; in a chained workflow it is the single-model arm.
- **pairwise, both orders** — the judge compares A with B, then B with A. If
  the two disagree on a dimension, that dimension is a tie. "Output A/B" in the
  judge's text is the pair's first/second candidate, as the report labels them.
- **pairing** — which pairs the pairwise judge compares (`judge.pairing`).
  Every pair by default; see [Comparing fewer pairs](#comparing-fewer-pairs).
- **cost source**: `provider-reported` is what OpenRouter billed.
  `estimated` is priced from tokens, or self-reported by a command through
  `reports_usage` or its trace. `none` means not observed: a command
  candidate that reports nothing, or whose trace covers only part of the
  work. Its cost per success is undefined, never $0.

| file | holds |
|---|---|
| `report.html` | the page above; self-contained, opens without a server |
| `recommendation.json` | the gates, who each removed, the pick and its reasons |
| `summary.json` | per-candidate rates, with numerators and denominators |
| `scores.jsonl` | one row per trial: completion, outcome, check evidence and reason, cost |
| `evaluations.jsonl` | one row per check or judge call — the judge's per-dimension reasoning is here |
| `ledger.json` | cost by component: generation, judging, scoring, retries |
| `manifest.json` | exactly what ran: spec, prompt, rubric and check hashes, models, judge |
| `GAPS.md` | what this run could not observe |
| `trace.jsonl` | one event per model call, without prompt text |
| `raw/` | each candidate's deliverable, one file per trial |

A multi-step run has one such directory per step, plus `workflow.json` and,
when chained, `e2e-validation.json` at the root. `agenteval report <run>`
rebuilds `report.html` from these files (by run id or path); no number changes.

## Dashboard

`agenteval dash` serves the workspace at http://127.0.0.1:4173 (`--port` to
change it; `--workspace DIR` to serve another folder, e.g.
`--workspace datasets` or `--workspace examples` in a clone). The home page lists tasks, their latest verdicts and total spend;
a task's page shows its runs, its test plan read back from `spec.yaml`, and
its files; a run's page opens each step's report. Runs that were
combined into another (`agenteval combine`) are folded under the combined run,
which is listed at the time it was combined; the task's latest verdict is
read from it, not from a part.

**Open** beside a trial, on a run's Trials tab or in a report's "Every trial"
table, shows that one trial: how it was graded and why, what it was given and
answered, and, for a command that left its trace, each thing the agent did with
what came back. Buttons step through the trials that did not succeed. Reading a
few of them is how you tell a wrong answer from a wrong check or an unfair
task. The page reads the files a run keeps on your disk (`raw/`, `checks/`), so
it works for earlier runs too, and it is not part of an export.

From a task's page you can also start a run: it first shows the plan and the
budget, and runs only after you confirm those numbers. Stop the dashboard with
Ctrl+C.

To show it to someone who doesn't run agenteval, export it:

```bash
agenteval dash --workspace datasets --export ~/Desktop/agenteval-dashboard
```

The folder opens by double-clicking `index.html`, with no server and no
install, and looks and navigates like the live dashboard: every task, run,
report and evidence table as it is at export time. It is read-only: no runs,
no reviews, no single-trial pages, and a banner says when it was exported. Zip
the folder to send it; the four datasets come to about 12 MB.

## Controlling cost

- Run `plan` first. `run` without `--yes` is the same preview, so a typo cannot
  bill you.
- `budget_usd` is enforced: once spend reaches it, the run stops starting new
  work, records what it skipped, and exits `3`.
- `execution.early_stop: true` (or `run --early-stop`) stops running a
  candidate once a gate is out of its reach even if every remaining trial
  passed: with a 0.9 gate over 300 trials, at the 31st failure; with 1.0, at
  the first. It would be gated out anyway, so the pick does not change. On the
  kyc and claim datasets this would have saved about 40% of generation spend.
  The stopped candidate's rates cover only what it ran, and `GAPS.md` lists
  who stopped where. `plan` then shows generations as an upper bound.
- A network outage pauses the run instead of failing it. A single call
  retries a transport failure (network error, 408/409/425/429, 5xx) twice, a
  second or two apart. When three failures arrive back to back across calls,
  every call waits at a shared gate (5 s, then 10, 20, 40, 60 s between
  probes) until one gets through; waiting there spends none of a call's own
  retries, and trial durations exclude it. After `execution.outage_wait_seconds`
  of waiting in one outage (default 600; 0 turns pausing off) the gate gives
  up and calls fail as provider errors; the next call that gets through arms
  it again. `GAPS.md` records every pause.
- Consecutive provider errors halt the run. After
  `execution.max_consecutive_provider_errors` trials in a row ended at the
  transport or the gateway (default 10; `null` turns it off), nothing new is
  started: in-flight calls finish, every unit not started is counted, `GAPS.md`
  says so and the exit code is `3`. Provider errors sit outside every
  candidate's denominators, so no rate is wrong, only partial; fix the
  network and `run --reuse` to finish. Check failures, refusals and empty
  completions are candidates' results and never count.
- Consecutive timeouts halt the run too, since an outage that black-holes
  requests shows up as `timeout` after the step's ceiling rather than as a
  provider error. A timeout can also be a slow model's own result, so it
  counts only in a streak of unanswered calls (timeouts and provider errors,
  nothing answered in between) that reaches
  `execution.max_consecutive_timeouts` (default 10; `null` turns it off) and
  has at least two candidates timing out in it: one slow model cannot trip
  it, even beside a stray provider error, and a step
  with a single candidate never is. The timeouts in that streak stay in this
  run's rates, and `GAPS.md` says so; `run --reuse` generates them again
  instead of keeping them. Reused trials never count toward either halt.
- A required check that cannot grade halts the run as well: once
  `execution.max_consecutive_evaluator_errors` trials in a row end in
  `evaluator_error` (default 10; `null` turns it off), nothing new is started,
  since every further generation would be paid for and left unscored. Only a
  pass or a fail resets the streak. The usual cause is the check's program
  going missing mid-run (a `git checkout` in the run's working tree), so run
  billed tasks from a worktree whose branch will not change. `run --reuse`
  grades an `evaluator_error` trial again even when the check is unchanged,
  without paying for the generation. When the run a trial is reused from kept
  none of its files, they are looked for in the run that one reused it from,
  and so on back to the run that generated it.
- `methods: []` plus command-only candidates make a task free.
- With many candidates, `judge.pairing` cuts the pairwise bill from n(n−1)/2
  pairs an input to n − 1 (reference, knockout) or R·⌊n/2⌋ (R Swiss rounds):
  see [Comparing fewer pairs](#comparing-fewer-pairs).
- `agenteval models <task> --catalog-only` catches a mistyped model id for free.
- On macOS, run billed tasks under `caffeinate -i`. If the machine sleeps, the
  run detects the gaps, says so in `GAPS.md`, and exits `3`.

## Safety

- A command (`agent-cli`) candidate runs **on your machine as you** — your
  files, network and credentials. To run it in a Docker container instead, add
  `image:` to its `cli:` block. Only the work dir is writable; a script the task
  ships (`agents/...`) is mounted read-only, and `checks/` is not mounted. The
  network is off unless you set `network:`, and only the variables you list in
  `env:` are passed in. Every trial records whether it was isolated. The
  `docker-sandbox` sample shows both ways side by side.
- Every trial, and its check, runs in a temp dir outside the workspace, so a
  project with no config of its own never picks up the workspace's (a
  `vite.config.ts`, a `tsconfig.json`). What it left is copied under the run
  as evidence, without `node_modules` or `.git`.
- While a run is in flight the task's `references/` is unreadable, so a
  command candidate cannot read the answers; a check that grades against them
  finds a private copy at `$EVAL_REFERENCES_DIR`. This stops an agent that
  goes looking, not one set on breaking out: `image:` is the real boundary.
- A command runs as its own process group. A timeout stops the whole tree
  (the agent and whatever it started), as does Ctrl+C on agenteval. A
  command that prints a lot is not stopped: the last 2 MB of its output are
  kept. Files over 2 MB, or binary, are not read back as its answer; the
  trace names them.
- Check scripts and `tsc` always run on your machine. Declare only checks you
  would run yourself.
- An agent's own spending is invisible to agenteval unless its command
  reports it (`reports_usage`); unreported, it shows as unobserved. What is
  reported counts against `budget_usd`, end-to-end arms included: past the
  budget no new trial starts. One already running finishes, so cap each
  trial too (`max_cost_per_trial_usd`).
- The dashboard listens on 127.0.0.1 only and has no authentication.

## Troubleshooting

| symptom | what to do |
|---|---|
| `OPENROUTER_API_KEY is not set` | export it or put it in `./.env.local`; `plan` and `models --catalog-only` need no key |
| `no spec found for "..."` | you are outside the workspace holding it — `cd` there, pass `--workspace`, or give the task's path |
| `x-harness.producer is required` | add `x-harness: { producer: prompt, prompt_file: ... }` (or `codegen`); see [Producers](#writing-a-task) |
| `evaluators.judge is not declared, and ...` | something in the spec asks for a judge: declare `evaluators.judge`, or take the named judging out |
| `judge ... shares a vendor with candidate(s)` | pick a judge from a vendor none of the candidates use |
| every candidate gated: `required-check pass rate undefined (0/0)` | the step has no required check; add one, or use [judge-only grading](#judge-only-grading) |
| every trial `skip ... budget limit reached` | `budget_usd` is too low — it must be above 0, even for a free task |
| a candidate shows `evaluator_error` | your check crashed or exited with something other than 0/1 — the check's fault, not the candidate's |
| a candidate `malformed` with `exited with code N` | the command candidate exited non-zero, so the trial failed; its check still ran on what it left, and the evidence is in the report |
| exit code `3` | the run finished but is partial: read its `GAPS.md` |
| a model fails mid-run | run `agenteval models <task>` after editing candidate ids |

## Development

Working on agenteval itself — architecture, tests, the evidence format — is
covered in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 57blocks
