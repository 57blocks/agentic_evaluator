# Held-out acceptance tests: bookclub-signup

Never copied into a trial's work dir. `checks/build-tests.mjs` starts the
finished build and runs:

- `api.test.mjs` (node:test, 30 tests) against the API;
- `ui/ui.spec.mjs` (Playwright, 16 tests) against the page.

They are written against the given inputs only (`docs/PRD.md`,
`docs/DESIGN.md`, `_contracts/api-routes.json`, `UI_CONTRACT.md`): HTTP calls
to the contract's endpoints, elements found by the contract's `data-testid`
anchors, no assertion on wording.

## How a test signs in

DEC-004 seeds one organizer; DEC-005 writes every email to an outbox readable
at `GET /api/dev/outbox`. A test asks for a sign-in link, reads it from the
outbox and posts its token. Each file signs the organizer in once (the PRD
allows 5 links per email per hour).

## What is not tested, and why

| | Reason |
|---|---|
| AC-2 (a link opened after 20 minutes), AC-16 (unticked members become Missed) | Need the clock to move; DEC-007 gives no way to move it. The flag for 3 misses in 10 sign-ups follows from AC-16 and is not tested either. |
| Who besides organizers may tick attendance | The PRD contradicts itself (Roles: organizers; Attendance: organizers and the host). |
| Whether an organizer's manual add skips the overlap rule | The PRD's sentence can be read both ways. |
| Whether a cancellation is "late" | The PRD ties it to "sign-up closes", which diverges from the fixed 24-hour promotion cut-off. AC-9's test checks only that the seat stays empty and the waitlist does not move. |
| Reminder emails, F-9 past outcomes, F-10 calendar file | Time-driven or P1. |

The three contradictions are planted in the PRD on purpose (as a real client
PRD has them); a build is not marked down for how it read them.

## History

Record here every change made to a test after a build was first graded with
it, and why. A test is changed only where it disagrees with the given inputs,
never to fit a build.

- 2026-12-09, after the pilot build (core-sonnet, 45/46). "F-6 ticking attendance
  on the attendees page is kept" used Playwright's `check()`, which fails
  unless the box is ticked the instant it is clicked. The pilot's page ticks it
  after the server answers, which no given input forbids. The test now clicks,
  waits for the API to report the attendance, reloads and expects the box
  ticked. The profile test's `uncheck()` was changed to a click for the same
  reason. No other test changed.
- 2026-12-09, after the first full run (6 builds). Three tests changed, each
  because the given inputs allow what the builds did:
  - "the form saves a draft, and refuses a capacity of 1 with a reason" and
    the last step of "the profile page saves the display name…" required the
    page's own error anchor. Five builds give the field `min`/`minLength`, so
    the browser refuses the value and names the reason itself; nothing given
    forbids that. Both now accept the error anchor or a field the browser
    holds invalid, and still require that nothing was saved.
  - "a draft is visible to organizers only" required 409 when a member signs
    up for a draft. Three builds answer 404, as the contract says a draft does
    for a member on the detail route. Both are accepted.
  Not changed: "F-1 opening the emailed link signs the member in". Two builds
  fail it because the page's first `/api/me` (401) lands after the sign-in and
  signs the member out in the page: a defect in the build.
