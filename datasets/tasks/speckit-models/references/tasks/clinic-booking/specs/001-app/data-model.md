# Data Model

Source: PRD §8 and DESIGN DEC-003/005/007/008/009/013. All ids are opaque strings; timestamps UTC ISO; dates/times clinic-local strings.

## Tables

- **patient_account**: id, phone (11 digits, unique), reminder_texts (bool), created_at, deleted_at. Derived: no_show_count (within window), restriction (until, reason).
- **staff_account**: id, role (front_desk | doctor | clinic_manager | head_office_admin), username (unique), display_name, password_hash, clinic_id?, doctor_id?, active, locked (+ failed-attempt counters, lock_until), must_change_password.
- **session**: id (opaque), account_id, account_kind, created_at, expires_at.
- **login_code / auth_attempt**: phone, code, expires_at, attempts, request timestamps (rate limits per PRD §6.1).
- **visitor**: id, patient_account_id, name, sex, date_of_birth, relationship, id_type?, id_number?, deleted_at. Rules: PRD §6.2 (one `self`, child notice keyed on department code `paediatrics`).
- **department**: id, code (`general-practice`, `dental`, `paediatrics`, `physiotherapy`), name.
- **clinic**: id, name, address, phone, opening_hours (per weekday {open, close} | null), status, created_at.
- **clinic_department**: clinic_id, department_id.
- **doctor**: id, name, department_id, profile fields (per contract), active.
- **doctor_clinic**: doctor_id, clinic_id (assignment).
- **slot_rule** (PRD 8.2): doctor_id, clinic_id, slot_minutes (10|15|30), capacity_per_slot (1–5, default 1), walk_in_limit_per_session (default 5).
- **schedule_template**: doctor_id, clinic_id, weekday, period, start_time, end_time.
- **session_slot_block** `schedule_session` (PRD 8.3): id, doctor_id, clinic_id, date, period, start_time, end_time, start_utc, end_utc, status (normal | suspended), generated_from_template.
- **appointment** (PRD 8.1): all fields listed there; plus `rule snapshot` not stored (rule changes apply forward only). Unique appointment_no; index on (doctor, slot_start) for capacity counting.
- **waitlist_entry** (PRD 8.4): fields as listed; ordering by joined_at.
- **no_show_event / restriction**: appointment_id, patient_account_id, counted_at; restriction until, reason, lifted_by.
- **holiday**: date, clinic scope or global, name.
- **message** (in-app): patient_account_id, type, body, created_at, read.
- **outbox** (DEC-005): id, recipient_phone, type, body, code?, created_at.
- **global_rules**: key, value (PRD 8.5 defaults and ranges; one row, validated on update).
- **audit_log**: id, at, actor, action, target, details.
- **dev/support**: none beyond the above.

## Relationships

patient_account 1-* visitor; patient_account 1-* appointment; visitor 1-* appointment; doctor *-* clinic via doctor_clinic; schedule_session *-1 (doctor, clinic); appointment *-1 slot by (doctor, clinic, slot_start); appointment 0-1 rescheduled_from appointment; waitlist_entry *-1 (patient, visitor, doctor, clinic).

## State transitions

- Appointment: Booked → Checked in → In visit → Completed; Booked → Cancelled; Booked → No-show (automatic after the global delay or by staff); transitions per PRD §6.6.2 only.
- Waitlist: Waiting → Offered → Converted | Expired (→ next entry offered) ; Waiting → Withdrawn | Lapsed.
- Session: Normal ↔ Suspended (affected appointments cancelled by System; PRD §6.9).
- Account: active/locked; restriction active until `until`.

## Invariants

- bookings per slot ≤ capacity, counting held waitlist offers; mutations in one transaction (DEC-012).
- Reschedule_count ≤ global rule; unfinished appointments per account ≤ global rule.
- Phone stored unmasked; masked as `077****0123` where PRD says.
