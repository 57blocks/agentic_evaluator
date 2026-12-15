# UI Contract: Oakmere Clinics booking

Routes and `data-testid` anchors every build must provide. They are fixed:
add anchors freely, never rename or drop one. Wording, layout and styling are
free. Where an element repeats (a card, a row, a cell), the data attribute
named with it identifies the instance. Ids in routes and attributes are the
API's ids.

One web app serves the three surfaces: the patient pages at the root, the
doctor pages under `/doctor`, the clinic back office under `/clinic`, the
head-office back office under `/admin`.

Rules for every page:

- A signed-out visitor who opens a patient page is sent to `/sign-in`; one who
  opens a page under `/doctor`, `/clinic` or `/admin` is sent to
  `/staff/sign-in`.
- A back-office account that must still change its password is sent to
  `/staff/change-password` from every other page.
- A signed-in account whose role may not use a page sees none of that page's
  anchors and gets `forbidden` instead.
- A date is entered in an `<input type="date">` and a clock time in an
  `<input type="time">`; both mean the clinics' time zone (DEC-008).
- An action that asks "are you sure?" does so with the browser's own
  `confirm()` dialog and nothing else; accepting it carries the action out.
- An error anchor (`…-error`) is rendered only after a refusal, and goes away
  when the next attempt succeeds.

## Signing in

### `/sign-in` Patient sign in

- `signin-phone-input`
- `signin-send-code-button`: asks for a code
- `signin-code-sent`: shown once a code has been sent
- `signin-code-input`
- `signin-submit-button`: signs in with the code, then goes to `/`
- `signin-error`: why the last request was refused (wrong code, too soon, locked)

### `/staff/sign-in` Back-office sign in

- `staff-username-input`
- `staff-password-input`
- `staff-signin-button`
- `staff-signin-error`: why sign-in was refused

After sign-in: a front-desk account or clinic manager lands on `/clinic`, a
doctor on `/doctor/today`, a head-office admin on `/admin/clinics`.

### `/staff/change-password` Change password

- `current-password-input`
- `new-password-input`
- `change-password-button`: saves, then goes to the role's landing page
- `change-password-error`: why the new password was refused

## Patient pages

Every signed-in patient page has:

- `nav-home-link`: link to `/`
- `nav-appointments-link`: link to `/appointments`
- `nav-me-link`: link to `/me`

### `/` Home

- `home-next-appointment`: the next appointment's card, a link to its detail, with `data-appointment-id`; rendered when there is one
- `home-no-appointment`: shown instead when there is none
- `home-book-link`: link to `/clinics`

### `/clinics` Clinic list

- `clinic-search-input`: narrows the list by name as it is typed
- `clinic-card`: one per clinic, a link to its detail, with `data-clinic-id`
- `clinic-card-name`: inside the card
- `clinic-card-address`: inside the card
- `clinics-empty`: shown when no clinic matches

### `/clinics/:clinicId` Clinic detail

- `clinic-name`
- `clinic-address`
- `department-item`: one per department the clinic offers, with `data-department-id`
- `doctor-card`: one per doctor practising here, a link to the doctor's detail, with `data-doctor-id`

### `/clinics/:clinicId/doctors/:doctorId` Doctor detail

- `doctor-name`
- `doctor-bio`
- `doctor-specialities`
- `bookable-date`: one per bookable date, a link to the slot page for that date, with `data-date`
- `doctor-no-dates`: shown when there is no bookable date

### `/clinics/:clinicId/doctors/:doctorId/slots?date=YYYY-MM-DD` Slot page

Without `date` the page opens on today.

- `date-strip-item`: one per date of the strip, with `data-date`; the open date has `data-selected="true"`
- `slot-cell`: one per slot of the date, in time order, with `data-slot-id` and `data-state` = `bookable` | `full` | `past` | `suspended`. A bookable cell is a link or button to `/book/:slotId`; the others lead nowhere
- `slots-empty`: shown when the doctor has no slot on the date
- `join-waitlist-button`: link to the waitlist form for this doctor and date; rendered when the PRD lets this patient join that waitlist
- `restriction-notice`: rendered while this account's online booking is restricted, with `data-until` (the end, as the API gives it); shows the end date and the reason

