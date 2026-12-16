# Feature Specification: Oakmere Clinics — Appointment Booking and Scheduling

**Feature Branch**: `001-app` (work stays on `main`; no feature branch created)

**Created**: 2026-12-10

**Status**: Draft

**Input**: User description: "Write the feature specification for the product described in docs/PRD.md. Cover every page, rule and acceptance criterion of the PRD, and keep the PRD's AC ids on the requirements or scenarios they belong to. Already decided and not to be changed: docs/PRD.md, docs/DESIGN.md (DEC-001 onwards), _contracts/api-routes.json and UI_CONTRACT.md."

**Sources of truth**: `docs/PRD.md` is the only source of business rules and numbers (referred to below as "PRD x.y"). `docs/DESIGN.md` (DEC-nnn), `_contracts/api-routes.json` and `UI_CONTRACT.md` are fixed and are cited, not restated or altered. Every number below is the PRD's default; where the PRD makes it an editable global rule (PRD 8.5) the rule's current value applies.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign in, manage visitors and browse clinics (Priority: P1)

A patient signs in on their phone with a number and a texted code (the first sign-in creates the account), keeps up to 5 visitors (self, child, parent…) on the account, and browses clinics, departments, doctors and bookable dates. Back-office staff and doctors sign in with username and password.

**Why this priority**: Nothing else can be done without an identity, a visitor to book for and a clinic to book at.

**Independent Test**: Request a code for a new number, read it from the outbox (DEC-005/DEC-006), sign in, add visitors, browse clinic → doctor → bookable dates.

**Acceptance Scenarios**:

1. **Given** a new phone number, **When** the patient enters the right code, **Then** they are signed in, an account is created and they land on Home. *(AC-001)*
2. **Given** a code was just requested, **When** another is requested within 60 seconds, **Then** it is refused and the seconds remaining are returned. *(AC-002)*
3. **Given** a phone number, **When** 5 wrong codes are entered in a row, **Then** the number is locked for 15 minutes. *(AC-003)*
4. **Given** an account with 5 visitors, **When** a 6th is added, **Then** it is refused with the limit. *(AC-004)*
5. **Given** a visitor with a Booked appointment, **When** the patient deletes the visitor, **Then** it is refused with the reason. *(AC-005)*
6. **Given** a back-office account still on its initial password, **When** it signs in, **Then** it must change the password before anything else (DEC-006).

---

### User Story 2 - Book, cancel and reschedule online (Priority: P1)

A patient picks a slot (from a clinic → doctor → date flow), picks a visitor, optionally states a reason, ticks the notice and submits. They can view, cancel and reschedule their own appointments within the allowed time.

**Why this priority**: This is the core value: patients booking without calling.

**Independent Test**: With a clinic, doctor, template-generated or hand-added session and a signed-in patient with a visitor, book, view, cancel, and reschedule; check capacity and notifications after each step.

**Acceptance Scenarios**:

1. **Given** a slot with capacity, **When** a patient books it, **Then** an appointment is created as Booked, capacity drops by 1 and a confirmation is sent. *(AC-006)*
2. **Given** one place left, **When** two patients submit at once, **Then** exactly one succeeds; the other is told the slot has just filled and sees the waitlist entry. *(AC-007)*
3. **Given** a visitor with an active appointment, **When** they book a second slot on the same day, clinic and department, **Then** it is refused. *(AC-008)*
4. **Given** a visitor with an active appointment, **When** they book an overlapping slot at another clinic, **Then** it is refused. *(AC-009)*
5. **Given** an account with 5 unfinished appointments, **When** it books again, **Then** it is refused. *(AC-010)*
6. **Given** an appointment more than the cancellation cutoff away, **When** the patient cancels, **Then** it is Cancelled, not a no-show, and capacity goes up by 1. *(AC-011)*
7. **Given** an appointment inside the cancellation cutoff, **When** the patient opens it, **Then** no cancel or reschedule button is shown and they are told to contact the clinic. *(AC-012; see Assumption A1 on the 4-hour wording)*
8. **Given** a slot with capacity at the same clinic and department, **When** the patient reschedules, **Then** the original is Cancelled, a new one is Booked, the reschedule count goes up by 1 and a "rescheduled" notification (not "booking confirmed") is sent. *(AC-013)*
9. **Given** an appointment already rescheduled the maximum number of times, **When** the patient reschedules again, **Then** it is refused. *(AC-014)*
10. **Given** the target slot fills at the moment of rescheduling, **When** the reschedule is submitted, **Then** it fails and the original is unchanged. *(AC-015)*

---

### User Story 3 - Doctor schedules and generated slots (Priority: P1)

A clinic manager links doctors to the clinic, sets each doctor's slot length and capacity, defines a weekly template, and adjusts individual sessions. The system generates future sessions weekly and cuts sessions into slots.

