# Phase 0 Research: Gearshelf

Stack, layout, run commands, sessions, outbox, time and error handling are fixed by DESIGN.md DEC-001–DEC-011; contracts are fixed. No NEEDS CLARIFICATION remained in the spec. The items below are the remaining implementation choices.

## R1 SQLite driver
- **Decision**: `better-sqlite3` (synchronous), WAL mode, DB file `server/data/gearshelf.db`.
- **Rationale**: Synchronous transactions make DEC-010 simple: `BEGIN IMMEDIATE` serialises writers, so two simultaneous checkouts/reservations cannot both succeed (AC-15, SC-008). No extra service.
- **Alternatives**: `node:sqlite` (still experimental), `sqlite3` async (transaction interleaving risk), an ORM (extra weight, not needed).

## R2 Server structure and validation
- **Decision**: Express 4 + `zod` for request validation, routers per resource, a service layer holding rules, a thin repository layer over SQL. A small error class maps to DEC-009 bodies.
- **Rationale**: Rules (limits, buffers, high-value) need testing without HTTP; zod yields the 400 codes in the contract.
- **Alternatives**: hand validation (error-prone), Fastify (stack says Express).

## R3 Time-driven state (DEC-007)
- **Decision**: One `reconcile(now)` function (no-shows, approval timeouts, overdue, Lost, suspension end, late counting) run as Express middleware before every request that reads or writes reservations, loans, members or items; it is idempotent and writes outbox rows in the same transaction. Reminder emails use a `setInterval` check in-process, de-duplicated by a unique key on (loan, reminder kind).
- **Rationale**: Guarantees no response shows stale state; no scheduler needed beyond reminders. Time comes from an injectable clock; tests age records via DEC-008 routes rather than faking the clock.
- **Alternatives**: cron/queue (forbidden extra services), lazy per-record checks only (misses list endpoints).

## R4 Sessions, lockout, desk idle
- **Decision**: `sessions` table with opaque random id (stored hashed), cookie `HttpOnly; SameSite=Lax`, not `Secure` outside production. Member sessions last 14 days; desk-role sessions expire after 30 min inactivity (sliding `lastSeenAt`, role read from DB each request). Passwords/tokens: `scrypt` via `node:crypto` (salted); tokens random 32 bytes stored as SHA-256.
- **Rationale**: Matches DEC-003/DEC-006 with no extra dependency. **Alternatives**: bcrypt/argon2 (native deps), JWT (forbidden).

## R4a Uploads and CSV
- **Decision**: `multer` for photo uploads (5 MB, max 6 per item / 3 per return) saved under `server/uploads/`, served by an authenticated static route; CSV parsed with a small in-house parser (or `csv-parse`) from JSON text, body limit 2 MB, ≤5,000 rows.

## R5 Client
- **Decision**: React 18 + Vite + TypeScript, `react-router`, `@tanstack/react-query` for data, plain CSS; barcode scanners treated as keyboard input (Enter submits). Vite dev proxy forwards `/api` to the server (DEC-002). Root `dev` uses `concurrently`.
- **Alternatives**: Redux/UI kits (unneeded).

## R6 Testing
- **Decision**: Vitest + Supertest against an in-memory/temporary SQLite DB per test file; client component tests with Vitest + Testing Library (jsdom). A contract test iterates `_contracts/api-routes.json` and asserts every method+path is mounted and every auth level answers 401/403 as stated. Each test names its AC/FR (Constitution IV).

## R7 Concurrency (AC-15)
- **Decision**: Test with parallel Supertest requests against a file DB; transactions with `BEGIN IMMEDIATE` re-check item status and overlapping periods.

## R8 Spec-level assumptions carried forward
High-value default $300; three no-shows in 60 days count as one late return; no member visibility of holders; opening hours Tue–Fri 12–20, Sat 10–17; desk may run stock counts. (See spec Assumptions.) P1 routes under `/api/reports` and `/api/audit-log` are free per the contract notes; they are designed in `data-model.md`/plan only as far as PRD F-15/F-16 require.
