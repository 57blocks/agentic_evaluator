# DESIGN: Gearshelf

Decisions already taken for `docs/PRD.md`. They are fixed. The API is in
`_contracts/api-routes.json`, the pages' routes and `data-testid` anchors in
`UI_CONTRACT.md`.

These decisions cover how the app is built and run. They do not settle the
PRD's open questions or anything else the PRD leaves unclear.

## DEC-001 Stack and layout

- `client/`: React, Vite, TypeScript.
- `server/`: Node.js, Express, TypeScript.
- SQLite in a file under `server/`. No other service: no Docker, no Redis, no
  mail server, no object storage (uploaded photos are files under `server/`).
- npm. Tests with Vitest (and Supertest for the API).

## DEC-002 Running it locally

The root `package.json` has:

- `dev`: starts the API and the web page together. The page reaches the API
  under `/api` on its own origin (a dev proxy), so the browser makes
  same-origin requests.
- `db:fresh`: deletes the database, creates the tables and seeds it (DEC-004).
  Safe to run at any time in development.

`npm install` at the root installs everything. `.env.example` holds values
that work locally as they are; nothing has to be filled in by hand.

## DEC-003 Sessions

Sign-in sets an HTTP-only cookie holding an opaque session id; sessions are
stored in the database. The cookie is not marked `Secure` in development. No
tokens in local storage, no `Authorization` header.

A person's role, active flag and suspension are read from the database on
every request, so a change applies to sessions that already exist.

## DEC-004 First admin

Accounts come from the member import, and only an admin can import. So
`db:fresh` creates one admin, and so does the server when it starts on an
empty database:

- email `admin@gearshelf.test` (overridable with `SEED_ADMIN_EMAIL`)
- password `gearshelf-admin-pw` (overridable with `SEED_ADMIN_PASSWORD`)
- member number `A-00001`, name `Ada Admin`

Nothing else is seeded: no members, categories or items. The settings start
at the values the PRD gives.

A member import never deactivates the admin who runs it, whatever the file
holds.

## DEC-005 Email goes to an outbox in development

No real email is sent in v1's development and test setups. Every email the
app would send is written to an `outbox` table, one row per recipient, with
the recipient, its type (one of the PRD's notification events, plus the
password-reset and email-change links), the link when the email carries one,
and the reservation or loans it is about.

Outside production (`NODE_ENV` other than `production`) the outbox can be
read at `GET /api/dev/outbox`. In production that route does not exist.

## DEC-006 Invitation and password-reset links

Both links are `<APP_URL>/set-password?token=<token>`. That page posts the
token and the new password to `POST /api/auth/set-password`. A token is
random, single use, and stored hashed. Passwords are stored with a slow
salted hash.

## DEC-007 Time and dates

Timestamps are stored and exchanged as ISO 8601 strings in UTC. The
workshop's local time zone is the `WORKSHOP_TIME_ZONE` setting (an IANA name;
default: the server's zone).

Calendar days (a pickup date, a return date, a due date, a closed date, the
day a suspension ends) are exchanged as `YYYY-MM-DD` strings and always mean
a day in the workshop's zone. `GET /api/calendar` tells a client which day
"today" is there and which days are open.

Rules that depend on time are evaluated against the server's clock when a
request arrives. Whatever follows from time having passed (a reservation
whose pickup day has closed, an approval request nobody decided, a loan past
its due time or long overdue, a suspension reaching its end, and whatever the
PRD makes follow from those) is applied, and its emails are written to the
outbox, before the next request that reads or depends on the affected record
is answered. A response never shows a state the clock has already made
stale. There is no background scheduler in v1 except for the reminder emails
(due tomorrow, due today, overdue days 1 / 3 / 7), which may be sent by a
periodic check inside the server process.

## DEC-008 Development-only: ageing one record

The PRD's rules span days and weeks. So that they can be exercised in
development without waiting, and without a global fake clock, two routes
exist outside production only (like the outbox, they do not exist when
`NODE_ENV` is `production`):

- `POST /api/dev/loans/:loanId/age` with `{ days }` moves that one loan
  `days` whole days into the past, as if it had been checked out that much
  earlier: `checkedOutAt` and `dueAt` move back by `days` × 24 hours, and
  `dueDate` by `days` days. If the build stores the time of an extension, it
  moves too.
- `POST /api/dev/reservations/:reservationId/age` with `{ days }` does the
  same for one reservation: `createdAt` (and the time of a decision, if
  stored) moves back by `days` × 24 hours, `pickupDate` and `returnDate` by
  `days` days.

Nothing else is touched and no rule is checked by the ageing itself (the
moved dates may land on closed days or in the past). After it, DEC-007
applies as usual: the next request sees the record as the clock now makes
it. `days` is an integer from 1 to 400.

## DEC-009 Errors

A refused request answers with a JSON body
`{ "error": { "code": string, "message": string } }` and one of:

| Status | When |
|---|---|
| 400 | The request body or a parameter is invalid |
| 401 | Not signed in, or the email and password do not match |
| 403 | Signed in, but the role may not do this |
| 404 | No such thing, or not visible to this person |
| 409 | The request is valid but a rule refuses it now |
| 429 | The account is locked after failed sign-ins |

The `code` values a client relies on are listed with each endpoint in the
contract.

## DEC-010 Reservations and checkouts are decided in the database

Creating a reservation, confirming a checkout (all the items of one visit
together: either every item goes on loan or none does), a return and an
extension each run in one transaction that re-checks the rules, so an item
can never be promised or handed to two people whatever arrives at the same
moment.

## DEC-011 Request formats

- All request and response bodies are JSON, with two exceptions: photo
  uploads are `multipart/form-data`, and CSV exports are `text/csv`.
- The member import sends the CSV file's text inside a JSON body. The server
  accepts JSON bodies up to the PRD's file size limit.
- Money is a whole number of dollars.
- Kit parts are identified by their name within an item. At checkout and at
  return the client sends the names of the parts that were ticked.