**Why this priority**: Without schedules there are no slots to book.

**Independent Test**: Link a doctor, save a template, add a session by hand, then read the slots; trigger the schedule generation and check the third week ahead.

**Acceptance Scenarios**:

1. **Given** the Sunday 02:00 job runs, **When** it completes, **Then** the third week ahead is generated from templates and public holidays are skipped. *(AC-035)*
2. **Given** a 08:30–12:00 session with 20-minute slots, **When** slots are generated, **Then** 10 slots exist and the last 10 minutes generate none. *(AC-036)*
3. **Given** a doctor with a session at clinic A, **When** the manager saves an overlapping session at clinic B, **Then** it is refused showing the conflicting clinic and session. *(AC-030)*
4. **Given** a session that has appointments, **When** the manager removes or shortens it, **Then** the affected count is shown and saving is refused until the suspended-sessions flow has been used. *(AC-031)*

---

### User Story 4 - Front-desk workspace and doctor's day (Priority: P1)

Front desk sees the day, checks patients in, marks no-shows, cancels with a reason, books on a patient's behalf and adds walk-ins. The doctor sees today's patients in order and starts and completes visits.

**Why this priority**: Front desks stop running the day from phone calls and paper; the doctor side closes the visit lifecycle.

**Independent Test**: With booked appointments today, check in, start, complete; let one lapse to no-show; book on behalf; add walk-ins up to the limit.

**Acceptance Scenarios**:

1. **Given** an appointment within 60 minutes before its time, **When** the front desk checks the patient in, **Then** its status is Checked in. *(AC-022)*
2. **Given** an appointment not checked in 15 minutes after its start, **When** any request is answered, **Then** it is already No-show. *(AC-023; DEC-008)*
3. **Given** a No-show of today, **When** the front desk does a late check-in, **Then** it is Checked in and the no-show record is withdrawn. *(AC-024)*
4. **Given** another appointment is In visit, **When** the doctor presses Start visit, **Then** it is refused and they are told to complete the current patient first. *(AC-029)*
5. **Given** a session with 5 walk-ins, **When** a sixth is added, **Then** it is refused. *(AC-037)*
6. **Given** a restricted patient account, **When** the front desk books on its behalf, **Then** it succeeds. *(AC-027)*
7. **Given** a doctor viewing a patient's detail, **When** it opens, **Then** no phone number or ID number is shown. *(AC-041)*
8. **Given** a front-desk user viewing a masked phone number, **When** they press "Show full number", **Then** the full number is shown and an audit entry is written. *(AC-042)*
9. **Given** a front-desk user, **When** they search another clinic's appointments, **Then** they have no permission. *(AC-040)*

---

### User Story 5 - Waitlist (Priority: P2)

When a doctor's day is full, a patient joins a waitlist (picking a visitor and acceptable sessions). When a place frees up, the first matching entry is offered the place and has a limited time to confirm.

**Why this priority**: Recovers cancelled capacity and reduces lost visits, but booking works without it.

**Independent Test**: Fill a doctor's day, join the waitlist, cancel one appointment, observe the offer, then confirm and let another offer expire.

**Acceptance Scenarios**:

1. **Given** a doctor's day is full, **When** a patient joins the waitlist, **Then** an entry is created as Waiting. *(AC-016)*
2. **Given** a place frees up and the waitlist is not empty, **When** the place is freed, **Then** the first entry accepting that session is notified, becomes Offered and the place is held. *(AC-017)*
3. **Given** an Offered entry, **When** the patient confirms in time, **Then** an appointment is created (source From waitlist) and the entry is Converted. *(AC-018)*
4. **Given** an Offered entry, **When** the patient does not confirm in time, **Then** the entry is Expired and the place passes to the next entry. *(AC-019)*
5. **Given** a place freed less than 2 hours before the visit, **When** it is freed, **Then** the waitlist is not notified and the slot is bookable. *(AC-020)*
6. **Given** a waitlist with the maximum number of people, **When** another patient joins, **Then** it is refused. *(AC-021)*

---

### User Story 6 - No-show management (Priority: P2)

No-shows are recorded; three on one account within 90 days restrict online booking for 14 days. Staff can lift a restriction.

**Why this priority**: Directly serves the no-show goal (about 20% to under 12%).

**Independent Test**: Produce three no-shows on one account, observe restriction and notification, check the slot page, book on behalf, lift the restriction.

**Acceptance Scenarios**:

1. **Given** an account with two no-shows in the window, **When** its 3rd occurs, **Then** online booking is restricted for 14 days and the patient is notified. *(AC-025)*
2. **Given** a restricted account, **When** it opens the slot page, **Then** the end date is shown and it cannot book or join a waitlist. *(AC-026)*
3. **Given** a restriction, **When** a clinic manager lifts it, **Then** it ends at once, a reason is required and an audit entry is written. *(AC-028)*

