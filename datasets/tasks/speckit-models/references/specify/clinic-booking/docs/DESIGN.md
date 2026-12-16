# DESIGN: Oakmere Clinics booking

Decisions already taken for `docs/PRD.md`. They are fixed. The API is in
`_contracts/api-routes.json`, the pages' routes and `data-testid` anchors in
`UI_CONTRACT.md`.

These decisions cover how the app is built, run and exercised locally. They do
not settle the PRD's open questions, and where the PRD states a rule they do
not restate it: the PRD is the source for every business rule and every number.

## DEC-001 Stack and layout

- `client/`: React, Vite, TypeScript. One web app serves the three surfaces
  (patient, doctor, back office); the routes are in `UI_CONTRACT.md`.
- `server/`: Node.js, Express, TypeScript.
- SQLite in a file under `server/`. No other service: no Docker, no Redis, no
  text-message gateway.
- npm. Tests with Vitest (and Supertest for the API).

## DEC-002 Running it locally

The root `package.json` has:

- `dev`: starts the API and the web app together. The pages reach the API
  under `/api` on their own origin (a dev proxy), so the browser makes
  same-origin requests.
- `db:fresh`: deletes the database, creates the tables and seeds it (DEC-004).
  Safe to run at any time in development.

`npm install` at the root installs everything. `.env.example` holds values
that work locally as they are; nothing has to be filled in by hand.

## DEC-003 Sessions

Sign-in sets an HTTP-only cookie holding an opaque session id; sessions are
stored in the database. Patients and back-office accounts use the same cookie
and the same `GET /api/me`. The cookie is not marked `Secure` in development.
No tokens in local storage, no `Authorization` header.

## DEC-004 Seeded data

`db:fresh` creates the following, and so does the server when it starts on an
empty database:

- one head-office admin: username `admin`, password `Oakmere-Admin-1`
  (overridable with `SEED_ADMIN_USERNAME` and `SEED_ADMIN_PASSWORD`). This
  account is not asked to change its password on first sign-in;
- the four departments the PRD names, with these `code` values:
  `general-practice`, `dental`, `paediatrics`, `physiotherapy`. The child
  notice of PRD 6.2 keys on the department whose code is `paediatrics`.

Nothing else is seeded: no clinic, no doctor, no patient. Every other account
is created through the API (a head-office admin creates clinic managers,
head-office admins and doctors; front-desk accounts are created as the PRD's
permission matrix allows).

## DEC-005 Texts go to an outbox in development

No real text message is sent in v1's development and test setups. Every text
the app would send is written to an `outbox` table with its recipient phone
number, its type (one of the PRD's notification events, plus the sign-in
code), its body and, for a sign-in code, the code itself. A text the PRD says
is not sent (a limit reached, a preference turned off) is not written.

Outside production (`NODE_ENV` other than `production`) the outbox can be
read at `GET /api/dev/outbox`. In production that route does not exist.

In-app messages are product data, not the outbox: a patient reads theirs at
`GET /api/me/messages`.

## DEC-006 Signing in

- Patients: `POST /api/auth/request-code` writes the code to the outbox;
  `POST /api/auth/verify-code` starts the session and, for a new phone
  number, creates the account.
- Back-office accounts: `POST /api/auth/login` with username and password.
  Whoever creates an account gives it an initial password. An account that
  still has its initial password signs in with `mustChangePassword: true`;
  until `POST /api/auth/change-password` succeeds, every endpoint except
  `GET /api/me`, the change itself and logout answers 403
  `password_change_required`.
- A doctor's sign-in account is created together with the doctor's directory
  entry.

## DEC-007 Phone numbers

A phone number is 11 digits, written and stored without spaces or
punctuation (for example `07700900123`). Where the PRD says a number is
masked, the masked form keeps the first three and the last four digits and
replaces the four in the middle with `****` (`077****0123`).

## DEC-008 Time

Timestamps are stored and exchanged as ISO 8601 strings in UTC.

The clinics' time zone is the `CLINIC_TIME_ZONE` setting (an IANA name;
default: the server's zone). The API reports it at `GET /api/config`. A
calendar date (`date`, `YYYY-MM-DD`) and a clock time (`startTime`,
`endTime`, opening hours; `HH:MM`, 24-hour) are always in that zone, and
"today" is today's date in that zone. Pages show and take dates and times in
that zone whatever the browser's own zone is.

Rules that depend on time are evaluated against the server's clock when a
request arrives. A status change the PRD ties to the clock (an appointment
becoming a no-show, a waitlist offer running out, a waitlist entry lapsing)
is applied before the request is answered: no request is ever answered with
a state the clock has already overtaken. Work that has no request to ride on
(reminder texts, the schedule job, back-office alerts) may run as a periodic
check inside the server process.

There is no clock-control endpoint. In development a time-dependent state is
reached by creating data whose times are already on the needed side of the
rule (a session today whose slots start in a few minutes or started a few
minutes ago: DEC-009, DEC-010), never by moving the clock.

## DEC-009 Sessions and slots

- A session's period (morning / afternoon / evening) is a label. Its start
  and end may be any times within the clinic's opening hours on that date;
  the PRD's three time ranges are the defaults a form offers.
- The PRD's "only today and later" is a rule about the date. A session dated
  today may be added, changed or suspended as the PRD allows even when its
  start time has already passed.
- A slot has an opaque id. The id stays the same for as long as its session's
  times and the slot rule do not change.
- Every session is stored with its own start and end, and reports them both
  as clinic-local times and as UTC instants.

## DEC-010 Booking on a patient's behalf

The lead time before a slot starts is the PRD's rule for a patient's own
booking. A booking made in the back office on a patient's behalf may take
any slot with a free place in a session dated today or later, including a
slot of today whose start time has passed (the patient is at the desk).
Every other booking rule applies as the PRD states it.

## DEC-011 Errors

A refused request answers with a JSON body
`{ "error": { "code": string, "message": string, "details"?: object } }` and
one of:

| Status | When |
|---|---|
| 400 | The request body or a parameter is invalid |
| 401 | Not signed in, or the sign-in was wrong |
| 403 | Signed in, but this account may not do this (role, clinic, or a password change pending) |
| 404 | No such thing, or not visible to this account |
| 409 | The request is valid but a rule refuses it now |
| 429 | Too many attempts, or locked for a while |

The `code` values a client relies on are listed with each endpoint in the
contract. Where the PRD says a refusal shows a number or names something
(seconds remaining, a limit, how many appointments are affected, the
conflicting clinic and session, when a restriction ends), that value is in
`details` under the key the contract gives, so that no client has to read it
out of `message`.

## DEC-012 Places are counted in the database

Taking a place, freeing one, holding one for a waitlist offer and passing it
on happen in one transaction each, so a slot can never hold more bookings
than its capacity whatever arrives at the same moment.

## DEC-013 Ids

Every id is an opaque string. The appointment number shown to people is a
separate field (`appointmentNo`).
