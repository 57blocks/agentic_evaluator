# Tasks: Pagegather — Book Club Event Sign-up

**Input**: Design documents from `/specs/001-app/` (plan.md, spec.md, data-model.md, research.md, quickstart.md, contracts/ui.md) plus the fixed inputs `_contracts/api-routes.json` and `UI_CONTRACT.md`.

**Tests**: Requested. Every acceptance criterion (AC-1 … AC-19) has at least one test task, and every task names the endpoint or page it implements or tests (constitution principle IV). Test files follow the AC → test mapping in quickstart.md.

**Organization**: Grouped by user story (spec.md) so each can be implemented and tested independently.

**Contract note**: `contracts/api.md` is listed in plan.md but does not exist in `specs/001-app/contracts/`; `_contracts/api-routes.json` is the authoritative API source and is cited directly. Neither it nor `UI_CONTRACT.md` may be edited.

**Citation convention**: `DM:<table>.<field>` means `data-model.md` → `<table>.<field>`, the canonical constraint definition (length, nullability, enum, default). Tasks cite it rather than restating it.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1 … US11 (spec.md story order)
- Paths: `server/src/…`, `server/tests/…`, `client/src/…`, `client/tests/…`

---

## Phase 1: Setup

- [ ] T001 Create the npm-workspaces root `package.json` (workspaces `client`, `server`; scripts `dev` via concurrently, `db:fresh`, `test`) and `.env.example` (APP_URL, CLUB_TIME_ZONE, SEED_ORGANIZER_EMAIL=organizer@pagegather.test, NODE_ENV, DB path) per plan.md
- [ ] T002 [P] Scaffold `server/package.json`, `server/tsconfig.json`, `server/vitest.config.ts` (Express, better-sqlite3, zod, cookie-parser, tsx, supertest) and `server/data/` git-ignored
- [ ] T003 [P] Scaffold `client/package.json`, `client/tsconfig.json`, `client/vite.config.ts` (proxy `/api` → `http://localhost:3001`), `client/index.html`, Vitest + Testing Library jsdom config

---

## Phase 2: Foundational (blocks all stories)

- [ ] T004 Write `server/src/db/schema.sql` for members, login_tokens, sessions, meetings, signups, outbox exactly per data-model.md (all field constraints per `DM:` definitions), plus `server/src/db/connection.ts`
- [ ] T005 [P] Implement `server/src/config.ts` (env parsing) and `server/src/lib/{clock,ids,tokens,errors,time-overlap}.ts` (injected clock DEC-007, UUID ids, SHA-256 token hashing, error class → DEC-008 `{ error: { code, message } }`, overlap rule `a.start < b.end && b.start < a.end` per research R6)
- [ ] T006 Implement `server/src/db/seed.ts` and `server/src/db/fresh.ts` (`npm run db:fresh`; seeds the organizer from SEED_ORGANIZER_EMAIL, DEC-004; seeding on an empty DB at startup)
- [ ] T007 Implement `server/src/app.ts` `createApp(db, clock)` with cookie-parser, JSON body, route mounting and the DEC-008 error handler in `server/src/middleware/error.ts`; `server/src/index.ts` starts it
- [ ] T008 [P] Implement `server/src/middleware/{session,requireMember,requireOrganizer}.ts` (session cookie lookup, ignore sessions of inactive members; 401 / `organizer_only` 403) used by every authenticated endpoint
- [ ] T009 [P] Implement `server/src/services/mail.ts` (`send(type, to, meetingId?, link?)` inserting into outbox per `DM:outbox.type`) and `server/src/routes/dev.ts` for `GET /api/dev/outbox` (`?to=` filter, oldest first, not mounted when `NODE_ENV=production`)
- [ ] T010 [P] Create server test helpers `server/tests/helpers.ts` (temp SQLite DB, controllable clock, `createMember`, `createMeeting`, `login(member)` using the outbox link, Supertest agent)
- [ ] T011 [P] Implement client shell: `client/src/api/client.ts` (same-origin fetch wrapper, credentials, DEC-008 error parsing), `client/src/lib/time.ts` (format in CLUB_TIME_ZONE), `client/src/main.tsx`, `client/src/App.tsx` (routes of `UI_CONTRACT.md`, auth guard redirecting signed-out visitors to `/sign-in` except `/sign-in` and `/auth/verify`), `client/src/components/{Nav,Forbidden,MeetingCard}.tsx` (`Nav` renders `nav-my-meetings-link`, `nav-profile-link` on every signed-in page, `nav-members-link` and `new-meeting-button` for organizers only; `Forbidden` renders `forbidden`)
- [ ] T012 [P] Contract-parity test in `server/tests/contract.test.ts`: every method + path of `_contracts/api-routes.json` (25 endpoints) is routed and error bodies have the DEC-008 shape (covers all endpoints; run last-to-green as endpoints land)
- [ ] T013 [P] Client test for the route guard in `client/tests/guard.test.tsx`: signed-out visit to `/`, `/my-meetings`, `/profile` redirects to `/sign-in`; `/sign-in` and `/auth/verify` do not (spec US1.6, FR-003)

