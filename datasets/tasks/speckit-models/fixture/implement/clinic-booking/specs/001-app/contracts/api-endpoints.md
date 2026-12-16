# API contract (mirror of `_contracts/api-routes.json`)

The JSON file is authoritative and MUST NOT be edited. This file is generated from it, endpoint by endpoint (79 endpoints); implementation and contract tests read the JSON directly.

## Notes

- All bodies are JSON. Timestamps are ISO 8601 strings in UTC. A date is YYYY-MM-DD and a clock time HH:MM (24-hour), both in the clinics' time zone (DEC-008). Ids are opaque strings (DEC-013).
- auth: public = no session needed; signed-in = any session; patient = a signed-in patient; front_desk, doctor, clinic_manager, head_office_admin = a signed-in back-office account of that role. Several roles separated by commas = any of them. A front_desk or clinic_manager account acts only on its own clinic: the same request for another clinic answers 403 (or 404 where the path names a thing of that clinic and not the clinic itself).
- Errors follow DEC-011: { error: { code, message, details? } }. errorCodes lists the codes a client relies on; where a code is followed by a brace, those are the keys of details. Every endpoint can also answer 401 (no session) and 403 (wrong role, wrong clinic, or password_change_required).
- Every limit, window, default and allowed range is the PRD's (or the current global rule's, GET /api/rules). The contract names the rule, never the number.
- Period = "morning" | "afternoon" | "evening"
- Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun"
- PatientAccount = { id: string; role: "patient"; phone: string; reminderTexts: boolean; noShowCount: number; restriction: { until: string; reason: string } | null }. noShowCount is the count the PRD shows a patient in My appointments. restriction is null unless online booking is restricted now.
- StaffAccount = { id: string; role: "front_desk" | "doctor" | "clinic_manager" | "head_office_admin"; username: string; displayName: string; clinicId: string | null; doctorId: string | null; active: boolean; locked: boolean; mustChangePassword: boolean }. clinicId is set for front_desk and clinic_manager; doctorId for doctor.
- Visitor = { id: string; name: string; sex: "female" | "male" | "other"; dateOfBirth: string; relationship: "self" | "child" | "parent" | "spouse" | "other"; idType: string | null; idNumber: string | null }
- VisitorInput = { name: string; sex: "female" | "male" | "other"; dateOfBirth: string; relationship: "self" | "child" | "parent" | "spouse" | "other"; idType?: string | null; idNumber?: string | null }
- Department = { id: string; code: string; name: string }
- OpeningHours = { [day in Weekday]: { open: string; close: string } | null }. null = closed that day.
- Clinic = { id: string; name: string; address: string; latitude: number; longitude: number; phone: string; openingHours: OpeningHours; status: "open" | "disabled"; departmentIds: string[]; distanceKm: number | null }. distanceKm is set only when the request gave lat and lng.
- ClinicInput = { name: string; address: string; latitude: number; longitude: number; phone: string; openingHours: OpeningHours; departmentIds: string[] }
- Doctor = { id: string; name: string; title: string | null; photoUrl: string | null; departmentId: string; bio: string | null; specialities: string | null; status: "active" | "left"; clinicIds: string[] }
- DoctorInput = { name: string; title?: string | null; photoUrl?: string | null; departmentId: string; bio?: string | null; specialities?: string | null }
- ClinicDoctor = { doctorId: string; clinicId: string; name: string; departmentId: string; slotMinutes: number; capacityPerSlot: number; walkInLimitPerSession: number }. The slot rule of PRD 8.2 for this doctor at this clinic.
- Session = { id: string; doctorId: string; clinicId: string; date: string; period: Period; startTime: string; endTime: string; startsAt: string; endsAt: string; status: "normal" | "suspended"; generatedFromTemplate: boolean }
- Slot = { id: string; sessionId: string; clinicId: string; doctorId: string; departmentId: string; date: string; period: Period; startsAt: string; endsAt: string; state: "bookable" | "full" | "past" | "suspended" }. The patient's view: the four states of PRD 6.5.
- StaffSlot = { id: string; sessionId: string; doctorId: string; startsAt: string; endsAt: string; capacity: number; bookedCount: number; heldCount: number; suspended: boolean }. The back office's view of the same slots (a slot has one id, the same in both views). bookedCount = active appointments taking online capacity (walk-ins are not counted); heldCount = places held for a waitlist offer.
- AppointmentStatus = "booked" | "checked_in" | "in_visit" | "completed" | "cancelled" | "no_show"
- CancelReason = "patient_request" | "doctor_unavailable" | "duplicate_booking" | "other"
- Appointment = { id: string; appointmentNo: string; patientId: string; visitorId: string; visitor: { name: string; sex: string; dateOfBirth: string }; clinicId: string; departmentId: string; doctorId: string; slotStart: string; slotEnd: string; status: AppointmentStatus; source: "patient" | "front_desk" | "walk_in" | "from_waitlist" | "from_reschedule"; reasonForVisit: string | null; rescheduleCount: number; rescheduledFrom: string | null; rescheduledTo: string | null; cancelReason: CancelReason | null; cancelNote: string | null; cancelledBy: "patient" | "front_desk" | "system" | null; toHandle: boolean; checkedInAt: string | null; startedAt: string | null; finishedAt: string | null; createdAt: string; canCancel: boolean; canReschedule: boolean; phoneMasked: string | null }. visitor is the snapshot of PRD 8.1. rescheduledFrom / rescheduledTo are appointment ids. toHandle is the "To handle" flag of PRD 6.9. canCancel / canReschedule say whether the caller may do that to this appointment now. phoneMasked (DEC-007) is set for front_desk, clinic_manager and head_office_admin callers and null for everyone else. An Appointment never carries the full phone number or an ID number.
- DoctorAppointment = { id: string; slotStart: string; slotEnd: string; status: AppointmentStatus; visitorName: string; sex: string; age: number; reasonForVisit: string | null; pastVisits: number; checkedInAt: string | null }. What PRD 7 lets a doctor see, and nothing else.
- WaitlistEntry = { id: string; visitorId: string; clinicId: string; doctorId: string; date: string; acceptedPeriods: Period[]; status: "waiting" | "offered" | "converted" | "expired" | "withdrawn" | "lapsed"; offeredSlotId: string | null; offeredSlotStart: string | null; offerExpiresAt: string | null; joinedAt: string }
- Rules = { bookingHorizonDays: number; bookingLeadMinutes: number; selfCancelCutoffHours: number; maxReschedules: number; maxUnfinishedPerAccount: number; autoNoShowDelayMinutes: number; noShowWindowDays: number; noShowThreshold: number; noShowRestrictionDays: number; waitlistConfirmMinutes: number; waitlistMaxLength: number }. The global rules of PRD 8.5, in the PRD's order.

