# Tasks: Oakmere Clinics — Appointment Booking and Scheduling

**Input**: Design documents from `/specs/001-app/` (spec.md, plan.md, research.md, data-model.md, contracts/api-endpoints.md, contracts/ui-routes.md, quickstart.md)

**Prerequisites**: plan.md, spec.md. Fixed inputs that tasks must not change: `docs/PRD.md`, `docs/DESIGN.md`, `_contracts/api-routes.json`, `UI_CONTRACT.md`.

**Tests**: REQUIRED. Constitution IV and the request for this task list: every acceptance criterion AC-001…AC-047 has its own test task, and every task names the endpoint (`METHOD /api/...`) or page (`/route`) it implements or tests. Time rules are tested by creating data on the needed side of the rule, never by moving the clock (DEC-008).

**Organization**: Grouped by user story (spec.md priorities). Test tasks come first inside each story and must fail before the implementation tasks.

## Format: `- [ ] T### [P?] [US#] Description with file path`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[US#]**: user story from spec.md (story phases only)
- Paths follow plan.md: `client/src/...`, `server/src/...`, `server/tests/{contract,api,unit}/`, `client/tests/`
- API test files are named by criterion, e.g. `server/tests/api/ac-006.test.ts`; page-anchor tests are `client/tests/pages/<page>.test.tsx`
- Data-model citations use the form `data-model.md` `table.field` (data-model.md names tables in snake_case); a constraint is not repeated here, the cited definition governs.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization (DEC-001, DEC-002)

- [ ] T001 Create root `package.json` (npm workspaces `client`, `server`; scripts `dev` via `concurrently`, `db:fresh`, `test`), `.env.example` that works unedited, and `.gitignore`
- [ ] T002 [P] Initialize `server/` (TypeScript, Express, better-sqlite3, zod, cookie-parser, tsx, Vitest, Supertest) in `server/package.json` and `server/tsconfig.json`
- [ ] T003 [P] Initialize `client/` (React 18, Vite, react-router-dom, Vitest, React Testing Library) in `client/package.json`, `client/tsconfig.json`, and `client/vite.config.ts` proxying `/api` to the server
- [ ] T004 [P] Configure lint/format and Vitest configs in `server/vitest.config.ts` and `client/vitest.config.ts` (temp-DB-per-file test isolation, R-11)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure every story needs. No story work starts before this phase is done.

- [ ] T005 Write the SQLite schema for all tables in `server/src/db/schema.sql` and migration runner in `server/src/db/migrate.ts`, following `data-model.md`; cite and enforce `data-model.md` `patient_account.phone`, `staff_account.role`, `visitor.relationship`, `department.code`, `clinic.status`, `schedule_session.status`, `slot_rule.slot_minutes`, `slot_rule.capacity_per_slot`, `slot_rule.walk_in_limit_per_session`, `doctor.active`, `global_rules` values. Also store the cancellation cutoff and reschedule limit in force on each `appointment` row at creation (needed for AC-044 "existing ones keep the old rule"; data-model.md currently says no rule snapshot is stored)
- [ ] T006 Update `specs/001-app/data-model.md` `appointment` entry to list the stored rule-in-force columns added by the previous task (documented deviation, needed by `PATCH /api/rules` / AC-044)
- [ ] T007 Implement seed (admin / `Oakmere-Admin-1` exempt from password change, four departments `general-practice`, `dental`, `paediatrics`, `physiotherapy`; DEC-004) in `server/src/db/seed.ts` and the `db:fresh` script in `server/src/db/fresh.ts` (cites `data-model.md` `department.code`, `staff_account.role`)
- [ ] T008 [P] Implement time library (clinic time zone via `Intl.DateTimeFormat`, UTC ISO storage, date/time parsing; DEC-008, R-7) in `server/src/lib/time.ts`; unit tests in `server/tests/unit/time.test.ts`
- [ ] T009 [P] Implement opaque id generator (DEC-013) and appointment-number generator (clinic code + yyMMdd + daily 4-digit sequence, FR-038) in `server/src/lib/ids.ts`; unit tests in `server/tests/unit/ids.test.ts`
- [ ] T010 [P] Implement phone normalisation/validation and middle-four-digit masking (DEC-007; `data-model.md` `patient_account.phone`) in `server/src/lib/phone.ts`; unit tests in `server/tests/unit/phone.test.ts`
- [ ] T011 [P] Implement error shape `{ error: { code, message, details? } }` (DEC-011) and zod validation helper in `server/src/middleware/errors.ts` (R-2)
- [ ] T012 Implement HTTP-only cookie session middleware (opaque session id, 30-day patient / 8-hour-inactivity back-office expiry; DEC-003, R-4; FR-004, FR-007) in `server/src/middleware/session.ts`
- [ ] T013 Implement declarative role + clinic-scope guard and password-change gate (reads `auth` per route, R-12; FR-082, FR-094) in `server/src/middleware/guards.ts`
- [ ] T014 Implement global-rules service with defaults and `GET /api/rules` in `server/src/services/rules.ts` and `server/src/routes/rules.ts` (cites `data-model.md` `global_rules`)
- [ ] T015 Implement slot computation service (slots derived from session + slot rule, deterministic slot id, four states, held-offer counting; R-6, FR-027–FR-029; cites `data-model.md` `slot_rule.slot_minutes`, `slot_rule.capacity_per_slot`, `schedule_session.status`) in `server/src/services/slots.ts`
- [ ] T016 Implement transactional place-taking helper (capacity counted including held waitlist offers, one SQLite transaction; DEC-012) in `server/src/services/capacity.ts`
- [ ] T017 Implement clock-overtake sweep run before every request (auto no-show, expired offers, lapsed entries; DEC-008, R-5) in `server/src/lib/sweep.ts` and register it in `server/src/app.ts`
- [ ] T018 Implement notification service (outbox rows, in-app messages, first-name-only text, retry twice 1 minute apart, 20 texts/day cap; FR-072, FR-075, FR-076, DEC-005) in `server/src/services/notifications.ts`
- [ ] T019 [P] Implement audit service (immutable entries with actor, role, clinic, before/after; FR-080) in `server/src/services/audit.ts`
- [ ] T020 [P] Implement `GET /api/config` in `server/src/routes/config.ts`
- [ ] T021 [P] Implement `GET /api/dev/outbox` (absent when `NODE_ENV=production`; `?to=` filter; DEC-005, R-8) in `server/src/routes/dev.ts`
- [ ] T022 [P] Implement `GET /api/departments` in `server/src/routes/departments.ts` (cites `data-model.md` `department.code`)
- [ ] T023 Assemble Express app and entry point in `server/src/app.ts` and `server/src/index.ts` mounting all route modules
- [ ] T024 [P] Create test fixtures (build app on temp DB, create clinic/doctor/session/slot-rule/patient/staff rows directly, sign-in helpers, outbox reader) in `server/tests/helpers/fixtures.ts`
- [ ] T025 [P] Contract test iterating `_contracts/api-routes.json`: every endpoint exists with its method and auth, `GET /api/dev/outbox` returns 404 under `NODE_ENV=production`, in `server/tests/contract/routes.test.ts`
- [ ] T026 [P] Client shell: router with all routes of `contracts/ui-routes.md`, typed fetch wrapper (same-origin, credentials) in `client/src/api/client.ts`, `client/src/App.tsx`
- [ ] T027 [P] Client route guards (signed-out redirect to `/sign-in` or `/staff/sign-in`, `/staff/change-password` redirect, `forbidden` page for wrong role; `UI_CONTRACT.md` shared rules) in `client/src/components/Guards.tsx` and a page test `client/tests/pages/guards.test.tsx`
- [ ] T028 [P] Client shared components (forms, tables, error anchors shown only after a refusal) in `client/src/components/`

