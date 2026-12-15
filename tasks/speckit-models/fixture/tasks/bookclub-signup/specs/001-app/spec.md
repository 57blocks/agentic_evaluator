# Feature Specification: Pagegather — Book Club Event Sign-up

**Feature Branch**: `001-app` (work stays on `main`; no feature branch was created)

**Created**: 2026-12-10

**Status**: Draft

**Input**: User description: "Write the feature specification for the product described in docs/PRD.md. Cover every page, rule and acceptance criterion of the PRD, and keep the PRD's AC ids on the requirements or scenarios they belong to. Already decided and not to be changed: docs/PRD.md, docs/DESIGN.md (DEC-001 onwards), _contracts/api-routes.json and UI_CONTRACT.md."

## Fixed Inputs

The following are decided and are not re-specified or changed here. This spec describes the behaviour they must deliver.

- `docs/PRD.md`: requirements and acceptance criteria (AC-1 … AC-19). Feature ids F-1 … F-10 are used below.
- `docs/DESIGN.md`: DEC-001 … DEC-009 (stack, local running, cookie sessions, seeded first organizer, email outbox, sign-in link, time handling, error statuses, transactional seat counting).
- `_contracts/api-routes.json`: the API (paths, methods, fields, error codes).
- `UI_CONTRACT.md`: page routes and `data-testid` anchors.

Out of scope (PRD "Not in v1"): payments or cost splitting, voting on the next book, chat or comments, recurring meetings, native apps. Guests ("+1") are not supported.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign in with an emailed one-time link (Priority: P1) — F-1

An invited person enters their email on the sign-in page, receives a one-time link, opens it and is signed in. First-time members choose a display name.

**Why this priority**: Nothing else is reachable without it; it also keeps the club closed to invited people only.

**Independent Test**: Seed organizer requests a link, the link is read from the outbox, opened, and the visitor lands on the meetings list signed in.

**Acceptance Scenarios**:

1. **Given** an email that was never invited, **When** it requests a sign-in link, **Then** no link is sent and the same neutral "check your inbox" confirmation is shown as for an invited email. **(AC-1)**
2. **Given** a link issued 20 minutes ago, **When** it is opened, **Then** it is rejected, an error is shown, and the visitor can request a new one. **(AC-2)**
3. **Given** a valid link, **When** it is opened, **Then** the visitor is signed in, the link cannot be used a second time, and the session lasts 60 days.
4. **Given** an email that has already had 5 links in the last hour, **When** it requests a sixth, **Then** the request is refused as too many.
5. **Given** a deactivated member, **When** they request or use a link, **Then** they cannot sign in.
6. **Given** a signed-out visitor, **When** they open any page other than sign-in or link verification, **Then** they are sent to sign-in.
7. **Given** a member signing in for the first time with no display name, **When** they set a name of 2–40 characters on their profile, **Then** it is saved; names outside that length are refused.

---

### User Story 2 - Browse meetings and see my status (Priority: P1) — F-2

Any signed-in person sees upcoming published meetings, soonest first, as cards (date, book, neighbourhood only, seats left or "Full — waitlist open", my status), and can open a meeting's detail page.

**Why this priority**: It is the member's main screen and the entry point to sign-up.

**Independent Test**: Publish two meetings; the list shows both soonest first with correct seat counts; opening one shows its detail.

**Acceptance Scenarios**:

1. **Given** published meetings that have not ended, **When** a member opens the home page, **Then** they appear soonest first with seats left (or "Full — waitlist open") and the member's own status (going / waitlisted / none).
2. **Given** no upcoming meetings, **When** the home page is opened, **Then** an empty-state message is shown instead of the list.
3. **Given** a draft, cancelled or ended meeting, **When** a member views the list, **Then** it is not shown; a draft is visible only to organizers, and a member opening a draft gets "not found".
4. **Given** a member who is not going to a meeting, **When** they open its detail, **Then** they see the neighbourhood but not the full address and no attendee names. **(AC-14)**
5. **Given** a member who is going to a meeting, **When** they open its detail, **Then** they see the full address and the first names (only) of the others going; email addresses are never shown.
6. **Given** an organizer opening any meeting detail, **Then** they see the full address and attendee names, plus links to manage attendees and edit the meeting.
7. **Given** a member who is waitlisted, **When** they open the detail, **Then** they see their position (e.g. "2nd on the waitlist"). **(AC-7)**

