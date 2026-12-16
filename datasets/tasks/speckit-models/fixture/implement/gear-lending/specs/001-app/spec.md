# Feature Specification: Gearshelf — Equipment Lending for a Community Workshop

**Feature Branch**: `main` (no feature branch created; spec directory `specs/001-app`)

**Created**: 2026-12-10

**Status**: Draft

**Input**: User description: "Write the feature specification for the product described in docs/PRD.md. Cover every page, rule and acceptance criterion of the PRD, and keep the PRD's AC ids on the requirements or scenarios they belong to. Already decided and not to be changed: docs/PRD.md, docs/DESIGN.md (DEC-001 onwards), _contracts/api-routes.json and UI_CONTRACT.md."

Sources: requirement ids below cite the PRD feature (F-xx) and acceptance criteria (AC-xx). Stack, run-locally, session, outbox, time and error decisions are fixed by `docs/DESIGN.md` (DEC-001…DEC-011); the API by `_contracts/api-routes.json`; page routes and `data-testid` anchors by `UI_CONTRACT.md`. This spec states *what* the product must do and does not alter any of them.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign in with an invited account (Priority: P1)

Workshop members have no self-registration. An admin imports members; each new member gets an invitation email with a set-password link, sets a password, and signs in. Returning members sign in with email and password, and can reset a forgotten password by email link.

**Why this priority**: Nothing else is reachable without an account; every role depends on it (F-01).

**Independent Test**: Import one member, read the invitation from the email outbox, open the link, set a password, sign out, sign in again.

**Acceptance Scenarios**:

1. **Given** an invitation link issued 8 days ago, **When** the member opens it, **Then** the page says the link has expired and offers a way to request a new one. **(AC-01)**
2. **Given** a valid invitation link, **When** the member submits a password of at least 10 characters, **Then** they are signed in and taken to the catalog.
3. **Given** an account with five consecutive failed sign-ins, **When** a sixth attempt is made within 15 minutes, **Then** it is refused as locked even with the right password.
4. **Given** a deactivated member, **When** they try to sign in, **Then** they are refused.
5. **Given** a desk session idle for 30 minutes on the desk laptop, **When** the next action is made, **Then** the session has ended and the person must sign in again. **(AC-34)**

---

### User Story 2 - Browse the catalog and reserve an item (Priority: P1)

A member browses and searches the catalog (grouped cards showing "3 of 5 available"), opens an item's detail (photos, description, kit contents, condition, loan period, next available date), picks a pickup date up to 21 days ahead and reserves it. The return date is computed and shown.

**Why this priority**: Core member value — seeing what is available and reserving before coming in (F-02, F-03, F-04).

**Independent Test**: With one item in the catalog, sign in as a member, reserve it 5 days ahead, and confirm it is unavailable to others for that range plus the buffer.

**Acceptance Scenarios**:

1. **Given** an available item, **When** a member reserves it for a pickup 5 days ahead, **Then** the reservation is Confirmed and the item cannot be reserved by others for that range plus the 1-day inspection buffer. **(AC-02)**
2. **Given** a pickup date 22 days ahead, **When** the member submits, **Then** it is rejected. **(AC-03)**
3. **Given** a computed return date that falls on a closed day, **When** the reservation is made, **Then** the return date moves to the next open day. **(AC-04)**
4. **Given** a member who already has 5 items reserved or on loan, **When** they reserve another, **Then** it is rejected and the limit is shown. **(AC-05)**
5. **Given** a member who already has a high-value item reserved or on loan, **When** they reserve a second high-value item, **Then** it is rejected. **(AC-06)**
6. **Given** a suspended member, **When** they try to reserve, **Then** it is blocked and the end date of the suspension is shown. **(AC-26)**
7. **Given** a Confirmed reservation not yet picked up, **When** the member cancels it, **Then** it becomes Cancelled and the item is free again.

---

### User Story 3 - Desk checks items out and in (Priority: P1)

A desk volunteer scans a member number, then scans each item's asset tag, ticks every kit part, and confirms; each item goes on loan with a due date and the member is emailed a receipt. On return, the volunteer scans the tag, ticks returned parts, picks a condition, optionally adds notes and up to 3 photos, and confirms.

**Why this priority**: Recording every checkout and return against a member and item is the product's central goal (F-05, F-06).

