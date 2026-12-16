# Quickstart: validation guide

Prerequisites: Node.js 20+, npm. No Docker or other services.

## Run

```bash
npm install          # root, installs client and server
cp .env.example .env # values work as they are
npm run db:fresh     # reset + seed: admin / Oakmere-Admin-1, four departments (DEC-004)
npm run dev          # API + web app; browser calls /api same-origin via proxy
```

## Validate

1. `npm test` — Vitest suites: contract test (every endpoint in `_contracts/api-routes.json` exists with its method, auth and error codes), API tests per PRD §10 criterion, page-anchor tests per `UI_CONTRACT.md`.
2. Sign in at `/staff/sign-in` as `admin`; create a clinic, doctor, slot rule and a session dated today (times within a few minutes of now to exercise time-dependent rules; no clock control, DEC-008).
3. Sign in at `/sign-in` with a phone number; read the code from `GET /api/dev/outbox`; add a visitor; book a slot; confirm it appears in My appointments.
4. Cancel/reschedule, join a waitlist on a full slot, and check the outbox and `GET /api/me/messages` for notifications.
5. With `NODE_ENV=production`, confirm `GET /api/dev/outbox` returns 404.

Expected: all tests pass; contracts in [contracts/](contracts/) match the originals; data per [data-model.md](data-model.md).