**Checkpoint**: Foundation ready.

---

## Phase 3: User Story 1 — Sign in with an emailed one-time link (P1) 🎯 MVP

**Goal**: Invited, active people sign in via a one-time link; sessions last 60 days.
**Independent Test**: Seed organizer requests a link on `/sign-in`, the link is read from `/api/dev/outbox`, opened at `/auth/verify`, and the visitor lands on `/` signed in.

### Tests for US1

- [ ] T014 [P] [US1] AC-1 test for `POST /api/auth/request-link` in `server/tests/auth.test.ts`: uninvited email → `{ok:true}`, no outbox row, response identical to an invited email's; invalid email → 400 `invalid_email`
- [ ] T015 [P] [US1] AC-2 test for `POST /api/auth/verify` in `server/tests/auth.test.ts`: link 20 min old (clock moved) → 400 `invalid_token`; reused link → 400 `invalid_token`; valid link → `{member}` and session cookie
- [ ] T016 [P] [US1] Test `POST /api/auth/request-link` rate limit (6th request in an hour → 429 `too_many_links`), deactivated member gets no link and cannot use an issued link (400 `invalid_token`), and `POST /api/auth/logout` ends the session, in `server/tests/auth.test.ts` (spec US1.3–US1.5, FR-005)
- [ ] T017 [P] [US1] Page test for `/sign-in` in `client/tests/SignIn.test.tsx`: submitting shows `signin-confirmation` (same for any email); and for `/auth/verify?token=…` in `client/tests/Verify.test.tsx`: bad token shows `verify-error` with a link back to `/sign-in`, good token navigates to `/`

### Implementation for US1

- [ ] T018 [US1] Implement `POST /api/auth/request-link` in `server/src/routes/auth.ts`: zod email check (`invalid_email`); token random + hashed, 15-minute expiry per `DM:login_tokens` (login_tokens.expires_at); rate limit by counting `login_tokens` rows per email in the last hour (≥5 → `too_many_links`, research R8); uninvited/deactivated emails get `{ok:true}` with no row and no mail; queue `sign_in_link` via mail service
- [ ] T019 [US1] Implement `POST /api/auth/verify` and `POST /api/auth/logout` in `server/src/routes/auth.ts`: single-use token (`login_tokens.used_at`), create `sessions` row with 60-day expiry per `DM:sessions` (sessions.expires_at), HTTP-only cookie, `invalid_token` on unknown/used/expired
- [ ] T020 [P] [US1] Implement page `/sign-in` in `client/src/pages/SignIn.tsx` with `signin-email-input`, `signin-submit-button`, `signin-confirmation`
- [ ] T021 [P] [US1] Implement page `/auth/verify` in `client/src/pages/Verify.tsx`: posts the token to `POST /api/auth/verify`, goes to `/`, else renders `verify-error` with a link to `/sign-in`

**Checkpoint**: US1 independently functional.

---

## Phase 4: User Story 2 — Browse meetings and see my status (P1)

**Goal**: Member list and detail with privacy rules.
**Independent Test**: Publish two meetings (via test helpers); `/` shows both soonest first with seat counts; `/meetings/:meetingId` shows detail.

### Tests for US2

