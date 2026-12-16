---

description: "Task list for Gearshelf — Equipment Lending"
---

# Tasks: Gearshelf — Equipment Lending

**Input**: Design documents from `/specs/001-app/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, contracts/ui-routes.md, quickstart.md; authoritative inputs `_contracts/api-routes.json` and `UI_CONTRACT.md` (immutable, never edited)

**Tests**: REQUIRED. Per the user instruction and Constitution IV, every acceptance criterion (AC-01 … AC-34) has its own named test task, written first and failing before implementation. Every task names the endpoint (`METHOD /api/...`) or page (`/route`) it implements or tests.

**Organization**: Grouped by user story (spec.md) so each can be built and tested independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1…US9 (spec.md user stories)
- **Constraint citations**: `data-model.md` `Entity.field` means the field's constraints (length, enum, uniqueness, nullability) are those defined in `data-model.md` and are not restated here.
- Every `data-testid` in `UI_CONTRACT.md` for a page MUST be rendered exactly as named; page tasks implement that page's section of `UI_CONTRACT.md`.
- Test naming: each test's title starts with its AC/FR id (e.g. `AC-02: ...`).

## Path Conventions

Web app per plan.md: `client/src/{pages,components,api,tests}`, `server/src/{routes,services,middleware,db,dev}`, `server/tests/{contract,api,unit}`.

---

## Phase 1: Setup (Shared Infrastructure)

- [ ] T001 Create the npm-workspaces layout (root `package.json` with scripts `dev`, `db:fresh`, `test`; `client/`, `server/`) and `.env.example` that works unmodified, per plan.md
- [ ] T002 Initialize `server/package.json` and `server/tsconfig.json` (Express 4, zod, better-sqlite3, multer, Vitest, Supertest, TypeScript 5)
- [ ] T003 Initialize `client/package.json`, `client/tsconfig.json`, `client/vite.config.ts` (React 18, react-router, @tanstack/react-query, Vitest, Testing Library, jsdom; `/api` dev proxy to the server)
- [ ] T004 [P] Configure ESLint/Prettier and Vitest configs in `server/vitest.config.ts` and `client/vitest.config.ts`
- [ ] T005 [P] Add `.gitignore` entries for `server/data/`, `server/uploads/`, `.env`

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T006 Implement the SQLite schema for all tables in `data-model.md` (including `data-model.md` `members.role`, `members.member_number`, `members.email`, `items.asset_tag`, `items.status`, `reservations.status`, `loans.status`, `auth_tokens.kind`, `suspensions.source`, `categories.parent_id`) in `server/src/db/schema.ts`, with WAL mode and DB file `server/data/gearshelf.db`
- [ ] T007 Implement the seed (admin `admin@gearshelf.test`, DEC-004; default `settings` rows incl. high-value threshold $300, opening hours, workshop zone) in `server/src/db/seed.ts` and the `db:fresh` script in `server/src/db/fresh.ts`
- [ ] T008 [P] Implement the injectable clock and workshop-zone date helpers (open days, closing time, next open day) in `server/src/services/clock.ts` (DEC-007)
- [ ] T009 [P] Implement the error class and DEC-009 error-body middleware in `server/src/middleware/errors.ts`
- [ ] T010 [P] Implement scrypt/SHA-256 helpers for passwords and tokens in `server/src/services/crypto.ts`
- [ ] T011 Implement session middleware (cookie, 14-day member sessions, 30-minute sliding idle for the desk role, role read from DB each request) in `server/src/middleware/session.ts`
- [ ] T012 [P] Implement role-guard middleware (401 unauthenticated / 403 forbidden per `contracts/api.md`) in `server/src/middleware/roles.ts`
- [ ] T013 Implement the settings service (read/write, defaults) in `server/src/services/settings.ts`
- [ ] T014 Implement the outbox service (one row per recipient, `data-model.md` `outbox`) in `server/src/services/outbox.ts`
- [ ] T015 Implement the idempotent `reconcile(now)` service (no-shows, approval timeouts, overdue, Lost, suspension end, late counting; writes outbox in the same transaction) in `server/src/services/reconcile.ts` and its middleware in `server/src/middleware/reconcile.ts` (DEC-007)
- [ ] T016 Implement the Express app wiring and server entry in `server/src/app.ts` and `server/src/index.ts`, mounting one router per contract area
- [ ] T017 [P] Implement the dev-only routes `GET /api/dev/outbox`, `POST /api/dev/loans/:loanId/age`, `POST /api/dev/reservations/:reservationId/age` in `server/src/dev/routes.ts` (mounted only outside production, DEC-008)
- [ ] T018 [P] Create test helpers (temp-DB app factory, sign-in-as-role, seed item/member/loan, age helpers calling the dev endpoints) in `server/tests/helpers.ts`
- [ ] T019 [P] Contract test: iterate `_contracts/api-routes.json` and assert all 57 method+path pairs are mounted and each stated auth level answers 401/403 (all endpoints) in `server/tests/contract/routes.test.ts`
- [ ] T020 Implement the typed fetch wrapper and react-query provider in `client/src/api/client.ts` and app shell with router, route guards (redirect signed-out to `/sign-in`; `forbidden` anchor for wrong role) and the "on every signed-in page" anchors of `UI_CONTRACT.md` in `client/src/App.tsx` and `client/src/components/Layout.tsx`
- [ ] T021 [P] Client test: route guard redirects signed-out visitors from any page except `/sign-in`, `/forgot-password`, `/set-password` and shows only the `forbidden` anchor for wrong roles (FR-007) in `client/src/tests/guards.test.tsx`

**Checkpoint**: Foundation ready.

---

## Phase 3: User Story 1 - Sign in with an invited account (Priority: P1) 🎯 MVP

**Goal**: Invited members set a password, sign in, reset passwords; lockout and idle rules hold.

**Independent Test**: Import one member (seeded), read the invitation from `GET /api/dev/outbox`, open `/set-password?token=`, set a password, sign out, sign in at `/sign-in`.

### Tests for User Story 1

- [ ] T022 [P] [US1] AC-01 test: `POST /api/auth/set-password` with an invitation token aged 8 days returns the expired-link error, and `POST /api/auth/request-link` issues a new one, in `server/tests/api/auth.test.ts`
- [ ] T023 [P] [US1] AC-34 test: a desk-role session idle >30 minutes gets 401 from `GET /api/me`, while a member session at 13 days still works, in `server/tests/api/session-idle.test.ts`
- [ ] T024 [P] [US1] Test (FR-003, FR-006): `POST /api/auth/login` locks after 5 failures for 15 minutes even with the right password, refuses deactivated members, and `POST /api/auth/request-link` answers identically for unknown emails in `server/tests/api/auth.test.ts`
- [ ] T025 [P] [US1] AC-01 UI test: `/set-password?token=` shows the expired message and request-new-link action (anchors per `UI_CONTRACT.md`) in `client/src/tests/set-password.test.tsx`
- [ ] T026 [P] [US1] UI test: `/sign-in` and `/forgot-password` render their anchors, submit to `POST /api/auth/login` / `POST /api/auth/request-link`, and success lands on `/` in `client/src/tests/sign-in.test.tsx`

### Implementation for User Story 1

- [ ] T027 [US1] Implement the auth service (invite/reset tokens per `data-model.md` `auth_tokens.kind`, 7-day invite, 1-hour reset, single use, lockout via `members.failed_attempts`/`members.locked_until`, password ≥10 chars) in `server/src/services/auth.ts`
- [ ] T028 [US1] Implement `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/request-link`, `POST /api/auth/set-password` in `server/src/routes/auth.ts`
- [ ] T029 [US1] Implement `GET /api/me` and `PATCH /api/me` (notification preference `members.notify_due_tomorrow` only) in `server/src/routes/me.ts`
- [ ] T030 [P] [US1] Implement page `/sign-in` in `client/src/pages/SignIn.tsx`
- [ ] T031 [P] [US1] Implement page `/forgot-password` in `client/src/pages/ForgotPassword.tsx`
- [ ] T032 [P] [US1] Implement page `/set-password` (expired/invalid state with new-link request) in `client/src/pages/SetPassword.tsx`
- [ ] T033 [US1] Implement page `/account` (name, email, member number, suspension, "due tomorrow" toggle saved on change via `PATCH /api/me`; FR-047) in `client/src/pages/Account.tsx`
- [ ] T034 [P] [US1] UI test: `/account` toggle persists via `PATCH /api/me` (FR-047) in `client/src/tests/account.test.tsx`

**Checkpoint**: US1 independently functional.

---

## Phase 4: User Story 2 - Browse the catalog and reserve an item (Priority: P1)

**Goal**: Browse/search grouped catalog, view item detail, reserve with buffer, limits and suspension rules, cancel.

**Independent Test**: With one seeded item, sign in as a member, reserve it 5 days ahead via `/items/:itemId/reserve`, confirm it is unavailable to others for that range plus buffer.

### Tests for User Story 2

- [ ] T035 [P] [US2] AC-02 test: `POST /api/reservations` pickup +5 days → Confirmed; a second member's overlapping request (incl. 1-day buffer) is refused in `server/tests/api/reservations.test.ts`
- [ ] T036 [P] [US2] AC-03 test: `POST /api/reservations` pickup +22 days is rejected (400) in `server/tests/api/reservations.test.ts`
- [ ] T037 [P] [US2] AC-04 test: `POST /api/reservations` whose computed return date is a closed day moves to the next open day; `GET /api/calendar` marks closed days in `server/tests/api/reservations.test.ts`
- [ ] T038 [P] [US2] AC-05 test: `POST /api/reservations` with 5 items already reserved/on loan is rejected with the limit shown in `server/tests/api/reservation-limits.test.ts`
- [ ] T039 [P] [US2] AC-06 test: `POST /api/reservations` for a second high-value item is rejected in `server/tests/api/reservation-limits.test.ts`
- [ ] T040 [P] [US2] AC-26 test: `POST /api/reservations` by a suspended member is blocked and the response carries the suspension end date in `server/tests/api/reservation-limits.test.ts`
- [ ] T041 [P] [US2] Test (FR-022): `POST /api/reservations/:reservationId/cancel` makes the reservation Cancelled and frees the item; `GET /api/reservations/:reservationId` reflects it, in `server/tests/api/reservations.test.ts`
- [ ] T042 [P] [US2] Test (FR-010, FR-011): `GET /api/catalog` groups by name+category ("3 of 5 available"), filters, lists available first, and answers <1 s with 1,000 items in `server/tests/api/catalog.test.ts`
- [ ] T043 [P] [US2] UI tests for pages `/` (cards, search, filters), `/items/:itemId` (detail incl. not-found), `/items/:itemId/reserve` (return date shown after pickup chosen; AC-03/AC-05/AC-06/AC-26 errors shown) and `/my-loans` (tabs, empty states, cancel) in `client/src/tests/catalog-reserve.test.tsx`

### Implementation for User Story 2

- [ ] T044 [P] [US2] Implement the availability/overlap service (buffer, next available date, group→item assignment) in `server/src/services/availability.ts`
- [ ] T045 [US2] Implement the reservation service (single `BEGIN IMMEDIATE` transaction; horizon, open days, limits, suspension block; `reservations.status` per `data-model.md`; FR-017–FR-025) in `server/src/services/reservations.ts`
- [ ] T046 [US2] Implement `GET /api/categories`, `GET /api/catalog`, `GET /api/items/:itemId`, `GET /api/calendar` in `server/src/routes/catalog.ts`
- [ ] T047 [US2] Implement `POST /api/reservations`, `GET /api/reservations/:reservationId`, `POST /api/reservations/:reservationId/cancel` in `server/src/routes/reservations.ts`
- [ ] T048 [US2] Implement `GET /api/me/loans` (Current/Reservations/History) in `server/src/routes/me.ts`
- [ ] T049 [P] [US2] Implement client query hooks for catalog, items, calendar, reservations, my loans in `client/src/api/catalog.ts`
- [ ] T050 [P] [US2] Implement page `/` Catalog in `client/src/pages/Catalog.tsx`
- [ ] T051 [P] [US2] Implement page `/items/:itemId` in `client/src/pages/ItemDetail.tsx`
- [ ] T052 [P] [US2] Implement page `/items/:itemId/reserve` in `client/src/pages/Reserve.tsx`
- [ ] T053 [US2] Implement page `/my-loans` in `client/src/pages/MyLoans.tsx`

**Checkpoint**: US1 + US2 work.

---

## Phase 5: User Story 3 - Desk checks items out and in (Priority: P1)

**Goal**: Scanner-driven checkout and return with kit checklists, all-or-nothing, concurrency safety.

**Independent Test**: Reserve as a member; at `/desk/checkout` check out to that member using keyboard/scanner input only; return at `/desk/return`.

### Tests for User Story 3

- [ ] T054 [P] [US3] AC-11 test: `POST /api/desk/checkout` on a reserved item creates a loan with due date and an outbox receipt (`GET /api/dev/outbox`) in `server/tests/api/checkout.test.ts`
- [ ] T055 [P] [US3] AC-12 test: `POST /api/desk/checkout` is blocked for an item reserved by someone else for tomorrow in `server/tests/api/checkout.test.ts`
- [ ] T056 [P] [US3] AC-13 test: `POST /api/desk/checkout` by a desk volunteer to their own member number is blocked in `server/tests/api/checkout.test.ts`
- [ ] T057 [P] [US3] AC-14 test: `POST /api/desk/checkout` walk-in of a high-value item with no approved reservation is blocked with "ask a coordinator" in `server/tests/api/checkout.test.ts`
- [ ] T058 [P] [US3] AC-15 test: two parallel `POST /api/desk/checkout` requests for the same item against a file DB → exactly one loan, the other "already on loan" in `server/tests/api/checkout-concurrency.test.ts`
- [ ] T059 [P] [US3] AC-16 test: `POST /api/desk/checkout` with an unticked kit part not recorded missing is blocked; a part already missing needs no tick in `server/tests/api/checkout.test.ts`
- [ ] T060 [P] [US3] AC-17 test: `POST /api/desk/returns` Good condition, not inspected → Returned, item Available only after the 1-day buffer in `server/tests/api/returns.test.ts`
- [ ] T061 [P] [US3] AC-18 test: `POST /api/desk/returns` Needs repair → item Under repair and reservations in next 14 days flagged (not cancelled) in `server/tests/api/returns.test.ts`
- [ ] T062 [P] [US3] AC-19 test: `POST /api/desk/returns` with a missing part → Returned incomplete, part recorded on `item_kit_parts`, coordinators in the outbox in `server/tests/api/returns.test.ts`
- [ ] T063 [P] [US3] AC-27 test: `POST /api/desk/returns` for a suspended member's loan is accepted in `server/tests/api/returns.test.ts`
- [ ] T064 [P] [US3] AC-33 test: `GET /api/desk/members/:memberNumber` and `GET /api/members` as desk omit the email address in `server/tests/api/desk-members.test.ts`
- [ ] T065 [P] [US3] Test (FR-043, return photos): `POST /api/loans/:loanId/photos` accepts ≤3 photos of ≤5 MB and refuses more, in `server/tests/api/loan-photos.test.ts`
- [ ] T066 [P] [US3] UI tests for pages `/desk` (scan routing, today's lists), `/desk/checkout` (scanner-only flow, AC-12–AC-16 messages), `/desk/return` (parts, condition, photos) and `/desk/members` (no email shown, AC-33) in `client/src/tests/desk.test.tsx`

### Implementation for User Story 3

- [ ] T067 [P] [US3] Implement the file-upload helper (multer, 5 MB, count limits, authenticated static serving under `server/uploads/`; `data-model.md` `item_photos`, `loan_photos`) in `server/src/services/uploads.ts`
- [ ] T068 [US3] Implement the checkout service (all-or-nothing transaction, kit parts, walk-in rules, self-checkout block, high-value block, due at closing time, receipt email; `data-model.md` `loans.status`) in `server/src/services/loans.ts`
- [ ] T069 [US3] Implement the return service (condition, buffer/`items.available_after`, Under repair + flagging, `loan_missing_parts`, coordinator notices, late counting) in `server/src/services/returns.ts`
- [ ] T070 [US3] Implement `GET /api/desk/home`, `GET /api/desk/members/:memberNumber`, `GET /api/desk/items/:assetTag`, `POST /api/desk/checkout`, `POST /api/desk/returns` in `server/src/routes/desk.ts`
- [ ] T071 [US3] Implement `GET /api/loans`, `GET /api/loans/:loanId`, `POST /api/loans/:loanId/photos` in `server/src/routes/loans.ts`
- [ ] T072 [US3] Implement `GET /api/members` (desk/coordinator/admin search; email hidden from desk) and `GET /api/members/:memberId` in `server/src/routes/members.ts`
- [ ] T073 [P] [US3] Implement page `/desk` in `client/src/pages/desk/DeskHome.tsx`
- [ ] T074 [P] [US3] Implement page `/desk/checkout` in `client/src/pages/desk/Checkout.tsx`
- [ ] T075 [P] [US3] Implement page `/desk/return` in `client/src/pages/desk/Return.tsx`
- [ ] T076 [P] [US3] Implement page `/desk/members` in `client/src/pages/desk/Members.tsx`
- [ ] T077 [US3] Implement page `/loans/:loanId` (item, dates, status, notes, return details; Extend button added in US5) in `client/src/pages/LoanDetail.tsx`

**Checkpoint**: MVP lending loop (US1–US3) works.

---

## Phase 6: User Story 4 - High-value approval (Priority: P2)

**Goal**: High-value reservations go to Pending approval and are decided by another coordinator.

**Independent Test**: Reserve a $450 item, see Pending approval, approve at `/manage/approvals` as a different coordinator, then check out.

### Tests for User Story 4

- [ ] T078 [P] [US4] AC-07 test: `POST /api/reservations` for a $450 item → Pending approval, purpose note <20 chars rejected, item held, in `server/tests/api/approvals.test.ts`
- [ ] T079 [P] [US4] AC-08 test: `POST /api/reservations/:reservationId/approve` and `/decline` by the requesting coordinator are refused; another coordinator succeeds, in `server/tests/api/approvals.test.ts`
- [ ] T080 [P] [US4] AC-09 test: after `POST /api/dev/reservations/:reservationId/age`, `GET /api/reservations/:reservationId` shows Declined "not reviewed in time" (48 h or noon on pickup date) and member + coordinators are in `GET /api/dev/outbox`, in `server/tests/api/approvals.test.ts`
- [ ] T081 [P] [US4] Test (FR-028): `POST /api/reservations/:reservationId/decline` requires a reason and `GET /api/approvals` lists pending requests with member history, in `server/tests/api/approvals.test.ts`
- [ ] T082 [P] [US4] UI test for page `/manage/approvals` (approve, decline with reason, own-request refusal shown) in `client/src/tests/approvals.test.tsx`

### Implementation for User Story 4

- [ ] T083 [US4] Extend the reservation service with the high-value path (snapshot `reservations.high_value`, `reservations.purpose_note`, `reservations.decline_reason`, hold while pending, timeout in reconcile) in `server/src/services/reservations.ts` and `server/src/services/reconcile.ts`
- [ ] T084 [US4] Implement `GET /api/approvals`, `POST /api/reservations/:reservationId/approve`, `POST /api/reservations/:reservationId/decline` in `server/src/routes/approvals.ts`
- [ ] T085 [US4] Implement page `/manage/approvals` in `client/src/pages/manage/Approvals.tsx`

**Checkpoint**: US4 works.

---

## Phase 7: User Story 5 - Extensions, overdue handling and suspension (Priority: P2)

**Goal**: Extensions, reminders, Overdue, Lost, and automatic suspension.

**Independent Test**: Use `POST /api/dev/loans/:loanId/age` to move dates and observe extension availability, Overdue, reminders, suspension.

### Tests for User Story 5

- [ ] T086 [P] [US5] AC-20 test: `POST /api/loans/:loanId/extend` on a loan 3 days from due is refused and `GET /api/loans/:loanId` has `canExtend` false in `server/tests/api/extensions.test.ts`
- [ ] T087 [P] [US5] AC-21 test: `POST /api/loans/:loanId/extend` within 2 days of due, no conflict → approved, due date moves, total ≤14 days in `server/tests/api/extensions.test.ts`
- [ ] T088 [P] [US5] AC-22 test: `POST /api/loans/:loanId/extend` refused with a reason when another member's reservation overlaps in `server/tests/api/extensions.test.ts`
- [ ] T089 [P] [US5] AC-23 test: second `POST /api/loans/:loanId/extend` refused in `server/tests/api/extensions.test.ts`
- [ ] T090 [P] [US5] AC-24 test: after `POST /api/dev/loans/:loanId/age`, `GET /api/loans/:loanId` is Overdue and `GET /api/dev/outbox` has reminders at day −1, 0, 1, 3, 7 (coordinators copied from day 7), de-duplicated via `reminder_log`, in `server/tests/api/overdue.test.ts`
- [ ] T091 [P] [US5] AC-25 test: third late return in 90 days via `POST /api/desk/returns` creates a 30-day suspension visible at `GET /api/suspensions` and emailed, in `server/tests/api/suspension-auto.test.ts`
- [ ] T092 [P] [US5] AC-28 test: loan aged 30 days overdue → `GET /api/loans/:loanId` Lost, item Missing, member suspended until lifted; coordinator return makes it Returned (late) in `server/tests/api/overdue.test.ts`
- [ ] T093 [P] [US5] Test (FR-050): `PATCH /api/loans/:loanId` (coordinator due-date change) works; member extend of a high-value or Overdue loan refused; `POST /api/loans/:loanId/mark-lost` works, in `server/tests/api/loan-admin.test.ts`
- [ ] T094 [P] [US5] UI test for page `/loans/:loanId`: Extend button shown only while `canExtend`; refusal reason displayed (AC-20–AC-23) in `client/src/tests/loan-detail.test.tsx`

### Implementation for User Story 5

- [ ] T095 [US5] Implement the extension service (window, cap, overlap check, one per loan, high-value/Overdue/suspended exclusions; `loans.extended`) in `server/src/services/extensions.ts`
- [ ] T096 [US5] Implement overdue/Lost/late-count/auto-suspension logic in `server/src/services/reconcile.ts` and `server/src/services/suspensions.ts` (`data-model.md` `suspensions.source`, `suspensions.ends_on`)
- [ ] T097 [US5] Implement the in-process reminder scheduler (`setInterval`, de-dupe by `reminder_log` unique loan+kind) in `server/src/services/reminders.ts`
- [ ] T098 [US5] Implement `POST /api/loans/:loanId/extend`, `PATCH /api/loans/:loanId`, `POST /api/loans/:loanId/mark-lost` in `server/src/routes/loans.ts`
- [ ] T099 [US5] Add the Extend action and refusal reason to page `/loans/:loanId` in `client/src/pages/LoanDetail.tsx`

**Checkpoint**: US5 works.

---

## Phase 8: User Story 6 - Catalog and category management (Priority: P2)

**Goal**: Coordinators manage items, kit contents, photos, labels, categories.

**Independent Test**: Create a category and item at `/manage/items/new`, edit, open label, retire with and without an open reservation.

### Tests for User Story 6

- [ ] T100 [P] [US6] AC-31 test: `POST /api/items/:itemId/retire` rejected with a future reservation or open loan; succeeds otherwise and hides the item from `GET /api/catalog` while `GET /api/items` keeps it, in `server/tests/api/items.test.ts`
- [ ] T101 [P] [US6] Test (FR-009, FR-015): `POST /api/items` and `PATCH /api/items/:itemId` enforce `data-model.md` `items.asset_tag`, `items.name`, `item_kit_parts` uniqueness; duplicate tag refused; `GET /api/items` lists, in `server/tests/api/items.test.ts`
- [ ] T102 [P] [US6] Test (FR-015): `POST /api/items/:itemId/photos` (≤6, 5 MB) and `DELETE /api/items/:itemId/photos/:photoId` in `server/tests/api/item-photos.test.ts`
- [ ] T103 [P] [US6] Test (FR-016): `POST /api/categories`, `PATCH /api/categories/:categoryId`, `DELETE /api/categories/:categoryId` enforce depth 2 (`too_deep`) and `category_in_use` in `server/tests/api/categories.test.ts`
- [ ] T104 [P] [US6] Test (FR-014): `PATCH /api/items/:itemId` changing `items.replacement_value` across the threshold leaves existing reservations unchanged in `server/tests/api/items.test.ts`
- [ ] T105 [P] [US6] UI tests for pages `/manage/items`, `/manage/items/new`, `/manage/items/:itemId/edit` (incl. label, kit parts missing/found) and `/manage/categories` in `client/src/tests/manage-items.test.tsx`

### Implementation for User Story 6

- [ ] T106 [US6] Implement the item service (CRUD, kit parts, retire guard, photos) in `server/src/services/items.ts`
- [ ] T107 [US6] Implement `GET /api/items`, `POST /api/items`, `PATCH /api/items/:itemId`, `POST /api/items/:itemId/retire`, `POST /api/items/:itemId/photos`, `DELETE /api/items/:itemId/photos/:photoId` in `server/src/routes/items.ts`
- [ ] T108 [US6] Implement `POST /api/categories`, `PATCH /api/categories/:categoryId`, `DELETE /api/categories/:categoryId` in `server/src/routes/categories.ts`
- [ ] T109 [P] [US6] Implement page `/manage/items` in `client/src/pages/manage/Items.tsx`
- [ ] T110 [P] [US6] Implement pages `/manage/items/new` and `/manage/items/:itemId/edit` (incl. printable barcode label) in `client/src/pages/manage/ItemEditor.tsx`
- [ ] T111 [P] [US6] Implement page `/manage/categories` in `client/src/pages/manage/Categories.tsx`

**Checkpoint**: US6 works.

---

## Phase 9: User Story 7 - Member import and roles (Priority: P2)

**Goal**: Admin imports members via preview/confirm, assigns roles, edits settings.

**Independent Test**: Preview then confirm a 200-row CSV with one bad email at `/manage/members`.

### Tests for User Story 7

- [ ] T112 [P] [US7] AC-29 test: `POST /api/members/import/preview` then `POST /api/members/import/:importId/confirm` on 200 rows with one bad email → 199 processed, 1 error; preview changes nothing; second confirm → `already_confirmed`, in `server/tests/api/import.test.ts`
- [ ] T113 [P] [US7] AC-30 test: full-sync `POST /api/members/import/:importId/confirm` deactivates an omitted member with an open loan; loan remains and `GET /api/desk/home` still lists it overdue; admin never deactivated, in `server/tests/api/import.test.ts`
- [ ] T114 [P] [US7] Test (FR-057): `POST /api/members/import/preview` rejects >2 MB or >5,000 rows and duplicate emails per row, in `server/tests/api/import.test.ts`
- [ ] T115 [P] [US7] Test (FR-061, FR-064): `PATCH /api/members/:memberId` assigns `data-model.md` `members.role`; `GET /api/settings` and `PATCH /api/settings` admin-only, in `server/tests/api/members-settings.test.ts`
- [ ] T116 [P] [US7] UI tests for pages `/manage/members` (upload, preview counts, confirm, role change saved on change) and `/manage/settings` in `client/src/tests/admin.test.tsx`

### Implementation for User Story 7

- [ ] T117 [US7] Implement the CSV parser and import service (preview, confirm once, invitations, full sync, `member_imports`) in `server/src/services/import.ts`
- [ ] T118 [US7] Implement `POST /api/members/import/preview`, `POST /api/members/import/:importId/confirm` and `PATCH /api/members/:memberId` in `server/src/routes/members.ts`
- [ ] T119 [US7] Implement `GET /api/settings`, `PATCH /api/settings` in `server/src/routes/settings.ts`
- [ ] T120 [P] [US7] Implement page `/manage/members` in `client/src/pages/manage/Members.tsx`
- [ ] T121 [P] [US7] Implement page `/manage/settings` in `client/src/pages/manage/Settings.tsx`

**Checkpoint**: US7 works.

---

## Phase 10: User Story 8 - Suspension management and no-shows (Priority: P3)

**Goal**: Coordinators manage suspensions; no-shows applied automatically.

**Independent Test**: Suspend manually, lift, age a reservation to a no-show.

### Tests for User Story 8

- [ ] T122 [P] [US8] AC-10 test: after `POST /api/dev/reservations/:reservationId/age` past closing time on pickup date, `GET /api/reservations/:reservationId` is No-show and the item is free in `server/tests/api/noshow.test.ts`
- [ ] T123 [P] [US8] Test (FR-056): `POST /api/members/:memberId/suspension` (reason + end date; 409 `already_suspended`), `POST /api/members/:memberId/suspension/lift` (reason), `GET /api/suspensions`, emails in outbox, member can reserve again, in `server/tests/api/suspensions.test.ts`
- [ ] T124 [P] [US8] UI test for page `/manage/suspensions` (list, lift, manual suspend) in `client/src/tests/suspensions.test.tsx`

### Implementation for User Story 8

- [ ] T125 [US8] Implement manual suspend/lift in `server/src/services/suspensions.ts` and no-show handling (three in 60 days = one late return) in `server/src/services/reconcile.ts`
- [ ] T126 [US8] Implement `GET /api/suspensions`, `POST /api/members/:memberId/suspension`, `POST /api/members/:memberId/suspension/lift` in `server/src/routes/suspensions.ts`
- [ ] T127 [US8] Implement page `/manage/suspensions` in `client/src/pages/manage/Suspensions.tsx`

**Checkpoint**: US8 works.

---

## Phase 11: User Story 9 - Stock count, maintenance, reports, audit log (Priority: P3)

**Goal**: P1-feature set of the PRD (F-13…F-16), designed only as far as the contracts require.

**Independent Test**: Start a count, scan all but 3 items, close it, see 3 listed and statuses unchanged.

### Tests for User Story 9

- [ ] T128 [P] [US9] AC-32 test: `POST /api/stock-counts`, `POST /api/stock-counts/:countId/scans`, `POST /api/stock-counts/:countId/close` → 3 expected-but-not-seen listed, item statuses unchanged; one open session only; unknown tag recorded, in `server/tests/api/stock-count.test.ts`
- [ ] T129 [P] [US9] Test (FR-068): `POST /api/items/:itemId/repair`, `GET /api/items/:itemId/repair-log`, `POST /api/items/:itemId/repair-log`, `POST /api/items/:itemId/return-to-service` in `server/tests/api/repair.test.ts`
- [ ] T130 [P] [US9] UI tests for pages `/stock-count`, `/manage/maintenance`, `/manage/reports`, `/manage/audit-log` per the P1 section of `UI_CONTRACT.md` in `client/src/tests/p1-pages.test.tsx`

### Implementation for User Story 9

- [ ] T131 [US9] Implement the stock-count service and `POST /api/stock-counts`, `POST /api/stock-counts/:countId/scans`, `POST /api/stock-counts/:countId/close` in `server/src/services/stock-count.ts` and `server/src/routes/stock-counts.ts` (`data-model.md` `stock_count_sessions.scope`)
- [ ] T132 [US9] Implement `POST /api/items/:itemId/repair`, `POST /api/items/:itemId/return-to-service`, `GET /api/items/:itemId/repair-log`, `POST /api/items/:itemId/repair-log` in `server/src/routes/repair.ts`
- [ ] T133 [US9] Implement audit-log writes (FR-070) in `server/src/services/audit.ts` and the `/manage/audit-log` and `/manage/reports` data paths only as far as the contracts and `UI_CONTRACT.md` P1 section define them (no routes beyond `_contracts/api-routes.json` unless the contract notes allow)
- [ ] T134 [P] [US9] Implement page `/stock-count` in `client/src/pages/StockCount.tsx`
- [ ] T135 [P] [US9] Implement pages `/manage/maintenance`, `/manage/reports`, `/manage/audit-log` in `client/src/pages/manage/P1Pages.tsx`

**Checkpoint**: All stories functional.

---

## Phase 12: Polish & Cross-Cutting Concerns

- [ ] T136 [P] Verify every `data-testid` of `UI_CONTRACT.md` is rendered on its page with a client test sweep in `client/src/tests/anchors.test.tsx`
- [ ] T137 [P] Traceability check: a test in `server/tests/contract/ac-coverage.test.ts` fails if any of AC-01…AC-34 has no test titled with its id
- [ ] T138 [P] Data hygiene (FR-073): deletion 24 months after deactivation unless a loan is open, daily DB backup script in `server/src/services/retention.ts`, with a unit test in `server/tests/unit/retention.test.ts`
- [ ] T139 Security pass: authenticated uploads route, cookie flags, no email exposure for desk (`GET /api/desk/members/:memberNumber`, `GET /api/members`) in `server/src/middleware/`
- [ ] T140 Run the quickstart.md scenarios 1–7 manually and `npm test` fully green; fix gaps

---

## Dependencies & Execution Order

- Setup (1) → Foundational (2) → user stories → Polish.
- US1 first (sign-in for all). US2 depends on US1 and uses test-seeded items (no dependency on US6 UI). US3 depends on US2's reservations. US4 extends US2's reservation service. US5 depends on US3 (loans/returns). US6 is independent after Foundational (shares `server/src/routes/items.ts` only with seeding). US7 is independent (members route file shared with US3 T072 → do T072 before T118). US8 depends on US5's suspension service (T096). US9 depends on US6 items.
- Shared files (sequence, don't parallelize): `server/src/services/reconcile.ts` (T015, T083, T096, T125), `server/src/routes/loans.ts` (T071, T098), `server/src/routes/members.ts` (T072, T118), `server/src/routes/me.ts` (T029, T048), `server/src/services/suspensions.ts` (T096, T125), `client/src/pages/LoanDetail.tsx` (T077, T099).
- Within a story: tests (failing) → services → routes → pages.

## Parallel Examples

```text
US2 tests:  T035 T036 T037 T038 T039 T040 T041 T042 T043 (separate files/sections)
US2 pages:  T050 T051 T052 (after T049)
US3 pages:  T073 T074 T075 T076
Stories after Foundational: US1 and US6 and US7 can proceed in parallel
```

## Implementation Strategy

- **MVP**: Phases 1–2, then US1 → US2 → US3 (full lending loop); validate with quickstart scenarios 1, 3, 4.
- **Increment**: US4 → US5 → US6 → US7 → US8 → US9, each validated by its Independent Test and its AC tests.
- Commit after each task or logical group; never edit `_contracts/`, `UI_CONTRACT.md`, `docs/`.
