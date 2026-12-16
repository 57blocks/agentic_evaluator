# Research: Pagegather

No NEEDS CLARIFICATION items remained; the stack is fixed by DEC-001. These are the remaining implementation choices.

## R1 SQLite driver
- **Decision**: `better-sqlite3`.
- **Rationale**: synchronous API makes each seat change one real transaction (`BEGIN IMMEDIATE`) with no interleaving inside the Node process; SQLite also serialises writers across connections. Satisfies DEC-009 and AC-6.
- **Alternatives**: `sqlite3` (async, easy to interleave awaits inside a "transaction"); `node:sqlite` (still experimental); an ORM (extra weight, not needed).

## R2 Concurrency test (AC-6)
- **Decision**: fire N parallel Supertest sign-ups at a one-seat-left meeting; assert exactly one 200 and the rest `409 full`, going count ≤ capacity.
- **Rationale**: exercises the real transaction path without special hooks.

## R3 Validation
- **Decision**: `zod` schemas per endpoint, mapped to that endpoint's 400 code (`invalid_email`, `invalid_token`, `invalid_display_name`, `invalid_meeting`).
- **Alternatives**: hand-written checks (more error-prone).

## R4 Time and clock
- **Decision**: all handlers use an injected `clock.now()`; times as UTC ISO strings; `Intl.DateTimeFormat` with `CLUB_TIME_ZONE` in the client only. `datetime-local` inputs are interpreted in the club zone and converted to UTC before sending.
- **Rationale**: testable time rules (sign-up window, 24 h cut-off, check-in window, Past) with no scheduler (DEC-007).

## R5 Missed and Past
- **Decision**: derive rather than store. Past = `now ≥ startsAt + duration` for published meetings; Missed = going, not attended, `now > endsAt + 24h`.
- **Rationale**: no background job needed; consistent on every read; AC-16 testable by moving the clock.
- **Alternatives**: a periodic sweeper (unneeded state and timing risk).

## R6 Overlap rule
- **Decision**: meetings overlap iff `a.start < b.end && b.start < a.end`; back-to-back is allowed; only *going* seats of non-cancelled meetings count.

## R7 Reminder
- **Decision**: `setInterval` (60 s) in `index.ts` selecting going members of published meetings starting within 48 h that have no `reminder` outbox row for that member+meeting. Not started under test unless invoked directly.

## R8 Rate limit
- **Decision**: count `login_tokens` for the email created in the last hour; ≥5 → `429 too_many_links`. Uninvited emails are also answered `{ok:true}` with no row and no limit leakage.

## R9 Calendar file
- **Decision**: hand-written minimal iCalendar (VEVENT, UTC `DTSTART`, `DTEND`), address in `LOCATION` only if the caller may see it, else the neighbourhood.

## R10 Frontend
- **Decision**: react-router-dom, a small fetch wrapper, no state library; Vite proxy `/api` → `http://localhost:3001`; mobile-first CSS, no UI framework. Component tests with Vitest + Testing Library.

## R11 Host check-in permission
- **Decision**: the attendance endpoint accepts an organizer or the meeting's host (`hostId`); others get 403.