- [ ] T022 [P] [US2] AC-14 test for `GET /api/meetings/:meetingId` in `server/tests/visibility.test.ts`: member not going → `address` and `attendees` null; going member → address + first names only, no emails; organizer → both; draft → 404 `not_found` for a member
- [ ] T023 [P] [US2] Test `GET /api/meetings` in `server/tests/meetings.test.ts`: published, not-ended, soonest first, with `seatsLeft` and `myStatus`; draft/cancelled/past excluded; `?scope=all` organizer gets every status, member gets 403 `organizer_only`
- [ ] T024 [P] [US2] AC-7 (display) test for `GET /api/meetings/:meetingId` in `server/tests/visibility.test.ts`: waitlisted member gets `myWaitlistPosition`
- [ ] T025 [P] [US2] Page test for `/` in `client/tests/MeetingsList.test.tsx`: `meeting-list`, `meeting-card` (`data-meeting-id`), `meeting-card-title`, `meeting-card-seats` ("full, waitlist open" when full), `meeting-card-status` `data-status`; `meetings-empty` when none; `nav-members-link` and `new-meeting-button` only for organizers
- [ ] T026 [P] [US2] Page test for `/meetings/:meetingId` in `client/tests/MeetingDetail.test.tsx`: `meeting-title`, `meeting-neighbourhood`, `meeting-seats`, `meeting-my-status`; `meeting-address` and `attendee-name` hidden for non-going members (AC-14) and shown when going/organizer; `waitlist-position` contains the number when waitlisted (AC-7); `manage-attendees-link`/`edit-meeting-link` organizers only

### Implementation for US2

- [ ] T027 [US2] Implement `server/src/services/meetings.ts` read model (MeetingSummary/MeetingDetail mapping, derived `past` status per research R5, goingCount/seatsLeft/waitlistCount, myStatus/myWaitlistPosition, visibility rules of FR-018)
- [ ] T028 [US2] Implement `GET /api/meetings` (incl. `?scope=all`) and `GET /api/meetings/:meetingId` in `server/src/routes/meetings.ts`
- [ ] T029 [P] [US2] Implement page `/` in `client/src/pages/Meetings.tsx` using `MeetingCard` with the `UI_CONTRACT.md` anchors
- [ ] T030 [P] [US2] Implement the read-only part of page `/meetings/:meetingId` in `client/src/pages/MeetingDetail.tsx` (title, neighbourhood, address, seats, status, waitlist position, attendee names, organizer links, `meeting-error`)

---

## Phase 5: User Story 3 — Sign up and cancel my seat (P1)

**Goal**: One-tap sign-up and cancel with transactional seat counting.
**Independent Test**: Member signs up on `/meetings/:meetingId`; status Going, `signed_up` in outbox, seats left −1; cancel restores it.

### Tests for US3

- [ ] T031 [P] [US3] AC-4 test for `POST /api/meetings/:meetingId/signup` in `server/tests/signup.test.ts`: `{status:"going"}`, `signed_up` outbox row, `seatsLeft` decreases by 1
- [ ] T032 [P] [US3] AC-5 test for `POST /api/meetings/:meetingId/signup` in `server/tests/signup.test.ts`: overlapping going meeting → 409 `overlap`; back-to-back meetings allowed
- [ ] T033 [P] [US3] AC-6 test for `POST /api/meetings/:meetingId/signup` in `server/tests/concurrency.test.ts`: N parallel requests for the last seat → exactly one 200, others 409 `full`, going count ≤ capacity (research R2)
- [ ] T034 [P] [US3] AC-15 test for `POST /api/meetings/:meetingId/signup` in `server/tests/signup.test.ts`: after close → 409 `signup_closed`; before opens → `signup_not_open`; again when going → `already_going`; draft/cancelled/past → `not_published`
- [ ] T035 [P] [US3] Test `DELETE /api/meetings/:meetingId/signup` in `server/tests/signup.test.ts`: before close → `{status:"cancelled", late:false}`; after close before start → `late:true`; after start → 409 `meeting_started`; not going → 409 `not_going`
- [ ] T036 [P] [US3] Page test for `/meetings/:meetingId` in `client/tests/MeetingDetail.test.tsx`: `signup-button` → status `going`, `cancel-signup-button` appears; refused sign-up (overlap, closed) shows `meeting-error` with a reason (AC-5, AC-15)

### Implementation for US3