---

### User Story 7 - Suspended sessions (Priority: P2)

When a doctor cannot attend, the clinic manager suspends sessions in a date range and bulk-handles affected appointments (cancel and notify, move to another doctor, keep for manual contact). A suspension can be reversed.

**Why this priority**: Prevents patients arriving to find the doctor absent.

**Independent Test**: Suspend a doctor's day with appointments; apply each handling action; reverse.

**Acceptance Scenarios**:

1. **Given** affected appointments, **When** "cancel and notify" is applied, **Then** they are Cancelled (not no-shows) and patients are notified. *(AC-032)*
2. **Given** "move to another doctor" where the target slot is full, **When** applied, **Then** that move fails and the appointment stays To handle. *(AC-033)*
3. **Given** a suspension, **When** it is reversed, **Then** slots are bookable again and cancelled appointments are not restored. *(AC-034)*

---

### User Story 8 - Notifications and preferences (Priority: P2)

Patients receive texts and in-app messages for booking, reminders, cancellation, reschedule, doctor unavailable, waitlist offer/expiry and restriction. Clinic managers get an in-app alert for unhandled suspended appointments.

**Why this priority**: Reduces no-shows and keeps patients informed of changes.

**Independent Test**: Create appointments at different distances from now; read the outbox and in-app messages.

**Acceptance Scenarios**:

1. **Given** an appointment 10 hours away, **When** reminders are due, **Then** only the 2-hour reminder is sent. *(AC-038)*
2. **Given** a patient turned off reminder texts, **When** reminders are due, **Then** no reminder texts are sent; in-app reminders and all other texts continue. *(AC-039)*

---

### User Story 9 - Head-office administration and global rules (Priority: P2)

Head office manages clinics, departments, the doctor directory, accounts (clinic managers, head-office admins; unlock accounts) and global rules. A clinic with future appointments cannot be disabled. Rule changes apply only to later events.

**Why this priority**: Required to set up the chain, but the core flow can be exercised with a small seed.

**Independent Test**: Sign in as the seeded admin, create a clinic, doctor and manager; change a rule; try to disable a clinic with future appointments.

**Acceptance Scenarios**:

1. **Given** a clinic with future appointments, **When** head office disables it, **Then** it is refused with the number outstanding. *(AC-043)*
2. **Given** the cancellation cutoff is changed to 6 hours, **When** appointments are created afterwards, **Then** they use 6 hours and existing ones keep the old rule. *(AC-044)*

---

### User Story 10 - Account deletion (Priority: P3)

A patient can request deletion of their account from Me, unless they have unfinished appointments.

**Why this priority**: Privacy requirement, rarely used.

**Independent Test**: Request deletion with and without an unfinished appointment.

**Acceptance Scenarios**:

1. **Given** an account with unfinished appointments, **When** deletion is requested, **Then** it is refused. *(AC-047)*

---

### User Story 11 - Reports, audit log, holidays and exports — P1 features (Priority: P3)

Head office and clinic managers see booking and attendance reports and can export CSV; key actions are logged and searchable; head office sets public holidays and substitute working days.

**Why this priority**: PRD "should ship" (F-101, F-102, F-104, F-105); not required for the booking flow.

**Independent Test**: Generate data, run a report over a valid range and an over-long range, export over the row cap.

**Acceptance Scenarios**:

1. **Given** a report query over 400 days, **When** it is run, **Then** it is refused; the maximum is 366 days. *(AC-045)*
2. **Given** an export of more than 50,000 rows, **When** requested, **Then** it is refused and the user is told to narrow the range. *(AC-046)*

---

### Edge Cases

- Two patients, or a patient and a waitlist offer, compete for the last place: a place is never given twice and a held place cannot be taken by anyone else (PRD 6.6.1, 9; DEC-012).
- A slot is full at submit although it looked bookable: the patient sees "This slot has just filled" with a "Join the waitlist" entry (PRD 6.6.1).
- A slot starts within the lead time (default 30 minutes): shown as past, not bookable online; the back office may still book it for a patient who is at the desk (PRD 6.5; DEC-010).
- Time at the end of a session that does not fill a slot generates no slot (AC-036).
- A template-generated day that is a public holiday is skipped; it is scheduled by hand (PRD 6.4).
- A session already started today cannot be removed; only its slots that have not started can be suspended (PRD 6.4; DEC-009).
- A visitor under 14 booked outside paediatrics: confirm page shows the notice and does not block (PRD 6.2).
- Changing a visitor's name or date of birth leaves existing appointments' snapshots unchanged (PRD 6.2).
- A rule change never revisits existing appointments (PRD 8.5, AC-044).
- A freed place less than 2 hours before the visit returns straight to bookable (AC-020).
- A cancellation caused by a suspension is neither a no-show nor a reschedule (PRD 6.9).
- A late check-in of a no-show withdraws the no-show record, so the account's count drops accordingly (PRD 6.6.2, AC-024).
- A failed text is retried twice at 1-minute intervals, then the failure is recorded and the business flow continues (PRD 6.10).
- A doctor who leaves has all future appointments routed through the suspended-sessions flow (PRD 6.3).
- Doctor with sessions at several clinics: overlapping sessions across clinics are refused (AC-030).
- Open questions in PRD 11 (overnight waitlist, appointment-number format, calendar button, etc.) are not decided here — see Assumptions.