**Independent Test**: Reserve an item as a member; as a desk volunteer check it out to that member using scanner-style input only, then return it.

**Acceptance Scenarios**:

1. **Given** a reserved item and the right member, **When** the volunteer confirms checkout, **Then** a loan is created with a due date and a receipt is emailed. **(AC-11)**
2. **Given** an item reserved by someone else for tomorrow, **When** the volunteer scans it, **Then** checkout is blocked. **(AC-12)**
3. **Given** a desk volunteer, **When** they try to check items out to themselves, **Then** it is blocked (another volunteer or a coordinator must do it). **(AC-13)**
4. **Given** a high-value item with no approved reservation, **When** a walk-in checkout is attempted, **Then** it is blocked and the volunteer is told to ask a coordinator. **(AC-14)**
5. **Given** two desks confirming checkout of the same item at once, **When** both submit, **Then** one succeeds and the other sees the item is already on loan. **(AC-15)**
6. **Given** a kit part left unticked that is not already recorded missing on the item, **When** the volunteer confirms, **Then** checkout is blocked until resolved. **(AC-16)**
7. **Given** a returned item in Good condition and "inspected now" not ticked, **When** the return is confirmed, **Then** the loan is Returned and the item becomes available after the 1-day buffer. **(AC-17)**
8. **Given** a return marked Needs repair, **When** confirmed, **Then** the item is Under repair and reservations on it in the next 14 days are flagged for coordinator review. **(AC-18)**
9. **Given** a return with a missing kit part, **When** confirmed, **Then** the loan is Returned incomplete, the part is recorded on the item and coordinators are notified. **(AC-19)**
10. **Given** a suspended member's loaned item, **When** anyone returns it, **Then** the return is accepted. **(AC-27)**
11. **Given** a desk volunteer opens a member's profile or search result, **Then** the member's email address is not shown. **(AC-33)**

---

### User Story 4 - High-value approval (Priority: P2)

Reservations of high-value items (replacement value at or above the threshold) start as Pending approval with a purpose note of at least 20 characters; a coordinator approves or declines (a decline needs a reason the member sees). Unreviewed requests auto-decline.

**Why this priority**: Prevents unapproved checkouts of expensive items (F-10); needed for safe use but the basic lending loop works without it.

**Independent Test**: Reserve a $450 item, observe Pending approval, approve it as a different coordinator, then check it out.

**Acceptance Scenarios**:

1. **Given** a $450 camera, **When** a member reserves it, **Then** the reservation goes to Pending approval and requires a purpose note. **(AC-07)**
2. **Given** a coordinator who made a high-value request, **When** they try to approve it, **Then** it is not allowed; the other coordinator must. **(AC-08)**
3. **Given** a request nobody decides for 48 hours (or by noon on the pickup date, whichever is earlier), **When** that time passes, **Then** it is auto-declined with the reason "not reviewed in time" and the member and coordinators are notified. **(AC-09)**
4. **Given** a pending request, **Then** the item is held for that member while it is pending.

---

### User Story 5 - Extensions, overdue handling and suspension (Priority: P2)

A member can extend a loan from 2 days before the due date until the due date (once, within 14 days total, if nobody is waiting). Late loans trigger reminders, become Overdue, and eventually Lost; repeated lateness suspends the member.

**Why this priority**: Overdue reduction is a primary goal (F-08, F-09).

**Independent Test**: Use the development ageing route to move a loan's dates back and observe extension availability, Overdue status, reminders and suspension.

**Acceptance Scenarios**:

1. **Given** a loan 3 days from due, **When** the member looks for an extension, **Then** it is not offered yet. **(AC-20)**
2. **Given** a loan due within 2 days with no conflicting reservation, **When** the member extends, **Then** it is approved, the due date moves and total days out is at most 14. **(AC-21)**
3. **Given** another member has the item reserved over the extended range, **When** the member extends, **Then** it is refused with the reason shown. **(AC-22)**
4. **Given** a loan already extended once, **When** a second extension is requested, **Then** it is refused. **(AC-23)**
5. **Given** a loan not returned by closing time on its due date, **Then** its status is Overdue and reminders follow the schedule. **(AC-24)**
6. **Given** a member's third late return in a rolling 90 days, **Then** the member is suspended for 30 days and notified. **(AC-25)**
7. **Given** a loan 30 days overdue, **Then** the loan is Lost, the item is Missing and the member is suspended until a coordinator lifts it. **(AC-28)**