### `/book/:slotId` Confirm booking

- `confirm-summary`: clinic, doctor, date and time of the slot
- `confirm-visitor-select`: a `<select>` whose option values are visitor ids
- `confirm-reason-textarea`
- `child-department-notice`: the notice of PRD 6.2 for the chosen visitor; rendered only when it applies
- `confirm-notice-checkbox`: an `<input type="checkbox">`, the notice the patient ticks
- `confirm-submit-button`: books, then goes to `/book/done/:appointmentId`
- `confirm-error`: why the booking was refused
- `confirm-join-waitlist-link`: rendered with `confirm-error` when the refusal was that the slot has just filled

### `/book/done/:appointmentId` Booking made

- `booking-made`: the appointment summary, with `data-appointment-id`
- `booking-made-number`: the appointment number
- `booking-made-view-link`: link to the appointment's detail

### `/appointments` My appointments

`?tab=upcoming` (default) | `completed` | `cancelled`.

- `appointments-tab`: one per tab, with `data-tab`; the open one has `data-selected="true"`
- `appointment-item`: one per appointment of the open tab, a link to its detail, with `data-appointment-id` and `data-status` (the API's status)
- `appointments-empty`: shown when the open tab has none
- `no-show-count`: my no-show count; its text contains the number
- `my-waitlists-link`: link to `/waitlists`

### `/appointments/:appointmentId` Appointment detail

- `appointment-status`: with `data-status` (the API's status)
- `appointment-number`
- `appointment-time`
- `appointment-visitor`: the visitor's name as recorded on the appointment
- `appointment-clinic-address`
- `appointment-cancel-button`: rendered when I may cancel now
- `appointment-reschedule-link`: link to `/appointments/:appointmentId/reschedule`; rendered when I may reschedule now
- `appointment-contact-clinic`: the "please contact the clinic" note; rendered for an upcoming appointment I may no longer cancel myself
- `appointment-error`: why the last action was refused

### `/appointments/:appointmentId/reschedule?doctorId=…&date=YYYY-MM-DD` Reschedule

Shows the slots of the appointment's clinic and department for one doctor
(default: the appointment's doctor) and one date (default: today).

- `reschedule-doctor-select`: a `<select>` whose option values are doctor ids
- `reschedule-date-input`: an `<input type="date">`
- `slot-cell`: as on the slot page, except that clicking a bookable cell selects it (`data-selected="true"`) and stays on the page
- `reschedule-submit-button`: moves the appointment to the selected slot, then goes to the new appointment's detail
- `reschedule-error`: why the reschedule was refused

### `/clinics/:clinicId/doctors/:doctorId/waitlist?date=YYYY-MM-DD` Join a waitlist

- `waitlist-visitor-select`: a `<select>` whose option values are visitor ids
- `waitlist-period-checkbox`: one `<input type="checkbox">` per period, with `data-period` = `morning` | `afternoon` | `evening`
- `waitlist-submit-button`: joins, then goes to `/waitlists`
- `waitlist-error`: why joining was refused

### `/waitlists` My waitlists

- `waitlist-item`: one per entry, with `data-entry-id` and `data-status` (the API's status)
- `waitlist-confirm-button`: inside an offered entry; takes the place
- `waitlist-decline-button`: inside an offered entry
- `waitlist-withdraw-button`: inside a waiting entry
- `waitlist-offer-deadline`: inside an offered entry; when the offer runs out
- `waitlists-empty`: shown when there is no entry
- `waitlists-error`: why the last action was refused

### `/visitors` Visitors

- `visitor-item`: one per visitor, with `data-visitor-id`
- `visitor-item-name`: inside the item
- `visitor-edit-link`: inside the item; link to `/visitors/:visitorId/edit`
- `visitor-delete-button`: inside the item
- `visitor-add-link`: link to `/visitors/new`
- `visitors-error`: why the last action was refused

### `/visitors/new` and `/visitors/:visitorId/edit` Visitor form

- `visitor-name-input`
- `visitor-sex-select`: a `<select>` with the values `female`, `male`, `other`
- `visitor-dob-input`: an `<input type="date">`
- `visitor-relationship-select`: a `<select>` with the values `self`, `child`, `parent`, `spouse`, `other`
- `visitor-id-number-input`: optional
- `visitor-save-button`: saves, then goes to `/visitors`
- `visitor-form-error`: why saving was refused

### `/me` Me

- `me-phone`: my phone number
- `me-visitors-link`: link to `/visitors`
- `me-reminder-toggle`: an `<input type="checkbox">` for visit-reminder texts; saved as soon as it is changed
- `me-signout-button`
- `me-delete-account-button`
- `me-error`: why the last action was refused

## Doctor pages

### `/doctor/today` Today's patients

- `doctor-appointment-row`: one per appointment of today, in the PRD's order, a link to its detail, with `data-appointment-id` and `data-status` (the API's status)
- `start-visit-button`: inside a checked-in row
- `complete-visit-button`: inside the row in visit
- `doctor-today-empty`: shown when there is no appointment today
- `doctor-today-error`: why the last action was refused
- `nav-doctor-schedule-link`: link to `/doctor/schedule`

### `/doctor/schedule` My schedule

- `doctor-session-item`: one per session, with `data-session-id` and `data-date`
- `doctor-schedule-empty`: shown when there is none

### `/doctor/appointments/:appointmentId` Appointment detail

- `doctor-appointment-visitor-name`
- `doctor-appointment-sex`
- `doctor-appointment-age`: its text contains the age in years
- `doctor-appointment-reason`
- `doctor-appointment-past-visits`

## Clinic back office

Every clinic back-office page has `nav-clinic-…-link` links to the pages
below: `nav-clinic-today-link`, `nav-clinic-search-link`,
`nav-clinic-book-link`, `nav-clinic-waitlists-link`,
`nav-clinic-no-shows-link`, and for a clinic manager also
`nav-clinic-schedule-link`, `nav-clinic-doctors-link`,
`nav-clinic-suspensions-link`, `nav-clinic-accounts-link`.

### `/clinic` Workspace

- `workspace-booked-count`
- `workspace-checked-in-count`
- `workspace-awaited-count`
- `workspace-no-show-count`

### `/clinic/today` Today's appointments

- `today-doctor-filter`: a `<select>` whose option values are doctor ids (empty = all)
- `today-status-filter`: a `<select>` whose option values are the API's statuses (empty = all)
- `today-row`: one per appointment of today, with `data-appointment-id` and `data-status` (the API's status)
- `today-visitor-name`: inside the row
- `today-phone`: inside the row; the patient's phone number, masked until revealed
- `show-full-number-button`: inside the row; reveals the full number in `today-phone`
- `check-in-button`: inside a row that can be checked in (a no-show of today included: the late check-in)
- `mark-no-show-button`: inside a row that can be marked as a no-show
- `cancel-button`: inside a row that can be cancelled; opens the cancel form for that row
- `cancel-reason-select`: a `<select>` with the values `patient_request`, `doctor_unavailable`, `duplicate_booking`, `other`
- `cancel-note-input`
- `cancel-confirm-button`: cancels with the chosen reason
- `cancel-error`: why the cancellation was refused
- `today-empty`: shown when there is no appointment today
- `today-error`: why the last action was refused

### `/clinic/appointments` Appointment search

- `search-from-input`, `search-to-input`: `<input type="date">`
- `search-phone-input`
- `search-doctor-select`: a `<select>` whose option values are doctor ids (empty = all)
- `search-status-select`: a `<select>` whose option values are the API's statuses (empty = all)
- `search-submit-button`
- `search-row`: one per result, with `data-appointment-id` and `data-status`
- `search-empty`: shown when a search finds nothing

### `/clinic/book` Book for a patient

One page, top to bottom; each part is rendered once the one before it is
done.

- `behalf-phone-input`
- `behalf-find-button`: finds the patient by phone number (a number not yet known is a new patient)
- `behalf-patient`: rendered after the find, with `data-new` = `true` | `false`
- `behalf-elsewhere-count`: inside `behalf-patient`; unfinished appointments at other clinics, its text contains the number
- `behalf-visitor-select`: a `<select>` whose option values are the patient's visitor ids, plus one option with the value `new`
- `behalf-visitor-name-input`, `behalf-visitor-sex-select`, `behalf-visitor-dob-input`, `behalf-visitor-relationship-select`: the new visitor's fields (as on the patient's visitor form); rendered when `new` is chosen or the patient has no visitor
- `behalf-doctor-select`: a `<select>` whose option values are the ids of the doctors practising here
- `behalf-date-input`: an `<input type="date">`
- `behalf-slot`: one per slot of that doctor and date, in time order, with `data-slot-id`, `data-free` (its free places, a number) and `data-selected`; clicking one with a free place selects it
- `behalf-reason-input`
- `behalf-submit-button`
- `behalf-done`: shown after a successful booking, with `data-appointment-id`
- `behalf-error`: why the booking was refused

### `/clinic/walk-in` Add walk-in

- `walkin-doctor-select`, `walkin-date-input`, `walkin-session-select` (option values are session ids)
- `walkin-phone-input`, `walkin-visitor-name-input`, `walkin-visitor-sex-select`, `walkin-visitor-dob-input`, `walkin-visitor-relationship-select`
- `walkin-submit-button`
- `walkin-done`: shown after a walk-in was added, with `data-appointment-id`
- `walkin-error`: why it was refused

### `/clinic/schedule?week=YYYY-MM-DD` Schedule calendar (clinic manager)

The week that contains the given date (default: today).

- `schedule-session`: one per session of the week, with `data-session-id`, `data-doctor-id`, `data-date`, `data-period` and `data-status` = `normal` | `suspended`
- `session-remove-button`: inside a session
- `session-doctor-select`: a `<select>` whose option values are the ids of the doctors practising here
- `session-date-input`: an `<input type="date">`
- `session-period-select`: a `<select>` with the values `morning`, `afternoon`, `evening`
- `session-start-input`, `session-end-input`: `<input type="time">`
- `session-save-button`: adds the session
- `session-error`: why adding, changing or removing was refused
- `session-affected-count`: rendered with `session-error` when appointments stand in the way; its text contains how many
- `session-conflict`: rendered with `session-error` when the doctor has an overlapping session elsewhere, with `data-clinic-id` and `data-session-id` of the conflicting one

### `/clinic/templates` Schedule templates (clinic manager)

- `template-doctor-select`: a `<select>` whose option values are doctor ids
- `template-cell`: one `<input type="checkbox">` per weekday and period, with `data-weekday` (`mon` … `sun`) and `data-period`
- `template-save-button`
- `template-saved`: shown after a successful save

### `/clinic/doctors` Doctors (clinic manager)

- `clinic-doctor-row`: one per doctor practising here, with `data-doctor-id`
- `link-doctor-select`: a `<select>` whose option values are the ids of doctors in the directory
- `link-slot-minutes-input`: the control that sets the slot length
- `link-capacity-input`: capacity per slot, an `<input type="number">`
- `link-doctor-button`: links the doctor, or saves the rule of one already linked
- `clinic-doctors-error`: why it was refused

### `/clinic/suspensions` Suspend sessions (clinic manager)

- `suspend-doctor-select`: a `<select>` whose option values are doctor ids
- `suspend-from-input`, `suspend-to-input`: `<input type="date">`
- `suspend-submit-button`: suspends that doctor's sessions in the range and lists the affected appointments
- `affected-row`: one per affected appointment still to handle, with `data-appointment-id`
- `handle-action-select`: a `<select>` with the values `cancel`, `move`, `keep`
- `handle-target-doctor-select`: a `<select>` whose option values are doctor ids; used with `move`
- `handle-apply-button`: applies the action to every listed appointment
- `suspension-item`: one per suspension, with `data-suspension-id` and `data-reversed` = `true` | `false`
- `suspension-reverse-button`: inside a suspension not yet reversed
- `suspend-error`: why the last action was refused

### `/clinic/waitlists` Waitlists

- `staff-waitlist-doctor-select`, `staff-waitlist-date-input`
- `staff-waitlist-row`: one per entry, in joining order, with `data-entry-id` and `data-status`

### `/clinic/no-shows` No-show list

- `restricted-row`: one per restricted patient, with `data-patient-id`
- `lift-reason-input`: inside the row
- `lift-button`: inside the row; rendered for whoever the PRD lets lift a restriction
- `no-shows-empty`: shown when nobody is restricted
- `no-shows-error`: why lifting was refused

### `/clinic/accounts` Front-desk accounts (clinic manager)

- `fd-account-row`: one per front-desk account of this clinic, with `data-account-id` and `data-active` = `true` | `false`
- `fd-disable-button`: inside the row of an active account
- `fd-username-input`, `fd-display-name-input`, `fd-password-input` (the initial password)
- `fd-add-button`
- `fd-accounts-error`: why it was refused

### `/clinic/reports` and `/clinic/audit-log` (P1)

- `report-from-input`, `report-to-input`, `report-run-button`, `report-row`, `report-error`
- `audit-row`: one per entry, with `data-action`

## Head-office back office

### `/admin/clinics` Clinics

- `admin-clinic-row`: one per clinic, with `data-clinic-id` and `data-status` = `open` | `disabled`
- `admin-clinic-edit-link`: inside the row; link to `/admin/clinics/:clinicId/edit`
- `admin-clinic-new-link`: link to `/admin/clinics/new`

### `/admin/clinics/new` and `/admin/clinics/:clinicId/edit` Clinic form

- `clinic-form-name-input`, `clinic-form-address-input`, `clinic-form-phone-input`
- `clinic-form-latitude-input`, `clinic-form-longitude-input`
- `clinic-form-open-input`, `clinic-form-close-input`: one pair of `<input type="time">` per weekday, each with `data-weekday` (`mon` … `sun`); both empty = closed that day
- `clinic-form-department-checkbox`: one `<input type="checkbox">` per department, with `data-department-id`
- `clinic-form-save-button`: saves, then goes to `/admin/clinics`
- `clinic-form-error`: why saving, disabling or enabling was refused
- `clinic-disable-button`: on the edit page of an open clinic
- `clinic-enable-button`: on the edit page of a disabled clinic
- `clinic-outstanding-count`: rendered with `clinic-form-error` when future appointments stand in the way of disabling; its text contains how many

### `/admin/departments` Departments

- `department-row`: one per department, with `data-department-id`
- `department-code-input`, `department-name-input`, `department-add-button`
- `departments-error`

### `/admin/doctors` Doctor directory

- `directory-doctor-row`: one per doctor, with `data-doctor-id` and `data-status` = `active` | `left`
- `doctor-form-name-input`, `doctor-form-title-input`, `doctor-form-department-select` (option values are department ids), `doctor-form-bio-textarea`, `doctor-form-specialities-textarea`
- `doctor-form-username-input`, `doctor-form-password-input` (the initial password)
- `doctor-form-save-button`: adds the doctor
- `doctor-form-error`

### `/admin/rules` Global rules

- `rule-input`: one `<input type="number">` per global rule, with `data-rule` = the rule's key in the API's `Rules`
- `rules-save-button`
- `rules-saved`: shown after a successful save
- `rules-error`: why saving was refused

### `/admin/accounts` Accounts

- `account-row`: one per back-office account, with `data-account-id`, `data-role`, `data-active` and `data-locked` (`true` | `false`)
- `account-unlock-button`: inside the row of a locked account
- `account-disable-button`: inside the row of an active account
- `account-role-select` (values `clinic_manager`, `head_office_admin`), `account-clinic-select` (option values are clinic ids), `account-username-input`, `account-display-name-input`, `account-password-input` (the initial password)
- `account-add-button`
- `accounts-error`

### `/admin/holidays`, `/admin/reports`, `/admin/audit-log` (P1)

- `holiday-row` with `data-date`; `holiday-date-input`, `holiday-kind-select`, `holiday-save-button`
- `report-from-input`, `report-to-input`, `report-run-button`, `report-row`, `report-error`
- `audit-row`: one per entry, with `data-action`