## Requirements *(mandatory)*

### Functional Requirements

**Sign-in and accounts (PRD 6.1; F-001, F-012)**

- **FR-001**: Patients MUST sign in with a phone number and a 6-digit texted code valid 5 minutes; first sign-in creates the account. *(AC-001)*
- **FR-002**: The system MUST allow one code per phone number per 60 seconds and at most 10 per day, and MUST return the seconds remaining when refusing. *(AC-002)*
- **FR-003**: After 5 wrong codes in a row the phone number MUST be locked for 15 minutes. *(AC-003)*
- **FR-004**: A patient session MUST last 30 days, extended by use.
- **FR-005**: Back-office accounts (front desk, doctor, clinic manager, head-office admin) MUST sign in with username and password (min 8 characters, a letter and a digit) and MUST change an initial password on first sign-in; the seeded admin is exempt (DEC-004, DEC-006).
- **FR-006**: After 5 wrong passwords a back-office account MUST be locked for 30 minutes; a head-office admin MUST be able to unlock it manually.
- **FR-007**: A back-office session MUST end after 8 hours of inactivity.
- **FR-008**: Doctor accounts MUST be created by a head-office admin (together with the directory entry, DEC-006); a clinic manager MUST only be able to link an existing doctor to their own clinic.
- **FR-009**: An account MUST have exactly one role; front-desk staff and clinic managers belong to one clinic; a doctor may practise at several.

**Visitors (PRD 6.2; F-002)**

- **FR-010**: Visitors MUST have name (required, 2–40 characters), sex (required), date of birth (required), optional ID type and number, and a relationship (self / child / parent / spouse / other).
- **FR-011**: An account MUST hold at most 5 visitors and at most one "self". *(AC-004)*
- **FR-012**: A visitor with an unfinished appointment (Booked, Checked in, In visit) MUST NOT be deletable. *(AC-005)*
- **FR-013**: Editing a visitor's name or date of birth MUST NOT change the snapshot on existing appointments.
- **FR-014**: When a visitor under 14 is booked into any department other than the one coded `paediatrics`, the confirm page MUST show "Please check that this department sees children" without blocking the booking (DEC-004).

**Clinics, departments, doctors (PRD 6.3; F-003)**

- **FR-015**: A clinic MUST have name, address, latitude/longitude, phone, opening hours per weekday (a day may be closed) and status open/disabled; patients MUST be able to list clinics by distance or name.
- **FR-016**: A disabled clinic MUST be hidden from patients; a clinic with future appointments MUST NOT be disable-able and the refusal MUST include how many remain. *(AC-043)*
- **FR-017**: Departments MUST be a global list; each clinic chooses which it offers.
- **FR-018**: A doctor MUST have name, photo, title, one department, bio (≤1,000 characters), specialities (≤400 characters) and status active/left; slot length and capacity per slot are set per doctor per clinic.
- **FR-019**: When a doctor leaves, all future appointments MUST be handled through the suspended-sessions flow.

**Schedules (PRD 6.4; F-007)**

- **FR-020**: The schedule unit MUST be a session (morning 08:30–12:00, afternoon 13:30–17:30, evening 18:00–20:30 as defaults); each clinic may adjust times within its opening hours.
- **FR-021**: A clinic manager MUST be able to set a weekly template per doctor.
- **FR-022**: Every Sunday at 02:00 the system MUST generate the schedule for the third week ahead from templates (so at least 14 days exist in the future) and MUST skip public holidays. *(AC-035)*
- **FR-023**: A clinic manager MUST be able to add, remove, or change start/end of a generated session; only today and later may be changed.
- **FR-024**: A doctor MUST NOT have overlapping sessions at two clinics; refusal shows the conflicting clinic and session. *(AC-030)*
- **FR-025**: Removing or shortening a session with appointments MUST show the affected count and MUST be refused until those appointments went through the suspended-sessions flow. *(AC-031)*
- **FR-026**: A session already started today MUST NOT be removable; only its not-yet-started slots may be suspended.

**Slots (PRD 6.5; F-004, F-008)**