- [ ] T037 [US3] Implement `server/src/services/seats.ts` `signUp`/`cancel` each in one `BEGIN IMMEDIATE` better-sqlite3 transaction (DEC-009, research R1): capacity check, overlap check (R6), window checks, `signups` row per `DM:signups.state`/`signups.seq`, `late` per `DM:signups.late` set when cancelled after sign-up closes, error codes per `_contracts/api-routes.json`
- [ ] T038 [US3] Implement `POST /api/meetings/:meetingId/signup` and `DELETE /api/meetings/:meetingId/signup` in `server/src/routes/signup.ts`; queue `signed_up` via mail service
- [ ] T039 [US3] Add sign-up and cancel controls to page `/meetings/:meetingId` in `client/src/pages/MeetingDetail.tsx` (`signup-button`, `cancel-signup-button`, errors into `meeting-error`)

---

## Phase 6: User Story 4 — Waitlist with automatic promotion (P1)

**Goal**: Join/leave waitlist; automatic promotion of the first eligible member.
**Independent Test**: Fill a meeting, waitlist two members, cancel a going member 3 days out; first waitlisted is Going and a `promoted` email is queued.

### Tests for US4

- [ ] T040 [P] [US4] AC-7 test for `POST /api/meetings/:meetingId/waitlist` in `server/tests/waitlist.test.ts`: `{status:"waitlisted", position}` in join order; refused with `not_full`, `signup_closed`, `already_going`, `already_waitlisted`, `not_published`
- [ ] T041 [P] [US4] AC-8 test for `DELETE /api/meetings/:meetingId/signup` in `server/tests/waitlist.test.ts`: cancel 3 days out → first waitlisted becomes going, `promoted` outbox row
- [ ] T042 [P] [US4] AC-9 test for `DELETE /api/meetings/:meetingId/signup` in `server/tests/waitlist.test.ts`: cancel 6 h before start → `late:true`, seat stays empty, waitlist unchanged
- [ ] T043 [P] [US4] AC-10 test for `DELETE /api/meetings/:meetingId/signup` in `server/tests/waitlist.test.ts`: first waitlisted has an overlapping going seat → skipped and keeps place, next eligible promoted; all ineligible → seat empty
- [ ] T044 [P] [US4] Test `DELETE /api/meetings/:meetingId/waitlist` in `server/tests/waitlist.test.ts`: leaves at any time; not waitlisted → 409 `not_waitlisted`
- [ ] T045 [P] [US4] Page test for `/meetings/:meetingId` in `client/tests/MeetingDetail.test.tsx`: full → `join-waitlist-button`; after joining `leave-waitlist-button` and `waitlist-position` (AC-7)

### Implementation for US4

- [ ] T046 [US4] Extend `server/src/services/seats.ts` with `joinWaitlist`, `leaveWaitlist` and `promote` (first waitlisted by `DM:signups.seq` with no overlapping going seat; only while `now < startsAt − 24h`; sets `DM:signups.promoted_at`); call `promote` inside the cancel transaction
- [ ] T047 [US4] Implement `POST /api/meetings/:meetingId/waitlist` and `DELETE /api/meetings/:meetingId/waitlist` in `server/src/routes/waitlist.ts`; queue `waitlisted` and `promoted` emails
- [ ] T048 [US4] Add waitlist controls to page `/meetings/:meetingId` in `client/src/pages/MeetingDetail.tsx` (`join-waitlist-button`, `leave-waitlist-button`, `waitlist-position`)

---

## Phase 7: User Story 5 — Organizers create, edit, publish, cancel meetings (P1)

**Goal**: Full meeting lifecycle for organizers.
**Independent Test**: Organizer creates and publishes a capacity-10 meeting with a host on `/meetings/new`; host going, 9 seats left.
**Depends on**: US3/US4 seat service (host seat, capacity-raise promotion).

### Tests for US5