---

### User Story 6 - Catalog and category management (Priority: P2)

Coordinators add, edit and retire items (with kit contents, photos and a printable barcode label), and manage the two-level category tree and tags.

**Why this priority**: The catalog must exist before anything can be lent (F-11); in practice it is set up first, but it is simple CRUD.

**Independent Test**: Create a category and an item, edit it, print its label, attempt to retire it with and without an open reservation.

**Acceptance Scenarios**:

1. **Given** an item with a future reservation or an open loan, **When** a coordinator retires it, **Then** it is rejected. **(AC-31)**
2. **Given** an item with no open loan or reservation, **When** retired, **Then** it is hidden from members but kept for history.

---

### User Story 7 - Member import and roles (Priority: P2)

An admin uploads a CSV of members, sees a preview (to create / update / deactivate / rows with errors), and nothing changes until they confirm. Admin also assigns roles and manages settings.

**Why this priority**: Accounts only exist via import (F-12); effectively a P0 prerequisite for real data but testable on its own.

**Independent Test**: Preview then confirm a 200-row CSV with one bad email; check results.

**Acceptance Scenarios**:

1. **Given** an import file of 200 rows with one invalid email, **When** the admin previews and confirms, **Then** 199 rows are processed and 1 row is listed as an error. **(AC-29)**
2. **Given** a full-sync import that omits a member with an open loan, **When** confirmed, **Then** the account is deactivated while the loan remains and is still tracked. **(AC-30)**

---

### User Story 8 - Suspension management and no-shows (Priority: P3)

Coordinators see suspended members, lift a suspension early with a reason, or suspend manually with a reason and end date. Reservations not picked up by closing time become no-shows.

**Why this priority**: Supports enforcement (F-09) but is administrative.

**Independent Test**: Suspend a member manually, lift it, and age a reservation to produce a no-show.

**Acceptance Scenarios**:

1. **Given** a Confirmed reservation not picked up by closing time on its pickup date, **Then** it becomes No-show and the item is free again. **(AC-10)**
2. **Given** a suspended member, **When** a coordinator lifts the suspension with a reason, **Then** the member can reserve again and is emailed.

---

### User Story 9 - Stock count, maintenance, reports and audit log (Priority: P3, P1 features of the PRD)

A coordinator runs a scan-based stock count with a discrepancy report, marks items under repair with a repair log, views reports (utilization, overdue rate, most/never borrowed, no-show rate, CSV export) and reads an audit log.

**Why this priority**: PRD priority P1 (F-13…F-16), after the P0 lending loop.

**Independent Test**: Start a count, scan all but 3 items, close it, and see 3 listed with statuses unchanged.

**Acceptance Scenarios**:

1. **Given** a stock count closing with 3 items not seen, **Then** they are listed as expected-but-not-seen and item statuses are unchanged until a coordinator resolves each line. **(AC-32)**

---

### Edge Cases

- Reservation overlapping another reservation or loan on the same item, including the 1-day buffer after each return: refused.
- A reservation for a catalog group: the system assigns a specific free item; if none is free for the range, it is refused.
- Return date computed onto a closed day moves forward to the next open day (AC-04); a pickup date on a closed day is refused.
- Changing an item's replacement value across the high-value threshold does not change existing reservations.
- Item cannot be retired while it has an open loan or reservation (AC-31).
- Coordinator cannot approve their own request; coordinator/desk users cannot check out to themselves.
- Return after a loan is already marked Lost: the coordinator records the return; the loan becomes Returned (late) and the item leaves Missing.
- Return of an item for a suspended or deactivated member is accepted (AC-27); a deactivated member's open loans stay on the overdue list (AC-30).
- Photos: more than 6 per item, more than 3 per return, or a file over 5 MB are refused.
- Import: file over 2 MB or 5,000 rows is refused; invalid or duplicate emails reject only that row; the admin running the import is never deactivated.
- Unknown asset tag scanned at checkout/return: refused with a clear message; during a stock count it is recorded as an unknown tag, not refused.
- Email delivery in development/test goes to an outbox, not to real recipients.

## Requirements *(mandatory)*

### Functional Requirements

**Accounts and sign-in (F-01)**

