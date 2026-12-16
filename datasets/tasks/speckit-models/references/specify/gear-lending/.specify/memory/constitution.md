# Gearshelf Constitution

## Core Principles

### I. Build Only What the PRD Asks For
`docs/PRD.md` is the sole source of product scope. Features, endpoints, pages, fields and
behaviours not required by the PRD MUST NOT be built. Where the PRD is unclear or silent, the
gap MUST be resolved as a recorded assumption in the spec, not filled with extra functionality.
Rationale: unrequested scope adds cost and risk and cannot be traced to an acceptance criterion.

### II. Stack and Constraints Come from DESIGN.md
The decisions in `docs/DESIGN.md` are fixed: `client/` (React, Vite, TypeScript), `server/`
(Node.js, Express, TypeScript), SQLite in a file under `server/`, npm, Vitest with Supertest.
No additional services (Docker, Redis, mail server, object storage) may be introduced. Session,
seeding, outbox, link, and time/date decisions (DEC-001 onward) MUST be followed as written.
DESIGN.md does not settle PRD ambiguities; those remain spec-level assumptions.

### III. Contracts Are Immutable (NON-NEGOTIABLE)
The API is defined by `_contracts/api-routes.json`; page routes and `data-testid` anchors are
defined by `UI_CONTRACT.md`. Neither MAY be changed: no route, method, or shape may be renamed,
removed or altered, and no anchor may be renamed or dropped. Adding anchors is allowed only where
UI_CONTRACT.md permits it. Any conflict between a plan and a contract is resolved in favour of
the contract.

### IV. Every Acceptance Criterion Has an Automated Test
Each PRD acceptance criterion MUST be covered by at least one automated test (Vitest; Supertest
for the API) that traces to the criterion. A criterion without a passing test is not done. Tests
SHOULD be written before the implementation they verify.

### V. One Command Starts the App Locally
From a fresh clone, `npm install` followed by `npm run dev` at the repository root MUST start
the API and web client together, with `.env.example` values working unmodified. `npm run
db:fresh` MUST reset and seed the database safely at any time in development.

## Additional Constraints

- Contract and design files (`_contracts/`, `UI_CONTRACT.md`, `docs/DESIGN.md`, `docs/PRD.md`)
  are inputs; implementation work MUST NOT edit them.
- Secrets MUST NOT be committed; local defaults live in `.env.example`.

## Development Workflow

- Specs, plans and tasks MUST cite the PRD requirement, DESIGN decision, or contract entry they
  satisfy.
- A change is complete only when the full test suite passes and the app starts via the single
  local command.
- Plans MUST include a Constitution Check against Principles I–V.

## Governance

This constitution supersedes other practices. Amendments require a written change, a version
bump, and a review confirming dependent specs and plans still comply. Versioning is semantic:
MAJOR for removed or redefined principles, MINOR for added principles or materially expanded
guidance, PATCH for clarifications. Every plan and review MUST verify compliance; violations
MUST be fixed or the constitution formally amended.

**Version**: 1.0.0 | **Ratified**: 2026-12-10 | **Last Amended**: 2026-12-10