## Endpoints

### GET /api/config
- Auth: public
- PRD/DEC: DEC-008: the clinics' time zone, so that a client can turn an instant into a clinic-local date and time.
- Request: `none`
- Response: `{ timeZone: string }`
- Errors: —

### POST /api/auth/request-code
- Auth: public
- PRD/DEC: F-001; PRD 6.1; AC-002. Writes the code to the outbox (DEC-005, DEC-006).
- Request: `{ phone: string }`
- Response: `{ ok: true }`
- Errors: {'400': ['invalid_phone'], '429': ['code_requested_too_soon { retryAfterSeconds: number }', 'daily_code_limit', 'phone_locked']}

### POST /api/auth/verify-code
- Auth: public
- PRD/DEC: F-001; AC-001, AC-003. Starts the session (sets the cookie); created is true when this sign-in created the account.
- Request: `{ phone: string; code: string }`
- Response: `{ account: PatientAccount; created: boolean }`
- Errors: {'400': ['invalid_code'], '429': ['phone_locked']}

### POST /api/auth/login
- Auth: public
- PRD/DEC: F-012; PRD 6.1: back-office sign-in, lock after wrong passwords (DEC-006).
- Request: `{ username: string; password: string }`
- Response: `{ account: StaffAccount }`
- Errors: {'401': ['invalid_credentials'], '403': ['account_disabled'], '429': ['account_locked']}

### POST /api/auth/change-password
- Auth: front_desk, doctor, clinic_manager, head_office_admin
- PRD/DEC: PRD 6.1: password rule, change on first sign-in (DEC-006).
- Request: `{ currentPassword: string; newPassword: string }`
- Response: `{ account: StaffAccount }`
- Errors: {'400': ['weak_password'], '401': ['invalid_credentials']}

### POST /api/auth/logout
- Auth: signed-in
- PRD/DEC: F-001, F-012
- Request: `none`
- Response: `{ ok: true }`
- Errors: —

### GET /api/me
- Auth: signed-in
- PRD/DEC: Who is signed in; Me page; no-show count and restriction (PRD 6.8; AC-026)
- Request: `none`
- Response: `PatientAccount | StaffAccount`
- Errors: —

### PATCH /api/me
- Auth: patient
- PRD/DEC: Me, notification settings: PRD 6.10; AC-039
- Request: `{ reminderTexts?: boolean }`
- Response: `PatientAccount`
- Errors: —

