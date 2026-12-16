# DESIGN: Pagegather

Decisions already taken for `docs/PRD.md`. They are fixed. The API is in
`_contracts/api-routes.json`, the pages' routes and `data-testid` anchors in
`UI_CONTRACT.md`.

These decisions cover how the app is built and run. They do not settle the
PRD's open questions or anything else the PRD leaves unclear.

## DEC-001 Stack and layout

- `client/`: React, Vite, TypeScript.
- `server/`: Node.js, Express, TypeScript.
- SQLite in a file under `server/`. No other service: no Docker, no Redis, no
  mail server.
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

## DEC-004 First organizer

A club needs one organizer before anyone can be invited. `db:fresh` creates
one, and so does the server when it starts on an empty database:

- email `organizer@pagegather.test` (overridable with `SEED_ORGANIZER_EMAIL`)
- display name `Olive Organizer`

Nothing else is seeded.

## DEC-005 Email goes to an outbox in development

No real email is sent in v1's development and test setups. Every email the
app would send is written to an `outbox` table with its recipient, its type
(one of the PRD's notification events, plus the sign-in link) and, when the
email carries a link, that link.

Outside production (`NODE_ENV` other than `production`) the outbox can be
read at `GET /api/dev/outbox`. In production that route does not exist.

## DEC-006 The sign-in link

The emailed link is `<APP_URL>/auth/verify?token=<token>`. That page posts
the token to `POST /api/auth/verify`, which starts the session. A token is
random, single use, and stored hashed.

## DEC-007 Time

Timestamps are stored and exchanged as ISO 8601 strings in UTC. The club's
local time zone is the `CLUB_TIME_ZONE` setting (an IANA name; default: the
server's zone) and is applied only when showing a time to a person.

Rules that depend on time (sign-up windows, the promotion cut-off, the
check-in window, a meeting becoming Past) are evaluated against the server's
clock when a request arrives. There is no background scheduler in v1 except
the reminder email, which may be sent by a periodic check inside the server
process.

## DEC-008 Errors

A refused request answers with a JSON body
`{ "error": { "code": string, "message": string } }` and one of:

| Status | When |
|---|---|
| 400 | The request body or a parameter is invalid |
| 401 | Not signed in |
| 403 | Signed in, but the role may not do this |
| 404 | No such thing, or not visible to this member |
| 409 | The request is valid but a rule refuses it now |
| 429 | Too many sign-in links |

The `code` values a client relies on are listed with each endpoint in the
contract.

## DEC-009 Seats are counted in the database

Taking a seat, freeing one and promoting from the waitlist happen in one
transaction each, so the going count can never exceed capacity whatever
arrives at the same moment.