- **FR-027**: A session MUST be cut into slots of the slot length (default 20 minutes; per doctor per clinic), each taking "capacity per slot" bookings (default 1, range 1–5); a trailing partial slot generates none. *(AC-036)*
- **FR-028**: Patients MUST be able to book only slots starting more than the lead time (default 30 minutes) from now and no later than 23:59 on the last day of the booking horizon (default 14 days).
- **FR-029**: Slots MUST show one of four states: bookable, full, past (started or within the lead time), suspended.
- **FR-030**: Walk-in additions MUST NOT use online capacity, MUST be limited to 5 per session, MUST be available only to front desk and clinic managers and MUST NOT be visible to patients. *(AC-037)*
- **FR-031**: Slot search MUST work by clinic, department, doctor and date.

**Booking (PRD 6.6.1; F-005)**

- **FR-032**: A patient MUST be able to pick a slot, pick a visitor, optionally state a reason (≤400 characters), tick the notice and submit. *(AC-006)*
- **FR-033**: A visitor MUST have at most 1 active appointment per day per clinic per department. *(AC-008)*
- **FR-034**: A visitor's active appointments MUST NOT overlap in time, across clinics. *(AC-009)*
- **FR-035**: An account MUST have at most 5 unfinished appointments across all visitors. *(AC-010)*
- **FR-036**: A restricted account MUST NOT book online; the front desk MUST still be able to book on its behalf. *(AC-027)*
- **FR-037**: Capacity MUST be re-checked on submit; if none is left the patient MUST see "This slot has just filled" with a "Join the waitlist" entry, and under concurrency a place MUST never be given to two people. *(AC-007)*
- **FR-038**: Each booking MUST get a unique appointment number: clinic code (3 characters) + date (yyMMdd) + daily 4-digit sequence (example `OM1261203-0017`); exact format is an open question (PRD 11.3).
- **FR-039**: A booking made in the back office on a patient's behalf MAY take any slot with a free place in a session dated today or later, including a slot of today already started (DEC-010); every other booking rule still applies.
- **FR-040**: Booking on a patient's behalf MUST find or create the patient by phone number and MUST show the count (only) of the patient's unfinished appointments at other clinics.

**Appointment lifecycle (PRD 6.6.2; F-006)**

- **FR-041**: Appointment status MUST be one of Booked, Checked in, In visit, Completed, Cancelled, No-show, with only these transitions: Booked→Checked in→In visit→Completed; Booked→Cancelled; Booked→No-show; Checked in→Cancelled (front desk only, reason required); No-show→Checked in (front desk only, same day, withdrawing the no-show record). Completed and Cancelled are final. *(AC-024)*
- **FR-042**: Patients MUST have a My appointments list (Upcoming / Completed / Cancelled), a detail view, cancel and reschedule, and see their own no-show count for the last 90 days.

**Cancelling and rescheduling (PRD 6.6.3–6.6.4)**

- **FR-043**: A patient MUST be able to cancel their own appointment up to the cancellation cutoff (default 2 hours) before the visit; this MUST NOT count as a no-show and MUST return the place to capacity. *(AC-011)*
- **FR-044**: Inside the cutoff the patient side MUST show no cancel (or reschedule) button and say "Please contact the clinic". *(AC-012)*
- **FR-045**: Front desk MUST be able to cancel a Booked appointment at any time with a required reason (patient request / doctor unavailable / duplicate booking / other); "other" requires a note. Whether a front-desk cancellation at the patient's request inside the cutoff counts as a no-show is an open question (PRD 11.1); see Assumption A3.
- **FR-046**: A cancellation MUST free the place and trigger the waitlist (FR-056).
- **FR-047**: Rescheduling MUST cancel the original and create a new appointment, each recording the other; it is subject to the same time limit as cancelling, at most 2 reschedules (the count is inherited), within the same clinic and department (the doctor may change). *(AC-013, AC-014)*
- **FR-048**: If the new slot is full the reschedule MUST fail leaving the original unchanged. *(AC-015)*
- **FR-049**: A reschedule MUST send a "rescheduled" notification, not "booking confirmed". *(AC-013)*

**Waitlist (PRD 6.7; F-013)**