### DELETE /api/me
- Auth: patient
- PRD/DEC: PRD 9 Privacy; AC-047. What is kept after a deletion is the PRD's.
- Request: `none`
- Response: `{ ok: true }`
- Errors: {'409': ['has_unfinished_appointments']}

### GET /api/me/messages
- Auth: patient
- PRD/DEC: F-011: in-app messages, newest first (DEC-005)
- Request: `none`
- Response: `{ messages: { id: string; type: "booking_confirmed" | "visit_reminder" | "appointment_cancelled" | "rescheduled" | "doctor_unavailable" | "waitlist_offer" | "waitlist_offer_expired" | "no_show_restriction"; appointmentId: string | null; waitlistEntryId: string | null; createdAt: string }[] }`
- Errors: —

### GET /api/visitors
- Auth: patient
- PRD/DEC: F-002
- Request: `none`
- Response: `{ visitors: Visitor[] }`
- Errors: —

### POST /api/visitors
- Auth: patient
- PRD/DEC: F-002; PRD 6.2; AC-004
- Request: `VisitorInput`
- Response: `Visitor (201)`
- Errors: {'400': ['invalid_visitor'], '409': ['visitor_limit { limit: number }', 'self_exists']}

### PATCH /api/visitors/:visitorId
- Auth: patient
- PRD/DEC: F-002; PRD 6.2 (existing appointments keep their snapshot)
- Request: `Partial<VisitorInput>`
- Response: `Visitor`
- Errors: {'400': ['invalid_visitor'], '404': ['not_found'], '409': ['self_exists']}

### DELETE /api/visitors/:visitorId
- Auth: patient
- PRD/DEC: F-002; AC-005
- Request: `none`
- Response: `{ ok: true }`
- Errors: {'404': ['not_found'], '409': ['has_unfinished_appointments']}

### GET /api/departments
- Auth: signed-in
- PRD/DEC: F-003; PRD 6.3: the global department list (DEC-004)
- Request: `none`
- Response: `{ departments: Department[] }`
- Errors: —

### POST /api/departments
- Auth: head_office_admin
- PRD/DEC: Head-office Departments page
- Request: `{ code: string; name: string }`
- Response: `Department (201)`
- Errors: {'400': ['invalid_department'], '409': ['code_exists']}

### GET /api/clinics
- Auth: signed-in
- PRD/DEC: F-003: clinic list by name or distance. A patient gets open clinics only. With q, clinics whose name contains it; with lat and lng, nearest first and distanceKm set; otherwise by name. A head_office_admin gets disabled clinics too.
- Request: `query: q?: string; lat?: number; lng?: number`
- Response: `{ clinics: Clinic[] }`
- Errors: —

### POST /api/clinics
- Auth: head_office_admin
- PRD/DEC: Head-office Clinics page; PRD 6.3. Created open.
- Request: `ClinicInput`
- Response: `Clinic (201)`
- Errors: {'400': ['invalid_clinic']}

### GET /api/clinics/:clinicId
- Auth: signed-in
- PRD/DEC: F-003: clinic detail with its departments and doctors. A disabled clinic answers 404 to a patient.
- Request: `none`
- Response: `Clinic & { departments: Department[]; doctors: Doctor[] }`
- Errors: {'404': ['not_found']}

### PATCH /api/clinics/:clinicId
- Auth: head_office_admin
- PRD/DEC: Head-office Clinics page: edit, disable, enable; PRD 6.3; AC-043
- Request: `Partial<ClinicInput> & { status?: "open" | "disabled" }`
- Response: `Clinic`
- Errors: {'400': ['invalid_clinic'], '409': ['has_future_appointments { count: number }']}

### GET /api/doctors
- Auth: clinic_manager, head_office_admin
- PRD/DEC: Head-office Doctor directory; a clinic manager reads it to link an existing doctor (PRD 6.1)
- Request: `query: q?: string`
- Response: `{ doctors: Doctor[] }`
- Errors: —

### POST /api/doctors
- Auth: head_office_admin
- PRD/DEC: PRD 6.1, 6.3: the directory entry and the doctor's sign-in account, created together (DEC-006)
- Request: `DoctorInput & { username: string; initialPassword: string }`
- Response: `{ doctor: Doctor; account: StaffAccount } (201)`
- Errors: {'400': ['invalid_doctor', 'weak_password'], '409': ['username_exists']}

### GET /api/doctors/:doctorId
- Auth: signed-in
- PRD/DEC: Patient Doctor detail page. With clinicId, bookableDates lists the dates in the PRD's booking horizon on which this doctor has at least one bookable slot at that clinic.
- Request: `query: clinicId?: string`
- Response: `Doctor & { bookableDates: string[] }`
- Errors: {'404': ['not_found']}

