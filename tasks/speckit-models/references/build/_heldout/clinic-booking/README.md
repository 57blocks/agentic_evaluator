# Held-out acceptance tests: clinic-booking

Never copied into a trial's work dir. `checks/build-tests.mjs` starts the
finished build and runs:

- `api.test.mjs` (node:test, 80 tests) against the API;
- `ui/ui.spec.mjs` (Playwright, 33 tests) against the pages.

They are written against the given inputs only (`docs/PRD.md`,
`docs/DESIGN.md`, `_contracts/api-routes.json`, `UI_CONTRACT.md`): HTTP calls
to the contract's endpoints, elements found by the contract's `data-testid`
anchors, no assertion on wording.

**Status: written blind.** No build of this input existed when the tests were
written; they have been syntax-checked and cross-checked against the contracts
(every endpoint, field and anchor they use is there), and never run. Expect to
adjudicate the first builds and record the outcome under History. Until the UI
file has been adjudicated, a `scoring.json` of `{ "score": ["api"], "why": … }`
keeps it out of the ranking while still running it.

## How a test signs in

- DEC-004 seeds one head-office admin (`admin` / `Oakmere-Admin-1`). Each file
  signs it in once and never sends it a wrong password.
- Every other account is made through the API: the admin creates clinics,
  clinic managers and doctors; a manager creates front-desk accounts. Each is
  created with an initial password, signs in and changes it (DEC-006).
- A patient is a new 11-digit phone number: the test asks for a code, reads it
  from `GET /api/dev/outbox` (DEC-005) and verifies it. One code per patient,
  so the PRD's 60-second and 10-a-day limits are never met by accident.
- Each file builds two always-open clinics on first use, with a manager and a
  front-desk account each, and shares them. Every test makes its own doctors,
  sessions, patients and visitors, so tests do not depend on each other or on
  their order.

## How a test reaches a time-dependent state

Nothing waits and nothing moves the clock (DEC-008). A test adds a session
whose slots are already on the needed side of the rule:

| Needed | How |
|---|---|
| inside the last 2 hours before a visit (AC-012, AC-020) | a session today starting 45-90 minutes from now; the patient books it online |
| inside the check-in window (AC-022, the doctor tests) | a session today starting 35-50 minutes from now |
| inside the 30-minute lead time | a session today starting 5-20 minutes from now |
| after the visit time (hand-marked no-show, late check-in, AC-025 to AC-028) | a session today that started 2 minutes ago (DEC-009), booked by front desk on the patient's behalf (DEC-010) |
| 15 minutes after the visit time (AC-023) | the same, started 20 minutes ago |
| more than 4 hours ahead (AC-011, AC-013, waitlist offers) | a session 3 or more days ahead |
| about 5 hours ahead (AC-044) | a session starting 5 hours from now, today or tomorrow |

Sessions are given in the clinics' time zone, which the tests read from
`GET /api/config`.

## When to grade

- **Not between 23:00 and 00:30, clinics' time.** A session has one date, so
  "started a few minutes ago today" does not exist just after midnight, and a
  few "starts within the hour" sessions cannot be placed just before it. The
  tests that need one fail with a message that says so; grade again later.
- **Between 21:45 and 08:10, clinics' time, four tests skip themselves**
  (API: AC-017, AC-018, AC-019; UI: AC-018). They need a freed place to be
  offered at once, and the PRD leaves open what happens to a place freed
  overnight (open question 2). `build-tests.mjs` counts a skipped node:test as
  passed and leaves a skipped Playwright test out of the total, so compare
  builds graded in the same part of the day, or grade by day.
- The clinics' zone defaults to the grading machine's (`CLINIC_TIME_ZONE`).

## What is tested

47 acceptance criteria; 43 have at least one test (AC-019 and AC-039 in part); AC-035, AC-036, AC-038 and AC-046 have none.

