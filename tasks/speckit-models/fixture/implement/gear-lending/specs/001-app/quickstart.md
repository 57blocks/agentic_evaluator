# Quickstart / Validation Guide

Prerequisites: Node.js LTS, npm. No other services (DEC-001).

```bash
npm install            # installs root, client/, server/
cp .env.example .env   # works unmodified
npm run db:fresh       # delete DB, create tables, seed admin (DEC-004)
npm run dev            # API + web page; browser uses /api via dev proxy
npm test               # Vitest (+ Supertest) across server and client
```

Scenarios (each maps to spec user stories; details in `contracts/` and `data-model.md`):
1. **Sign-in**: open `/sign-in`, sign in as `admin@gearshelf.test` / `gearshelf-admin-pw` → lands on catalog. (US1)
2. **Import and invite**: admin previews then confirms a CSV at `/manage/members`; `GET /api/dev/outbox` shows an invitation with a `/set-password?token=` link; set a password; sign in. (US1, US7)
3. **Reserve**: coordinator adds category and items at `/manage/items/new`; member reserves from `/items/:id/reserve`; the confirmation is in the outbox. (US2, US6)
4. **Desk**: a desk user scans member number then asset tag at `/desk/checkout`, confirms, then returns at `/desk/return`. (US3)
5. **Time rules**: `POST /api/dev/loans/:loanId/age {days}` then read the loan: overdue/lost/suspension apply on next request. (US5)
6. **High-value approval**: reserve a $450 item, another coordinator approves at `/manage/approvals`. (US4)
7. **Contract check**: contract test confirms all 57 endpoints of `_contracts/api-routes.json` are mounted with stated auth; `npm test` must be fully green.