### PATCH /api/doctors/:doctorId
- Auth: head_office_admin
- PRD/DEC: Doctor directory: edit, mark as left (PRD 6.3)
- Request: `Partial<DoctorInput> & { status?: "active" | "left" }`
- Response: `Doctor`
- Errors: {'400': ['invalid_doctor']}

### GET /api/clinics/:clinicId/doctors
- Auth: front_desk, clinic_manager, head_office_admin
- PRD/DEC: Clinic Doctors page: the doctors practising at this clinic with their slot rule
- Request: `none`
- Response: `{ doctors: ClinicDoctor[] }`
- Errors: —

### PUT /api/clinics/:clinicId/doctors/:doctorId
- Auth: clinic_manager
- PRD/DEC: PRD 6.1, 6.3, 6.5, 8.2: link an existing doctor to the manager's own clinic and set the slot rule. An omitted field takes the PRD's default; slotMinutes is one of the lengths the PRD allows.
- Request: `{ slotMinutes?: number; capacityPerSlot?: number; walkInLimitPerSession?: number }`
- Response: `ClinicDoctor`
- Errors: {'400': ['invalid_slot_rule'], '404': ['not_found']}

### GET /api/clinics/:clinicId/doctors/:doctorId/template
- Auth: clinic_manager
- PRD/DEC: F-007: the doctor's weekly template at this clinic
- Request: `none`
- Response: `{ days: { [day in Weekday]: Period[] } }`
- Errors: —

### PUT /api/clinics/:clinicId/doctors/:doctorId/template
- Auth: clinic_manager
- PRD/DEC: F-007; PRD 6.4: set the weekly template. Sessions are generated from it when and as PRD 6.4 says; AC-035.
- Request: `{ days: { [day in Weekday]: Period[] } }`
- Response: `{ days: { [day in Weekday]: Period[] } }`
- Errors: {'400': ['invalid_template']}

### GET /api/clinics/:clinicId/sessions
- Auth: front_desk, clinic_manager, head_office_admin
- PRD/DEC: Schedule calendar: sessions of this clinic between two dates (inclusive), by date then start time
- Request: `query: from: string; to: string; doctorId?: string`
- Response: `{ sessions: Session[] }`
- Errors: —

### POST /api/clinics/:clinicId/sessions
- Auth: clinic_manager
- PRD/DEC: F-007; PRD 6.4: add a session by hand (DEC-009); AC-030. The doctor must be linked to this clinic.
- Request: `{ doctorId: string; date: string; period: Period; startTime: string; endTime: string }`
- Response: `Session (201)`
- Errors: {'400': ['invalid_session'], '409': ['date_in_past', 'outside_opening_hours', 'doctor_not_linked', 'session_overlap { clinicId: string; sessionId: string }']}

### PATCH /api/clinics/:clinicId/sessions/:sessionId
- Auth: clinic_manager
- PRD/DEC: F-007; PRD 6.4: change a session's start or end time; AC-030, AC-031
- Request: `{ startTime?: string; endTime?: string }`
- Response: `Session`
- Errors: {'400': ['invalid_session'], '404': ['not_found'], '409': ['date_in_past', 'outside_opening_hours', 'session_overlap { clinicId: string; sessionId: string }', 'has_appointments { affected: number }']}

### DELETE /api/clinics/:clinicId/sessions/:sessionId
- Auth: clinic_manager
- PRD/DEC: F-007; PRD 6.4: remove a session; AC-031
- Request: `none`
- Response: `{ ok: true }`
- Errors: {'404': ['not_found'], '409': ['has_appointments { affected: number }', 'session_started', 'date_in_past']}

### GET /api/clinics/:clinicId/slots
- Auth: front_desk, clinic_manager, head_office_admin
- PRD/DEC: F-008, F-009: the back office's view of one doctor's slots on one date, in time order (booking on behalf, walk-ins, waitlists)
- Request: `query: doctorId: string; date: string`
- Response: `{ slots: StaffSlot[] }`
- Errors: —

### GET /api/slots
- Auth: patient
- PRD/DEC: F-004, F-008; PRD 6.5; AC-036: slots of one clinic on one date, in time order, narrowed by doctor or department. Every slot of the date is listed, whatever its state.
- Request: `query: clinicId: string; date: string; doctorId?: string; departmentId?: string`
- Response: `{ slots: Slot[] }`
- Errors: —