- [ ] T049 [P] [US5] AC-3 test for `POST /api/meetings` + `POST /api/meetings/:meetingId/publish` in `server/tests/meetings.test.ts`: creates draft (201, hidden from members); publish with capacity 10 and host → host going, `seatsLeft` 9; non-draft → 409 `not_a_draft`
- [ ] T050 [P] [US5] AC-11 test for `PATCH /api/meetings/:meetingId` in `server/tests/meetings.test.ts`: capacity 10 with 3 waitlisted, raise by 2 → first 2 promoted (even after the 24 h cut-off)
- [ ] T051 [P] [US5] AC-12 test for `PATCH /api/meetings/:meetingId` in `server/tests/meetings.test.ts`: capacity below going count → 409 `capacity_below_going`
- [ ] T052 [P] [US5] AC-13 test for `PATCH /api/meetings/:meetingId` in `server/tests/meetings.test.ts`: change of address/date/time → `meeting_changed` outbox rows for going + waitlisted; unrelated edit (host note) sends none
- [ ] T053 [P] [US5] Test `POST /api/meetings` / `PATCH` validation in `server/tests/meetings.test.ts`: 400 `invalid_meeting` for missing required, title >120, author >80, host note >500, capacity outside 2–40, start in past on create, close after start; defaults (120 min, close = start − 24 h); non-organizer → 403 `organizer_only`
- [ ] T054 [P] [US5] Test `POST /api/meetings/:meetingId/cancel` in `server/tests/meetings.test.ts`: becomes cancelled, `meeting_cancelled` emails to going + waitlisted; second cancel and `PATCH` on cancelled → 409 `meeting_cancelled`; `past` status once end time passes
- [ ] T055 [P] [US5] Page tests for `/meetings/new` and `/meetings/:meetingId/edit` in `client/tests/MeetingForm.test.tsx`: all `meeting-form-*` anchors, `meeting-form-save-button`, `meeting-form-publish-button` (draft/new only), `meeting-form-error` on refusal, `meeting-cancel-button` on a published meeting edit page, redirect to `/meetings/:meetingId` after save; non-organizer sees only `forbidden`

### Implementation for US5

- [ ] T056 [US5] Implement meeting write logic in `server/src/services/meetings.ts` (create draft, update, publish, cancel) with zod `MeetingInput` validation per `DM:meetings.book_title`, `DM:meetings.author`, `DM:meetings.host_note`, `DM:meetings.capacity`, `DM:meetings.duration_minutes`, `DM:meetings.signup_closes_at`, `DM:meetings.state`; host seat taken on publish via seats service; capacity-raise promotion; change detection for date/time/address
- [ ] T057 [US5] Implement `POST /api/meetings`, `PATCH /api/meetings/:meetingId`, `POST /api/meetings/:meetingId/publish`, `POST /api/meetings/:meetingId/cancel` in `server/src/routes/meetings.ts` (organizer-only, error codes per `_contracts/api-routes.json`); queue `meeting_published` (respecting opt-out, see US8), `meeting_changed`, `meeting_cancelled`
- [ ] T058 [US5] Implement pages `/meetings/new` and `/meetings/:meetingId/edit` in `client/src/pages/MeetingForm.tsx` (`datetime-local` interpreted in CLUB_TIME_ZONE and sent as UTC; host select from `GET /api/members`; `forbidden` for non-organizers)

---

## Phase 8: User Story 6 — Attendee list and check-in (P1)

**Goal**: Organizers/host see going list and waitlist, tick attendance, add and remove members.
**Independent Test**: In the check-in window tick one of two going members on `/meetings/:meetingId/attendees`; after the window closes the other is Missed.

### Tests for US6

- [ ] T059 [P] [US6] AC-16 test for `PUT /api/meetings/:meetingId/attendees/:memberId/attendance` in `server/tests/attendance.test.ts`: tick inside window (1 h before start → 24 h after end) ok and untickable; outside → 409 `outside_checkin_window`; not going → 409 `not_going`; host allowed, other member 403; after window closes untick member is `missed` in `GET /api/me/meetings`
- [ ] T060 [P] [US6] Test `GET /api/meetings/:meetingId/attendees` in `server/tests/attendance.test.ts`: going + waitlist in order, `attended`, `flagged` (≥3 missed/late in last 10 sign-ups, `DM:signups` derived outcomes); non-organizer 403
- [ ] T061 [P] [US6] Test `POST /api/meetings/:meetingId/attendees` and `DELETE /api/meetings/:meetingId/attendees/:memberId` in `server/tests/attendance.test.ts`: add after sign-up closes ok, full → 409 `full`, duplicate → `already_going`; remove emails `removed`, frees seat under promotion rules, unknown member → 404 `not_found`
- [ ] T062 [P] [US6] Page test for `/meetings/:meetingId/attendees` in `client/tests/Attendees.test.tsx`: `going-row`, `attendance-toggle`, `remove-attendee-button`, `waitlist-row` order, `add-attendee-select`/`add-attendee-button`, `member-flag`, `attendees-error`; non-organizer sees only `forbidden`