- **FR-001**: The system MUST NOT offer self-registration; accounts are created only by member import, each new member receiving an invitation email with a set-password link valid for 7 days. **(AC-01)**
- **FR-002**: Expired or invalid links MUST show a clear message and offer a way to request a new link; requesting a link MUST answer identically whether or not the email belongs to an active member.
- **FR-003**: Passwords MUST be at least 10 characters. Five failed sign-in attempts MUST lock the account for 15 minutes.
- **FR-004**: Password reset MUST be by emailed link valid for 1 hour.
- **FR-005**: Sessions MUST last 14 days on member devices; a desk session MUST end after 30 minutes of inactivity. **(AC-34)**
- **FR-006**: Deactivated members MUST NOT be able to sign in; their open loans MUST remain and appear on the overdue list as usual.
- **FR-007**: Each person MUST have exactly one role (Member, Desk volunteer, Coordinator, Admin). A signed-out visitor opening any page except sign-in, forgot-password and set-password MUST be sent to sign-in; a signed-in person opening a page their role may not use MUST see the "forbidden" notice and none of the page's content.
- **FR-008**: The first admin MUST exist on an empty database (DEC-004), and a member import MUST never deactivate the admin running it.

**Catalog and items (F-02, F-03, F-11)**

- **FR-009**: Each physical item MUST be its own record with: asset tag (unique, `AS-` + 5 digits, required), name (≤80 chars, required), leaf category (required), up to 10 tags, description (≤2,000 chars), up to 6 photos of ≤5 MB each, kit contents (list of name + quantity), replacement value (whole dollars, required), loan period in days (default 7, allowed 1–14), condition (Good / Worn / Needs repair), status (Available / Reserved / On loan / Under repair / Missing / Retired), optional shelf location, and a derived high-value flag (true when replacement value is at or above the threshold).
- **FR-010**: The catalog MUST group items sharing the same name and category into one card showing availability such as "3 of 5 available", and MUST support filtering by category and by availability.
- **FR-011**: Search MUST match name, tags and description and MUST list items with availability first; it MUST return in under 1 second with 1,000 items.
- **FR-012**: Retired items MUST be hidden from members but kept for history. An item with an open loan or reservation MUST NOT be retirable. **(AC-31)**
- **FR-013**: Item detail MUST show photos, description, kit contents, condition, loan period, high-value marker, next available date, and a Reserve action; an item not visible to the visitor MUST show a not-found message.
- **FR-014**: Changing replacement value across the threshold MUST NOT affect reservations that already exist.
- **FR-015**: Coordinators MUST be able to add, edit and retire items, record a kit part as missing or found, upload and remove photos, and open a printable barcode label for the asset tag. Duplicate asset tags MUST be refused.
- **FR-016**: Coordinators MUST be able to manage a two-level category tree and free tags; a category in use MUST NOT be removable.

**Reservations (F-04)**

- **FR-017**: A member MUST be able to reserve an item (or a catalog group, in which case the system assigns a specific free item) for a pickup date from today up to the reservation horizon (21 days) ahead. **(AC-02, AC-03)**
- **FR-018**: The return date MUST be pickup date + the item's loan period; both dates MUST be open days, and a computed return date on a closed day MUST move to the next open day. **(AC-04)**
- **FR-019**: A reservation MUST NOT overlap another reservation or loan on the same item, plus a 1-day buffer after each return; a successful reservation MUST make the item unavailable to others for the range plus buffer. **(AC-02)**
- **FR-020**: A member MUST have at most 5 items reserved or on loan at once, of which at most 1 high-value; exceeding either MUST be rejected with the limit shown. **(AC-05, AC-06)**
- **FR-021**: A reservation not picked up by closing time on its pickup date MUST be cancelled automatically as a No-show and the item freed. **(AC-10)** Three no-shows in 60 days MUST count as one late return for suspension purposes (see Assumptions).
- **FR-022**: Members MUST be able to cancel a reservation any time before pickup.
- **FR-023**: Suspended members MUST NOT be able to create reservations; the refusal MUST show the suspension end date (or that it has no end date). **(AC-26)**
- **FR-024**: Reservation statuses MUST be: Pending approval (high-value only), Confirmed, Picked up, Cancelled, No-show, Declined.
- **FR-025**: The Reserve page MUST show the pickup date picker, the computed return date once a pickup date is chosen, and a purpose note (required for high-value).