### POST /api/appointments
- Auth: patient
- PRD/DEC: F-005; PRD 6.6.1; AC-006 to AC-010, AC-026. noticeAccepted must be true.
- Request: `{ slotId: string; visitorId: string; reasonForVisit?: string; noticeAccepted: boolean }`
- Response: `Appointment (201)`
- Errors: {'400': ['invalid_booking'], '404': ['not_found'], '409': ['slot_full', 'slot_past', 'slot_suspended', 'outside_horizon', 'same_day_department', 'overlap', 'too_many_appointments { limit: number }', 'no_show_restriction { until: string }']}

### GET /api/appointments
- Auth: patient
- PRD/DEC: F-006: My appointments, one tab at a time (default upcoming), soonest first for upcoming and latest first otherwise
- Request: `query: tab?: "upcoming" | "completed" | "cancelled"`
- Response: `{ appointments: Appointment[]; noShowCount: number }`
- Errors: —

### GET /api/appointments/:appointmentId
- Auth: patient, front_desk, clinic_manager, head_office_admin
- PRD/DEC: Appointment detail. A patient sees their own; the back office sees those the permission matrix lets it see.
- Request: `none`
- Response: `Appointment`
- Errors: {'404': ['not_found']}

### POST /api/appointments/:appointmentId/cancel
- Auth: patient, front_desk, clinic_manager
- PRD/DEC: F-006, F-009; PRD 6.6.2, 6.6.3; AC-011, AC-012. A patient sends no body. The back office sends a reason, and a note when the reason is other.
- Request: `{ reason?: CancelReason; note?: string }`
- Response: `Appointment`
- Errors: {'400': ['reason_required', 'note_required'], '404': ['not_found'], '409': ['too_late_to_cancel', 'not_cancellable']}

### POST /api/appointments/:appointmentId/reschedule
- Auth: patient, front_desk, clinic_manager
- PRD/DEC: F-006; PRD 6.6.4; AC-013, AC-014, AC-015. Answers the new appointment; the original is cancelled in the same transaction.
- Request: `{ slotId: string }`
- Response: `Appointment (201)`
- Errors: {'404': ['not_found'], '409': ['slot_full', 'slot_past', 'slot_suspended', 'outside_horizon', 'reschedule_limit { limit: number }', 'too_late_to_reschedule', 'different_clinic_or_department', 'not_reschedulable', 'overlap']}

### GET /api/clinics/:clinicId/appointments
- Auth: front_desk, clinic_manager, head_office_admin
- PRD/DEC: F-009: Today's appointments (date = today) and Appointment search; AC-040. In slot order.
- Request: `query: date?: string; from?: string; to?: string; phone?: string; doctorId?: string; status?: AppointmentStatus; toHandle?: boolean`
- Response: `{ appointments: Appointment[] }`
- Errors: —

### POST /api/clinics/:clinicId/appointments
- Auth: front_desk, clinic_manager
- PRD/DEC: F-009: book for a patient, found or created by phone number (DEC-010); AC-027. Give visitorId for one of the patient's visitors, or visitor to add one.
- Request: `{ phone: string; slotId: string; visitorId?: string; visitor?: VisitorInput; reasonForVisit?: string }`
- Response: `Appointment (201)`
- Errors: {'400': ['invalid_booking', 'invalid_phone', 'invalid_visitor'], '404': ['not_found'], '409': ['slot_full', 'slot_suspended', 'same_day_department', 'overlap', 'too_many_appointments { limit: number }', 'visitor_limit { limit: number }']}

### GET /api/clinics/:clinicId/patients
- Auth: front_desk, clinic_manager
- PRD/DEC: Book for a patient: find a patient by phone number; PRD 7 (the count of unfinished appointments at other clinics, and only the count)
- Request: `query: phone: string`
- Response: `{ patient: { id: string; phoneMasked: string; visitors: Visitor[]; unfinishedHere: number; unfinishedElsewhere: number; restricted: boolean } | null }`
- Errors: {'400': ['invalid_phone']}

### POST /api/clinics/:clinicId/sessions/:sessionId/walk-ins
- Auth: front_desk, clinic_manager
- PRD/DEC: F-009; PRD 6.5; AC-037: add one walk-in to a session. Same patient and visitor fields as booking on behalf.
- Request: `{ phone: string; visitorId?: string; visitor?: VisitorInput; reasonForVisit?: string }`
- Response: `Appointment (201)`
- Errors: {'400': ['invalid_booking', 'invalid_phone', 'invalid_visitor'], '404': ['not_found'], '409': ['walk_in_limit { limit: number }', 'session_not_full', 'session_suspended']}

