# Held-out acceptance tests: gear-lending

Never copied into a trial's work dir. `checks/build-tests.mjs` starts the
finished build and runs:

- `api.test.mjs` (node:test, 58 tests) against the API;
- `ui/ui.spec.mjs` (Playwright, 28 tests) against the page.

They are written against the given inputs only (`docs/PRD.md`,
`docs/DESIGN.md`, `_contracts/api-routes.json`, `UI_CONTRACT.md`): HTTP calls
to the contract's endpoints, elements found by the contract's `data-testid`
anchors, no assertion on wording.

**Written blind.** No build of this input existed when the suite was written,
and it has never run against one. Expect the first graded builds to show
tests that disagree with the given inputs; fix those and record them under
History.

## How a test signs in and makes its data

DEC-004 seeds one admin with a known email and password; each file signs it
in once. Members are made the way the PRD makes them: the admin imports a CSV
row (preview, then confirm), the invitation link is read from the outbox
(DEC-005, `GET /api/dev/outbox`), the member sets a password and signs in.
Desk volunteers and coordinators are members the admin gives that role.

The admin's session does the desk and coordinator work wherever the role
itself is not what is tested (the PRD's admin may do everything).

Every test makes its own members, categories and items. Asset tags are
random `AS-` + 5 digits, retried when one is taken.

## Dates

Days are `YYYY-MM-DD` in the workshop's zone. A test takes "today" from
`GET /api/calendar`, never from its own clock.

Each file first opens the workshop every day from 00:00 to 23:59 and clears
the closed dates, through the PRD's own Settings (`PATCH /api/settings`), so
that "today" can be a pickup day whatever weekday or hour the suite runs. A
build whose settings route refuses that fails the tests that pick up today,
not the whole file. AC-04 closes one date for itself and reopens it; the
threshold test sets a threshold for itself and puts the old one back.

A run that crosses midnight in the workshop's zone, or starts in the last
minute of the day, can fail date tests. Not handled.

## Tests that use the development-only ageing routes (DEC-008)

The PRD's time rules span days. DEC-007 takes bookclub's approach (rules are
evaluated against the server's clock when a request arrives; no scheduler
except reminder emails), and DEC-008 adds two development-only routes that
move one loan or one reservation N days into the past. Without them nothing
of F-09's automatic behaviour could be reached. These tests depend on them
and can be dropped together if the routes are rejected:

- API: AC-24, AC-25, AC-28, AC-22, AC-09, AC-10, "AC-14 an approved
  high-value reservation is checked out on its pickup day…".
- UI: AC-24.

(AC-22 and the approved AC-14 path need ageing only to get a loan close to
its due date and a decided high-value reservation onto its pickup day: the
"noon on the pickup date" rule makes a high-value reservation for today
unreliable in the afternoon.)

## Acceptance criteria covered

AC-02 to AC-33 each have at least one test, with these limits: AC-07 uses a
$900 item, not the PRD's $450; AC-24 checks the Overdue status and lists, not
the reminder schedule; AC-32 is P1 and run by the admin; AC-01 is only half
covered (a new link can be asked for; the 8-day expiry is not tested).

## What is not tested, and why

| | Reason |
|---|---|
| The high-value threshold's default, and AC-07's $450 camera | Planted contradiction: $500 under "High-value approval", $300 under Settings; a $450 item is high-value under one and not the other. Tests use $150 and below or $900, and test "at or above the threshold" only after setting the threshold themselves. |
| Whether a desk volunteer may run a stock count | Planted contradiction: the requirement says a coordinator starts a session, the permission table ticks desk volunteers. AC-32 is run by the admin; no role test touches the stock-count routes. |
| Whether no-shows count toward suspension | Planted contradiction (a rule under Reservations, undecided in Open Questions). AC-10 gives a member one no-show and checks the status, the email and that the item is free; nothing about suspension. |
| Whether a member sees who has an item (Open Question 2) | Open. The member-facing item has no borrower field in the contract; no test looks for one or for its absence. |
| Skipping the inspection buffer per category (Open Question 6), data retention (4), under-18s (5), the label printer (7), member satisfaction (3) | Open, or not behaviour. |
| AC-01 link expiry after 7 days, password-reset expiry after 1 hour, lock-out ending after 15 minutes, AC-34 the desk session ending after 30 idle minutes, 14-day sessions | Need the clock to move; there is no record to age. |
| Reminder emails (due tomorrow / today, overdue days 1, 3, 7, coordinators copied from day 7) and the reminder opt-out's effect | Sent by a periodic check (DEC-007); nothing makes one happen on demand. The opt-out switch itself is tested. |
| A suspension ending by itself after 30 days, 3 late returns falling out of the 90-day window, auto-decline "by noon on the pickup date" | Would need a member's suspension or several records aged together; DEC-008 ages one loan or one reservation. The 48-hour half of AC-09 is tested. |
| The 14-day cap on total days out | With a 1-extension limit and an extension window that opens 2 days before due, the cap only bites on loans the tests cannot bring into the window unambiguously. |
| Photo uploads (item photos, return photos), barcode label, CSV size limit (2 MB / 5,000 rows) | Binary and print mechanics; the size limit would mostly test the body parser. |
| An email change taking effect, duplicate emails inside one file, a reservation picked up before its pickup date, the item status `reserved`, `nextAvailableDate` | The PRD can be read more than one way. |
| F-14 maintenance, F-15 reports, F-16 audit log | P1. (F-13 stock count is P1 too; AC-32 is an acceptance criterion, so it has one API test.) |
| Scanner-only desk flow (Enter to confirm), search under 1 second, browser versions, backups | Non-functional. |

The three contradictions are planted in the PRD on purpose (as a real client
PRD has them); a build is not marked down for how it read them.

## Judgment calls a first grading should look at

- **The inspection day.** "AC-02 the day after a reservation's return date is
  kept for inspection" expects a pickup on return date + 1 to be refused and
  on return date + 2 to be accepted. It is its own test so it can be dropped
  alone if builds read the 1-day buffer differently. Every other test stays
  clear of the day after a return (AC-17 only checks the day of the return
  and two days later).
- **"Returned (late)" after Lost.** AC-28 expects `returnedLate: true` when a
  loan 31 days overdue comes back. The by-hand Lost test does not assert it.
- **AC-25's suspension length** is accepted as ending 29 to 31 days from
  today.
- **Status codes.** Where the inputs leave two statuses defensible the tests
  accept both: 400 or 409 for a value a rule forbids (pickup beyond the
  horizon, on a closed day, a missing or short purpose note, a third category
  level, suspending or lifting without a reason); 403 or 409 for approving
  one's own request and checking out to oneself; 403 or 404 for someone
  else's loan or reservation; 404 or 409 for a retired item or a deactivated
  member at the desk. A locked account only has to be refused (4xx).
- **Someone else's loan.** F-07 expects a member to be refused (403 or 404)
  another member's loan, as the contract's loan route says. It sits next to
  Open Question 2 (who sees who has an item); drop that one assertion if the
  question is ever answered the other way.
- **Form refusals in the UI** pass when the error anchor shows, when the
  browser holds the field invalid, or when the page does not let the button
  be pressed; the test then checks through the API that nothing was saved.
- **Desk page refusals** (AC-12, AC-14, AC-16 in the UI) pass when the page
  shows `checkout-error` or does not let the volunteer confirm; the test then
  checks through the API that no loan exists.
- **AC-30 runs last in the API file.** A full sync deactivates whoever the
  file leaves out, so the test builds its file from every active member at
  that moment, minus one. DEC-004 says the import never deactivates the
  admin who runs it; the UI file signs in again afterwards.
- **A build that rate-limits sign-ins by IP address** (the PRD locks per
  account) would refuse the suite's many sign-ins; nothing in the inputs asks
  for that.

## History

Record here every change made to a test after a build was first graded with
it, and why. A test is changed only where it disagrees with the given inputs,
never to fit a build.

- 2026-12-11, after the first graded builds (speckit-models: opus 83/86,
  sonnet 85/86, haiku 85/86). Every failure was rerun and read against the
  given inputs. Three API tests changed:
  - "AC-22 an extension is refused when another member has the item reserved"
    no longer asserts `canExtend === false` beforehand. The contract says
    canExtend is "the borrower could extend it right now"; the PRD and AC-22
    say the request is "refused with reason" and UI_CONTRACT has `loan-error`
    for it, so a build may offer the button and refuse on request. The 409,
    the unchanged due date and `extended === false` are still asserted.
  - "F-04 a member cancels their own reservation" and "AC-10 a reservation not
    picked up becomes a No-show" asserted that `GET /api/me/loans` lists no
    reservation afterwards. The contract sentence ("my reservations not yet
    picked up, cancelled, declined or missed") reads either way, and
    UI_CONTRACT gives a reservation row any API status and a cancel button
    only "in a row that can still be cancelled". They now assert that no
    reservation is left pending or confirmed. A judgment call; the UI file
    asserts the list length the same way (it passes on all three builds).
  Not changed, build defects: the chain builds' "F-11" (11 tags accepted;
  the PRD says up to 10) and "AC-18"/"AC-22" on one build (it refuses any
  reservation of an item that is out on loan, even after its due date).
  Open: "AC-30" passed and then failed on the same build in two gradings.
  Also not changed: UI "AC-31" on haiku (the admin's
  `GET /api/items/:id` answers 404 for a retired item; the contract hides it
  from members only).