**Checkpoint**: Foundation ready; user stories can begin.

---

## Phase 3: User Story 1 - Sign in, manage visitors and browse clinics (Priority: P1) 🎯 MVP

**Goal**: Patients sign in by texted code, manage up to 5 visitors and browse clinics → doctors → bookable dates; back-office accounts sign in with username/password.

**Independent Test**: Request a code for a new number, read it from `GET /api/dev/outbox`, sign in, add visitors, browse clinic → doctor → bookable dates.

### Tests for User Story 1

- [ ] T029 [P] [US1] AC-001 test: `POST /api/auth/verify-code` with the right code signs in, sets cookie, `created: true`, in `server/tests/api/ac-001.test.ts`
- [ ] T030 [P] [US1] AC-002 test: second `POST /api/auth/request-code` within 60 seconds answers 429 `code_requested_too_soon` with `retryAfterSeconds`, in `server/tests/api/ac-002.test.ts`
- [ ] T031 [P] [US1] AC-003 test: 5 wrong codes on `POST /api/auth/verify-code` lock the number (`phone_locked`) for 15 minutes, in `server/tests/api/ac-003.test.ts`
- [ ] T032 [P] [US1] AC-004 test: 6th `POST /api/visitors` refused with the limit, in `server/tests/api/ac-004.test.ts`
- [ ] T033 [P] [US1] AC-005 test: `DELETE /api/visitors/:visitorId` with a Booked appointment refused with the reason, in `server/tests/api/ac-005.test.ts`
- [ ] T034 [P] [US1] Scenario 6 test: back-office `POST /api/auth/login` with initial password → `mustChangePassword`, other endpoints answer 403 `password_change_required` until `POST /api/auth/change-password` (weak_password, invalid_credentials), 5 wrong passwords lock (`account_locked`), seeded admin exempt, in `server/tests/api/staff-auth.test.ts`
- [ ] T035 [P] [US1] Page tests for `/sign-in`, `/staff/sign-in` and `/staff/change-password` anchors per `UI_CONTRACT.md` in `client/tests/pages/auth.test.tsx`
- [ ] T036 [P] [US1] Page tests for `/`, `/clinics`, `/clinics/:clinicId` and `/clinics/:clinicId/doctors/:doctorId` anchors in `client/tests/pages/browse.test.tsx`
- [ ] T037 [P] [US1] Page tests for `/visitors`, `/visitors/new`, `/visitors/:visitorId/edit` and `/me` anchors in `client/tests/pages/visitors-me.test.tsx`
- [ ] T038 [P] [US1] Under-14 notice test: `/book/:slotId` shows "Please check that this department sees children" outside `paediatrics` without blocking (FR-014), in `client/tests/pages/under14-notice.test.tsx`

### Implementation for User Story 1

