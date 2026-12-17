# speckit-models

Which model for which [spec-kit](https://github.com/github/spec-kit) step?
The spec-kit install is fixed (1.4.9 core, Claude integration) and the model
changes, one step at a time.

| Step | Commands (one `claude -p` session each) | Candidates | Graded by |
|---|---|---|---|
| `specify` | `/speckit-constitution`, `/speckit-specify` | opus-5.5, sonnet-5.5, haiku-5.5, fable-5.2 | `spec-check`, then a pairwise judge |
| `plan` | `/speckit-plan` | the same four | `plan-check`, then a pairwise judge |
| `tasks` | `/speckit-tasks` | the same four | `tasks-check`, then a pairwise judge |
| `implement` | `/speckit-implement`, `/speckit-converge`, and `/speckit-implement` once more if tasks stay open | opus-5.5, sonnet-5.5, haiku-5.5 | held-out acceptance tests |

Every candidate of a step starts from the same tree. That tree is sonnet's
output of the step before (`fixture/<step>/<input>`, written by `adopt.sh`;
`ADOPTED.md` in it says which run it came from), so a step's result does not
depend on which model did the earlier steps.

After the four steps the whole chain is built twice, sonnet throughout and
each step's pick, and both builds take the held-out tests.

## The inputs

Three fictional PRDs written for this task: `bookclub-signup` (19 acceptance
criteria, 46 held-out tests), `gear-lending` (34, 86) and `clinic-booking`
(47, 113). One spec file each. `spec.yaml` is the three together: the
whole round, and what the dashboard shows for the task. `fixture/specify/<input>` holds what a trial is
given: the PRD, the design decisions, the API contract and the UI anchors. The
last three are given so that one set of tests fits every build.

The held-out tests live in `references/build/_heldout/<input>`; the README
there says what they cover, what they leave out, and every change made to a
test after a run (with the reason). agenteval keeps `references/` out of reach
while a run is in flight.

## The grade

- The three planning checks are deterministic. To pass: the trial ran a
  spec-kit skill (else void), and the step's document exists, has its
  mandatory parts and is not spec-kit's template unchanged. That is a floor.
  What the document holds (every acceptance criterion traced, the given stack
  and contract kept, tasks in spec-kit's format) is the check's score, not
  its pass.
- The pick among those that pass goes by the check's score, then the pairwise
  judge (`rubrics/<step>.md`, both orders of each pair), then cost when the
  judge does not separate the leaders. The report says which decided.
- `build-tests` installs the build, runs `db:fresh` and `dev`, and runs the
  held-out tests. A trial passes when the app comes up; the score is the share
  of tests passed. A test that never reported (the suite was cut short) counts
  as failed. The grade is void, not failed, when a port the build needs is
  held by another process.

Cost is tokens at the list price of the model catalog; the Claude sessions
themselves sign in with `CLAUDE_CODE_OAUTH_TOKEN`. The judge
(`openai/gpt-6.1-sol` through OpenRouter) is paid in cash: about $0.9 per
planning step on the small input and $1.2 to $1.5 on the larger two, each time
a step is judged (the last whole-spec pass judges all three again).

All cost figures price every cache write at one rate; Claude Code's own
figure for the same sessions runs about a tenth higher, since some cache
writes are kept for an hour (measured in speckit-bench's round 1).

Known fault in the cost figures: `agents/speckit-step.mjs` adds up each
result's `usage`, which leaves out what a session's subagents used. The
planning steps do not delegate and are right; implement on the two larger
inputs is undercounted (up to 10x). The session's `modelUsage` in
`.eval-trace.jsonl` has the full count. Fix it before the next round: the
change gives every trial a new version, so nothing is reused after it.

To change in the same pass: the wrapper keeps the judge's and other providers'
keys from the `claude` session by a list of names. It should pass a fixed set
of variables instead. (`build-tests` gives a build a fixed set of variables,
none of them a credential. The kept runs were graded before that change, when
it dropped variables whose names looked like credentials.)

## Running it

Needs Node 22+, `pnpm`, `rsync`, macOS (`run.sh` uses `caffeinate`), `claude`
signed in through `CLAUDE_CODE_OAUTH_TOKEN`, `OPENROUTER_API_KEY` for the
judge, and once, from the repository root:

    pnpm install
    (cd datasets/tasks/speckit-models/checks/heldout-runner && npm ci && npx playwright install chromium)

Then:

    datasets/tasks/speckit-models/run-input.sh bookclub-signup

`run-input.sh` runs the steps in order, adopts sonnet's output after each,
and last runs the whole spec, reusing the steps it ran, to build and grade
the two chains. It never reuses a run that was there before it started. A step whose output is already adopted is skipped. To run a step
again, move away `references/<step>/<input>` and `fixture/<next step>/<input>`,
and the same two for every later step, since their fixtures were built on the
old output. `adopt.sh` refuses a sonnet trial that did not succeed. `run.sh` keeps the machine
awake and waits out a usage limit. Implement trials run one at a time: builds
start dev servers on fixed ports.

## What a rerun gives you

- **The same inputs and the same grading.** The PRDs, the starting tree of
  every step, the checks, the rubrics and the held-out tests are all in this
  directory. So is round 1, under `runs/`; a rerun never reuses it.
- **Not the same numbers.** A model writes a different document and a
  different app each time, and the judge's pick can change between two
  judgings of the same documents. With one trial per cell, a test or two of
  difference between two runs is noise.
- **A fresh clone starts from the committed fixtures.** `run-input.sh` sees
  the three planning steps as adopted and skips them; its last pass (the
  whole spec) still generates and grades every step and both chains. To have
  later steps start from your own run's output instead, see "Running it".
- **Access.** The four models through a Claude Code sign-in (the rounds here
  used Claude Code 2.1.x), and an OpenRouter key that can call
  `openai/gpt-6.1-sol`. Both are read from the environment or from
  `.env.local` at the repository root.
- **Cost and time, per input, one trial per cell.** Judge cash about $3 to
  $4.5. Model use at list price about $34, $67 and $88 for the three inputs
  (it is drawn from the Claude sign-in's usage limit, not billed per token),
  and the larger two take most of a day because implement trials and the
  chains run one at a time.
- **Costs in the report are low for implement** until the fault under "The
  grade" is fixed.

## The kept runs

`runs/` holds round 1, one run per PRD, each with its `report.html`. They are
kept without the trials' work dirs (the built apps and session traces), but
with each trial's output and grade, so `--reuse` would find them. The scripts
do not pass it: a rerun generates and grades everything again.
`COST-CORRECTION.md` in each run says how its implement and chain costs were
corrected for the fault above.

## Reading it

One input per spec and one trial per cell: a direction, not a measurement.
The judge's pick for a step can change between two judgings of the same
documents, so read a pick as "ahead in this round", and the held-out scores as
the firmer evidence.