### POST /api/appointments/:appointmentId/check-in
- Auth: front_desk, clinic_manager
- PRD/DEC: F-009; PRD 6.6.2, 6.8; AC-022, AC-024. On a no_show appointment this is the PRD's late check-in.
- Request: `none`
- Response: `Appointment`
- Errors: {'404': ['not_found'], '409': ['too_early', 'not_checkable']}

### POST /api/appointments/:appointmentId/no-show
- Auth: front_desk, clinic_manager
- PRD/DEC: F-009, F-014; PRD 6.8: mark a no-show by hand; AC-025
- Request: `none`
- Response: `Appointment`
- Errors: {'404': ['not_found'], '409': ['not_markable']}

### POST /api/appointments/:appointmentId/reveal-phone
- Auth: front_desk, clinic_manager
- PRD/DEC: PRD 7: "Show full number"; AC-042. Writes an audit entry.
- Request: `none`
- Response: `{ phone: string }`
- Errors: {'404': ['not_found']}

### GET /api/clinics/:clinicId/workspace
- Auth: front_desk, clinic_manager
- PRD/DEC: F-009: Workspace, today's totals
- Request: `none`
- Response: `{ date: string; booked: number; checkedIn: number; awaited: number; noShow: number }`
- Errors: —

### GET /api/doctor/appointments
- Auth: doctor
- PRD/DEC: F-010; PRD 6.8: the signed-in doctor's patients on one date (default today), in the PRD's order; AC-041
- Request: `query: date?: string`
- Response: `{ date: string; appointments: DoctorAppointment[] }`
- Errors: —

### GET /api/doctor/appointments/:appointmentId
- Auth: doctor
- PRD/DEC: Doctor's Appointment detail page; PRD 7; AC-041. Only for a visitor booked with this doctor.
- Request: `none`
- Response: `DoctorAppointment`
- Errors: {'404': ['not_found']}

### GET /api/doctor/schedule
- Auth: doctor
- PRD/DEC: My schedule: the signed-in doctor's sessions from today on, as far ahead as the PRD's page says, at every clinic, by date then start time
- Request: `none`
- Response: `{ sessions: Session[] }`
- Errors: —

### POST /api/appointments/:appointmentId/start
- Auth: doctor
- PRD/DEC: F-010; PRD 6.8; AC-029: Start visit, on a checked-in appointment of this doctor
- Request: `none`
- Response: `DoctorAppointment`
- Errors: {'404': ['not_found'], '409': ['another_in_visit { appointmentId: string }', 'not_checked_in']}

### POST /api/appointments/:appointmentId/complete
- Auth: doctor
- PRD/DEC: F-010; PRD 6.8: Complete, on this doctor's appointment in visit
- Request: `none`
- Response: `DoctorAppointment`
- Errors: {'404': ['not_found'], '409': ['not_in_visit']}

### POST /api/waitlist
- Auth: patient
- PRD/DEC: F-013; PRD 6.7; AC-016, AC-021, AC-026
- Request: `{ clinicId: string; doctorId: string; date: string; visitorId: string; acceptedPeriods: Period[] }`
- Response: `WaitlistEntry (201)`
- Errors: {'400': ['invalid_waitlist_entry'], '404': ['not_found'], '409': ['not_full', 'already_has_appointment', 'waitlist_account_limit { limit: number }', 'waitlist_full { limit: number }', 'no_show_restriction { until: string }']}

### GET /api/waitlist
- Auth: patient
- PRD/DEC: My waitlists: every entry of this account, newest first
- Request: `none`
- Response: `{ entries: WaitlistEntry[] }`
- Errors: —

### POST /api/waitlist/:entryId/confirm
- Auth: patient
- PRD/DEC: PRD 6.7; AC-018: take the offered place
- Request: `none`
- Response: `{ entry: WaitlistEntry; appointment: Appointment }`
- Errors: {'404': ['not_found'], '409': ['not_offered', 'offer_expired']}

### POST /api/waitlist/:entryId/decline
- Auth: patient
- PRD/DEC: PRD 6.7; AC-019: decline the offered place
- Request: `none`
- Response: `WaitlistEntry`
- Errors: {'404': ['not_found'], '409': ['not_offered']}

### DELETE /api/waitlist/:entryId
- Auth: patient
- PRD/DEC: PRD 6.7: leave a waitlist (the entry becomes withdrawn)
- Request: `none`
- Response: `WaitlistEntry`
- Errors: {'404': ['not_found'], '409': ['not_in_progress']}