### Implementation for US6

- [ ] T063 [US6] Implement `server/src/services/flags.ts` (flag rule: ≥3 of missed/late in last 10 sign-ups by `DM:signups.joined_at`; missed derived per research R5) and add `addAttendee`/`removeAttendee` (transactional, `DM:signups.state` `removed`, promotion on remove) to `server/src/services/seats.ts`
- [ ] T064 [US6] Implement `GET/POST /api/meetings/:meetingId/attendees`, `DELETE /api/meetings/:meetingId/attendees/:memberId`, `PUT /api/meetings/:meetingId/attendees/:memberId/attendance` in `server/src/routes/attendees.ts` (attendance allows organizer or `hostId`, research R11; sets `DM:signups.attended`)
- [ ] T065 [US6] Implement page `/meetings/:meetingId/attendees` in `client/src/pages/Attendees.tsx` with all `UI_CONTRACT.md` anchors

---

## Phase 9: User Story 7 — Manage members and invitations (P1)

**Goal**: Invite, list, promote/demote, deactivate/reactivate.
**Independent Test**: Invite two emails on `/members`; both appear as members and each gets an `invitation` email.

### Tests for US7

- [ ] T066 [P] [US7] Test `POST /api/members/invitations` in `server/tests/members.test.ts`: comma/newline-separated list invites each + `invitation` emails (201 `{invited}`); existing member returned without second invitation; invalid address → 400 `invalid_email`; seeded organizer exists on empty DB (DEC-004)
- [ ] T067 [P] [US7] AC-17 test for `PATCH /api/members/:memberId` in `server/tests/members.test.ts`: deactivating a going member frees the seat and promotes the waitlist, removes their waitlist entries, history kept, sign-in refused; reactivate allows sign-in
- [ ] T068 [P] [US7] AC-18 test for `PATCH /api/members/:memberId` in `server/tests/members.test.ts`: sole organizer demoting self (or deactivating) → 409 `last_organizer`; with two organizers demote succeeds; promote succeeds
- [ ] T069 [P] [US7] Test `GET /api/members` in `server/tests/members.test.ts`: role, `attendedCount`, `missedCount`, `lateCancellationCount`, `flagged`; non-organizer 403
- [ ] T070 [P] [US7] Page test for `/members` in `client/tests/Members.test.tsx`: `member-row` (`data-member-id`), `member-role` `data-role`, `member-flag`, `member-role-button`, `member-deactivate-button`, `invite-emails-input`, `invite-submit-button`, `members-error`; non-organizer sees only `forbidden`

### Implementation for US7

- [ ] T071 [US7] Implement `server/src/services/members.ts` (invite with lower-casing per `DM:members.email`, role change, deactivate/reactivate per `DM:members.active` and `DM:members.role`, last-organizer guard, deactivation releasing seats/waitlist entries via seats service in one transaction, counts)
- [ ] T072 [US7] Implement `GET /api/members`, `POST /api/members/invitations`, `PATCH /api/members/:memberId` in `server/src/routes/members.ts`; queue `invitation` emails
- [ ] T073 [US7] Implement page `/members` in `client/src/pages/Members.tsx` with all `UI_CONTRACT.md` anchors

---

## Phase 10: User Story 8 — Email notifications and preferences (P1)

**Goal**: Every notification event queues the right email; opt-out affects only "new meeting published".
**Independent Test**: Opt a member out via `/profile`, publish a meeting, check no `meeting_published` email for them but a change email still arrives.

### Tests for US8

- [ ] T074 [P] [US8] AC-19 test for `PATCH /api/me` + `POST /api/meetings/:meetingId/publish` in `server/tests/notifications.test.ts`: opted-out member gets no `meeting_published` row but does get `meeting_changed`, `meeting_cancelled` and `reminder`
- [ ] T075 [P] [US8] Test notification coverage (FR-040) in `server/tests/notifications.test.ts`: `invitation`, `meeting_published` (all active, non-opted-out), `signed_up`/`waitlisted`, `promoted`, `meeting_changed`/`meeting_cancelled`, `removed` each queue to the stated recipients via `GET /api/dev/outbox`; outbox absent (404) when `NODE_ENV=production`
- [ ] T076 [P] [US8] Test reminder job in `server/tests/notifications.test.ts`: going members of a meeting starting within 48 h get exactly one `reminder` (second run adds none, de-dup per `DM:outbox` type+meeting_id+member_id)

