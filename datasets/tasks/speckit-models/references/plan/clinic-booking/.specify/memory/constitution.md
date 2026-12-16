# Oakmere Clinics Booking Constitution

## Core Principles

### I. Build Only What the PRD Asks For
`docs/PRD.md` is the sole source of product scope, business rules and numbers. Every feature,
endpoint, page and field MUST trace to a PRD requirement. Work the PRD does not ask for MUST NOT
be built, and the PRD's open questions MUST NOT be settled by inventing answers in code.
Rationale: unrequested features add cost and risk without serving the stated problem.

### II. Stack and Constraints Come from DESIGN.md
The decisions in `docs/DESIGN.md` (DEC-001 to DEC-013) are fixed: `client/` React + Vite +
TypeScript; `server/` Node.js + Express + TypeScript; SQLite in a file under `server/`; npm;
Vitest and Supertest. No other service (no Docker, Redis or text-message gateway). Sessions,
phone-number format, time handling, the outbox, error shape, transactional place counting and
opaque ids MUST follow DESIGN.md as written. DESIGN.md MUST NOT restate or override PRD rules.

### III. Contracts Are Immutable (NON-NEGOTIABLE)
The API is defined by `_contracts/api-routes.json`; routes and `data-testid` page anchors are
defined by `UI_CONTRACT.md`. Neither file MAY be changed. Routes, methods, payloads, error codes
and anchors MUST NOT be renamed, removed or reshaped; anchors MAY be added to pages, never
renamed or dropped. Wording, layout and styling are free.

### IV. Every Acceptance Criterion Has an Automated Test
Each acceptance criterion in the PRD MUST be covered by at least one automated test (Vitest;
Supertest for the API) that is traceable to the criterion. A criterion with no test is not done.
Tests MUST pass before a feature is considered complete, and time-dependent rules MUST be tested
by creating data on the needed side of the rule, not by moving the clock.

### V. One Command Starts the App Locally
From a fresh checkout, `npm install` followed by `npm run dev` at the root MUST start the API and
the web app together with no manual configuration; `.env.example` values MUST work as they are.
`npm run db:fresh` MUST reset and seed the database safely at any time.

## Additional Constraints

- Scope, stack and contract constraints above apply to every spec, plan, task and code change.
- Local development and test setups MUST NOT send real text messages; texts go to the outbox.
- `GET /api/dev/outbox` MUST NOT exist when `NODE_ENV` is `production`.

## Development Workflow

- Specs, plans and tasks MUST cite the PRD requirement, DESIGN decision or contract entry they
  implement.
- Plans MUST pass a Constitution Check against Principles I-V before design and after.
- A change that would require editing a contract file MUST be rejected or escalated, not made.

## Governance

This constitution supersedes other practices. Amendments require a documented change to this
file, a version bump, and a review that checks dependent specs, plans and tasks for consistency.
Versioning follows semantic versioning: MAJOR for removed or redefined principles, MINOR for added
or materially expanded principles, PATCH for clarifications. All reviews MUST verify compliance
with Principles I-V; any deviation MUST be justified in writing.

**Version**: 1.0.0 | **Ratified**: 2026-12-10 | **Last Amended**: 2026-12-10