- [ ] T039 [US1] Implement login-code and rate-limit store (60 s, 10/day, 5-wrong lock, 5-minute validity; FR-001–FR-003) in `server/src/services/auth-code.ts`
- [ ] T040 [US1] Implement `POST /api/auth/request-code`, `POST /api/auth/verify-code`, `POST /api/auth/logout` in `server/src/routes/auth.ts` (cites `data-model.md` `patient_account.phone`)
- [ ] T041 [US1] Implement `POST /api/auth/login` and `POST /api/auth/change-password` (scrypt, password rule, lock 30 min, `account_disabled`; FR-005, FR-006; R-3) in `server/src/routes/auth.ts` and `server/src/services/staff-auth.ts` (cites `data-model.md` `staff_account.role`)
- [ ] T042 [US1] Implement `GET /api/me` in `server/src/routes/me.ts` (PatientAccount with `noShowCount`, `restriction`; StaffAccount)
- [ ] T043 [P] [US1] Implement visitors service (at most 5, one `self`, deletion blocked by unfinished appointments, snapshot untouched on edit; FR-010–FR-013; cites `data-model.md` `visitor.relationship`) in `server/src/services/visitors.ts`
- [ ] T044 [US1] Implement `GET /api/visitors`, `POST /api/visitors`, `PATCH /api/visitors/:visitorId`, `DELETE /api/visitors/:visitorId` in `server/src/routes/visitors.ts`
- [ ] T045 [P] [US1] Implement `GET /api/clinics` (name/distance, open clinics only for patients) and `GET /api/clinics/:clinicId` (disabled → 404 to patients) in `server/src/routes/clinics.ts` (cites `data-model.md` `clinic.status`)
- [ ] T046 [P] [US1] Implement `GET /api/doctors/:doctorId` with `bookableDates` when `clinicId` is given (FR-028, FR-031) in `server/src/routes/doctors.ts` (cites `data-model.md` `doctor.active`)
- [ ] T047 [P] [US1] Page `/sign-in` in `client/src/pages/auth/PatientSignIn.tsx`
- [ ] T048 [P] [US1] Pages `/staff/sign-in` and `/staff/change-password` in `client/src/pages/auth/StaffSignIn.tsx` and `client/src/pages/auth/ChangePassword.tsx`
- [ ] T049 [P] [US1] Pages `/`, `/clinics`, `/clinics/:clinicId`, `/clinics/:clinicId/doctors/:doctorId` in `client/src/pages/patient/Home.tsx`, `ClinicList.tsx`, `ClinicDetail.tsx`, `DoctorDetail.tsx`
- [ ] T050 [P] [US1] Pages `/visitors`, `/visitors/new`, `/visitors/:visitorId/edit` in `client/src/pages/patient/Visitors.tsx`, `VisitorForm.tsx`
- [ ] T051 [US1] Page `/me` (phone, visitors link, sign out; `GET /api/me`) in `client/src/pages/patient/Me.tsx`

**Checkpoint**: US1 independently testable.

---

## Phase 4: User Story 2 - Book, cancel and reschedule online (Priority: P1)

**Goal**: Patients book a slot for a visitor, view appointments, cancel and reschedule within limits.

**Independent Test**: With fixtures (clinic, doctor, session, signed-in patient + visitor), book, view, cancel, reschedule; check capacity and outbox after each step.

### Tests for User Story 2

- [ ] T052 [P] [US2] AC-006 test: `POST /api/appointments` creates Booked, slot capacity −1 (`GET /api/slots`), confirmation in outbox, in `server/tests/api/ac-006.test.ts`
- [ ] T053 [P] [US2] AC-007 test: two concurrent `POST /api/appointments` for the last place → exactly one 201, the other `slot_full` with waitlist entry point, in `server/tests/api/ac-007.test.ts`
- [ ] T054 [P] [US2] AC-008 test: second `POST /api/appointments` same visitor/day/clinic/department refused, in `server/tests/api/ac-008.test.ts`
- [ ] T055 [P] [US2] AC-009 test: `POST /api/appointments` overlapping slot at another clinic refused, in `server/tests/api/ac-009.test.ts`
- [ ] T056 [P] [US2] AC-010 test: 6th unfinished appointment via `POST /api/appointments` refused, in `server/tests/api/ac-010.test.ts`
- [ ] T057 [P] [US2] AC-011 test: `POST /api/appointments/:appointmentId/cancel` beyond the cancellation cutoff in force (Assumption A1) → cancelled, `cancelledBy: patient`, not a no-show, capacity +1, in `server/tests/api/ac-011.test.ts`
- [ ] T058 [P] [US2] AC-012 API + page test: inside the cutoff `canCancel`/`canReschedule` are false on `GET /api/appointments/:appointmentId`, `POST …/cancel` refused, and `/appointments/:appointmentId` shows no cancel/reschedule anchors plus the "contact the clinic" text, in `server/tests/api/ac-012.test.ts` and `client/tests/pages/ac-012-appointment-detail.test.tsx`
- [ ] T059 [P] [US2] AC-013 test: `POST /api/appointments/:appointmentId/reschedule` cancels original, creates `from_reschedule` Booked, `rescheduleCount` +1, "rescheduled" (not "booking confirmed") text, in `server/tests/api/ac-013.test.ts`
- [ ] T060 [P] [US2] AC-014 test: `POST /api/appointments/:appointmentId/reschedule` on an appointment already rescheduled the maximum times refused, in `server/tests/api/ac-014.test.ts`
- [ ] T061 [P] [US2] AC-015 test: `POST /api/appointments/:appointmentId/reschedule` to a slot that fills at that moment fails and original unchanged, in `server/tests/api/ac-015.test.ts`
- [ ] T062 [P] [US2] Page tests for `/clinics/:clinicId/doctors/:doctorId/slots`, `/book/:slotId`, `/book/done/:appointmentId` anchors (four slot states, "This slot has just filled" + join-waitlist entry) in `client/tests/pages/booking.test.tsx`
- [ ] T063 [P] [US2] Page tests for `/appointments` (tabs, own no-show count), `/appointments/:appointmentId` and `/appointments/:appointmentId/reschedule` anchors in `client/tests/pages/appointments.test.tsx`

### Implementation for User Story 2