### Implementation for US8

- [ ] T077 [US8] Implement `server/src/services/reminders.ts` (select going members of published meetings starting within 48 h without a `reminder` outbox row) and start a 60 s `setInterval` in `server/src/index.ts` (research R7)
- [ ] T078 [US8] Apply the `DM:members.notify_new_meetings` filter when sending `meeting_published` in `server/src/services/meetings.ts` (used by `POST /api/meetings/:meetingId/publish`)

---

## Phase 11: User Story 9 — My meetings and attendance history (P2)

**Independent Test**: After a past meeting is checked in, `/my-meetings` lists it under past with the correct outcome.

- [ ] T079 [P] [US9] Test `GET /api/me/meetings` in `server/tests/history.test.ts`: `upcoming` (going/waitlisted, MeetingSummary) and `past` outcomes `attended` / `missed` / `cancelled` (normal, late, removed and cancelled meeting all → `cancelled`)
- [ ] T080 [P] [US9] Page test for `/my-meetings` in `client/tests/MyMeetings.test.tsx`: `my-upcoming-item` (`data-meeting-id`, `data-status`), `my-past-item` (`data-outcome`), `my-meetings-empty`
- [ ] T081 [US9] Implement `GET /api/me/meetings` in `server/src/routes/me.ts` using derived outcomes (research R5)
- [ ] T082 [US9] Implement page `/my-meetings` in `client/src/pages/MyMeetings.tsx`

---

## Phase 12: User Story 10 — Profile (P2)

**Independent Test**: On `/profile` change the name and toggle; `profile-saved` appears.

- [ ] T083 [P] [US10] Test `GET /api/me` and `PATCH /api/me` in `server/tests/profile.test.ts`: valid update returns Member; invalid display name (outside `DM:members.display_name` limits) → 400 `invalid_display_name` and nothing changes; `notifyNewMeetings` toggles (US1.7)
- [ ] T084 [P] [US10] Page test for `/profile` in `client/tests/Profile.test.tsx`: `profile-name-input`, read-only `profile-email`, `profile-notify-toggle`, `profile-save-button`, `profile-saved` on success, `profile-error` on invalid name
- [ ] T085 [US10] Implement `GET /api/me` and `PATCH /api/me` in `server/src/routes/me.ts` (zod per `DM:members.display_name`, `DM:members.notify_new_meetings`)
- [ ] T086 [US10] Implement page `/profile` in `client/src/pages/Profile.tsx`

---

## Phase 13: User Story 11 — Add to calendar (P2)

**Independent Test**: Request `GET /api/meetings/:meetingId/calendar.ics` for a meeting and receive a valid VEVENT.

- [ ] T087 [P] [US11] Test `GET /api/meetings/:meetingId/calendar.ics` in `server/tests/calendar.test.ts`: `text/calendar`, title, UTC DTSTART/DTEND from duration; LOCATION is the full address only if the caller is going/organizer, else the neighbourhood; draft → 404 for a member
- [ ] T088 [US11] Implement `server/src/services/ics.ts` (research R9) and `GET /api/meetings/:meetingId/calendar.ics` in `server/src/routes/calendar.ts`
- [ ] T089 [US11] Add an "Add to calendar" link to page `/meetings/:meetingId` in `client/src/pages/MeetingDetail.tsx` pointing at `/api/meetings/:meetingId/calendar.ics` (extra anchor `add-to-calendar-link`; no existing anchor changed)

---

## Phase 14: Polish & Cross-Cutting

- [ ] T090 Run `server/tests/contract.test.ts` (T012) to green and confirm all 25 endpoints of `_contracts/api-routes.json` are covered by at least one test task above
- [ ] T091 [P] Responsive/mobile CSS pass across all pages in `client/src/styles.css` (FR-070, one-handed actions) and bundle-size check (FR-071)
- [ ] T092 [P] Verify every AC-1…AC-19 has a passing test (checklist against the quickstart.md AC table) and update that table if file names differ
- [ ] T093 Walk through quickstart.md scenarios 1–4 on `npm run dev` after `npm run db:fresh`; confirm `.env.example` works unchanged and `/api/dev/outbox` is absent with `NODE_ENV=production`

