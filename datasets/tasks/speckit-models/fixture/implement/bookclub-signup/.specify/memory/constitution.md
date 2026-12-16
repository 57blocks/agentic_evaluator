# Pagegather Constitution

## Core Principles

### I. Build Only What the PRD Asks For
`docs/PRD.md` is the sole source of product scope. Every feature, endpoint, page and
table MUST trace to a PRD requirement; anything listed under "Not in v1" MUST NOT be
built. Where the PRD is unclear, the gap MUST be recorded as an explicit assumption in
the spec rather than filled with invented scope.
Rationale: unrequested features add cost and risk without serving the club.

### II. Stack and Constraints Come From DESIGN.md
The decisions in `docs/DESIGN.md` (DEC-001 to DEC-009) are fixed: `client/` (React, Vite,
TypeScript), `server/` (Node.js, Express, TypeScript), a SQLite file under `server/`, npm,
Vitest and Supertest. No other service (no Docker, Redis or mail server) may be added.
Sessions use an HTTP-only cookie; email goes to the `outbox` table; time is stored as UTC
ISO 8601; errors use the DEC-008 shape; seat changes are single transactions.
Rationale: these choices are already taken and bind every feature.

### III. The Contracts Are Immutable (NON-NEGOTIABLE)
`_contracts/api-routes.json` is the API and `UI_CONTRACT.md` defines the page routes and
`data-testid` anchors. Neither may be changed: no route, method, status code or field in
the API contract may be renamed, removed or altered, and no anchor may be renamed or
dropped. Extra anchors MAY be added to pages. If a task seems to need a contract change,
the task MUST be reworked instead.
Rationale: clients and tests depend on these contracts exactly as written.

### IV. Every Acceptance Criterion Has an Automated Test
Each acceptance criterion in the PRD MUST be covered by at least one automated test
(Vitest; Supertest for the API) that traces back to it. A feature is not complete until
its tests exist and pass. Tests SHOULD be written before or with the implementation.
Rationale: automated tests are the proof that a criterion is met.

### V. One Command Starts the App Locally
From a clean checkout, `npm install` followed by `npm run dev` at the root MUST start the
API and web page together, working with the values in `.env.example` and no manual setup.
`npm run db:fresh` MUST reset and seed the database (first organizer per DEC-004) safely at
any time in development.
Rationale: anyone must be able to run and verify the app quickly.

## Additional Constraints

- The app MUST behave the same in development and test without external services.
- `GET /api/dev/outbox` MUST NOT exist when `NODE_ENV` is `production`.
- Secrets MUST NOT be committed; `.env.example` holds only working local values.

## Development Workflow

- Every spec, plan and task MUST be checked against Principles I to V before work begins
  and again before it is accepted.
- Changes MUST be small and traceable to a PRD requirement.
- The full test suite MUST pass before a change is merged.

## Governance

This constitution supersedes other practices. Amendments require a written change to this
file, a version bump, and a review of dependent specs and plans. Versioning follows
semantic versioning: MAJOR for removing or redefining a principle, MINOR for adding or
materially expanding one, PATCH for clarifications. Compliance MUST be verified in every
review; any deviation MUST be justified in writing and approved before merging.

**Version**: 1.0.0 | **Ratified**: 2026-12-10 | **Last Amended**: 2026-12-10
