# PRD: Oakmere Clinics — Appointment Booking and Scheduling

## 1. Overview

Version: 0.9 (review draft) · Created: 2026-11-20 · Owner: Product (named owner to be confirmed)

> All organizations, people and clinics in this document are fictional.

### 1.1 One-sentence description

One system for online booking, doctor scheduling, waitlists and attendance across a chain of outpatient clinics, so patients can book for themselves and front desks stop running the day from phone calls and paper.

### 1.2 Background and core problem

Oakmere Clinics runs 6 clinics today and plans to reach 15 within a year. Departments are mainly general practice, dental, paediatrics and physiotherapy. Today:

- Bookings come in by phone and by message to the front desk. Each clinic keeps its own shared spreadsheet, and clinics cannot see each other's.
- Each clinic manager builds the doctors' weekly schedule in a spreadsheet and posts it in a group chat. Last-minute changes are passed on verbally, and patients regularly arrive to find the doctor is not in.
- No-show rates are high (clinics report 18%–25%), and a freed slot has no way of reaching a patient who wanted one.
- Rescheduling or cancelling means calling. At peak times the line is busy while the front desk is also receiving walk-in patients.
- Head office cannot see bookings, attendance or doctor utilization per clinic, and relies on managers compiling numbers by hand at month end.

### 1.3 Form factor