---

### User Story 3 - Sign up and cancel my seat (Priority: P1) — F-3

A member takes a seat in one tap and cancels in one tap, always seeing their status.

**Why this priority**: Core value of the product.

**Independent Test**: A member signs up, status becomes Going, a confirmation lands in the outbox, seats left drops by one; cancelling restores the seat.

**Acceptance Scenarios**:

1. **Given** a published meeting with seats left and sign-up open, **When** a member signs up, **Then** status is Going, a confirmation email is queued, and seats left decreases by one. **(AC-4)**
2. **Given** a member going to a meeting, **When** they sign up for another meeting that overlaps in time, **Then** it is rejected with a visible reason. **(AC-5)**
3. **Given** one seat left and two members acting at the same moment, **When** both sign up, **Then** exactly one is Going and the other is offered the waitlist; the going count never exceeds capacity. **(AC-6)**
4. **Given** sign-up has closed, **When** a member tries to sign up, **Then** it is rejected and they are told to contact an organizer. **(AC-15)**
5. **Given** sign-up has not yet opened, **When** a member tries to sign up, **Then** it is rejected.
6. **Given** a member already going, **When** they sign up again, **Then** it is rejected (one seat per member, no guests).
7. **Given** a going member and a meeting not yet started, **When** they cancel before sign-up closes, **Then** the seat is freed and it is not a late cancellation.
8. **Given** a going member, **When** they cancel after sign-up closes but before the meeting starts, **Then** it is recorded as a late cancellation.
9. **Given** a meeting that has started, **When** a member tries to cancel, **Then** it is refused.

---

### User Story 4 - Waitlist with automatic promotion (Priority: P1) — F-4

When a meeting is full, members join a waitlist ordered by time joined. Freed seats go to the first eligible person automatically, with an email and no confirmation step.

**Why this priority**: Removes manual counting and empty seats, a stated goal.

**Independent Test**: Fill a meeting, waitlist two members, cancel a going member 3 days out; the first waitlisted member becomes Going and an email is queued.

**Acceptance Scenarios**:

1. **Given** a full published meeting and open sign-up, **When** a member joins the waitlist, **Then** their status is Waitlisted with their position shown. **(AC-7)**
2. **Given** a waitlist and a going member cancelling 3 days before start, **When** the seat frees, **Then** the first waitlisted member becomes Going and is emailed. **(AC-8)**
3. **Given** a going member cancelling 6 hours before start, **When** the seat frees, **Then** the seat stays empty, the cancellation is recorded as late, and the waitlist is unchanged. **(AC-9)**
4. **Given** the first waitlisted member is going to an overlapping meeting, **When** a seat frees, **Then** they are skipped and stay on the waitlist, and the next eligible member is promoted. **(AC-10)**
5. **Given** a member who is waitlisted, **When** they leave the waitlist, **Then** they are removed from it at any time.
6. **Given** a meeting with seats left, **When** a member tries to join the waitlist, **Then** it is refused (they should sign up instead).
7. **Given** sign-up has closed, **When** a member tries to join the waitlist, **Then** it is refused.
8. **Given** a member who is already going or already waitlisted, **When** they try to join the waitlist, **Then** it is refused.

---

### User Story 5 - Organizers create, edit, publish and cancel meetings (Priority: P1) — F-5

An organizer fills a form (book, author, start, duration, neighbourhood, address, capacity, host, host note, sign-up closing), saves it as a draft or publishes it, edits it later, or cancels it.

**Why this priority**: Without meetings there is nothing to sign up for.

**Independent Test**: Organizer creates and publishes a capacity-10 meeting with a host; the host is going and 9 seats are left.

**Acceptance Scenarios**:

1. **Given** an organizer publishes a meeting with capacity 10 and a host, **Then** the host is going and 9 seats are left. **(AC-3)**
2. **Given** a new meeting, **When** saved, **Then** it is a Draft visible only to organizers; publishing makes it Published and emails all active members who have not opted out ("new meeting published"). **(AC-19 for opt-out)**
3. **Given** a published meeting, **When** an organizer changes the address (or date or time), **Then** everyone going or waitlisted is emailed. **(AC-13)**
4. **Given** a meeting with 6 going, **When** an organizer lowers capacity below 6, **Then** it is rejected. **(AC-12)**
5. **Given** capacity 10, 3 waitlisted, **When** an organizer raises capacity by 2, **Then** the first 2 waitlisted members are promoted. **(AC-11)**
6. **Given** a published meeting, **When** an organizer cancels it, **Then** it becomes Cancelled, everyone going or waitlisted is emailed, and it cannot be reopened or edited.
7. **Given** invalid input (missing required field, title over 120 or author over 80 characters, host note over 500, capacity outside 2–40, start not in the future when created, close after start), **When** saved, **Then** it is rejected with a reason shown on the form.
8. **Given** omitted duration or sign-up closing, **Then** defaults apply: 2 hours, and 24 hours before start. Sign-up opens immediately on publish unless a time is set.
9. **Given** a meeting whose end time has passed, **Then** its status is Past.
10. **Given** a non-organizer opens the new/edit page, **Then** they see only a "this page is for organizers" notice.

---

### User Story 6 - Attendee list and check-in (Priority: P1) — F-6

