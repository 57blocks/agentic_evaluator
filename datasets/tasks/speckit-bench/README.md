# speckit-bench

A rerunnable benchmark for [spec-kit](https://github.com/github/spec-kit):
does a preset build as good an app as core, does either beat no spec-kit at
all, and what does each cost? It has
the shape [discussion #2355](https://github.com/github/spec-kit/discussions/2355)
asks for: a fixed input, pass/fail criteria no run can see, tokens per phase,
and one record per run.

spec-kit 1.4.9, Claude integration. One trial is the whole flow in one work
dir, one `claude -p` session per command:

    /speckit-constitution  /speckit-specify  /speckit-plan  /speckit-tasks  /speckit-implement

| Arm | What is laid over the work dir |
|---|---|
| `core-sonnet` | `agents/speckit-1.4.9-core`: what `specify init --here --integration claude --script sh --non-interactive` writes |
| `lean-sonnet` | `agents/speckit-1.4.9-lean`: the same, then `specify preset add lean` (bundled with spec-kit) |
| `bare-sonnet` | nothing: no spec-kit. One session is told to build the product from the same given files, with the demands the flow's prompts make (only what the PRD asks, a test per acceptance criterion, one command to start) |

The model (`claude-sonnet-5-5`) and the starting tree are the same in every
arm, and the prompts are the same in the two spec-kit arms. 3 trials per arm
per input.

To make the two snapshots again, in an empty git repository each:

    sk() { uvx --from git+https://github.com/github/spec-kit.git@v1.4.9 specify "$@"; }
    sk init --here --integration claude --script sh --non-interactive --force   # core
    sk preset add lean                                                          # lean: after the same init

Done again on 2026-12-16, both trees came out the same as the snapshots here,
file for file, except the `installed_at` and `updated_at` times in spec-kit's
own manifests.

The lean preset replaces the five commands' skills with far shorter ones (about
1 KB each against 8 to 19 KB): that is the whole difference between the two
spec-kit arms.

## The inputs

Three fictional PRDs written for this benchmark. Like a real client PRD each
has open questions and a few contradictions it does not flag.

| Input | Size | Domain | Held-out tests |
|---|---|---|---|
| `bookclub-signup` | small: 2 roles, 19 acceptance criteria | a book club's meetings: seats, a waitlist with automatic promotion, attendance, email | 30 API, 16 UI |
| `gear-lending` | medium: 4 roles, 34 acceptance criteria | a workshop's equipment lending: reservations, high-value approval, desk checkout and return, extensions, overdue and suspension, member import | 58 API, 28 UI |
| `clinic-booking` | large: 5 roles, 47 acceptance criteria | appointments across a chain of clinics: text-code sign-in, schedules and slots, booking, rescheduling, waitlist offers, check-in and no-shows, suspended sessions | 80 API, 33 UI |

`fixture/chain/<input>` is what a trial starts from:

| File | |
|---|---|
| `docs/PRD.md` | the requirements |
| `docs/DESIGN.md` | decisions already taken: stack (React + Vite, Express, SQLite, npm), how it runs locally, sessions, the seeded first account, the outbox for email and texts; for gear-lending and clinic-booking also an app clock that tests can set (`/api/dev/clock`, `/api/dev/run-jobs`) |
| `_contracts/api-routes.json` | the API |
| `UI_CONTRACT.md` | page routes and `data-testid` anchors |

Used on its own, spec-kit needs none of the last three: it would choose the
stack, the API and the pages itself. They are given here so that one set of
tests fits every build; without them a failed test could mean "a different
API", not "a worse build". The cost: `/speckit-plan` has fewer decisions to
make than in normal use.

The app clock lets the held-out tests reach the rules that depend on time
(overdue loans, no-shows, waitlist offers that expire, link expiry); without
it most of those acceptance criteria could not be tested.

## The grade

`checks/build-tests.mjs` installs the finished build, runs its `db:fresh` and
`dev` scripts, and runs the held-out tests in
`references/build/_heldout/<input>` (see the README there for what they
cover and leave out). A trial passes when the
app comes up; its score is the share of held-out tests it passes.
agenteval keeps `references/` out of reach while a run is in flight.

`checks/arm-check.mjs` first confirms the trial ran its arm's skills; a trial
that did not is void, not a failure. The evidence of each trial lists minutes,
output tokens and list-price cost per command (also in the work dir's
`.eval-phases.json`). A session's tokens are its own total, subagents
included (`modelUsage` of its last result).

The inputs, the held-out tests and `build-tests.mjs` are the same files as
`speckit-models`' (copied; keep the two in step).

## Running it

Needs Node 22+, `pnpm`, macOS (`run.sh` uses `caffeinate`), `claude`
(Claude Code) signed in through `CLAUDE_CODE_OAUTH_TOKEN`, and once, from the
repository root:

    pnpm install
    (cd datasets/tasks/speckit-bench/checks/heldout-runner && npm ci && npx playwright install chromium)

Then, from the repository root:

    pnpm agenteval check-task datasets/tasks/speckit-bench   # free: validates the task
    datasets/tasks/speckit-bench/run.sh smoke.yaml           # 3 trials: each arm once on the smallest input, no judge
    datasets/tasks/speckit-bench/run.sh spec.yaml            # the 27 trials, then the judge on the apps' code
    datasets/tasks/speckit-bench/run.sh tests-only.yaml      # the 27 trials without the judge: nothing paid in cash

`spec.yaml` needs `OPENROUTER_API_KEY` for the judge (about $7 a round).

`run.sh` keeps the machine awake and, when a usage limit cuts trials short,
waits and resumes, reusing the trials this round has finished. It never
reuses a run that was there before it started: the committed round 1 holds
the same trials and would come back as if new. Add `--reuse` to reuse
everything (to render round 1's report again, for instance). Trials run one at
a time: builds start dev servers on fixed ports.

## Round 1 (2026-12-16)

`runs/speckit-bench-2026-12-16T12-28-10-973Z`: 27 trials, all built an app
that came up. Held-out tests passed, and tokens at list price, per trial:

| Input | core | lean | bare |
|---|---|---|---|
| bookclub-signup (46 tests) | 45, 46, 46 · $2.30 | 46, 46, 46 · $2.23 | 46, 46, 46 · $1.03 |
| gear-lending (86) | 85, 84, 86 · $5.61 | 83, 85, 85 · $4.28 | 86, 83, 86 · $2.70 |
| clinic-booking (113) | 107, 112, 113 · $7.18 | 113, 110, 113 · $5.57 | 113, 111, 111 · $3.20 |
| all 9 trials | 724 of 735 · $45.26 | 727 of 735 · $36.24 | 728 of 735 · $20.79 |

The dollar figure is the mean of the three trials; the last row is the sum.
It is agenteval's: tokens at the catalog's list price, with every cache write
at one rate. Claude Code's own figure for the same sessions is 11 to 12%
higher in every arm ($50.06, $40.63, $23.32), because part of what these
sessions write to the cache is kept for an hour, which costs more. The ratios
between arms are the same on both: lean 0.80 or 0.81 of core, no spec-kit
0.46 or 0.47.

- The three arms pass the same share of the held-out tests (98.5%, 98.9%,
  99.0%). These tests do not separate them.
- No spec-kit costs less than half of core, with the same test results. This
  is the firm part: on each input, every trial without spec-kit cost less than
  every core trial.
- The lean preset cost about 20% less than core in this round, and the same on
  the smallest input. That is within the spread between trials of one arm
  (gear-lending: core $4.46 to $6.72, lean $3.80 to $4.61), so read it as a
  direction.
- No trial read the held-out tests or any file outside its work dir: every
  tool call in the 27 traces was searched for the tests' file names and for
  paths outside the trial.

Mean per command (minutes, output tokens, Claude Code's own cost):

| Input, arm | constitution | specify | plan | tasks | implement |
|---|---|---|---|---|---|
| bookclub-signup, core | 0 · 2k · $0.10 | 1 · 11k · $0.28 | 1 · 9k · $0.25 | 1 · 14k · $0.36 | 11 · 91k · $1.73 |
| bookclub-signup, lean | 0 · 2k · $0.08 | 1 · 9k · $0.20 | 1 · 8k · $0.23 | 1 · 15k · $0.33 | 12 · 94k · $1.78 |
| gear-lending, core | 0 · 2k · $0.10 | 2 · 15k · $0.40 | 2 · 12k · $0.34 | 2 · 23k · $0.53 | 23 · 237k · $4.79 |
| gear-lending, lean | 0 · 2k · $0.08 | 1 · 12k · $0.32 | 1 · 10k · $0.29 | 1 · 15k · $0.35 | 19 · 197k · $3.81 |
| clinic-booking, core | 0 · 2k · $0.10 | 2 · 17k · $0.43 | 1 · 10k · $0.31 | 2 · 23k · $0.54 | 25 · 325k · $6.41 |
| clinic-booking, lean | 0 · 2k · $0.08 | 2 · 16k · $0.45 | 1 · 10k · $0.28 | 2 · 18k · $0.41 | 36 · 248k · $4.86 |

Without spec-kit the one session took 10 minutes, 70k output tokens and $1.16
on bookclub-signup; 20, 166k and $3.02 on gear-lending; 24, 201k and $3.59 on
clinic-booking. In both spec-kit arms implement is most of the cost: the four
planning commands together are $0.84 to $1.38 a trial.

### What a judge sees that the tests do not

The tests do not separate the arms, so a judge (`openai/gpt-6.1-sol`, each
pair in both orders, the first trial of each arm on each input) compared what
the trials left. Verdicts and reasons: `judge/round-1/*.pairs.jsonl`; the
rubrics: `rubrics/judge-*.md`. The comparison of the application code is
part of `spec.yaml`, so a run of it judges the code and its report shows the
result. The documents are judged apart: `agenteval judge
datasets/tasks/speckit-bench/judge-<specify|plan|tasks>.yaml <a copy of the
run, with its work dirs>`. Cost: $8.46, and $7.37 for the second judging of the code. The kept run's `report.html` carries the comparison of
the application code (its "pairwise win rate" column: core 50%, lean 75%, no
spec-kit 25% of 6 comparisons each, a tie counting half); the documents were
judged on copies of the run and are only in the files named here.

Documents, core against lean (winner per input: bookclub-signup,
gear-lending, clinic-booking):

| | |
|---|---|
| spec | tie, core, lean |
| plan | lean, tie, core |
| task list | tie, tie, tie |

Application source and tests ("which would you rather maintain"):

| Pair | bookclub-signup | gear-lending | clinic-booking |
|---|---|---|---|
| core against lean | tie | lean | tie |
| core against no spec-kit | tie | core | tie |
| lean against no spec-kit | lean | lean | tie |

- Core and lean are not separated, on documents or on code.
- The app built without spec-kit won none of its six comparisons, lost three
  and tied three. On the `structure` dimension it lost all six: the judge
  keeps naming the same thing, rules and routes gathered in one or two large
  files where the spec-kit builds have a module per concern. On `tests` it
  lost five of six.
- So the flow buys something these acceptance tests do not measure, at about
  twice the cost. Whether that is worth it is not answered here.

The same code was judged a second time (2026-12-17, by running `spec.yaml`
with every trial reused; `judge/round-1/code-second-judging.pairs.jsonl`).
One of the nine verdicts changed (core against lean on clinic-booking: tie,
then core), and the win rates moved from 75%, 50%, 25% to 67%, 58%, 25%.
The app built without spec-kit again won none, lost three and tied three,
and again lost `structure` in all six.

One judge, not calibrated against human review, one trial per arm per input;
a tie is often the two orders disagreeing. Read it as a direction.

What this does not show: whether the spec, plan and task documents are worth
having for their own sake (review, later changes, a team reading them), which
no test here measures; and how the arms compare on a model weaker than
sonnet-5.5, on a PRD without a given API contract, or on changes to an
existing app. The stack, the API and the page anchors are given to every arm,
so the planning commands have less to decide than in normal use. Three inputs
and three trials: no difference here is tested for significance.

The run is kept without the trials' work dirs, but with each trial's output
and grade, so `--reuse` would find all 27. `run.sh` does not pass it: a rerun
generates and grades everything again.

## Reading it

Three inputs and 3 trials per arm on each: a direction, not a measurement. The
spec declares `decision: scorecard`, so the report shows the arms and picks
none. The judge is the only part paid in cash.