- Patient side: mobile web. No native app.
- Clinic and head-office side: desktop web (back office).
- Doctor side: mobile web, deliberately small (own schedule and today's patients).

## 2. Goals and success metrics

### 2.1 Product goals

- Patients can book, reschedule and cancel online without calling.
- Schedules are maintained in the system; a schedule change updates bookable slots and notifies affected patients.
- Cancelled slots pass automatically to waitlisted patients.
- The front desk handles check-in, the day's order and walk-in additions from one screen.
- Head office can see booking and attendance data by clinic, department and doctor.

### 2.2 Metrics

- Within 3 months of launch, online bookings are at least 60% of all bookings.
- No-show rate falls from about 20% to under 12%.
- Reuse rate of cancelled slots (cancelled and then booked again) is at least 40%.
- Phone bookings handled per front-desk person per day fall by 50% (baseline to be confirmed; nobody measures it today).
- Patient booking completion rate (slot page opened → booking made) is at least 70%.

### 2.3 Non-goals for this release

- Online payment, booking fees, deposits. All charges are paid at the clinic; this system handles no money.
- Medical records, prescriptions, test results.
- Insurance claims.
- Video consultations.
- Integration with any hospital information system.
- Native apps (to be assessed for a second phase).

## 3. Users and roles

| Role | Description | Uses |
|---|---|---|
| Patient | Books for themselves or for a visitor on their account | Patient mobile web |
| Front desk | Clinic reception: books on behalf of patients, checks in, adds walk-ins | Clinic back office |
| Doctor | Sees own schedule and today's patients; marks visits complete | Doctor mobile web |
| Clinic manager | Manages the clinic's doctors, schedules, slot rules and front-desk accounts | Clinic back office |
| Head-office admin | Manages clinics, departments and global rules; sees all reports | Head-office back office |

Notes:

- An account has exactly one role. A doctor may practise at several clinics; front-desk staff and clinic managers belong to one clinic.
- A patient account can hold several "visitors" (self, child, parent and so on), up to 5.

## 4. Feature list

### 4.1 P0 (must ship)

| ID | Feature | Description |
|---|---|---|
| F-001 | Phone-number sign-in with a text code | Patient side; first sign-in creates the account |
| F-002 | Visitor management | Add, edit, delete visitors: name, sex, date of birth, ID number (optional) |
| F-003 | Clinic and department browsing | Pick a clinic by distance or name; see departments and doctors |
| F-004 | Slot search | Bookable slots by clinic, department, doctor and date |
| F-005 | Online booking | Pick a slot and a visitor, optionally state the reason for the visit, submit |
| F-006 | My appointments | List, detail, cancel, reschedule |
| F-007 | Schedule management | Clinic managers schedule doctors by week, with templates and one-off changes |
| F-008 | Slot generation | Bookable slots are generated from schedules and slot rules |
| F-009 | Front-desk workspace | Today's appointments, check-in, booking on behalf, walk-in additions, marking no-shows |
| F-010 | Doctor's today list | Doctor sees today's patients; marks visit started and visit complete |
| F-011 | Notifications | Booking confirmed, visit reminder, cancellation, reschedule, schedule change |
| F-012 | Accounts and permissions | Back-office accounts; visibility controlled by role |
| F-013 | Waitlist | When a day is full, patients can join a waitlist and are notified in order as slots free up |
| F-014 | No-show management | Records no-shows; restricts online booking past a threshold |

### 4.2 P1 (should ship)

| ID | Feature | Description |
|---|---|---|
| F-101 | Reports | Bookings, attendance rate, no-show rate, doctor utilization by clinic / department / doctor / date |
| F-102 | Audit log | Key back-office actions recorded and searchable |
| F-103 | Suspended sessions | Bulk handling of affected appointments when a doctor cannot attend |
| F-104 | Public holidays | Head office sets holidays and substitute working days, which affect schedule templates |
| F-105 | Data export | Reports and appointment lists as CSV |

### 4.3 P2 (later)

- Patient ratings of doctors.
- Follow-up reminders (the doctor sets a suggested return date when completing a visit).
- Additional languages.

## 5. Pages

### 5.1 Patient

| Page | Content | Reached from |
|---|---|---|
| Sign in | Phone number, code | Any page that needs sign-in |
| Home | Next appointment card, usual clinic, "Book" entry | Default after sign-in |
| Clinic list | Name, address, distance, opening hours | Home |
| Clinic detail | Departments, doctors | Clinic list |
| Doctor detail | Bio, specialities, clinics, bookable dates in the next 14 days | Clinic detail |
| Slot page | Date strip; slot grid (bookable / full / past / suspended) | Doctor detail or department entry |
| Confirm booking | Visitor picker, reason for visit, notice to read, submit | Slot page |
| Booking made | Appointment summary, add to calendar (to be confirmed), view appointment | After submit |
| My appointments | Tabs: Upcoming / Completed / Cancelled | Home, bottom navigation |
| Appointment detail | Status, time, clinic address, cancel, reschedule | My appointments |
| My waitlists | Waitlists joined and their status | Link inside My appointments |
| Visitors | List, add, edit, delete | Me |
| Me | Phone number, visitors, notification settings, sign out | Bottom navigation |

### 5.2 Doctor

| Page | Content |
|---|---|
| Today's patients | Today's appointments in time order, status, Start visit / Complete buttons |
| My schedule | Sessions for the next 14 days (read-only) |
| Appointment detail | Visitor's name, sex, age, reason for visit, number of past visits |

### 5.3 Clinic back office

| Page | Content |
|---|---|
| Workspace | Today's totals: booked, checked in, awaited, no-show; shortcuts |
| Today's appointments | List filtered by doctor / status; check in, mark no-show, cancel, reschedule |
| Appointment search | By date range, patient phone number, doctor, status |
| Book for a patient | Find or create a patient by phone number, pick a slot, submit |
| Add walk-in | Append one walk-in to a session that is full |
| Schedule calendar | Week view, doctor × date, morning / afternoon / evening sessions |
| Schedule templates | Each doctor's default week |
| Suspend sessions | Pick a doctor and date range; review and handle affected appointments |
| Doctors | Doctors practising at this clinic: department, slot length, capacity per slot |
| Waitlists | Waitlist per doctor per date, with status |
| No-show list | Restricted patients; lift restriction |
| Front-desk accounts | Add or disable front-desk accounts (clinic manager only) |
| Reports | This clinic's data |
| Audit log | This clinic's actions |

### 5.4 Head-office back office

| Page | Content |
|---|---|
| Clinics | Add, edit, disable clinics; opening hours; address and coordinates |
| Departments | Global department list |
| Doctor directory | All doctors, basic details, clinics they may practise at |
| Global rules | Booking horizon, cancellation cutoff, no-show threshold, waitlist confirmation window and so on |
| Public holidays | Holidays and substitute working days |
| Accounts | Clinic manager and head-office admin accounts |
| Reports | All clinics, with drill-down |
| Audit log | All actions |

## 6. Detailed requirements

### 6.1 Sign-in and accounts

- Patients sign in with a phone number and a texted code. The code has 6 digits and is valid for 5 minutes. One code per phone number per 60 seconds, at most 10 a day.
- After 5 wrong codes in a row the phone number is locked for 15 minutes.
- A patient session lasts 30 days and is extended by use.
- Back-office accounts (front desk, doctor, clinic manager, head-office admin) sign in with a username and password. Passwords have at least 8 characters including a letter and a digit. The password must be changed on first sign-in.
- After 5 wrong passwords in a row a back-office account is locked for 30 minutes; a head-office admin can unlock it manually.
- A back-office session ends after 8 hours without activity.
- Doctor accounts are created by a head-office admin. A clinic manager can only link an existing doctor to their own clinic.

### 6.2 Visitors

- Fields: name (required, 2–40 characters), sex (required), date of birth (required), ID type and number (optional), relationship to the account holder (self / child / parent / spouse / other).
- At most 5 visitors per account, and at most one marked "self".
- A visitor with an unfinished appointment (Booked, Checked in, In visit) cannot be deleted.
- Changing a visitor's name or date of birth does not change the snapshot recorded on existing appointments.
- When a visitor under 14 is booked into a department other than paediatrics, the confirm page shows "Please check that this department sees children". It does not block the booking.

### 6.3 Clinics, departments, doctors

- Clinic fields: name, address, latitude and longitude, phone, opening hours (set per weekday; a day may be closed), status (open / disabled).
- A disabled clinic is hidden from patients. A clinic with future appointments cannot be disabled until they are dealt with; the system blocks it and shows how many remain.
- Departments are a global list; each clinic chooses which it offers.
- Doctor fields: name, photo, title, department (one), bio (up to 1,000 characters), specialities (up to 400 characters), status (active / left).
- A doctor may practise at several clinics. Slot length and capacity per slot are set per doctor per clinic.
- When a doctor leaves, all their future appointments are handled through the suspended-sessions flow (6.9).

### 6.4 Schedules

- The unit is a session: morning (08:30–12:00), afternoon (13:30–17:30), evening (18:00–20:30). Each clinic may adjust session start and end times within its opening hours.
- The clinic manager sets a weekly template per doctor (which sessions on each weekday).
- Every Sunday at 02:00 the system generates the schedule for the third week ahead from the templates, so that there are always at least 14 days of schedule in the future. Nothing is generated from a template on a public holiday; those days are scheduled by hand.
- A clinic manager can change a generated schedule: add a session, remove a session, change a session's start or end time.
- A doctor cannot have overlapping sessions at two clinics. Saving is validated and the conflicting clinic and session are shown.
- Removing or shortening a session that has appointments shows how many are affected and cannot be saved until they have gone through the suspended-sessions flow (6.9).
- Only today and later can be changed. A session that has already started today cannot be removed; only its slots that have not started can be suspended.

### 6.5 Slots

- Slots come from schedules and slot rules: a session is cut into slots of the slot length, and each slot can take "capacity per slot" bookings.
- Slot length defaults to 20 minutes and can be set per doctor per clinic.
- Capacity per slot defaults to 1 and can be 1–5.
- Time at the end of a session that does not fill a whole slot generates no slot.
- Patients can book slots that start more than 30 minutes from now and no later than 23:59 on the 14th day ahead.
- Slot states: bookable (capacity left), full, past (started, or starts within 30 minutes), suspended.
- Walk-in additions do not use online capacity. At most 5 walk-ins per session. Only front desk and clinic managers can add them; patients cannot see the option.

### 6.6 Appointments

#### 6.6.1 Booking

- The patient picks a slot → picks a visitor → may state the reason for the visit (up to 400 characters) → ticks the notice → submits.
- Limits:
  - A visitor may have only 1 active appointment per day per clinic per department.
  - A visitor's active appointments may not overlap in time, across clinics too.
  - Across all visitors on an account, at most 5 unfinished appointments.
  - An account under a no-show restriction cannot book online (the front desk can book on its behalf).
- Capacity is checked again on submit. If none is left the patient sees "This slot has just filled" with a "Join the waitlist" entry.
- Under concurrency the same place must never be given to two people.
- A successful booking gets an appointment number: clinic code (3 characters) + date (yyMMdd) + daily sequence (4 digits), for example `OM1261203-0017` (exact format to be confirmed by engineering).

#### 6.6.2 Appointment statuses

| Status | Meaning |
|---|---|
| Booked | Booking made; patient not yet at the clinic |
| Checked in | Patient arrived; front desk checked them in |
| In visit | Doctor pressed "Start visit" |
| Completed | Doctor pressed "Complete" |
| Cancelled | Cancelled by patient, front desk or system |
| No-show | Not checked in on time and marked as a no-show |

Transitions:

- Booked → Checked in → In visit → Completed
- Booked → Cancelled
- Booked → No-show
- Checked in → Cancelled (front desk only, reason required; for example the patient left after arriving)
- No-show → Checked in (front desk only, same day: a "late check-in" for a patient who arrives late while the doctor can still see them; the no-show record is withdrawn)
- Completed and Cancelled are final.

#### 6.6.3 Cancelling

- A patient can cancel for themselves up to 2 hours before the visit starts. It does not count as a no-show.
- Inside 2 hours the patient side no longer shows the cancel button and says "Please contact the clinic".
- The front desk can cancel a Booked appointment at any time and must choose a reason (patient request / doctor unavailable / duplicate booking / other); "other" requires a note.
- Whether a front-desk cancellation at the patient's request inside 2 hours counts as a no-show: to be confirmed (operations lean towards not counting it but want it recorded).
- A cancellation returns the place to the slot's capacity and triggers the waitlist (6.7).

#### 6.6.4 Rescheduling

- Rescheduling means choosing a new slot: the original appointment is cancelled and a new one created, each recording the other.
- The time limit for a patient to reschedule is the same as for cancelling.
- An appointment can be rescheduled at most 2 times (the new appointment inherits the count).
- Rescheduling stays within the same clinic and department; the doctor may change.
- If the new slot is full the reschedule fails and the original appointment is unchanged.
- A reschedule sends a "rescheduled" notification, not a "booking confirmed" one.

### 6.7 Waitlist

- When every slot of a doctor on a given day is full, a patient can join the waitlist for that doctor and date (not for a particular slot).
- On joining, the patient picks a visitor and the sessions they can accept (morning / afternoon / evening, at least one).
- A visitor who already has an active appointment that day in that department cannot join.
- At most 3 waitlist entries in progress per account.
- At most 20 people on the waitlist of one doctor and date.
- When a place frees up (cancellation, reschedule away, a suspension reversed), the system finds the first entry in joining order that accepts that session, notifies that patient and holds the place for them.
- The patient has 30 minutes to confirm. Confirming creates a normal appointment and ends the waitlist entry.
- If they do not confirm in time, or decline, the place passes to the next entry. Their entry becomes Expired and is not offered again.
- A place freed less than 2 hours before the visit does not go to the waitlist; it returns straight to bookable.
- Places freed overnight (22:00–08:00): to be confirmed. The current idea is to send nothing overnight and process at 08:00, but that holds the place for a long time.
- Waitlist statuses: Waiting, Offered, Converted, Expired, Withdrawn (patient left), Lapsed (the date has passed).

### 6.8 Check-in, visit and no-shows

- The front desk checks patients in from Today's appointments. Check-in is possible from 60 minutes before the visit time.
- The doctor's list is ordered by slot; within a slot, by check-in time. Patients not yet checked in appear greyed out at the end of their slot.
- "Start visit" sets In visit. A doctor can have only 1 appointment In visit at a time.
- "Complete" sets Completed.
- An appointment not checked in 15 minutes after its start time is marked No-show automatically. The front desk can also mark it by hand.
- No-show rule: 3 no-shows on the same account (counted per account, not per visitor) within the last 90 days restrict online booking for 14 days.
- During a restriction the slot page shows the end date and the reason; the patient cannot book or join a waitlist.
- A restriction can be lifted early by the clinic manager, with a reason. Existing no-show records are kept, but the count starts again from 0.
- Patients can see their own no-show count (last 90 days) in My appointments.

### 6.9 Suspended sessions

- The clinic manager picks a doctor and a date range (or specific sessions); the system lists the affected appointments.
- Affected appointments can be handled in bulk, one of:
  - cancel and notify the patient;
  - move to another doctor in the same clinic and department at the same time (only if that slot has capacity);
  - keep for manual contact (flagged "To handle" for the front desk to work through).
- A cancellation caused by a suspension is not a no-show and does not count as a reschedule.
- A suspended slot shows as "suspended" to patients and cannot be booked.
- A suspension can be reversed. The slots become bookable again, but appointments already cancelled are not restored.
- If "To handle" appointments remain 24 hours before the visit time, the clinic manager gets a back-office alert.

### 6.10 Notifications

Channels: text message (provider to be decided) and in-app messages on the patient side. Back-office alerts are in-app only.

| Event | To | Channel | When |
|---|---|---|---|
| Booking confirmed | Patient | Text + in-app | Immediately |
| Visit reminder | Patient | Text + in-app | 24 hours and 2 hours before the visit |
| Appointment cancelled | Patient | Text + in-app | Immediately |
| Rescheduled | Patient | Text + in-app | Immediately |
| Doctor unavailable | Patient | Text + in-app | Immediately |
| Waitlist place offered | Patient | Text + in-app | Immediately |
| Waitlist offer expired | Patient | In-app | Immediately |
| No-show restriction started | Patient | Text + in-app | Immediately |
| Suspended appointments still to handle | Clinic manager | Back-office in-app | 24 hours before the visit |

Rules:

- An appointment less than 24 hours away gets no 24-hour reminder; less than 2 hours away gets neither.
- Patients can turn off visit-reminder texts under Me → Notification settings. No other text can be turned off.
- A failed text is retried twice, 1 minute apart. If it still fails, the failure is recorded and the business flow continues.
- At most 20 texts per phone number per day, codes included; beyond that only in-app messages are sent.
- Texts never contain a visitor's full name, only the first name.

### 6.11 Reports

Dimensions: clinic, department, doctor, date (day / week / month). Head office sees everything; a clinic manager sees their clinic.

Definitions:

- Bookings: appointments whose visit date is in the period, cancelled ones included.
- Effective bookings: bookings minus cancelled.
- Attended: appointments in Checked in, In visit or Completed.
- Attendance rate: attended ÷ effective bookings.
- No-show rate: no-shows ÷ effective bookings.
- Cancellation rate: cancelled ÷ bookings.
- Doctor utilization: effective bookings ÷ slots generated for that doctor in the period (walk-ins excluded).
- Online share: bookings created by patients themselves ÷ bookings.
- Waitlist conversion: Converted entries ÷ all entries.

Requirements:

- Report data may lag; it refreshes hourly.
- Queries take a date range of at most 366 days.
- CSV export of at most 50,000 rows; beyond that the user is told to narrow the range.

### 6.12 Audit log

- Records who (account, role, clinic), when, on what, what was done, and the before and after values of key fields.
- Must record: schedule add / change / remove, suspension and reversal, booking on behalf, cancel, reschedule, check-in, late check-in, marking a no-show, lifting a no-show restriction, account add / remove / disable, global rule changes.
- The log can be searched but not changed or deleted. Kept for 2 years.
- Searchable by actor, action type, date range and appointment number.

## 7. Permission matrix

| Action | Patient | Front desk | Doctor | Clinic manager | Head-office admin |
|---|---|---|---|---|---|
| Book / cancel / reschedule for own visitors | ✓ | | | | |
| Book / cancel / reschedule on a patient's behalf | | ✓ | | ✓ | |
| Check in, late check-in, mark no-show | | ✓ | | ✓ | |
| Add walk-in | | ✓ | | ✓ | |
| Start visit, complete visit | | | ✓ | | |
| See all appointments of the clinic | | ✓ | | ✓ | ✓ |
| See own patient list | | | ✓ | | |
| Schedules and templates | | | | ✓ | |
| Suspend sessions | | | | ✓ | |
| Lift a no-show restriction | | ✓ | | ✓ | ✓ |
| Manage front-desk accounts | | | | ✓ | ✓ |
| Manage clinics, departments, doctor directory | | | | | ✓ |
| Global rules, public holidays | | | | | ✓ |
| Reports and audit log, own clinic | | | | ✓ | ✓ |
| Reports and audit log, all clinics | | | | | ✓ |

Further rules:

- Front desk and clinic managers cannot see other clinics' appointments. When booking on a patient's behalf they can see how many unfinished appointments the patient has at other clinics (the count only, to check the limit of 5).
- A doctor sees the name, sex, age and reason for visit of visitors booked with them, and never a phone number or ID number.
- The front desk sees phone numbers with the middle four digits masked. "Show full number" reveals it and writes an audit entry.

## 8. Data fields

### 8.1 Appointment

| Field | Type | Required | Notes |
|---|---|---|---|
| appointment_no | string | yes | Unique |
| patient_account_id | ID | yes | |
| visitor_id | ID | yes | |
| visitor_snapshot | object | yes | Name, sex, date of birth at creation |
| clinic_id | ID | yes | |
| department_id | ID | yes | |
| doctor_id | ID | yes | |
| slot_start | datetime | yes | |
| slot_end | datetime | yes | |
| status | enum | yes | Booked / Checked in / In visit / Completed / Cancelled / No-show |
| source | enum | yes | Patient / Front desk / Walk-in / From waitlist / From reschedule |
| reason_for_visit | string | no | Up to 400 characters |
| reschedule_count | integer | yes | 0–2 |
| rescheduled_from | ID | no | The appointment this one replaced |
| cancel_reason | enum | no | Required on cancel |
| cancel_note | string | no | Required when the reason is "other" |
| cancelled_by | enum | no | Patient / Front desk / System |
| checked_in_at | datetime | no | |
| started_at | datetime | no | |
| finished_at | datetime | no | |
| created_at | datetime | yes | |
| created_by | ID | yes | Creating account |

### 8.2 Slot rule (per doctor per clinic)

| Field | Type | Required | Notes |
|---|---|---|---|
| doctor_id | ID | yes | |
| clinic_id | ID | yes | |
| slot_minutes | enum | yes | 10 / 15 / 30 |
| capacity_per_slot | integer | yes | 1–5, default 1 |
| walk_in_limit_per_session | integer | yes | Default 5 |

### 8.3 Session

| Field | Type | Required | Notes |
|---|---|---|---|
| doctor_id | ID | yes | |
| clinic_id | ID | yes | |
| date | date | yes | |
| period | enum | yes | Morning / Afternoon / Evening |
| start_time | time | yes | |
| end_time | time | yes | |
| status | enum | yes | Normal / Suspended |
| generated_from_template | boolean | yes | |

### 8.4 Waitlist entry

| Field | Type | Required | Notes |
|---|---|---|---|
| patient_account_id | ID | yes | |
| visitor_id | ID | yes | |
| doctor_id | ID | yes | |
| clinic_id | ID | yes | |
| date | date | yes | |
| accepted_periods | enum list | yes | At least one |
| status | enum | yes | Waiting / Offered / Converted / Expired / Withdrawn / Lapsed |
| offered_slot_start | datetime | no | The slot currently offered |
| offer_expires_at | datetime | no | Confirmation deadline |
| joined_at | datetime | yes | Ordering key |

### 8.5 Global rules (editable by head-office admin)

| Rule | Default | Allowed range |
|---|---|---|
| Booking horizon | 14 days | 7–30 |
| Latest booking lead time | 30 minutes | 0–120 minutes |
| Patient self-cancellation cutoff | 2 hours before the visit | 0–48 hours |
| Reschedules per appointment | 2 | 0–5 |
| Unfinished appointments per account | 5 | 1–10 |
| Delay before automatic no-show | 15 minutes | 5–60 minutes |
| No-show counting window | 90 days | 30–180 days |
| No-show threshold | 3 | 2–10 |
| No-show restriction length | 14 days | 1–90 days |
| Waitlist confirmation window | 30 minutes | 10–120 minutes |
| Waitlist length | 20 | 5–50 |

A rule change applies only to events after the change; existing appointments are not revisited.

## 9. Non-functional requirements

- Performance: slot page API P95 ≤ 500 ms; booking submit P95 ≤ 1 s. Slots open at 08:00 and a single clinic expects 200 concurrent users at that moment.
- Availability: at least 99.5% during clinic opening hours.
- Concurrency: a slot is never overbooked, and a place held for a waitlist offer cannot be taken by anyone else.
- Security: phone numbers and ID numbers are encrypted at rest; back-office lists mask them by default; every back-office API checks role and clinic scope.
- Privacy: a patient can request account deletion under Me, but not while they have unfinished appointments. After deletion, appointment records are kept but detached from personal details (retention policy to be confirmed by legal).
- Time: all clinics are in one time zone and the system works in that zone throughout.
- Compatibility: patient side supports mainstream mobile browsers of the last two years, including in-app browsers of common messaging apps; back office supports the latest two major versions of Chrome and Edge.
- Accessibility: patient-side text contrast meets AA and the core flow works with a screen reader (best effort, not an acceptance item for this release).
- Audit: see 6.12.

## 10. Acceptance criteria

| ID | Scenario | Expected |
|---|---|---|
| AC-001 | A new phone number enters the right code | Signed in, account created, lands on Home |
| AC-002 | A second code requested within 60 seconds | Refused, with the seconds remaining |
| AC-003 | 5 wrong codes in a row | The phone number is locked for 15 minutes |
| AC-004 | Adding a 6th visitor | Refused, with the limit |
| AC-005 | Deleting a visitor who has a Booked appointment | Refused, with the reason |
| AC-006 | A patient books a slot with capacity | Appointment created as Booked; capacity down by 1; confirmation sent |
| AC-007 | Two patients submit for the last place at once | Exactly one succeeds; the other is told it filled and sees the waitlist entry |
| AC-008 | The same visitor books a second slot on the same day, clinic and department | Refused |
| AC-009 | The same visitor books a slot at another clinic that overlaps an existing appointment | Refused |
| AC-010 | An account with 5 unfinished appointments books again | Refused |
| AC-011 | A patient cancels more than 4 hours before the visit | Cancelled; not a no-show; capacity up by 1 |
| AC-012 | A patient opens the appointment less than 4 hours before the visit | No cancel or reschedule button; told to contact the clinic |
| AC-013 | A patient reschedules to a slot with capacity | Original Cancelled; new one Booked; reschedule count up by 1; "rescheduled" notification |
| AC-014 | Rescheduling an appointment already rescheduled twice | Refused |
| AC-015 | The target slot fills at the moment of rescheduling | Reschedule fails; original unchanged |
| AC-016 | A doctor's day is full and a patient joins the waitlist | Entry created as Waiting |
| AC-017 | A place frees up and the waitlist is not empty | The first entry accepting that session is notified and becomes Offered; the place is held |
| AC-018 | The patient confirms in time | Appointment created (source From waitlist); entry Converted |
| AC-019 | The patient does not confirm in time | Entry Expired; the place passes to the next entry |
| AC-020 | A place frees up less than 2 hours before the visit | Waitlist not notified; the slot is bookable |
| AC-021 | Joining a waitlist that already has 20 people | Refused |
| AC-022 | Front desk checks in within 60 minutes before the visit | Status Checked in |
| AC-023 | Not checked in 15 minutes after the visit time | Automatically No-show |
| AC-024 | Front desk late-checks-in a No-show the same day | Status Checked in; the no-show record is withdrawn |
| AC-025 | An account's 3rd no-show within 90 days | Online booking restricted for 14 days; patient notified |
| AC-026 | A restricted account opens the slot page | End date shown; cannot book or join a waitlist |
| AC-027 | Front desk books on behalf of a restricted account | Succeeds |
| AC-028 | Clinic manager lifts a restriction | Ends at once; reason required; audit entry written |
| AC-029 | Doctor presses Start visit while another appointment is In visit | Refused; told to complete the current patient first |
| AC-030 | Clinic manager saves a session overlapping one at another clinic | Refused, showing the conflicting clinic and session |
| AC-031 | Removing a session that has appointments | Affected count shown; suspended-sessions flow required first |
| AC-032 | Suspending with "cancel and notify" | Affected appointments Cancelled (not no-shows); patients notified |
| AC-033 | Suspending with "move to another doctor" where the target slot is full | That move fails and the appointment stays To handle |
| AC-034 | Reversing a suspension | Slots bookable again; cancelled appointments not restored |
| AC-035 | The Sunday 02:00 schedule job | Third week ahead generated from templates; public holidays skipped |
| AC-036 | A 08:30–12:00 session with 20-minute slots | 10 slots generated; the last 10 minutes generate none |
| AC-037 | Adding a walk-in after 5 in the session | Refused |
| AC-038 | An appointment 10 hours from now | Only the 2-hour reminder is sent |
| AC-039 | A patient turns off reminder texts | No reminder texts; in-app reminders and all other texts continue |
| AC-040 | Front desk searches another clinic's appointments | No permission |
| AC-041 | A doctor opens a patient's detail | No phone number or ID number shown |
| AC-042 | Front desk presses "Show full number" | Full number shown; audit entry written |
| AC-043 | Disabling a clinic that still has future appointments | Refused, with the number outstanding |
| AC-044 | Head-office admin changes the cancellation cutoff to 6 hours | Appointments created afterwards use 6 hours; existing ones keep the old rule |
| AC-045 | A report query over 400 days | Refused; maximum is 366 days |
| AC-046 | Exporting more than 50,000 rows | Refused; told to narrow the range |
| AC-047 | An account with unfinished appointments requests deletion | Refused |

## 11. Open questions

1. Does a front-desk cancellation at the patient's request inside 2 hours count as a no-show?
2. How should places freed overnight go through the waitlist (see 6.7)?
3. Final format of the appointment number.
4. Text-message provider, sender name, and lead time for template approval.
5. Data retention after account deletion (legal).
6. Whether the "Booking made" page offers "add to calendar".
7. Should patients see how many places a doctor has left today, or only "available / full"? (Operations worry about exposing unpopular doctors.)
8. Should walk-ins be marked specially on the doctor's list?
9. Who measures the baseline for phone bookings handled?
10. At 15 clinics, do we need a "regional manager" role between clinic manager and head office? Not in this release, but the permission design should not rule it out.

## 12. Milestones (provisional)

| Stage | Content | When |
|---|---|---|
| M1 | Accounts; clinics, departments, doctors; schedules; slots | Weeks 1–4 |
| M2 | Patient booking, cancel, reschedule; front-desk workspace; doctor side | Weeks 5–8 |
| M3 | Waitlist, no-shows, suspended sessions, notifications | Weeks 9–11 |
| M4 | Reports, audit log, export; pilot clinics go live | Weeks 12–14 |

Pilot: 2 clinics first, then all clinics after 4 weeks of running.