**High-value approval (F-10)**

- **FR-026**: The high-value threshold MUST be a setting (see Assumptions for its default).
- **FR-027**: Reservations of high-value items MUST start as Pending approval and MUST require a purpose note of at least 20 characters. **(AC-07)**
- **FR-028**: A coordinator MUST be able to approve or decline a pending request; declining MUST require a reason that the member sees. The Approvals page MUST show pending requests with member history.
- **FR-029**: The item MUST be held for the member while a request is pending. A request not decided within 48 hours, or by noon on the pickup date (whichever is earlier), MUST be auto-declined with the reason "not reviewed in time" and the member and coordinators notified. **(AC-09)**
- **FR-030**: A coordinator MUST NOT be able to approve (or decline) their own request; the other coordinator must. **(AC-08)**
- **FR-031**: Walk-in checkout of a high-value item without a prior approved reservation MUST be blocked, telling the volunteer to ask a coordinator. **(AC-14)**

**Checkout (F-05)**

- **FR-032**: Checkout MUST start from a scanned or typed member number showing name, photo if any, current loans and any suspension. The whole flow (scan member, scan items, Enter to confirm) MUST work with scanner input alone.
- **FR-033**: Scanning an item tag MUST match a reservation automatically for a reserved item; for an unreserved item a walk-in loan MUST be created only if the item is free for its whole loan period. **(AC-11)**
- **FR-034**: For items with kit contents the volunteer MUST tick every part; an unticked part not already recorded missing on the item MUST block checkout until resolved; parts already recorded missing need no tick. **(AC-16)**
- **FR-035**: Confirming MUST put every item of the visit On loan with a due date at closing time on the due date, or none (all-or-nothing). The member MUST be emailed a receipt listing items and due dates. **(AC-11)**
- **FR-036**: Checkout MUST be blocked when the member is suspended, deactivated, or would exceed the 5-item limit; and when the item is Under repair, Missing, Retired, or reserved by someone else for an overlapping range. **(AC-12)**
- **FR-037**: A volunteer MUST NOT be able to check out items to themselves. **(AC-13)**
- **FR-038**: Two simultaneous confirmations for the same item MUST result in exactly one loan; the other MUST be told the item is already on loan. **(AC-15)**

**Returns (F-06)**

- **FR-039**: Return MUST start from a scanned asset tag showing borrower, due date and kit checklist; the volunteer ticks returned parts, picks a condition (Good / Worn / Needs repair), may add notes and up to 3 photos, and confirms to close the loan.
- **FR-040**: A Needs repair condition MUST set the item Under repair and flag reservations on it in the next 14 days for coordinator review (not cancel them). **(AC-18)**
- **FR-041**: Missing parts MUST close the loan as Returned incomplete, record the missing parts on the item, and notify coordinators. **(AC-19)**
- **FR-042**: Otherwise the item MUST become Available after the 1-day inspection buffer, or immediately if "inspected now" is ticked. **(AC-17)**
- **FR-043**: Anyone with desk access MUST be able to return an item on the borrower's behalf, the borrower staying the responsible member; returns for suspended and deactivated members MUST be accepted. **(AC-27)**
- **FR-044**: Loan statuses MUST be: On loan, Overdue, Returned, Returned incomplete, Lost.

**My loans and loan detail (F-07)**

- **FR-045**: Members MUST see tabs Current (open loans), Reservations (not yet picked up, cancelled, declined or missed) and History (closed loans, newest first), each with an empty state; and cancel an eligible reservation from there.
- **FR-046**: Loan detail MUST show item, dates, status, an Extend button only while extension is possible, condition notes at checkout and condition/notes at return.
- **FR-047**: The Account page MUST show name, email, member number, suspension status, and the notification preference; a member MUST be able to turn off only the "due tomorrow" reminder, saved on change.

**Extensions (F-08)**

- **FR-048**: A member MUST be able to extend from 2 days before the due date until the due date; before that it MUST NOT be offered. **(AC-20)**
- **FR-049**: An extension MUST add the item's loan period again, capped so total time out is at most 14 days, and MUST be approved automatically when no reservation overlaps the extended range (including the buffer) and the member is not suspended; otherwise it MUST be refused with the reason shown. **(AC-21, AC-22)**
- **FR-050**: At most 1 extension per loan. **(AC-23)** High-value items and Overdue loans MUST NOT be extendable by the member; a coordinator MUST be able to change a due date manually.