Organizers (and the meeting's host) see the going list and waitlist in order, tick who came, remove people and add members manually.

**Why this priority**: Gives the host an accurate list on the day and feeds attendance history.

**Independent Test**: In the check-in window, tick one of two going members; after the window closes the other is recorded as Missed.

**Acceptance Scenarios**:

1. **Given** the window from 1 hour before start until 24 hours after end, **When** an organizer or host ticks a going member, **Then** they are recorded as Attended (and can be unticked within the window).
2. **Given** the window is not open, **When** a tick is attempted, **Then** it is refused.
3. **Given** the check-in window closes with one going member unticked, **Then** they are recorded as Missed. **(AC-16)**
4. **Given** an organizer on the Attendees page, **When** they add a member even after sign-up closes, **Then** the member is going, subject only to capacity (and a full meeting refuses). When they remove a member, that member is emailed and the freed seat follows normal promotion rules.
5. **Given** a member with 3 Missed or late cancellations in their last 10 sign-ups, **Then** a flag shows on organizer screens (attendees, members); there is no automatic penalty.
6. **Given** a non-organizer opens an attendees page, **Then** they get the organizers-only notice.

---

### User Story 7 - Manage members and invitations (Priority: P1) — F-8

Organizers invite by email (one or many), see members with role and attendance counts, promote or demote organizers and deactivate members.

**Why this priority**: The club is closed; without invitations nobody can join.

**Independent Test**: Invite two emails; both appear as members and each gets an invitation email.

**Acceptance Scenarios**:

1. **Given** the app starts on an empty database, **Then** a first organizer exists so that invitations are possible (DEC-004).
2. **Given** several addresses separated by commas or line breaks, **When** an organizer invites, **Then** each is invited and emailed; invitations never expire; an address already a member is returned as is, without a second invitation; an invalid address is refused.
3. **Given** a going member, **When** an organizer deactivates them, **Then** the seat is freed, the waitlist promoted as usual, their waitlist entries removed, history kept, and the member cannot sign in. **(AC-17)**
4. **Given** the only organizer, **When** they try to demote themselves, **Then** it is rejected. **(AC-18)**
5. **Given** two organizers, **When** one demotes the other, **Then** it succeeds; any organizer may promote a member.
6. **Given** a deactivated member, **When** an organizer reactivates them, **Then** they can sign in again.
7. **Given** a non-organizer opens the members page, **Then** they see only the organizers-only notice.

---

### User Story 8 - Email notifications and preferences (Priority: P1) — F-7

Members receive emails for the events below and can opt out of "new meeting published" only.

**Independent Test**: Opt a member out, publish a meeting, then check that they got no publish email but still get a change email.

**Acceptance Scenarios**:

1. **Given** the events in FR-040, **Then** each queues an email to the stated recipients.
2. **Given** a member opted out of new-meeting emails, **When** a meeting is published, **Then** they get no publish email but still receive reminders and change/cancellation emails. **(AC-19)**
3. **Given** going members and a meeting starting in 48 hours, **Then** each gets one reminder.

---

### User Story 9 - My meetings and attendance history (Priority: P2) — F-9

Members see upcoming meetings (going / waitlisted) and past ones (attended / missed / cancelled).

**Independent Test**: After a past meeting is checked in, it appears under past with the correct outcome.

**Acceptance Scenarios**:

1. **Given** a member with upcoming seats and waitlist entries, **Then** each shows with its status.
2. **Given** past meetings, **Then** each shows attended, missed or cancelled.
3. **Given** no meetings at all, **Then** an empty-state message is shown.

---

### User Story 10 - Profile (Priority: P2)

A member edits their display name (2–40 characters), sees their email read-only and toggles "new meeting published" emails.

**Acceptance Scenarios**:

1. **Given** a valid change, **When** saved, **Then** a "saved" confirmation appears.
2. **Given** an invalid name, **When** saved, **Then** an error reason is shown and nothing changes.

---

### User Story 11 - Add to calendar (Priority: P2) — F-10

A member downloads a calendar file for a meeting.

**Acceptance Scenarios**:

1. **Given** a meeting the member can see, **When** they request the calendar file, **Then** a standard calendar event with title, start, duration and place is returned; the full address is included only if the member may see it.

---

### Edge Cases

- Last seat contested by two simultaneous requests: exactly one wins (AC-6); no seat is ever double-booked.
- Overlapping meetings: back-to-back meetings (one ends exactly when the next starts) do not overlap [assumption].
- Promotion with every waitlisted member ineligible (overlaps): seat stays empty and the waitlist is unchanged.
- Seat freed after the 24-hour cut-off (cancel, removal, deactivation): stays empty unless an organizer adds someone.
- Capacity raised after the cut-off: promotion fills new seats per the PRD rule "raised at any time" [assumption: capacity-raise promotion is not limited by the 24-hour cut-off].
- A used, expired or malformed sign-in link shows an error with a way back to sign-in.
- Editing a cancelled meeting is refused; publishing a non-draft is refused; cancelling an already cancelled meeting is refused.
- Signing up for a draft, cancelled or past meeting is refused.
- Removing a member who is not on the meeting returns "not found".
- A late cancellation recorded as such is distinct from a normal one and counts toward the flag.
- Times are always shown in the club's local time zone.

## Requirements *(mandatory)*

### Functional Requirements

**Sign-in and sessions (F-1)**
- **FR-001**: Only invited, active members can sign in; requests from other emails send nothing and show the same neutral confirmation. (AC-1)
- **FR-002**: A sign-in link is valid for 15 minutes and usable once; at most 5 links per email per hour. (AC-2)
- **FR-003**: A session lasts 60 days; signed-out visitors are redirected to sign-in from every other page except link verification.
- **FR-004**: A deactivated member cannot sign in; their upcoming sign-ups are cancelled.
- **FR-005**: A member can sign out.

**Meetings (F-2, F-5)**
- **FR-010**: Meeting fields and limits: book title (required, ≤120), author (optional, ≤80), date and start time (required, future when created), duration (required, default 2 hours), neighbourhood (required, shown to everyone), full address (required, shown only to going members and organizers), capacity (required, 2–40), host (required, a member), host note (optional, ≤500), sign-up opens (optional, default immediately on publish), sign-up closes (required, default 24 hours before start).
- **FR-011**: The host counts as one seat and is signed up automatically.
- **FR-012**: Statuses are Draft, Published, Cancelled, Past; Draft is visible only to organizers; Past applies once the end time has passed.
- **FR-013**: Editing a published meeting that changes date, time or address emails everyone going or waitlisted. (AC-13)
- **FR-014**: Capacity can be raised at any time and the waitlist is promoted to fill new seats (AC-11); it cannot be lowered below the going count. (AC-12)
- **FR-015**: Cancelling a meeting emails everyone going or waitlisted; a cancelled meeting cannot be reopened.
- **FR-016**: The list shows published meetings that have not ended, soonest first; organizers can also list all meetings in all statuses.
- **FR-017**: Publishing a meeting with a host and capacity 10 leaves 9 seats. (AC-3)
- **FR-018**: Only the neighbourhood is shown to members who are not going; the full address and attendee first names require being going or being an organizer. (AC-14)

**Sign-up and cancel (F-3)**
- **FR-020**: A member can sign up to a published meeting between sign-up opens and closes if seats remain; one seat per member, no guests. (AC-4)
- **FR-021**: A member cannot be going to two time-overlapping meetings. (AC-5)
- **FR-022**: Simultaneous requests for the last seat yield one Going and offer the other the waitlist; the going count never exceeds capacity. (AC-6)
- **FR-023**: After sign-up closes members cannot sign up and are told to contact an organizer. (AC-15)
- **FR-024**: A member can cancel before the meeting starts; cancelling after sign-up closes is recorded as a late cancellation. (AC-9)

**Waitlist (F-4)**
- **FR-030**: When full, members can join the waitlist until sign-up closes; order is by time joined; the member sees their position. (AC-7)
- **FR-031**: When a seat frees, the first eligible waitlisted member is given the seat automatically and emailed, without confirming. (AC-8)
- **FR-032**: Automatic promotion runs until 24 hours before start; later, a freed seat stays empty unless an organizer fills it. (AC-9)
- **FR-033**: A waitlisted member going to an overlapping meeting is skipped and keeps their place. (AC-10)
- **FR-034**: A member can leave the waitlist at any time.

**Attendees and check-in (F-6)**
- **FR-040a**: Organizers can add any member (subject only to capacity), even after sign-up closes, and remove any going member (who is emailed).
- **FR-041**: From 1 hour before start until 24 hours after end, organizers and the host can tick each going member as Attended. (AC-16)
- **FR-042**: When the window closes, going members not ticked are recorded as Missed. (AC-16)
- **FR-043**: A member with 3 Missed or late cancellations in their last 10 sign-ups is flagged on organizer screens; no automatic penalty.

**Notifications (F-7)** — email only
- **FR-040**: Emails are sent for: invitation (invited person); new meeting published (all active members unless opted out); signed up / waitlisted confirmation (member); promoted from the waitlist (member); reminder 48 hours before start (going members); meeting changed or cancelled (going and waitlisted); removed by an organizer (member). (AC-4, AC-8, AC-13, AC-19)
- **FR-044**: Members can opt out of "new meeting published" emails only; reminders and changes are always sent. (AC-19)

**Members (F-8, F-9)**
- **FR-050**: Organizers invite one or more addresses; invitations do not expire; an existing member is not invited twice.
- **FR-051**: Display name is set by the member (2–40 characters).
- **FR-052**: Deactivating a member cancels their upcoming seats and waitlist entries (promoting others as usual), blocks sign-in and keeps history. (AC-17)
- **FR-053**: There are exactly two roles. Any organizer can promote or demote; the last organizer cannot be demoted. (AC-18)
- **FR-054**: Members see first names of others going to a meeting they are going to; never email addresses.
- **FR-055**: Members can see their upcoming and past meetings with outcome (attended, missed, cancelled). (F-9)
- **FR-056**: Members can download a calendar file for a meeting. (F-10)

**Pages** (routes and anchors per `UI_CONTRACT.md`, which this spec does not change)
- **FR-060**: Sign in; Sign-in link target (error on bad token); Upcoming meetings; Meeting detail; My meetings; New/edit meeting (organizers); Attendees (organizers); Members (organizers); Profile — each with the content listed in the PRD "Pages" table.
- **FR-061**: Organizer-only pages show non-organizers only the "this page is for organizers" notice.
- **FR-062**: Refused actions show a reason to the person (e.g. the meeting-detail error, form errors).

**Non-functional**
- **FR-070**: The app works on a phone with every action reachable one-handed.
- **FR-071**: Pages load in under 2 seconds on a typical mobile connection.
- **FR-072**: Only emails and display names are stored as personal data; no analytics trackers.
- **FR-073**: All times are shown in the club's local time zone.
- **FR-074**: No seat is ever given to two people; going count never exceeds capacity.
- **FR-075**: The app runs locally with one install and one start command and a resettable seeded database with a first organizer; emails are captured in a dev outbox, not sent (per DEC-002, DEC-004, DEC-005).

### Acceptance Criteria Traceability

| AC | Requirement / story |
|---|---|
| AC-1 | FR-001, US1.1 |
| AC-2 | FR-002, US1.2 |
| AC-3 | FR-011, FR-017, US5.1 |
| AC-4 | FR-020, FR-040, US3.1 |
| AC-5 | FR-021, US3.2 |
| AC-6 | FR-022, US3.3 |
| AC-7 | FR-030, US4.1 |
| AC-8 | FR-031, US4.2 |
| AC-9 | FR-024, FR-032, US4.3 |
| AC-10 | FR-033, US4.4 |
| AC-11 | FR-014, US5.5 |
| AC-12 | FR-014, US5.4 |
| AC-13 | FR-013, US5.3 |
| AC-14 | FR-018, US2.4 |
| AC-15 | FR-023, US3.4 |
| AC-16 | FR-041, FR-042, US6.3 |
| AC-17 | FR-052, US7.3 |
| AC-18 | FR-053, US7.4 |
| AC-19 | FR-044, US8.2 |

### Key Entities

- **Member**: invited person with email, display name, role (member/organizer), active flag, new-meeting-email preference.
- **Invitation/Sign-in link**: single-use, time-limited proof of an email, rate-limited.
- **Meeting**: book, schedule, place (neighbourhood and full address), capacity, host, note, sign-up window, status.
- **Seat (Sign-up)**: a member's place on a meeting: going, waitlisted (with join order), cancelled (normal or late), attended or missed.
- **Email**: a message of one of the notification kinds to a recipient, optionally with a link.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organizer can publish a meeting in under two minutes.
- **SC-002**: A member can sign up or cancel in one tap and always sees their status.
- **SC-003**: A freed seat is given to the next eligible waitlisted member with no manual action when freed more than 24 hours before the meeting.
- **SC-004**: Under simultaneous sign-ups for the last seat, 100% of tests show the going count never above capacity.
- **SC-005**: 80% of sign-ups happen in the app after one month.
- **SC-006**: Seats left unfilled while a waitlist existed are under 5% of seats across meetings.
- **SC-007**: Organizer time on sign-up admin per meeting is reduced from "about half an hour" (target to be confirmed).
- **SC-008**: Pages load in under 2 seconds on a typical mobile connection.
- **SC-009**: All 19 acceptance criteria pass.

## Assumptions

- Open questions in the PRD are not settled: the host's ability to see the waitlist (assumed organizers only; the host can tick attendance), "+1 guest" (not supported), a same-day reminder (only the 48-hour reminder), and yearly reset of flags (no reset; the last-10 rule applies).
- The host may be any active member; if the host is also marked as unable to cancel, no rule is specified, so the host cancels like any going member [assumption].
- Sign-up for a meeting not yet published, cancelled or ended is refused.
- Back-to-back meetings are not overlapping.
- Capacity-raise promotion is not limited by the 24-hour cut-off.
- Removal of a member by an organizer frees the seat under normal promotion rules and is not counted as a late cancellation.
- A member's "cancelled" outcome in history covers both normal and late cancellations.
- Reminder emails are sent once per going member per meeting by a periodic in-process check (DEC-007).
- Unsettled details stay as stated above; no clarification markers remain.