- **FR-050**: When every slot of a doctor on a day is full, a patient MUST be able to join the waitlist for that doctor and date (not a slot), picking a visitor and at least one acceptable session. *(AC-016)*
- **FR-051**: A visitor with an active appointment that day in that department MUST NOT be able to join.
- **FR-052**: At most 3 waitlist entries in progress per account.
- **FR-053**: At most 20 people on one doctor-and-date waitlist. *(AC-021)*
- **FR-054**: When a place frees up (cancellation, reschedule away, reversed suspension) the system MUST offer it to the first entry in joining order accepting that session, notify that patient and hold the place. *(AC-017)*
- **FR-055**: The patient has 30 minutes to confirm; confirming creates a normal appointment (source From waitlist) and ends the entry as Converted. *(AC-018)*
- **FR-056**: If the patient declines or does not confirm in time, the entry MUST become Expired, MUST NOT be offered again, and the place MUST pass to the next entry. *(AC-019)*
- **FR-057**: A place freed less than 2 hours before the visit MUST NOT go to the waitlist and MUST return directly to bookable. *(AC-020)*
- **FR-058**: Waitlist statuses MUST be Waiting, Offered, Converted, Expired, Withdrawn (patient left), Lapsed (date passed). A restricted account MUST NOT join a waitlist. *(AC-026)*
- **FR-059**: Places freed overnight (22:00–08:00) are an open question (PRD 11.2); see Assumption A4.

**Check-in, visits, no-shows (PRD 6.8; F-009, F-010, F-014)**

- **FR-060**: Front desk MUST check patients in from Today's appointments, from 60 minutes before the visit time. *(AC-022)*
- **FR-061**: The doctor's list MUST be ordered by slot, then check-in time; not-yet-checked-in patients appear greyed at the end of their slot.
- **FR-062**: "Start visit" MUST set In visit, "Complete" MUST set Completed; a doctor MUST have only 1 appointment In visit at a time. *(AC-029)*
- **FR-063**: An appointment not checked in 15 minutes after its start MUST become No-show automatically; front desk MAY also mark it by hand. *(AC-023)*
- **FR-064**: 3 no-shows on one account (not per visitor) within the last 90 days MUST restrict online booking for 14 days and notify the patient. *(AC-025)*
- **FR-065**: During a restriction the slot page MUST show the end date and the reason and the patient MUST NOT book or join a waitlist. *(AC-026)*
- **FR-066**: The clinic manager (and, per the PRD matrix, front desk and head office) MUST be able to lift a restriction early with a reason; records are kept but the count restarts from 0; an audit entry is written. *(AC-028)*

**Suspended sessions (PRD 6.9; F-103)**

- **FR-067**: The clinic manager MUST be able to pick a doctor and date range (or specific sessions) and see the affected appointments.
- **FR-068**: Affected appointments MUST be handleable in bulk: cancel and notify; move to another doctor at the same clinic, department and time (only if the slot has capacity); or keep for manual contact (flagged "To handle"). *(AC-032, AC-033)*
- **FR-069**: A suspension-caused cancellation MUST NOT be a no-show and MUST NOT count as a reschedule; suspended slots MUST show "suspended" and be unbookable.
- **FR-070**: A suspension MUST be reversible: slots become bookable again, already-cancelled appointments are not restored, and freed places feed the waitlist. *(AC-034)*
- **FR-071**: If "To handle" appointments remain 24 hours before the visit, the clinic manager MUST get an in-app back-office alert.

**Notifications (PRD 6.10; F-011)**

- **FR-072**: The system MUST send: booking confirmed, visit reminder (24 h and 2 h before), cancelled, rescheduled, doctor unavailable, waitlist place offered, no-show restriction started (all text + in-app); waitlist offer expired (in-app only); suspended-appointments-to-handle alert (clinic manager, back-office in-app).
- **FR-073**: An appointment less than 24 hours away MUST get no 24-hour reminder; less than 2 hours away MUST get neither. *(AC-038)*
- **FR-074**: Patients MUST be able to turn off visit-reminder texts only; in-app reminders and every other text continue. *(AC-039)*
- **FR-075**: A failed text MUST be retried twice, 1 minute apart; if it still fails the failure is recorded and the flow continues.
- **FR-076**: At most 20 texts per phone number per day (codes included); beyond that only in-app messages are sent. Texts MUST contain only a visitor's first name. Per DEC-005 every text is written to the outbox, and texts the PRD says are not sent are not written.

**Reports, audit, holidays, export (PRD 6.11, 6.12; F-101–F-105, P1)**

- **FR-077**: Reports MUST be available by clinic, department, doctor and date (day/week/month) with the PRD's definitions (bookings, effective bookings, attended, attendance rate, no-show rate, cancellation rate, doctor utilization excluding walk-ins, online share, waitlist conversion). Head office sees everything; a clinic manager sees their clinic. Data may lag up to an hour.
- **FR-078**: Report queries MUST be limited to 366 days. *(AC-045)*
- **FR-079**: CSV export MUST be limited to 50,000 rows; beyond that the user is told to narrow the range. *(AC-046)*
- **FR-080**: The audit log MUST record who (account, role, clinic), when, on what, what was done and before/after values for: schedule add/change/remove, suspension and reversal, booking on behalf, cancel, reschedule, check-in, late check-in, marking a no-show, lifting a restriction, account add/remove/disable, global rule changes, and "Show full number". It MUST be searchable by actor, action type, date range and appointment number, unalterable, and kept 2 years. *(AC-028, AC-042)*
- **FR-081**: Head office MUST be able to set public holidays and substitute working days that affect template generation.