| Area | Criteria | Notes |
|---|---|---|
| Sign-in, accounts | AC-001, AC-002, AC-003 | plus the forced password change, the lock after 5 wrong passwords and its unlock, front-desk accounts, role guards |
| Visitors | AC-004, AC-005 | plus validation, one "self", the snapshot kept on an appointment |
| Clinics, doctors | AC-043 | plus search by name and distance, clinic and doctor detail, linking a doctor |
| Schedules, slots | AC-030, AC-031 | plus opening hours, past dates, templates saved and read, whole slots only (the rule behind AC-036), lead time and horizon |
| Booking | AC-006 to AC-010 | plus capacity 2, the notice, the reason length |
| Cancel, reschedule | AC-011 to AC-015 | AC-011 days ahead, AC-012 under 2 hours ahead: see below |
| Waitlist | AC-016 to AC-021 | AC-019 through a declined offer only |
| Front desk | AC-022, AC-027, AC-037, AC-040, AC-042 | plus booking on behalf, the count at other clinics, cancelling with a reason |
| No-shows | AC-023 to AC-026, AC-028 | AC-028 by a clinic manager |
| Doctor | AC-029, AC-041 | plus the order of the list, start and complete, the schedule |
| Suspended sessions (P1) | AC-032, AC-033, AC-034 | |
| Rules, notifications, reports, privacy | AC-039, AC-044, AC-045, AC-047 | AC-039: the setting and "other texts continue" only; plus the 20-texts-a-day limit and first names only |

Tests that stand on a P1 feature are kept apart so that a build without it
loses only them: API "AC-045 …" (reports), "AC-028/AC-042 … audit entry"
(audit log), the four suspension tests (F-103, AC-032 to AC-034).

## What is not tested, and why

| | Reason |
|---|---|
| The self-cancellation cut-off between 2 and 4 hours | The PRD contradicts itself: 2 hours in 6.6.3 and the global rules, 4 hours in AC-011 and AC-012. Tests cancel days ahead (allowed on both readings) or under 2 hours ahead (refused on both), never in between, and never read the rule's default. AC-044 sets the rule to 6 hours itself and puts back whatever it found. |
| AC-036 as written (20-minute slots), the default slot length, a slot length of 20 | The PRD contradicts itself: 20 minutes by default in 6.5 and AC-036, only 10 / 15 / 30 in 8.2. Every test sets the length to 10, 15 or 30, which every reading allows. The rule behind AC-036 (leftover time makes no slot) is tested with 30- and 15-minute slots. |
| Whether front desk or head office may lift a no-show restriction | The PRD contradicts itself: the clinic manager in 6.8; front desk, manager and head office in the permission matrix. A manager lifts (allowed on both readings); a patient and a doctor are refused (on both). |
| AC-035, and anything generated from a template | The PRD contradicts itself on how far ahead schedules are generated ("the third week ahead" and "always at least 14 days"), and the job runs on Sundays at 02:00. Every session is added by hand; templates are only saved and read back. |
| Whether a front-desk cancellation at the patient's request inside 2 hours is a no-show | Open question 1. Front-desk cancellations in tests use another reason and no test looks at no-shows after one. |
| AC-017, AC-018, AC-019 at night | Open question 2 (places freed 22:00-08:00). They skip themselves then; see "When to grade". |
| The appointment number's format | Open question 3. Tests want a non-empty number, different for two appointments. |
| Whether patients see how many places are left | Open question 7. The patient's slot has a state only; counts are read from the back office's view. |
| Whether walk-ins are marked on the doctor's list; what status and slot time a walk-in gets; whether a walk-in needs a full session | Open question 8, or not said. AC-037 fills the session first and looks only at the limit and at online capacity. |
| What remains after an account is deleted; a deletion that succeeds | Open question 5. Only the refusal of AC-047 is tested. |
| AC-019 by timeout, AC-038, the reminder half of AC-039, the 5-minute code, the 15- and 30-minute locks ending, a waitlist entry lapsing, the 24-hour "to handle" alert, the 90-day window, a restriction ending by itself | Need the clock to move; DEC-008 gives no way to move it. |
| AC-046 (an export over 50,000 rows) | Needs 50,000 rows. |
| Report figures | The PRD lets them lag an hour. |
| Who besides a clinic manager manages front-desk accounts | The page says "clinic manager only", the matrix also ticks head office. Only the manager is used. |
| The count shown to a patient after a restriction is lifted | "Records are kept, but the count starts again from 0" can be read both ways for the number shown. The test checks the behaviour: one more no-show after a lift does not restrict again. |
| Workspace totals, appointment search by date range, walk-in page, templates page, doctors page, suspensions page, head-office accounts / departments / doctors pages, P1 pages | Anchors are in `UI_CONTRACT.md`; no UI test. Their rules are tested through the API where the PRD states one. |