- [ ] T064 [US2] Implement `GET /api/slots` (patient view: clinic, department, doctor, date; four states) in `server/src/routes/slots.ts`
- [ ] T065 [US2] Implement booking service (visitor/day/department rule, overlap rule, unfinished cap, restricted-account check, lead time and horizon, capacity re-check in transaction, appointment number, visitor snapshot, rule-in-force columns; FR-032–FR-037) in `server/src/services/booking.ts` (cites `data-model.md` `appointment`)
- [ ] T066 [US2] Implement `POST /api/appointments` (`noticeAccepted` must be true; booking confirmed notification) in `server/src/routes/appointments.ts`
- [ ] T067 [US2] Implement `GET /api/appointments` (tabs upcoming/completed/cancelled) and `GET /api/appointments/:appointmentId` (`canCancel`, `canReschedule`, `phoneMasked` null for patients) in `server/src/routes/appointments.ts`
- [ ] T068 [US2] Implement patient `POST /api/appointments/:appointmentId/cancel` (cutoff, frees place; FR-043, FR-044, FR-046) in `server/src/services/cancellation.ts` and `server/src/routes/appointments.ts`
- [ ] T069 [US2] Implement `POST /api/appointments/:appointmentId/reschedule` (same clinic and department, inherited count, atomic, `rescheduled` notification; FR-047–FR-049) in `server/src/services/reschedule.ts` and `server/src/routes/appointments.ts`
- [ ] T070 [P] [US2] Page `/clinics/:clinicId/doctors/:doctorId/slots` (date strip, slot grid) in `client/src/pages/patient/SlotPage.tsx`
- [ ] T071 [P] [US2] Pages `/book/:slotId` and `/book/done/:appointmentId` in `client/src/pages/patient/ConfirmBooking.tsx`, `BookingDone.tsx`
- [ ] T072 [P] [US2] Pages `/appointments`, `/appointments/:appointmentId`, `/appointments/:appointmentId/reschedule` in `client/src/pages/patient/Appointments.tsx`, `AppointmentDetail.tsx`, `Reschedule.tsx`

**Checkpoint**: US1 + US2 work: the core booking flow is demonstrable.

---

## Phase 5: User Story 3 - Doctor schedules and generated slots (Priority: P1)

**Goal**: Clinic managers link doctors, set slot rules and templates, and adjust sessions; the weekly job generates sessions.

**Independent Test**: Link a doctor, save a template, add a session by hand, read slots via `GET /api/clinics/:clinicId/slots`, run the generation job and check the third week ahead.

### Tests for User Story 3

- [ ] T073 [P] [US3] AC-035 test: the Sunday 02:00 generation job (called directly) creates third-week-ahead sessions from `PUT …/template` data and skips holidays from `PUT /api/holidays/:date`, in `server/tests/api/ac-035.test.ts`
- [ ] T074 [P] [US3] AC-036 test: 08:30–12:00 session with 20-minute slots yields 10 slots via `GET /api/clinics/:clinicId/slots` and none for the last 10 minutes, in `server/tests/api/ac-036.test.ts`
- [ ] T075 [P] [US3] AC-030 test: `POST /api/clinics/:clinicId/sessions` overlapping another clinic's session refused with conflicting clinic and session in details, in `server/tests/api/ac-030.test.ts`
- [ ] T076 [P] [US3] AC-031 test: `DELETE /api/clinics/:clinicId/sessions/:sessionId` and `PATCH …/sessions/:sessionId` (shorten) with appointments refused with the affected count, in `server/tests/api/ac-031.test.ts`
- [ ] T077 [P] [US3] Page tests for `/clinic/schedule`, `/clinic/templates` and `/clinic/doctors` anchors in `client/tests/pages/clinic-schedule.test.tsx`

### Implementation for User Story 3

- [ ] T078 [US3] Implement `GET /api/clinics/:clinicId/doctors` and `PUT /api/clinics/:clinicId/doctors/:doctorId` (link doctor, slot rule; cites `data-model.md` `slot_rule.slot_minutes`, `slot_rule.capacity_per_slot`, `slot_rule.walk_in_limit_per_session`) in `server/src/routes/clinic-doctors.ts`
- [ ] T079 [US3] Implement `GET` and `PUT /api/clinics/:clinicId/doctors/:doctorId/template` (cites `data-model.md` `schedule_template`) in `server/src/routes/templates.ts`
- [ ] T080 [US3] Implement sessions service with cross-clinic overlap check and affected-appointment guard (FR-023–FR-026) in `server/src/services/sessions.ts` (cites `data-model.md` `schedule_session.status`)
- [ ] T081 [US3] Implement `GET`, `POST /api/clinics/:clinicId/sessions` and `PATCH`, `DELETE /api/clinics/:clinicId/sessions/:sessionId` in `server/src/routes/sessions.ts`
- [ ] T082 [US3] Implement `GET /api/clinics/:clinicId/slots` (StaffSlot view: capacity, bookedCount, heldCount) in `server/src/routes/slots.ts`
- [ ] T083 [US3] Implement weekly schedule-generation job (Sunday 02:00, third week ahead, holiday skip, substitute working days; FR-022) in `server/src/jobs/generate-schedule.ts`
- [ ] T084 [P] [US3] Page `/clinic/schedule` (week calendar, doctor × date, add/change/remove session) in `client/src/pages/clinic/Schedule.tsx`
- [ ] T085 [P] [US3] Page `/clinic/templates` in `client/src/pages/clinic/Templates.tsx`
- [ ] T086 [P] [US3] Page `/clinic/doctors` (link doctor, slot length, capacity) in `client/src/pages/clinic/Doctors.tsx`

**Checkpoint**: Schedules and slot generation work.

---

## Phase 6: User Story 4 - Front-desk workspace and doctor's day (Priority: P1)

**Goal**: Front desk runs the day; doctors start and complete visits.

**Independent Test**: With today's Booked appointments: check in, start, complete; let one lapse to No-show; book on behalf; add walk-ins up to the limit.

### Tests for User Story 4