**Permissions and privacy (PRD 7, 9)**

- **FR-082**: Access MUST follow the permission matrix of PRD 7 (patient: own visitors; front desk: book/cancel/reschedule on behalf, check in, late check-in, no-show, walk-in, lift restriction, see clinic appointments; doctor: start/complete, own patient list; clinic manager: all front-desk powers plus schedules, templates, suspensions, front-desk accounts, own-clinic reports/audit; head office: clinics, departments, doctor directory, global rules, holidays, accounts, all reports/audit). Every back-office request MUST check role and clinic scope. *(AC-040)*
- **FR-083**: A doctor MUST see only visitor name, sex, age, reason for visit and past-visit count, never a phone or ID number. *(AC-041)*
- **FR-084**: Front desk MUST see phone numbers masked in the middle four digits (DEC-007); "Show full number" reveals it and writes an audit entry. *(AC-042)*
- **FR-085**: Phone and ID numbers MUST be encrypted at rest; back-office lists mask them by default.
- **FR-086**: A patient MUST be able to request account deletion from Me but not while having unfinished appointments; afterwards appointment records are kept detached from personal details (retention: open question PRD 11.5). *(AC-047)*
- **FR-087**: Front desk and clinic managers MUST NOT see other clinics' appointments, except the unfinished-appointment count when booking on behalf.
- **FR-088**: The permission design MUST NOT rule out a future regional-manager role (PRD 11.10).

**Global rules (PRD 8.5; F-012)**

- **FR-089**: Head office MUST be able to edit the global rules (booking horizon 7–30 days, lead time 0–120 minutes, self-cancellation cutoff 0–48 hours, reschedules 0–5, unfinished appointments 1–10, auto no-show delay 5–60 minutes, no-show window 30–180 days, threshold 2–10, restriction length 1–90 days, waitlist confirmation 10–120 minutes, waitlist length 5–50), refusing values out of range; a change applies only to later events. *(AC-044)*

**Pages (PRD 5; routes and anchors per `UI_CONTRACT.md`)**

- **FR-090**: *Patient* pages MUST exist for: Sign in; Home (next appointment card, usual clinic, "Book"); Clinic list (name, address, distance, hours); Clinic detail (departments, doctors); Doctor detail (bio, specialities, clinics, bookable dates in the next 14 days); Slot page (date strip, slot grid in four states); Confirm booking (visitor picker, reason, notice, submit); Booking made (summary, view appointment; "add to calendar" is an open question, PRD 11.6); My appointments (Upcoming/Completed/Cancelled tabs); Appointment detail (status, time, clinic address, cancel, reschedule); My waitlists; Visitors (list, add, edit, delete); Me (phone, visitors, notification settings, sign out, delete account).
- **FR-091**: *Doctor* pages MUST exist for Today's patients (time order, status, Start visit / Complete), My schedule (next 14 days, read-only) and Appointment detail (name, sex, age, reason, past visits).
- **FR-092**: *Clinic back-office* pages MUST exist for: Workspace (booked, checked-in, awaited, no-show totals); Today's appointments (filter by doctor/status; check in, mark no-show, cancel, reschedule); Appointment search (date range, phone, doctor, status); Book for a patient; Add walk-in; Schedule calendar (week, doctor × date); Schedule templates; Suspend sessions; Doctors (department, slot length, capacity); Waitlists (per doctor per date); No-show list; Front-desk accounts (clinic manager only); Reports; Audit log.
- **FR-093**: *Head-office* pages MUST exist for: Clinics (add, edit, disable; hours; address, coordinates); Departments; Doctor directory; Global rules; Public holidays; Accounts (clinic managers, head-office admins); Reports with drill-down; Audit log.
- **FR-094**: Every page MUST provide the routes and `data-testid` anchors in `UI_CONTRACT.md`, including redirects for signed-out visitors, pending password change and `forbidden` for roles that may not use a page.

**Platform constraints (DESIGN, fixed)**

- **FR-095**: The product MUST be delivered per DEC-001–DEC-013: one web app for the patient, doctor and back-office surfaces; sign-in by an HTTP-only session cookie (DEC-003); seeded admin and four departments only (DEC-004); texts to an outbox readable outside production only (DEC-005); one time zone with state changes the clock has overtaken applied before any answer (DEC-008); the error shape of DEC-011; places counted transactionally (DEC-012); opaque ids (DEC-013); `npm run dev` and `npm run db:fresh` work with no manual setup (DEC-002).
- **FR-096**: The API MUST implement exactly the endpoints, fields and error codes in `_contracts/api-routes.json`; refusals that the PRD says show a number or name (seconds remaining, a limit, number affected, conflicting session, restriction end) MUST carry it in the error details (DEC-011).

