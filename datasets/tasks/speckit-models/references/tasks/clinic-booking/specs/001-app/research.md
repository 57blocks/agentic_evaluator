# Research: Oakmere Clinics booking

No NEEDS CLARIFICATION remain in the Technical Context; stack is fixed by DESIGN.md. Decisions below fill choices DESIGN.md leaves open.

| ID | Decision | Rationale | Alternatives |
|---|---|---|---|
| R-1 | better-sqlite3 | Synchronous API makes DEC-012 single-transaction place counting simple and race-free | node-sqlite3 (async, harder transactions); Prisma (extra layer) |
| R-2 | zod validation → 400 `{error:{code,message,details}}` | One schema per request body, matching the contract | Hand validation |
| R-3 | scrypt via `node:crypto` | No native build step; satisfies "works after npm install" | bcrypt |
| R-4 | Opaque session id (random 32 bytes) in `sessions` table, HTTP-only, SameSite=Lax cookie, not Secure in dev | DEC-003 | JWT (excluded) |
| R-5 | Clock-overtake sweep: a middleware runs idempotent "apply due transitions" (no-shows, expired waitlist offers, lapsed entries) before handling each request; the same function runs on a timer for reminders and alerts | DEC-008: no request answered with overtaken state | Timer only (violates DEC-008) |
| R-6 | Slots are computed from session + slot rule, not stored; slot id = deterministic opaque encoding (hash of session id, start, rule version) so it is stable until times or rule change; bookings keep slot start/end | DEC-009 | Persisted slot rows (regeneration churn) |
| R-7 | Time handling with `Intl.DateTimeFormat` and `CLINIC_TIME_ZONE`; all stored as UTC ISO | DEC-008; no extra dependency | luxon/date-fns-tz |
| R-8 | Dev outbox route registered only when `NODE_ENV !== 'production'` | DEC-005 | Runtime flag |
| R-9 | PRD §11 open questions: implement only what the PRD states; where a behaviour is unspecified, pick the simplest reading, record it in the spec Assumptions, keep it isolated in one service function (e.g. front-desk cancel inside cutoff: treated as per PRD text; no special no-show counting) | Constitution I | Inventing features |
| R-10 | Root `dev` uses `concurrently` to run server (tsx watch) and Vite; `db:fresh` runs a server script | DEC-002 | Custom shell scripts |
| R-11 | Test isolation: each Vitest file builds the app against a temp SQLite file/in-memory DB | Fast, parallel-safe | Shared DB |
| R-12 | Role/clinic guard as declarative per-route metadata read from the contract's `auth` field; clinic scoping returns 403/404 as contract notes state | Keeps routes aligned with contract | Ad hoc checks |