- [ ] T087 [P] [US4] AC-022 test: `POST /api/appointments/:appointmentId/check-in` within 60 minutes before the visit → `checked_in`, in `server/tests/api/ac-022.test.ts`
- [ ] T088 [P] [US4] AC-023 test: an appointment 15+ minutes past start is `no_show` on the next `GET /api/clinics/:clinicId/appointments` (data created past the delay, DEC-008), in `server/tests/api/ac-023.test.ts`
- [ ] T089 [P] [US4] AC-024 test: `POST /api/appointments/:appointmentId/check-in` on a same-day `no_show` → `checked_in`, no-show record withdrawn, in `server/tests/api/ac-024.test.ts`
- [ ] T090 [P] [US4] AC-029 test: `POST /api/appointments/:appointmentId/start` while another is `in_visit` refused, in `server/tests/api/ac-029.test.ts`
- [ ] T091 [P] [US4] AC-037 test: 6th `POST /api/clinics/:clinicId/sessions/:sessionId/walk-ins` refused, walk-ins not in online capacity or patient slots, in `server/tests/api/ac-037.test.ts`
- [ ] T092 [P] [US4] AC-027 test: `POST /api/clinics/:clinicId/appointments` on behalf of a restricted account succeeds, in `server/tests/api/ac-027.test.ts`
- [ ] T093 [P] [US4] AC-041 test: `GET /api/doctor/appointments/:appointmentId` and `/doctor/appointments/:appointmentId` show no phone or ID number, in `server/tests/api/ac-041.test.ts` and `client/tests/pages/ac-041-doctor-detail.test.tsx`
- [ ] T094 [P] [US4] AC-042 test: `POST /api/appointments/:appointmentId/reveal-phone` returns the full number and writes an audit entry (`GET /api/audit-log`); lists show masked `phoneMasked`, in `server/tests/api/ac-042.test.ts`
- [ ] T095 [P] [US4] AC-040 test: front desk `GET /api/clinics/:otherClinicId/appointments` answers 403, in `server/tests/api/ac-040.test.ts`
- [ ] T096 [P] [US4] Lifecycle transition test (only PRD 6.6.2 transitions; front-desk cancel of Booked/Checked-in needs reason, "other" needs note; `POST /api/appointments/:appointmentId/cancel`, `/no-show`, `/complete`) in `server/tests/api/lifecycle.test.ts`
- [ ] T097 [P] [US4] Page tests for `/doctor/today`, `/doctor/schedule`, `/doctor/appointments/:appointmentId` anchors in `client/tests/pages/doctor.test.tsx`
- [ ] T098 [P] [US4] Page tests for `/clinic`, `/clinic/today`, `/clinic/appointments`, `/clinic/book`, `/clinic/walk-in` anchors in `client/tests/pages/clinic-desk.test.tsx`

### Implementation for User Story 4