### Key Entities

- **Patient account**: phone-number identity; holds up to 5 visitors, reminder-text preference, no-show count and any restriction.
- **Visitor**: person booked for (name, sex, date of birth, relationship, optional ID).
- **Staff account**: role (front desk, doctor, clinic manager, head-office admin), clinic or doctor link, active/locked, password-change state.
- **Clinic**: location, opening hours, status, offered departments.
- **Department**: global list entry with a code.
- **Doctor**: directory entry (one department, bio, specialities, status) linked to clinics with a slot rule (slot length, capacity per slot, walk-in limit per session).
- **Schedule template / Session / Slot**: weekly default → dated session (period, times, normal/suspended) → bookable slot with capacity.
- **Appointment**: PRD 8.1 fields — number, visitor snapshot, clinic, department, doctor, slot times, status, source, reason, reschedule count and links, cancel reason/note/by, check-in/start/finish times.
- **Waitlist entry**: visitor, doctor, date, accepted periods, status, offered slot and deadline, joined time.
- **Suspension**: doctor and range, affected appointments and their handling, reversed or not.
- **No-show restriction**: account, end date, reason, lifting.
- **Notification / in-app message / outbox text**: events of PRD 6.10.
- **Global rule set**: PRD 8.5 values.
- **Public holiday / substitute working day**: head-office calendar entries.
- **Audit entry**: immutable record of key actions.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every acceptance criterion AC-001 to AC-047 holds when exercised against the running product.
- **SC-002**: A patient can go from opening a doctor's slot page to a confirmed booking in under 2 minutes, and at least 70% of patients who open the slot page complete a booking.
- **SC-003**: Within 3 months of launch at least 60% of all bookings are made online.
- **SC-004**: The no-show rate falls from about 20% to under 12%.
- **SC-005**: At least 40% of cancelled slots are booked again.
- **SC-006**: Phone bookings handled per front-desk person per day fall by 50% (baseline still to be established, PRD 11.9).
- **SC-007**: A slot is never overbooked and a place held for a waitlist offer is never taken by someone else, including with 200 patients at one clinic booking the moment slots open at 08:00.
- **SC-008**: Patients see slot availability in under 0.5 seconds and a booking confirmation in under 1 second at the 95th percentile.
- **SC-009**: The service is available at least 99.5% of clinic opening hours.
- **SC-010**: A front-desk user can check a patient in, add a walk-in or mark a no-show from one working screen without leaving the day's list.
- **SC-011**: Head office can see bookings, attendance and doctor utilization for every clinic, department and doctor without manual compilation.

## Assumptions

- **A1 — Cancellation cutoff wording**: PRD 6.6.3 and 8.5 define the patient cutoff as 2 hours before the visit (a global rule, 0–48 hours). AC-011 and AC-012 phrase the scenarios as "4 hours". The rule in 6.6.3/8.5 (the current global rule value) governs, and tests for AC-011/AC-012 place the appointment clearly on either side of the cutoff in force. The PRD is not changed; this inconsistency is noted for the owner.
- **A2 — Notice to read**: the confirm-page "notice" the patient ticks has no PRD-defined text; any clear notice about attendance and cancellation is acceptable.
- **A3 — Open question PRD 11.1**: a front-desk cancellation at the patient's request inside the cutoff is treated as a plain cancellation (not counted as a no-show) with its reason recorded; the PRD's stated lean.
- **A4 — Open question PRD 11.2**: no special overnight rule is invented; places freed overnight follow the general waitlist rule (offered immediately) unless the PRD owner decides otherwise.
- **A5 — Open questions PRD 11.3–11.10**: the appointment-number format follows the PRD's example; no "add to calendar", no remaining-places count (only available/full), no special walk-in marking on the doctor's list, no regional-manager role and no real text provider (texts go to the outbox, DEC-005) are built in this release; retention after account deletion is left to legal.
- **A6 — Scope**: payments, medical records, insurance, video consultation, hospital-system integration and native apps are out of scope (PRD 2.3); P2 items (ratings, follow-up reminders, extra languages) are not built.
- **A7 — P1 features** (reports, audit log, suspended sessions, holidays, export) are included because the PRD asks for them and their ACs are in the acceptance list; they are prioritised after the P0 flows.
- **A8 — Form factor**: patient and doctor pages are mobile-first; back office is desktop; one time zone for all clinics (PRD 1.3, 9).
- **A9 — Operating environment**: the product is built and exercised locally per DEC-001/DEC-002; non-functional targets (performance, availability) are stated as product targets, not verified in local tests. Accessibility is best effort and not an acceptance item.
- **A10 — Seed data**: only the head-office admin and four departments exist initially (DEC-004); all else is created through the product.
