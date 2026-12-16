# Implementation Plan: Oakmere Clinics — Appointment Booking and Scheduling

**Branch**: `001-app` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/001-app/spec.md`

## Summary

A single web app (patient, doctor, clinic back office, head-office back office) over one Express API
with SQLite. Requirements and business numbers come from `docs/PRD.md`; stack, run commands and
cross-cutting decisions from `docs/DESIGN.md` (DEC-001…013); the API from `_contracts/api-routes.json`
(79 endpoints, mirrored in [contracts/api-endpoints.md](contracts/api-endpoints.md)); pages and
`data-testid` anchors from `UI_CONTRACT.md` ([contracts/ui-routes.md](contracts/ui-routes.md)).
Technical approach: layered server (routes → services → repositories) with every place-taking
operation in one SQLite transaction (DEC-012), time-driven state changes applied lazily at the start
of each request plus a periodic in-process job (DEC-008), and an outbox table instead of a text gateway (DEC-005).

## Technical Context

**Language/Version**: TypeScript 5.x on Node.js 20 LTS (client and server)

**Primary Dependencies**: Server: Express, better-sqlite3 (synchronous transactions suit DEC-012), zod (request validation), cookie-parser. Client: React 18, Vite, react-router-dom. Password hashing: Node `crypto.scrypt` (no native dependency).

**Storage**: SQLite file under `server/` (DEC-001); sessions, outbox and all data in it

**Testing**: Vitest everywhere; Supertest for the API; React Testing Library for page anchors; one test file group per PRD §10 acceptance criterion, named by criterion id

**Target Platform**: Local development on macOS/Linux; browsers for the client

**Project Type**: web-application (`client/` + `server/`, root npm workspaces)

**Performance Goals**: PRD §9 targets (read from PRD at task time); interactive local use, no special throughput targets

**Constraints**: No Docker/Redis/SMS gateway; no clock-control endpoint; `GET /api/dev/outbox` absent when `NODE_ENV=production`; contracts immutable; same-origin `/api` via Vite proxy; HTTP-only cookie sessions, no tokens in local storage

**Scale/Scope**: ~15 clinics, 79 endpoints, ~45 page routes, 4 roles + patient

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1.*

| Principle | Status | Evidence |
|---|---|---|
| I. Build only what the PRD asks | PASS | Every endpoint carries a `prdJustification`; PRD open questions (§11) are not settled in code — see research.md R-9 |
| II. Stack from DESIGN.md | PASS | Stack above is DEC-001 exactly; sessions DEC-003, outbox DEC-005, errors DEC-011 |
| III. Contracts immutable | PASS | contracts/ files are generated mirrors; contract test iterates `_contracts/api-routes.json` |
| IV. Every criterion tested | PASS | Test layout maps PRD §10 criteria to Vitest files; time rules tested with data, not clock moves |
| V. One command starts app | PASS | Root `npm install`, `npm run dev`, `npm run db:fresh`; `.env.example` works unedited |

Post-design re-check: PASS (no violations; Complexity Tracking empty).

## Project Structure

### Documentation (this feature)

```text
specs/001-app/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── api-endpoints.md   # mirror of _contracts/api-routes.json
│   └── ui-routes.md       # mirror of UI_CONTRACT.md
└── tasks.md               # produced later by /speckit-tasks
```

### Source Code (repository root)

```text
package.json            # workspaces; scripts: dev, db:fresh, test
.env.example
client/
├── vite.config.ts      # proxy /api -> server
└── src/
    ├── pages/{patient,doctor,clinic,admin,auth}/
    ├── components/     # shared forms, tables, guards (role + mustChangePassword)
    └── api/            # typed fetch wrapper (same-origin, credentials)
server/
├── src/
│   ├── app.ts, index.ts
│   ├── db/             # schema.sql, migrate, seed (admin + 4 departments), fresh script
│   ├── routes/         # one module per resource group, mirrors the contract
│   ├── services/       # booking, slots, waitlist, noshow, suspension, notifications, reports, audit
│   ├── middleware/     # session, role/clinic guard, password-change gate, error shape
│   ├── jobs/           # periodic: reminders, schedule generation, alerts
│   └── lib/            # time (clinic TZ), phone masking, ids, clock-overtake sweep
└── tests/{contract,api,unit}/
```

**Structure Decision**: Web application with `client/` and `server/` as npm workspaces, as fixed by DEC-001.

## Complexity Tracking

No violations.