- [ ] T099 [US4] Implement appointment lifecycle state machine (FR-041) in `server/src/services/lifecycle.ts`
- [ ] T100 [US4] Implement `POST /api/appointments/:appointmentId/check-in` (60-minute window, late check-in withdraws no-show), `POST /api/appointments/:appointmentId/no-show` in `server/src/routes/appointments.ts`
- [ ] T101 [US4] Extend `POST /api/appointments/:appointmentId/cancel` for front desk/clinic manager (reason, note, any time; Assumption A3) in `server/src/services/cancellation.ts`
- [ ] T102 [US4] Implement `GET /api/clinics/:clinicId/appointments` (today and search filters, clinic scope, masked phone; FR-087) and `GET /api/clinics/:clinicId/patients` (find by phone, count only of other clinics' unfinished) in `server/src/routes/clinic-appointments.ts`
- [ ] T103 [US4] Implement `POST /api/clinics/:clinicId/appointments` (find-or-create patient, any slot today or later, DEC-010; FR-039, FR-040) in `server/src/routes/clinic-appointments.ts`
- [ ] T104 [US4] Implement `POST /api/clinics/:clinicId/sessions/:sessionId/walk-ins` (limit from `data-model.md` `slot_rule.walk_in_limit_per_session`) in `server/src/routes/walk-ins.ts`
- [ ] T105 [US4] Implement `POST /api/appointments/:appointmentId/reveal-phone` with audit entry in `server/src/routes/appointments.ts`
- [ ] T106 [US4] Implement `GET /api/clinics/:clinicId/workspace` in `server/src/routes/workspace.ts`
- [ ] T107 [US4] Implement `GET /api/doctor/appointments`, `GET /api/doctor/appointments/:appointmentId`, `GET /api/doctor/schedule`, `POST /api/appointments/:appointmentId/start`, `POST /api/appointments/:appointmentId/complete` in `server/src/routes/doctor.ts`
- [ ] T108 [US4] Implement automatic no-show in the sweep (global delay; FR-063) in `server/src/lib/sweep.ts`
- [ ] T109 [P] [US4] Pages `/doctor/today`, `/doctor/schedule`, `/doctor/appointments/:appointmentId` in `client/src/pages/doctor/`
- [ ] T110 [P] [US4] Pages `/clinic` and `/clinic/today` in `client/src/pages/clinic/Workspace.tsx`, `Today.tsx`
- [ ] T111 [P] [US4] Pages `/clinic/appointments`, `/clinic/book`, `/clinic/walk-in` in `client/src/pages/clinic/Search.tsx`, `BookForPatient.tsx`, `WalkIn.tsx`

**Checkpoint**: Daily clinic operation works.

---

## Phase 7: User Story 5 - Waitlist (Priority: P2)

**Goal**: Patients join a waitlist for a full doctor-day, receive and confirm offers.

**Independent Test**: Fill a doctor's day, join, cancel one appointment, observe the offer, confirm, let another offer expire.

### Tests for User Story 5

- [ ] T112 [P] [US5] AC-016 test: `POST /api/waitlist` on a full doctor-day creates `waiting`, in `server/tests/api/ac-016.test.ts`
- [ ] T113 [P] [US5] AC-017 test: `POST /api/appointments/:appointmentId/cancel` frees a place → first matching entry `offered` (`GET /api/waitlist`), place held (`heldCount`), in `server/tests/api/ac-017.test.ts`
- [ ] T114 [P] [US5] AC-018 test: `POST /api/waitlist/:entryId/confirm` → appointment `from_waitlist`, entry `converted`, in `server/tests/api/ac-018.test.ts`
- [ ] T115 [P] [US5] AC-019 test: an offer past `offerExpiresAt` (data created past the deadline) and `POST /api/waitlist/:entryId/decline` → `expired`, place offered to next entry, in `server/tests/api/ac-019.test.ts`
- [ ] T116 [P] [US5] AC-020 test: place freed < 2 hours before the visit → no offer, slot `bookable` on `GET /api/slots`, in `server/tests/api/ac-020.test.ts`
- [ ] T117 [P] [US5] AC-021 test: `POST /api/waitlist` with the maximum people refused, in `server/tests/api/ac-021.test.ts`
- [ ] T118 [P] [US5] Waitlist rules test (max 3 entries per account, active appointment blocks join, `DELETE /api/waitlist/:entryId` → withdrawn, lapsed after date) in `server/tests/api/waitlist-rules.test.ts`
- [ ] T119 [P] [US5] Page tests for `/clinics/:clinicId/doctors/:doctorId/waitlist`, `/waitlists`, `/clinic/waitlists` anchors in `client/tests/pages/waitlist.test.tsx`

### Implementation for User Story 5

- [ ] T120 [US5] Implement waitlist service (join rules, offer on freed place, hold, confirm, decline/expire, lapse; FR-050–FR-058, FR-059 per Assumption A4) in `server/src/services/waitlist.ts`
- [ ] T121 [US5] Implement `POST /api/waitlist`, `GET /api/waitlist`, `POST /api/waitlist/:entryId/confirm`, `POST /api/waitlist/:entryId/decline`, `DELETE /api/waitlist/:entryId` in `server/src/routes/waitlist.ts`
- [ ] T122 [US5] Implement `GET /api/clinics/:clinicId/waitlist` (joining order) in `server/src/routes/waitlist.ts`
- [ ] T123 [US5] Hook freed-place events (cancel, reschedule away) into the waitlist service in `server/src/services/cancellation.ts` and `server/src/services/reschedule.ts`; add offer expiry/lapse to `server/src/lib/sweep.ts`
- [ ] T124 [P] [US5] Pages `/clinics/:clinicId/doctors/:doctorId/waitlist` and `/waitlists` in `client/src/pages/patient/JoinWaitlist.tsx`, `MyWaitlists.tsx`
- [ ] T125 [P] [US5] Page `/clinic/waitlists` in `client/src/pages/clinic/Waitlists.tsx`

**Checkpoint**: Waitlist flow works.

---

## Phase 8: User Story 6 - No-show management (Priority: P2)

**Goal**: Three no-shows in 90 days restrict online booking; staff can lift it.

**Independent Test**: Produce three no-shows on one account, check restriction, slot page, book on behalf, lift.

### Tests for User Story 6

- [ ] T126 [P] [US6] AC-025 test: 3rd no-show via `POST /api/appointments/:appointmentId/no-show` sets `restriction` on `GET /api/me`, patient notified, in `server/tests/api/ac-025.test.ts`
- [ ] T127 [P] [US6] AC-026 API + page test: restricted `POST /api/appointments` and `POST /api/waitlist` refused with end date; `/clinics/:clinicId/doctors/:doctorId/slots` shows the end date and no book action, in `server/tests/api/ac-026.test.ts` and `client/tests/pages/ac-026-slot-restricted.test.tsx`
- [ ] T128 [P] [US6] AC-028 test: `POST /api/restrictions/:patientId/lift` requires reason, ends at once, writes an audit entry, count restarts, in `server/tests/api/ac-028.test.ts`
- [ ] T129 [P] [US6] Page test for `/clinic/no-shows` anchors in `client/tests/pages/no-shows.test.tsx`

### Implementation for User Story 6

- [ ] T130 [US6] Implement no-show counting/restriction service (account-level, window and threshold from rules, withdraw on late check-in; FR-064–FR-066) in `server/src/services/noshow.ts`
- [ ] T131 [US6] Implement `GET /api/restrictions` and `POST /api/restrictions/:patientId/lift` in `server/src/routes/restrictions.ts`
- [ ] T132 [US6] Enforce restriction in booking and waitlist join, expose end date on `GET /api/me` and `GET /api/slots` response in `server/src/services/booking.ts`, `server/src/services/waitlist.ts`
- [ ] T133 [P] [US6] Page `/clinic/no-shows` in `client/src/pages/clinic/NoShows.tsx`; restriction banner on `/clinics/:clinicId/doctors/:doctorId/slots` in `client/src/pages/patient/SlotPage.tsx`

**Checkpoint**: No-show policy works.

---

## Phase 9: User Story 7 - Suspended sessions (Priority: P2)

**Goal**: Clinic managers suspend sessions and bulk-handle affected appointments; reversible.

**Independent Test**: Suspend a doctor's day with appointments; apply each action; reverse.

### Tests for User Story 7

- [ ] T134 [P] [US7] AC-032 test: `POST /api/clinics/:clinicId/suspensions/:suspensionId/handle` action cancel → `cancelled` by `system`, not no-show, not reschedule, patients notified, in `server/tests/api/ac-032.test.ts`
- [ ] T135 [P] [US7] AC-033 test: handle action move with a full target slot fails for that appointment, stays `toHandle`, in `server/tests/api/ac-033.test.ts`
- [ ] T136 [P] [US7] AC-034 test: `POST /api/clinics/:clinicId/suspensions/:suspensionId/reverse` makes slots bookable, cancelled not restored, waitlist fed, in `server/tests/api/ac-034.test.ts`
- [ ] T137 [P] [US7] Alert test: `toHandle` appointments 24 hours before the visit create a clinic-manager in-app alert; doctor marked `left` routes future appointments through suspension (FR-019, FR-071) in `server/tests/api/suspension-alerts.test.ts`
- [ ] T138 [P] [US7] Page test for `/clinic/suspensions` anchors in `client/tests/pages/suspensions.test.tsx`

### Implementation for User Story 7

- [ ] T139 [US7] Implement suspension service (by id or date range, affected list, cancel/move/keep, reverse; FR-067–FR-070) in `server/src/services/suspension.ts`
- [ ] T140 [US7] Implement `GET`, `POST /api/clinics/:clinicId/suspensions`, `POST …/suspensions/:suspensionId/handle`, `POST …/suspensions/:suspensionId/reverse` in `server/src/routes/suspensions.ts`
- [ ] T141 [US7] Implement the 24-hour "to handle" alert in `server/src/jobs/alerts.ts`
- [ ] T142 [P] [US7] Page `/clinic/suspensions` in `client/src/pages/clinic/Suspensions.tsx`

**Checkpoint**: Doctor-absence handling works.

---

## Phase 10: User Story 8 - Notifications and preferences (Priority: P2)

**Goal**: Reminders and in-app messages; reminder-text opt-out.

**Independent Test**: Create appointments at different distances from now; read the outbox and `GET /api/me/messages`.

### Tests for User Story 8

- [ ] T143 [P] [US8] AC-038 test: appointment 10 hours away, reminder job sends only the 2-hour reminder (`GET /api/dev/outbox`), in `server/tests/api/ac-038.test.ts`
- [ ] T144 [P] [US8] AC-039 test: `PATCH /api/me` `reminderTexts: false` → no reminder texts, in-app reminders (`GET /api/me/messages`) and other texts continue, in `server/tests/api/ac-039.test.ts`
- [ ] T145 [P] [US8] Notification rules test (failed text retried twice then recorded, 20 texts/day cap, first-name-only text, waitlist-expiry in-app only) in `server/tests/api/notification-rules.test.ts`
- [ ] T146 [P] [US8] Page test: notification setting on `/me` in `client/tests/pages/me-notifications.test.tsx`

### Implementation for User Story 8

- [ ] T147 [US8] Implement reminder job (24 h and 2 h, suppression for near appointments, reminderTexts opt-out; FR-072–FR-074) in `server/src/jobs/reminders.ts`
- [ ] T148 [US8] Implement `PATCH /api/me` and `GET /api/me/messages` in `server/src/routes/me.ts`
- [ ] T149 [US8] Wire the reminder-text toggle on `/me` in `client/src/pages/patient/Me.tsx`
- [ ] T150 [US8] Register periodic job runner in `server/src/jobs/index.ts` and start it from `server/src/index.ts`

**Checkpoint**: Notifications complete.

---

## Phase 11: User Story 9 - Head-office administration and global rules (Priority: P2)

**Goal**: Head office manages clinics, departments, doctors, accounts and global rules.

**Independent Test**: Sign in as seeded admin, create clinic, doctor and manager, change a rule, try to disable a clinic with future appointments.

### Tests for User Story 9

- [ ] T151 [P] [US9] AC-043 test: `PATCH /api/clinics/:clinicId` disabling a clinic with future appointments refused with the number outstanding, in `server/tests/api/ac-043.test.ts`
- [ ] T152 [P] [US9] AC-044 test: `PATCH /api/rules` cutoff to 6 hours; appointments created afterwards use 6 hours, existing keep the old rule (`GET /api/appointments/:appointmentId` `canCancel`), out-of-range values refused, in `server/tests/api/ac-044.test.ts`
- [ ] T153 [P] [US9] Admin endpoints test (`POST /api/clinics`, `POST /api/departments`, `GET`/`POST`/`PATCH /api/doctors`, `GET`/`POST`/`PATCH /api/accounts`, `POST /api/accounts/:accountId/unlock`, front-desk accounts endpoints, doctor-link only by clinic manager) in `server/tests/api/admin.test.ts`
- [ ] T154 [P] [US9] Page tests for `/admin/clinics`, `/admin/clinics/new`, `/admin/clinics/:clinicId/edit`, `/admin/departments`, `/admin/doctors`, `/admin/rules`, `/admin/accounts`, `/clinic/accounts` anchors in `client/tests/pages/admin.test.tsx`

### Implementation for User Story 9

- [ ] T155 [US9] Implement `POST /api/clinics`, `PATCH /api/clinics/:clinicId` (disable guard) in `server/src/routes/clinics.ts` (cites `data-model.md` `clinic.status`)
- [ ] T156 [P] [US9] Implement `POST /api/departments` in `server/src/routes/departments.ts` (cites `data-model.md` `department.code`)
- [ ] T157 [US9] Implement `GET /api/doctors`, `POST /api/doctors` (directory entry + sign-in account), `PATCH /api/doctors/:doctorId` (mark left triggers suspension flow) in `server/src/routes/doctors.ts` (cites `data-model.md` `doctor.active`, `staff_account.role`)
- [ ] T158 [US9] Implement `GET /api/accounts`, `POST /api/accounts`, `PATCH /api/accounts/:accountId`, `POST /api/accounts/:accountId/unlock` in `server/src/routes/accounts.ts` (cites `data-model.md` `staff_account.role`)
- [ ] T159 [US9] Implement `GET`, `POST /api/clinics/:clinicId/front-desk-accounts` and `PATCH …/front-desk-accounts/:accountId` in `server/src/routes/front-desk-accounts.ts`
- [ ] T160 [US9] Implement `PATCH /api/rules` (range validation per PRD 8.5, forward-only, audit entry) in `server/src/routes/rules.ts` (cites `data-model.md` `global_rules`)
- [ ] T161 [P] [US9] Pages `/admin/clinics`, `/admin/clinics/new`, `/admin/clinics/:clinicId/edit` in `client/src/pages/admin/Clinics.tsx`, `ClinicForm.tsx`
- [ ] T162 [P] [US9] Pages `/admin/departments`, `/admin/doctors` in `client/src/pages/admin/Departments.tsx`, `DoctorDirectory.tsx`
- [ ] T163 [P] [US9] Pages `/admin/rules`, `/admin/accounts` in `client/src/pages/admin/Rules.tsx`, `Accounts.tsx`
- [ ] T164 [P] [US9] Page `/clinic/accounts` in `client/src/pages/clinic/Accounts.tsx`

**Checkpoint**: Chain can be set up through the product.

---

## Phase 12: User Story 10 - Account deletion (Priority: P3)

**Goal**: Patients request account deletion unless they have unfinished appointments.

**Independent Test**: Request deletion with and without an unfinished appointment.

### Tests for User Story 10

- [ ] T165 [P] [US10] AC-047 test: `DELETE /api/me` with unfinished appointments refused; without them succeeds and appointment records are kept detached, in `server/tests/api/ac-047.test.ts`
- [ ] T166 [P] [US10] Page test: delete-account action on `/me` in `client/tests/pages/me-delete.test.tsx`

### Implementation for User Story 10

- [ ] T167 [US10] Implement `DELETE /api/me` (guard, detach personal data, end session) in `server/src/routes/me.ts` (cites `data-model.md` `patient_account.phone`)
- [ ] T168 [US10] Add delete-account action with `confirm()` on `/me` in `client/src/pages/patient/Me.tsx`

**Checkpoint**: Deletion works.

---

## Phase 13: User Story 11 - Reports, audit log, holidays and exports (Priority: P3)

**Goal**: Reports, CSV export, searchable audit log, holidays.

**Independent Test**: Generate data, run a report over a valid and an over-long range, export over the row cap.

### Tests for User Story 11

- [ ] T169 [P] [US11] AC-045 test: `GET /api/reports/summary` over 400 days refused, 366 allowed, clinic manager limited to own clinic, in `server/tests/api/ac-045.test.ts`
- [ ] T170 [P] [US11] AC-046 test: `GET /api/reports/export.csv` over 50,000 rows refused with narrow-the-range message, in `server/tests/api/ac-046.test.ts`
- [ ] T171 [P] [US11] Audit/holiday test: `GET /api/audit-log` filters by actor, action, date range, appointment number and cannot be altered; `GET /api/holidays` and `PUT /api/holidays/:date` set/clear a date, in `server/tests/api/audit-holidays.test.ts`
- [ ] T172 [P] [US11] Page tests for `/clinic/reports`, `/clinic/audit-log`, `/admin/holidays`, `/admin/reports`, `/admin/audit-log` anchors in `client/tests/pages/reports-audit.test.tsx`

### Implementation for User Story 11

- [ ] T173 [US11] Implement reports service (PRD 6.11 definitions, 366-day cap) in `server/src/services/reports.ts`
- [ ] T174 [US11] Implement `GET /api/reports/summary` and `GET /api/reports/export.csv` (50,000-row cap) in `server/src/routes/reports.ts`
- [ ] T175 [US11] Implement `GET /api/audit-log` (search, clinic scope, 2-year retention) in `server/src/routes/audit.ts`
- [ ] T176 [US11] Implement `GET /api/holidays` and `PUT /api/holidays/:date` in `server/src/routes/holidays.ts`
- [ ] T177 [P] [US11] Pages `/clinic/reports` and `/clinic/audit-log` in `client/src/pages/clinic/Reports.tsx`, `AuditLog.tsx`
- [ ] T178 [P] [US11] Pages `/admin/holidays`, `/admin/reports`, `/admin/audit-log` in `client/src/pages/admin/Holidays.tsx`, `Reports.tsx`, `AuditLog.tsx`

**Checkpoint**: All stories complete.

---

## Phase 14: Polish & Cross-Cutting Concerns

- [ ] T179 Criterion-coverage test: fail if any AC-001…AC-047 has no `ac-0NN` test file or reference, in `server/tests/contract/ac-coverage.test.ts`
- [ ] T180 [P] Concurrency test for SC-007 (many parallel `POST /api/appointments` for one slot; never overbooked, held place never taken) in `server/tests/api/concurrency.test.ts`
- [ ] T181 [P] Anchor-coverage test: every `data-testid` in `UI_CONTRACT.md` appears in the pages, in `client/tests/pages/anchors.test.ts`
- [ ] T182 [P] Permission matrix test (PRD 7 roles vs endpoints, clinic scope 403/404) in `server/tests/api/permissions.test.ts`
- [ ] T183 Encrypt phone and ID numbers at rest (FR-085; `data-model.md` `patient_account.phone`, `visitor.id_number`) in `server/src/lib/crypto.ts`
- [ ] T184 Run `quickstart.md` validation: `npm install`, `npm run db:fresh`, `npm run dev`, `npm test`

---

## Dependencies & Execution Order

- Setup → Foundational (blocks everything) → user stories.
- US1 and US2 can start after Foundational (US2 uses fixtures, not US1 endpoints, but its UI uses US1 sign-in pages). US3 is independent. US4 depends on US2's appointment endpoints. US5 hooks into US2 cancel/reschedule. US6 depends on US4 (no-show) and US2/US5 enforcement. US7 depends on US3 sessions and US5 (reverse feeds waitlist). US8 depends on Foundational notifications and US2. US9–US11 are independent after Foundational; US9 `PATCH /api/doctors/:doctorId` uses US7.
- Within a story: tests first (must fail) → services → endpoints → pages.

## Parallel Opportunities

- Setup T002–T004; Foundational lib and route tasks marked [P].
- Per story: all test tasks marked [P] run together; page tasks run in parallel once their endpoints exist.
- Example (US1): `ac-001`…`ac-005` tests together, then pages `/sign-in`, `/visitors`, `/clinics` in parallel.

## Implementation Strategy

- **MVP**: Setup + Foundational + US1 + US2 (sign in, visitors, browse, book/cancel/reschedule), then US3 (schedules) and US4 (front desk) since P1.
- Incremental: P2 stories (US5–US9), then US10, US11; validate each story independently at its checkpoint.