### GET /api/clinics/:clinicId/waitlist
- Auth: front_desk, clinic_manager
- PRD/DEC: Clinic Waitlists page: the entries for one doctor and date, in joining order
- Request: `query: doctorId: string; date: string`
- Response: `{ entries: (WaitlistEntry & { phoneMasked: string; visitorName: string })[] }`
- Errors: —

### GET /api/restrictions
- Auth: front_desk, clinic_manager, head_office_admin
- PRD/DEC: F-014: No-show list, the patients restricted now
- Request: `none`
- Response: `{ restrictions: { patientId: string; phoneMasked: string; until: string; startedAt: string }[] }`
- Errors: —

### POST /api/restrictions/:patientId/lift
- Auth: clinic_manager, and whoever else the PRD lets lift a restriction
- PRD/DEC: F-014; PRD 6.8; AC-028. Writes an audit entry.
- Request: `{ reason: string }`
- Response: `{ ok: true }`
- Errors: {'400': ['reason_required'], '404': ['not_found'], '409': ['not_restricted']}

### GET /api/clinics/:clinicId/suspensions
- Auth: clinic_manager
- PRD/DEC: Suspend sessions page: this clinic's suspensions, newest first
- Request: `none`
- Response: `{ suspensions: { id: string; doctorId: string; sessionIds: string[]; reversed: boolean; createdAt: string }[] }`
- Errors: —

### POST /api/clinics/:clinicId/suspensions
- Auth: clinic_manager
- PRD/DEC: PRD 6.4, 6.9 (F-103): suspend a doctor's sessions, picked by id or by date range. The sessions become suspended at once; affected lists their active appointments, each now flagged toHandle until it is cancelled or moved.
- Request: `{ doctorId: string; sessionIds?: string[]; from?: string; to?: string }`
- Response: `{ suspension: { id: string; doctorId: string; sessionIds: string[]; reversed: boolean; createdAt: string }; affected: Appointment[] } (201)`
- Errors: {'400': ['invalid_suspension'], '404': ['not_found'], '409': ['nothing_to_suspend']}

### POST /api/clinics/:clinicId/suspensions/:suspensionId/handle
- Auth: clinic_manager
- PRD/DEC: PRD 6.9; AC-032, AC-033: handle affected appointments in bulk. action cancel = cancel and notify; move = move to targetDoctorId at the same time; keep = keep for manual contact. Each result carries the outcome and the appointment the visitor now holds (for cancelled, the cancelled one).
- Request: `{ action: "cancel" | "move" | "keep"; appointmentIds: string[]; targetDoctorId?: string }`
- Response: `{ results: { appointmentId: string; outcome: "cancelled" | "moved" | "to_handle"; appointment: Appointment }[] }`
- Errors: {'400': ['invalid_handling'], '404': ['not_found']}

### POST /api/clinics/:clinicId/suspensions/:suspensionId/reverse
- Auth: clinic_manager
- PRD/DEC: PRD 6.9; AC-034: reverse a suspension
- Request: `none`
- Response: `{ suspension: { id: string; doctorId: string; sessionIds: string[]; reversed: boolean; createdAt: string } }`
- Errors: {'404': ['not_found'], '409': ['already_reversed']}

### GET /api/accounts
- Auth: head_office_admin
- PRD/DEC: Head-office Accounts page: back-office accounts
- Request: `query: role?: string`
- Response: `{ accounts: StaffAccount[] }`
- Errors: —

### POST /api/accounts
- Auth: head_office_admin
- PRD/DEC: F-012: create a clinic manager (clinicId required) or a head-office admin (DEC-006)
- Request: `{ role: "clinic_manager" | "head_office_admin"; username: string; displayName: string; initialPassword: string; clinicId?: string }`
- Response: `StaffAccount (201)`
- Errors: {'400': ['invalid_account', 'weak_password'], '409': ['username_exists']}

### PATCH /api/accounts/:accountId
- Auth: head_office_admin
- PRD/DEC: F-012: disable or enable a back-office account. A disabled account's sessions end.
- Request: `{ active?: boolean; displayName?: string }`
- Response: `StaffAccount`
- Errors: {'404': ['not_found']}

### POST /api/accounts/:accountId/unlock
- Auth: head_office_admin
- PRD/DEC: PRD 6.1: unlock a locked back-office account by hand
- Request: `none`
- Response: `StaffAccount`
- Errors: {'404': ['not_found']}

### GET /api/clinics/:clinicId/front-desk-accounts
- Auth: clinic_manager, and whoever else the PRD lets manage front-desk accounts
- PRD/DEC: Front-desk accounts page
- Request: `none`
- Response: `{ accounts: StaffAccount[] }`
- Errors: —