**Overdue and suspension (F-09)**

- **FR-051**: A loan MUST become Overdue at closing time on its due date if not returned. **(AC-24)**
- **FR-052**: Reminder emails MUST be sent 1 day before due, on the due date, and on days 1, 3 and 7 after due, with coordinators copied from day 7. **(AC-24)**
- **FR-053**: A loan overdue 30 days MUST be marked Lost automatically and its item Missing; a coordinator MUST be able to mark a loan Lost earlier; if the item turns up, the coordinator records the return and the loan becomes Returned (late). **(AC-28)**
- **FR-054**: A loan returned more than 1 day after its due date MUST count as one late return. 3 late returns in a rolling 90 days MUST suspend the member for 30 days; a Lost loan MUST suspend the member until a coordinator lifts it. **(AC-25, AC-28)**
- **FR-055**: While suspended a member MUST be able to browse and return items but MUST NOT reserve, check out or extend. **(AC-26, AC-27)**
- **FR-056**: Coordinators MUST be able to lift a suspension early with a reason, and suspend a member manually with a reason and end date; the Suspensions page lists suspended members with reason and end date. The member MUST be emailed when a suspension starts and ends.

**Member import and members (F-12)**

- **FR-057**: An admin MUST be able to upload a CSV (member_number, first_name, last_name, email, status active/inactive), max 2 MB or 5,000 rows.
- **FR-058**: A new member number MUST create an account and send an invitation; an existing one MUST update name and email, sending a confirmation to the new address if the email changed; status inactive, or absence from the file when "full sync" is ticked, MUST deactivate the account.
- **FR-059**: The import MUST show a preview (to create / update / deactivate / rows with errors) and change nothing until the admin confirms. Rows with invalid or duplicate emails MUST be rejected individually while the rest imports. **(AC-29)**
- **FR-060**: A deactivated member with an open loan MUST keep that loan tracked. **(AC-30)**
- **FR-061**: Admins MUST be able to list members and assign roles (saved on change). Desk lookup MUST search by name, email or member number, showing current loans and suspension status.

**Desk home and member lookup**

- **FR-062**: Desk home MUST offer a scan field (a member number opens checkout for that member; the asset tag of an item on loan opens return), today's pickups, today's due returns and the overdue list, with links to checkout, return and member lookup.
- **FR-063**: Desk volunteers MUST see a member's name, member number and loans but not their email address. **(AC-33)**

**Settings (Admin)**

- **FR-064**: Admins MUST be able to edit loan rules and thresholds (high-value threshold, default loan period, maximum total days out, reservation horizon, inspection buffer, items per member, high-value items per member, late grace, late returns before suspension, suspension length, days overdue before Lost), opening days and hours, and closed dates; a change applies to what happens after it.

**Notifications**

- **FR-065**: All notifications MUST be email: invitation; reservation confirmed / declined / auto-cancelled; approval needed; approval timed out; checkout receipt; due tomorrow, due today, overdue day 1/3/7; returned incomplete and Needs repair; suspension started/ended; loan marked Lost, each to the recipients the PRD names. Only the "due tomorrow" reminder can be turned off.

**Stock count, maintenance, reports, audit log (P1)**

- **FR-066**: A coordinator (and desk volunteers, per the PRD permission table) MUST be able to start a stock count for the whole inventory or one category or shelf prefix; each scan marks an item Seen with scanner name and time; items on loan are excluded from the expected list; only one session may be open at a time. **(AC-32)**
- **FR-067**: Closing a session MUST report expected-but-not-seen, seen-but-expected-elsewhere (wrong shelf), seen-but-status-on-loan, and unknown tags, and MUST change nothing automatically; the coordinator resolves each line. **(AC-32)**
- **FR-068**: A coordinator MUST be able to move an item to Under repair at any time with a note (flagging reservations in the next 14 days), keep a repair log (date, who, work done, optional cost, parts replaced), and return it to service setting condition and making it Available.
- **FR-069**: Reports MUST provide utilization per item and category, overdue rate by month, top 20 most-borrowed and items not borrowed in 12 months, no-show rate, and CSV export of any table.
- **FR-070**: The audit log MUST record actor, time, action and target for checkout, return, extension, due-date change, approval decisions, suspension changes, item create/edit/retire, status changes, imports and settings changes; be read-only, filterable, and kept for 3 years.

