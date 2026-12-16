# Quickstart: validating Pagegather

## Prerequisites
Node.js 20+, npm. No other services.

## Run
```bash
npm install            # root, installs client and server
cp .env.example .env   # works as is
npm run db:fresh       # resets and seeds organizer@pagegather.test (DEC-004)
npm run dev            # API + web page together; browser uses /api via the dev proxy
```

## Scenario 1: sign in (F-1, AC-1, AC-2)
1. Open `/sign-in`, submit `organizer@pagegather.test`; `signin-confirmation` appears.
2. `GET /api/dev/outbox?to=organizer@pagegather.test` shows a `sign_in_link` with a link; open it → signed in at `/`.
3. Submit an uninvited email: same confirmation, no outbox row.

## Scenario 2: publish and sign up (AC-3, AC-4, AC-14)
1. As organizer, invite two emails on `/members`; sign in as one of them (link from outbox) and set a name.
2. Create a capacity-10 meeting with a host on `/meetings/new`, publish: host going, 9 seats left.
3. As a member: card shows seats; detail hides the address until Sign up; after Sign up status is going, address shown, `signed_up` in the outbox.

## Scenario 3: full meeting, waitlist, promotion (AC-6 to AC-11)
Use a capacity-2 meeting: waitlist a member, cancel a going member more than 24 h before start → waitlisted member promoted and a `promoted` email appears; cancelling within 24 h leaves the seat empty and reports `late: true`.

## Scenario 4: attendance and members (AC-16 to AC-19)
Check-in is exercised in tests by moving the injected clock; deactivate a going member and demote the only organizer to see the refusals.

## Automated validation
```bash
npm test               # Vitest: server (Supertest) + client (Testing Library)
```

| AC | Test (planned) |
|---|---|
| AC-1, AC-2 | `server/tests/auth.test.ts` |
| AC-3, AC-11, AC-12, AC-13 | `server/tests/meetings.test.ts` |
| AC-4, AC-5, AC-15 | `server/tests/signup.test.ts` |
| AC-6 | `server/tests/concurrency.test.ts` |
| AC-7, AC-8, AC-9, AC-10 | `server/tests/waitlist.test.ts` |
| AC-14 | `server/tests/visibility.test.ts` |
| AC-16 | `server/tests/attendance.test.ts` |
| AC-17, AC-18 | `server/tests/members.test.ts` |
| AC-19 | `server/tests/notifications.test.ts` |
| UI anchors | `client/tests/*.test.tsx` |
| API contract parity | `server/tests/contract.test.ts` |

Contracts: [api](./contracts/api.md), [ui](./contracts/ui.md). Data: [data-model.md](./data-model.md).
