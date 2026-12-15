# Implementation Plan: Gearshelf — Equipment Lending

**Branch**: `001-app` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/001-app/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command; its definition describes the execution workflow.

## Summary

Web app for a community workshop to catalog, reserve, check out, return and track lent equipment, with approvals, extensions, overdue/suspension rules, member import, and (P1) stock count, maintenance, reports and audit log. Approach: React/Vite client and Express/TypeScript server over a single SQLite file, exactly per DESIGN.md; rules enforced in transactional service functions; time-driven state reconciled before each request (DEC-007); API and UI follow the fixed contracts (see `contracts/`).

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: TypeScript 5 on Node.js LTS (client and server)

**Primary Dependencies**: React, Vite, react-router, @tanstack/react-query; Express, zod, better-sqlite3, multer, concurrently (see research.md)

**Storage**: SQLite file under `server/`; uploaded photos as files under `server/` (DEC-001)

**Testing**: Vitest, Supertest (API), Testing Library (client)

**Target Platform**: Local Node server + current/previous Chrome, Safari, Firefox, Edge

**Project Type**: web-application (`client/` + `server/`)

**Performance Goals**: catalog search < 1 s with 1,000 items (FR-011)

**Constraints**: no extra services; same-origin `/api` via dev proxy; single-transaction reservation/checkout/return/extend (DEC-010); contracts immutable

**Scale/Scope**: one workshop; ~1,000 items; 57 API endpoints, ~20 pages

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Build only what the PRD asks | PASS | Scope = FR-001–073; P1 routes only as F-15/F-16 need |
| II. Stack from DESIGN.md | PASS | client/server/SQLite/npm/Vitest; no extra services (research R1–R6) |
| III. Contracts immutable | PASS | `contracts/api.md` generated from the JSON for all 57 endpoints; UI contract referenced, not copied; a contract test guards it |
| IV. Every AC has a test | PASS (planned) | AC-01–AC-34 each get a named Vitest/Supertest test (research R6) |
| V. One command starts the app | PASS (planned) | root `dev` and `db:fresh`; `.env.example` works as is (quickstart) |

Post-design re-check (after Phase 1): all five still PASS; no violations, so no Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/001-app/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)
<!--
  ACTION REQUIRED: Replace the placeholder tree below with the concrete layout
  for this feature. Delete unused options and expand the chosen structure with
  real paths (e.g., apps/admin, packages/something). The delivered plan must
  not include Option labels.
-->

```text
package.json              # scripts: dev, db:fresh, test
.env.example
client/
├── vite.config.ts        # /api proxy
└── src/
    ├── pages/            # routes of UI_CONTRACT.md
    ├── components/
    ├── api/              # typed fetch + react-query hooks
    └── tests/
server/
├── src/
│   ├── app.ts, index.ts
│   ├── db/               # schema, seed, db:fresh script
│   ├── routes/           # one router per contract area
│   ├── services/         # rules: reservations, loans, approvals, import, suspension, reconcile
│   ├── middleware/       # session, roles, errors (DEC-009), reconcile
│   └── dev/              # outbox + ageing routes (non-production only)
├── data/                 # SQLite file (git-ignored)
├── uploads/              # photos (git-ignored)
└── tests/                # contract, api, unit
```

**Structure Decision**: Web application: `client/` and `server/` as fixed by DEC-001, with a root `package.json` (npm workspaces) providing `dev`, `db:fresh` and `test` per DEC-002.

## Complexity Tracking

No constitution violations; nothing to justify.
