# Implementation Plan: Pagegather — Book Club Event Sign-up

**Branch**: `001-app` (work stays on `main`) | **Date**: 2026-12-10 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-app/spec.md`

## Summary

Build Pagegather as specified: invited-only sign-in by emailed one-time link, meeting list/detail, sign-up and cancel, waitlist with automatic promotion, organizer meeting/attendee/member management, check-in, email notifications (written to an `outbox` table), history, profile and calendar file. The stack, run commands, API and UI anchors are fixed by `docs/DESIGN.md`, `_contracts/api-routes.json` and `UI_CONTRACT.md` and are not altered here. The approach: a thin Express API over a SQLite file (better-sqlite3, synchronous so each seat change is one transaction, DEC-009), state derived from the server clock at request time (DEC-007), and a React/Vite client that talks to `/api` through a dev proxy.

## Technical Context

**Language/Version**: TypeScript 5.x on Node.js 20 LTS (client and server)

**Primary Dependencies**: Server: Express, better-sqlite3, zod (validation), cookie-parser, tsx (dev runner). Client: React 18, react-router-dom, Vite. Root: concurrently (for `dev`).

**Storage**: SQLite file `server/data/pagegather.db` (path overridable via `.env`); schema in [data-model.md](./data-model.md)

**Testing**: Vitest everywhere; Supertest for the API against an in-memory/temporary SQLite; Vitest + Testing Library (jsdom) for pages, anchored on `data-testid`

**Target Platform**: Local Node.js process plus a modern mobile/desktop browser; no external services

**Project Type**: web application (`client/` + `server/`, npm workspaces at the root)

**Performance Goals**: pages load < 2 s on a typical mobile connection (small bundle, no heavy deps); ~120 members, so no scaling work

**Constraints**: no Docker/Redis/mail server (DEC-001); cookie sessions only (DEC-003); UTC ISO strings in storage and on the wire (DEC-007); going count never above capacity (DEC-009); `/api/dev/outbox` absent when `NODE_ENV=production`

**Scale/Scope**: ~120 members, 2–3 meetings a month, 9 pages, 25 endpoints

No NEEDS CLARIFICATION remain; see [research.md](./research.md).

## Constitution Check

*GATE: passed before Phase 0 and re-checked after Phase 1.*

| Principle | Status | How the plan complies |
|---|---|---|
| I. Build only what the PRD asks | Pass | Every table, endpoint and page traces to an F-id/AC-id (see traceability in [data-model.md](./data-model.md) and [contracts/api.md](./contracts/api.md)); no "Not in v1" item is planned. PRD open questions are recorded as assumptions in spec.md. |
| II. Stack from DESIGN.md | Pass | client/ React+Vite+TS, server/ Express+TS, SQLite under `server/`, npm, Vitest+Supertest; cookie sessions; outbox; DEC-008 errors; transactional seat changes. |
| III. Contracts immutable | Pass | [contracts/api.md](./contracts/api.md) restates all 25 endpoints of `_contracts/api-routes.json` one-to-one; `_contracts/` and `UI_CONTRACT.md` are not edited; extra anchors are allowed but none are renamed. |
| IV. Every AC has a test | Pass | AC → test mapping in [quickstart.md](./quickstart.md); tests are written with each story. |
| V. One command starts the app | Pass | Root `npm install`, `npm run dev`, `npm run db:fresh`; `.env.example` works as-is. |

Post-design re-check: still pass; no Complexity Tracking entries needed.

## Project Structure

### Documentation (this feature)

```text
specs/001-app/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── api.md          # endpoint-by-endpoint restatement of _contracts/api-routes.json
│   └── ui.md           # pointer + implementation notes for UI_CONTRACT.md
└── tasks.md            # produced later by /speckit-tasks
```

### Source Code (repository root)

```text
package.json            # workspaces: client, server; scripts: dev, db:fresh, test
.env.example
server/
├── package.json
├── data/               # SQLite file (git-ignored)
├── src/
│   ├── index.ts        # starts server, seeds on empty DB, starts reminder timer
│   ├── app.ts          # createApp(db, clock) used by tests and index
│   ├── config.ts       # env: APP_URL, CLUB_TIME_ZONE, SEED_ORGANIZER_EMAIL, NODE_ENV, DB path
│   ├── db/             # schema.sql, connection, seed, fresh script
│   ├── middleware/     # session, requireMember, requireOrganizer, error handler (DEC-008)
│   ├── routes/         # auth, me, meetings, signup, waitlist, attendees, members, calendar, dev
│   ├── services/       # seats (sign-up/cancel/promote, transactional), meetings, members, mail (outbox), flags, reminders, ics
│   └── lib/            # clock, ids, tokens (hashing), time-overlap, errors
└── tests/              # Supertest suites, one per route group + concurrency + AC mapping
client/
├── package.json
├── vite.config.ts      # proxy /api -> server
├── index.html
├── src/
│   ├── main.tsx, App.tsx (routes, auth guard, nav)
│   ├── api/            # typed fetch wrapper (same-origin, credentials)
│   ├── pages/          # SignIn, Verify, Meetings, MeetingDetail, MyMeetings, MeetingForm, Attendees, Members, Profile
│   ├── components/     # Nav, Forbidden, MeetingCard
│   └── lib/time.ts     # format in CLUB_TIME_ZONE
└── tests/              # page tests by data-testid
```

**Structure Decision**: Web application with npm workspaces (`client`, `server`) as DEC-001 prescribes; `createApp` is separated from `index.ts` so Supertest runs the real app with an injected clock and temporary database.

## Key Design Decisions (within the fixed inputs)

1. **Seats**: one `signups` row per member per meeting with `state` going|waitlisted|cancelled|removed and `joined_at`/`seq` for order. Sign-up, cancel, add, remove, deactivate, capacity raise and promotion each run in a single `BEGIN IMMEDIATE` better-sqlite3 transaction (DEC-009). Promotion is a function called from inside those transactions.
2. **Promotion**: first waitlisted by `seq` who has no overlapping going seat; skipped members keep their place; only when `now < startsAt − 24h` (except capacity-raise per the spec assumption).
3. **Time-derived state**: `past`, "sign-up closed", the check-in window and **Missed** are computed from the server clock on each request (DEC-007); Missed is derived (going, not attended, window closed) rather than written by a job. Late-cancellation is stored on the cancelled row.
4. **Auth**: `sessions` table with opaque id, 60-day expiry, HTTP-only cookie; sign-in tokens random, SHA-256 hashed, single use, 15 min; rate limit counted from `login_tokens` rows (5 per email per hour). Uninvited and deactivated emails get `{ok:true}` and no email.
5. **Mail**: `mail.send(type, to, meetingId?, link?)` inserts into `outbox`; the reminder runs on a `setInterval` in the server process and de-duplicates with a `reminders_sent` marker.
6. **Errors**: one error class → `{ error: { code, message } }` with the statuses of DEC-008; zod failures map to each endpoint's 400 code.

## Complexity Tracking

No constitution violations; nothing to justify.