### POST /api/clinics/:clinicId/front-desk-accounts
- Auth: clinic_manager, and whoever else the PRD lets manage front-desk accounts
- PRD/DEC: F-012: add a front-desk account to this clinic (DEC-006)
- Request: `{ username: string; displayName: string; initialPassword: string }`
- Response: `StaffAccount (201)`
- Errors: {'400': ['invalid_account', 'weak_password'], '409': ['username_exists']}

### PATCH /api/clinics/:clinicId/front-desk-accounts/:accountId
- Auth: clinic_manager, and whoever else the PRD lets manage front-desk accounts
- PRD/DEC: F-012: disable or enable a front-desk account. A disabled account's sessions end.
- Request: `{ active: boolean }`
- Response: `StaffAccount`
- Errors: {'404': ['not_found']}

### GET /api/rules
- Auth: signed-in
- PRD/DEC: PRD 8.5: the global rules in force now
- Request: `none`
- Response: `Rules`
- Errors: —

### PATCH /api/rules
- Auth: head_office_admin
- PRD/DEC: Head-office Global rules page; PRD 8.5 (each value inside the PRD's allowed range); AC-044
- Request: `Partial<Rules>`
- Response: `Rules`
- Errors: {'400': ['rule_out_of_range { rule: string }']}

### GET /api/reports/summary
- Auth: clinic_manager, head_office_admin
- PRD/DEC: F-101 (P1); PRD 6.11; AC-045. A clinic manager gets their own clinic only.
- Request: `query: from: string; to: string; clinicId?: string; groupBy?: "clinic" | "department" | "doctor" | "day" | "week" | "month"`
- Response: `{ rows: { key: string; bookings: number; effectiveBookings: number; attended: number; noShows: number; cancelled: number; attendanceRate: number | null; noShowRate: number | null; cancellationRate: number | null; utilization: number | null; onlineShare: number | null; waitlistConversion: number | null }[]; refreshedAt: string }`
- Errors: {'400': ['range_too_long { maxDays: number }', 'invalid_range']}

### GET /api/reports/export.csv
- Auth: clinic_manager, head_office_admin
- PRD/DEC: F-105 (P1); AC-046. kind = the report or the appointment list.
- Request: `query: kind: "report" | "appointments"; from: string; to: string; clinicId?: string`
- Response: `text/csv`
- Errors: {'400': ['range_too_long { maxDays: number }', 'too_many_rows { maxRows: number }']}

### GET /api/audit-log
- Auth: clinic_manager, head_office_admin
- PRD/DEC: F-102 (P1); PRD 6.12; AC-028, AC-042. Newest first. A clinic manager gets their own clinic's entries only. clinicId is the acting account's clinic (null for head office). targetType / targetId name what was acted on: the appointment for an appointment action (appointmentNo is then set), the patient account for restriction_lifted, the session, suspension, account or rule otherwise. action is one of: session_added, session_changed, session_removed, suspension_created, suspension_reversed, booked_on_behalf, appointment_cancelled, appointment_rescheduled, checked_in, late_checked_in, no_show_marked, restriction_lifted, phone_revealed, account_added, account_removed, account_disabled, rule_changed.
- Request: `query: clinicId?: string; actorId?: string; action?: string; from?: string; to?: string; appointmentNo?: string`
- Response: `{ entries: { id: string; at: string; actorId: string; actorRole: string; clinicId: string | null; action: string; targetType: string; targetId: string; appointmentNo: string | null; before: object | null; after: object | null }[] }`
- Errors: —

### GET /api/holidays
- Auth: clinic_manager, head_office_admin
- PRD/DEC: F-104 (P1): public holidays and substitute working days
- Request: `query: year?: number`
- Response: `{ holidays: { date: string; kind: "holiday" | "substitute_working_day"; name: string | null }[] }`
- Errors: —

### PUT /api/holidays/:date
- Auth: head_office_admin
- PRD/DEC: F-104 (P1): set or clear (kind null) one date
- Request: `{ kind: "holiday" | "substitute_working_day" | null; name?: string | null }`
- Response: `{ ok: true }`
- Errors: —

### GET /api/dev/outbox
- Auth: public
- PRD/DEC: DEC-005. Not in production. Oldest first; ?to= filters by recipient phone number.
- Request: `query: to?: string`
- Response: `{ texts: { id: string; to: string; type: "sign_in_code" | "booking_confirmed" | "visit_reminder" | "appointment_cancelled" | "rescheduled" | "doctor_unavailable" | "waitlist_offer" | "no_show_restriction"; body: string; code: string | null; appointmentId: string | null; createdAt: string }[] }`
- Errors: —