---

## AC → Test Task Traceability

| AC | Test task(s) | Endpoint / page |
|---|---|---|
| AC-1 | T014 | `POST /api/auth/request-link`, `/sign-in` (T017) |
| AC-2 | T015 | `POST /api/auth/verify`, `/auth/verify` (T017) |
| AC-3 | T049 | `POST /api/meetings`, `POST /api/meetings/:meetingId/publish` |
| AC-4 | T031 | `POST /api/meetings/:meetingId/signup` |
| AC-5 | T032, T036 | `POST /api/meetings/:meetingId/signup`, `/meetings/:meetingId` |
| AC-6 | T033 | `POST /api/meetings/:meetingId/signup` |
| AC-7 | T024, T040, T045 | `POST /api/meetings/:meetingId/waitlist`, `/meetings/:meetingId` |
| AC-8 | T041 | `DELETE /api/meetings/:meetingId/signup` |
| AC-9 | T042 | `DELETE /api/meetings/:meetingId/signup` |
| AC-10 | T043 | `DELETE /api/meetings/:meetingId/signup` |
| AC-11 | T050 | `PATCH /api/meetings/:meetingId` |
| AC-12 | T051 | `PATCH /api/meetings/:meetingId` |
| AC-13 | T052 | `PATCH /api/meetings/:meetingId` |
| AC-14 | T022, T026 | `GET /api/meetings/:meetingId`, `/meetings/:meetingId` |
| AC-15 | T034, T036 | `POST /api/meetings/:meetingId/signup`, `/meetings/:meetingId` |
| AC-16 | T059 | `PUT /api/meetings/:meetingId/attendees/:memberId/attendance`, `/meetings/:meetingId/attendees` (T062) |
| AC-17 | T067 | `PATCH /api/members/:memberId`, `/members` (T070) |
| AC-18 | T068 | `PATCH /api/members/:memberId`, `/members` (T070) |
| AC-19 | T074 | `PATCH /api/me`, `POST /api/meetings/:meetingId/publish`, `/profile` (T084) |

---

## Dependencies & Execution Order

- **Phase 1 → Phase 2 → stories**. Phase 2 blocks everything.
- **US1** (sign-in) first: tests of every later story authenticate through it (`login` helper uses the outbox link).
- **US2** depends only on Foundational + US1 (test helpers insert meetings directly).
- **US3** depends on US1; introduces `seats.ts`. **US4** extends `seats.ts` (promotion) → after US3.
- **US5** needs `seats.ts` (host seat, capacity-raise promotion) → after US3/US4. Its `meeting_published` opt-out filter is completed by US8 (T078).
- **US6** needs US3/US4 (`seats.ts`) and US2 read model; **US7** needs US4 (deactivation promotes) and US6's flag service (T063) for counts.
- **US8** after US5/US7 (the emails it verifies); **US9**, **US10**, **US11** need only US1 + US2 (+ US6 for check-in outcomes in US9 tests).
- **Polish** after all desired stories.

### Parallel opportunities

- Setup: T002 ‖ T003. Foundational: T005, T008, T009, T010, T011, T012, T013 in parallel after T004/T007.
- Within each story, all `[P]` test tasks run in parallel (different files or independent cases); server and client implementation tasks marked `[P]` run in parallel.
- After US4: US5, US6, US9, US10, US11 can proceed in parallel by different developers (note shared files `meetings.ts`, `seats.ts`, `MeetingDetail.tsx` — sequence edits to those).

```text
# US3 tests together:
T031 signup (AC-4) | T032 overlap (AC-5) | T033 concurrency (AC-6) | T034 closed (AC-15) | T035 cancel | T036 page
```

## Implementation Strategy

**MVP**: Phase 1 + 2 + US1 (sign-in), then US2 + US3 to deliver browse and sign-up; strictly, the product MVP is US1–US5 (sign-in, browse, sign-up, waitlist, meeting creation), because without meetings nothing can be signed up for. Validate after each story with its Independent Test, then add US6–US8, then P2 stories (US9–US11) and polish. Write each story's tests first and watch them fail before implementing.

## Notes

- Never edit `_contracts/api-routes.json` or `UI_CONTRACT.md`; extra anchors are allowed (T089).
- Commit after each task or logical group.