The four contradictions are planted in the PRD on purpose (as a real client
PRD has them); a build is not marked down for how it read them.

## Decisions a test leans on

These are in the given `docs/DESIGN.md`, so every build has them, but they go
beyond the PRD's text and are the first place to look if fair builds fail:

- DEC-009: a session dated today may be added after its start time, and a
  period is a label (a "morning" session may run at any hour the clinic is
  open).
- DEC-010: a booking on a patient's behalf is not bound by the 30-minute lead
  time and may take a slot of today that has started. Every no-show test
  (AC-023 to AC-028) stands on this.
- DEC-008: a clock-driven status is applied before a request is answered
  (AC-023 allows 5 seconds all the same).
- DEC-011: a refusal's number or name is in `error.details` under the key the
  contract gives (limit, count, affected, retryAfterSeconds, until, clinicId,
  sessionId, appointmentId, maxDays).
- DEC-007: 11-digit phone numbers, masked as `077****0123`.
- The contract's suspension flow (suspend, then handle, then reverse) and
  "moved" keeping one appointment for the visitor.

## Lessons from bookclub-signup applied here

- A form that must refuse a value may do so with its error anchor, with the
  browser's own validation, or with a button that cannot be pressed; the test
  then checks through the API that nothing was saved.
- No `check()` / `uncheck()`: checkboxes are clicked, the API is polled, the
  page is reloaded.
- After every action the test waits for the API state, not for the DOM.
- Where the contract leaves two statuses defensible (403 or 404 for another
  clinic's or account's thing; 400 or 409 for a date or time the rules refuse)
  both are accepted. Where a request is valid in itself and only a rule can
  refuse it (a locked number, a disabled account), any 4xx is accepted.
- Instants are compared as instants, never as strings.

## History

Record here every change made to a test after a build was first graded with
it, and why. A test is changed only where it disagrees with the given inputs,
never to fit a build.

- 2026-12-11, after the first graded builds (speckit-models: opus 111/113,
  sonnet 109/113, haiku 11/113; chain builds 113/113 and 110/112). Every
  failure was rerun and read against the given inputs. Four UI tests changed:
  - "F-005 a child under 14 booked outside paediatrics gets the notice" and
    "AC-007 when the slot fills before the patient submits" opened
    `/book/:slotId` directly. The API cannot resolve a slot from its id alone
    (`GET /api/slots` needs clinic and date) and UI_CONTRACT makes the slot
    cell the way in, so a build may carry clinic and date from the slot page.
    Both now go through the slot page and click the cell; F-005 retries the
    visitor choice while the page settles on its default visitor: nothing
    in the inputs forbids a page from preselecting a visitor after it loads,
    and the notice is still required once the child is chosen.
  - "AC-016 a patient joins the waitlist" clicked the morning box once. The
    inputs give no initial state for the period boxes (two builds start with
    all three ticked). It now sets the boxes to morning only.
  - "AC-041 the doctor's appointment page" clicked the row's centre. The row
    is "a link to its detail" but also holds the visit buttons, so the link
    may sit inside the row. It now clicks the link in the row, or the row.
  Not changed, build defects: API "F-103" on sonnet (affected appointments not
  flagged toHandle), API "AC-028/AC-042" on sonnet (audit actions not named as
  the contract names them), and haiku's 11/113 (`POST /api/clinics` and 27
  other contract routes missing; 75 tasks left unchecked).
  With the UI file adjudicated, no `scoring.json` is used.
  Known and open: a build that leaves `CLINIC_TIME_ZONE` unset runs in the
  machine's zone, so "AC-018" may skip on one build and run on another graded
  at the same moment (a total of 112 instead of 113).
- 2026-12-15, speckit-models picked chain (haiku, fable, opus, opus), 112/113.
  API "F-011 a phone number gets at most 20 texts a day, the sign-in code
  included" failed with 21 texts in the outbox. Not changed, a defect of the
  chain: PRD 6.10 says "codes included"; the specify step wrote an interim
  choice (A-10) that leaves sign-in codes out of the cap and says it departs
  from the PRD, and the build followed that spec. The PRD is explicit here,
  so the test asserts nothing the inputs leave open.