**Permissions**

- **FR-071**: Actions MUST be restricted per the PRD permission table: members browse, reserve and extend own loans; desk volunteers also check out/return for others, look up members and run stock counts; coordinators also approve, change due dates, manage items/categories/maintenance/suspensions and see reports and audit log; admins also import members, assign roles and edit settings. Desk and manage pages follow the routes and role restrictions of the UI contract.

**Non-functional**

- **FR-072**: Times MUST be in the workshop's local time zone; time-driven outcomes (no-shows, approval timeouts, overdue, Lost, suspension end) MUST be applied before any response that depends on them (DEC-007). The app MUST work in the current and previous major versions of Chrome, Safari, Firefox and Edge, and be usable on phones.
- **FR-073**: Member emails and names MUST NOT be exportable outside Admin; member data MUST be deleted 24 months after deactivation unless a loan is still open; the database MUST be backed up daily.

### Key Entities

- **Member**: a person with member number, name, email, role, active flag, suspension, notification preference.
- **Item**: one physical lendable object with asset tag, category, tags, kit contents, value, loan period, condition, status, shelf location.
- **Category**: two-level tree; items belong to a leaf category.
- **Reservation**: a member's claim on an item for pickup date → return date; status, purpose note, decline reason, review flag.
- **Loan**: a checkout of an item to a member; due date, status, extension flag, return condition, notes, photos, missing parts.
- **Suspension**: reason, start, end date (or none).
- **Settings**: loan rules, thresholds, opening hours, closed dates.
- **Member import**: previewed CSV awaiting confirmation.
- **Stock count session / Repair log entry / Audit entry / Email (outbox) record**.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member can find an item and complete a reservation in under 2 minutes.
- **SC-002**: A desk volunteer can check out a member with three items using scanner input only in under 1 minute.
- **SC-003**: 90% of checkouts are recorded in the app within two months of launch.
- **SC-004**: The overdue rate (loans returned late ÷ loans returned) falls below 10%.
- **SC-005**: There are zero checkouts of high-value items without an approved reservation.
- **SC-006**: A whole-inventory stock count can be completed by two people in one day, with differences listed automatically.
- **SC-007**: Catalog search shows results in under 1 second with 1,000 items.
- **SC-008**: No item is ever on loan or reserved to two people for the same period, including under simultaneous use of two desks.
- **SC-009**: Every PRD acceptance criterion AC-01 to AC-34 passes.

## Assumptions

- **High-value threshold default**: the PRD states $500 in the approval section but $300 in the Settings table, and AC-07 requires a $450 camera to need approval. Assumed default **$300** (consistent with the Settings table and AC-07); it is an admin setting.
- **No-shows and suspension** (PRD Open Question 1, "to be confirmed"): the PRD text is followed literally — every three no-shows within 60 days count as one late return toward the suspension rule.
- Members cannot see who currently holds an item (Open Question 2; PRD default is no).
- Member satisfaction measurement (Open Question 3) is out of this spec; no feature is built for it.
- Data retention is 24 months after deactivation, as the PRD states (Open Question 4 awaits confirmation).
- No "responsible adult" handling for under-18 members and no per-category skipping of the inspection buffer (Open Questions 5, 6); the buffer applies to all items.
- Label printing means opening a printable barcode label for an asset tag; the printer model and label size (Open Question 7) are not specified.
- Out of scope for v1: payments, deposits and late fees; consumables; booking in-building machines or rooms; native mobile apps; billing-system integration; and the P2 items (waitlist, member-to-member handover, training requirements).
- Opening days and hours default to Tue–Fri 12:00–20:00 and Sat 10:00–17:00; other settings default to the PRD's Settings table. Closing time on a day is the end of that day's opening hours.
- Desk volunteers can run stock counts (per the PRD permission table); the Stock count page is available to those roles.
- The "late" counter uses the late grace setting (1 day): returned more than 1 day after due is late.
- Only email is used for notifications; in development and test, emails go to an outbox (DEC-005), and time-ageing aids exist only outside production (DEC-008).
- Fixed inputs and constraints: `docs/PRD.md`, `docs/DESIGN.md`, `_contracts/api-routes.json` and `UI_CONTRACT.md` are authoritative and unchanged by this spec.
