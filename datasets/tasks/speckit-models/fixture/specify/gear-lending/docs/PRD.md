# PRD: Gearshelf — Equipment Lending for a Community Workshop

## Overview

Version: 0.4 (draft for review) · Created: 2026-11-21 · Owner: Workshop operations (name to be confirmed)

> All organizations and people in this document are fictional.

### One-sentence description

A web app that lets members of a community workshop borrow shared equipment, and lets staff track where every item is, who has it, and what condition it came back in.

### Background

The Alder Street Workshop is a member-run makerspace with about 400 members and roughly 650 lendable items: power tools, cameras, audio recorders, soldering stations, sewing machines, projectors. Today lending runs on a paper sign-out binder at the front desk and a spreadsheet the coordinator updates on Fridays.

Problems we keep hitting:

- Nobody knows whether an item is available without walking to the shelf.
- Items come back late and the only reminder is a volunteer sending emails by hand.
- Damage is discovered by the next borrower, and we cannot tell who had the item before.
- Expensive items (cameras, the laser level) go out with no approval step, and two were lost last year.
- The yearly inventory count takes three volunteers a full weekend.

### Form factor

Responsive web app. Members mostly use phones; staff use the front-desk laptop and a handheld barcode scanner that types into the focused field like a keyboard.

## Goals and Success Metrics

### Goals

- Members can see what is available and reserve it before coming in.
- Every checkout and return is recorded against a member and an item, with condition notes.
- Overdue items trigger reminders without staff effort.
- High-value items require approval before they leave the building.
- A stock count can be done by scanning shelves, with differences listed automatically.

### Metrics

- 90% of checkouts recorded in the app within two months of launch (the binder is retired after month two).
- Overdue rate (loans returned late ÷ loans returned) below 10%; today it is estimated at 25–30%.
- Zero unapproved checkouts of high-value items.
- Stock count for the whole inventory completed by two people in one day.
- Member satisfaction: to be confirmed how we measure this.

### Out of scope for v1

- Payments, deposits, and late fees. Lateness has consequences (see Suspension) but no money changes hands.
- Consumables (screws, thread, filament).
- Booking rooms or machines that stay in the building (the laser cutter, the kiln).
- Native mobile apps.
- Integration with the membership billing system; member records are imported by CSV.

## Users and Roles

| Role | Who | What they do |
|---|---|---|
| Member | Any active workshop member | Browse, reserve, see own loans, request extensions |
| Desk volunteer | Members who staff the front desk | Check items out and in, record condition, look up members |
| Coordinator | Paid staff (2 people) | Manage catalog, approve high-value loans, run stock counts, manage suspensions |
| Admin | One of the coordinators | Everything, plus settings, roles, and member import |

A person has exactly one role. Desk volunteers and coordinators are also members and can borrow, but cannot check out or approve their own loans.

## Feature List

### P0

| ID | Feature | Description |
|---|---|---|
| F-01 | Sign in | Email + password; invitation-only accounts created from the member import |
| F-02 | Catalog | Browse and search items by category, name, tag; see availability |
| F-03 | Item detail | Photos, description, kit contents, condition, loan period, availability calendar |
| F-04 | Reservation | Reserve an item for a pickup date |
| F-05 | Checkout | Desk volunteer scans member card and item, confirms kit contents |
| F-06 | Return | Desk volunteer scans item, records condition and missing parts |
| F-07 | My loans | Member sees current loans, due dates, history, reservations |
| F-08 | Extensions | Member requests more time; auto-approved when nobody is waiting |
| F-09 | Overdue handling | Reminders, overdue status, suspension after repeated lateness |
| F-10 | High-value approval | Coordinator approves reservations for items above a value threshold |
| F-11 | Catalog management | Coordinators add, edit, retire items; print barcode labels |
| F-12 | Member import | Admin uploads CSV of members; creates, updates, deactivates accounts |

### P1

| ID | Feature | Description |
|---|---|---|
| F-13 | Stock count | Scan-based inventory session with a discrepancy report |
| F-14 | Maintenance | Mark an item as under repair; keep a repair log |
| F-15 | Reports | Utilization, overdue rate, most-borrowed, never-borrowed |
| F-16 | Audit log | Who did what to which loan or item |

### P2

- Waitlist with automatic offer when an item is returned.
- Member-to-member handover without visiting the desk.
- Training requirements (member must have completed a safety class to borrow certain tools).

## Pages

### Member

| Page | Content |
|---|---|
| Sign in / set password | Email, password; first-time link from invitation email |
| Catalog | Search box, category filter, availability filter, item cards |
| Item detail | Photos, description, what's in the kit, loan period, next available date, Reserve button |
| Reserve | Pickup date picker, return date shown, purpose note (required for high-value) |
| My loans | Tabs: Current, Reservations, History |
| Loan detail | Item, dates, status, Extend button, condition notes at checkout and return |
| Account | Name, email, member number, suspension status, notification preferences |

### Desk

| Page | Content |
|---|---|
| Desk home | Scan field, today's pickups, today's due returns, overdue list |
| Checkout | Member summary, item list for this visit, kit checklist per item, Confirm |
| Return | Item summary, kit checklist, condition selector, notes, photo upload, Confirm |
| Member lookup | Search by name, email, or member number; current loans; suspension status |

### Coordinator / Admin

| Page | Content |
|---|---|
| Approvals | Pending high-value reservations with member history; Approve / Decline |
| Items | Table of all items with filters; add, edit, retire |
| Item editor | All item fields, kit contents, photos, label print |
| Categories and tags | Manage the category tree (two levels) and free tags |
| Stock count | Start session, scan, review discrepancies, close session |
| Maintenance | Items under repair, repair log |
| Suspensions | Suspended members, reason, end date, Lift button |
| Reports | Charts and tables, CSV export |
| Members | List, role assignment, import |
| Settings | Loan rules, thresholds, opening hours, email templates |
| Audit log | Filterable list |

## Detailed Requirements

### Accounts and sign-in

- There is no self-registration. Accounts are created by member import; each new member receives an invitation email with a set-password link valid for 7 days.
- Passwords: at least 10 characters. Five failed attempts lock the account for 15 minutes.
- Password reset by email link, valid for 1 hour.
- Sessions last 14 days on member devices. On the desk laptop, the desk session expires after 30 minutes of inactivity.
- Deactivated members (removed from the import file) cannot sign in. Their open loans remain and show on the overdue list as usual.

### Catalog and items

Item fields:

| Field | Type | Required | Notes |
|---|---|---|---|
| asset_tag | string | yes | Printed on the barcode label; unique; format `AS-` + 5 digits |
| name | string | yes | Up to 80 characters |
| category | reference | yes | Leaf category |
| tags | string list | no | Up to 10 |
| description | text | no | Up to 2,000 characters |
| photos | image list | no | Up to 6, 5 MB each |
| kit_contents | list of {name, quantity} | no | Parts that must go out and come back together |
| replacement_value | money | yes | Whole dollars |
| loan_period_days | integer | yes | Default 7; allowed 1–14 |
| condition | enum | yes | Good / Worn / Needs repair |
| status | enum | yes | Available / Reserved / On loan / Under repair / Missing / Retired |
| shelf_location | string | no | e.g. "B-3" |
| high_value | boolean | derived | True when replacement_value is at or above the threshold |

Rules:

- Each physical item is its own record. Five identical drills are five items with five asset tags. The catalog groups items that share the same name and category into one card showing "3 of 5 available".
- Retired items are hidden from members but kept for history. An item with an open loan or reservation cannot be retired.
- Changing replacement_value so that an item crosses the threshold does not affect reservations that already exist.
- Search matches name, tags, and description. Results show available items first.

### Reservations

- A member picks an item (or a group; the system assigns a specific item) and a pickup date from today up to 21 days ahead.
- The return date is pickup date + the item's loan period. Both dates must be days the workshop is open; if the computed return date falls on a closed day, it moves to the next open day.
- An item cannot be reserved for a range that overlaps another reservation or loan on the same item, plus a 1-day buffer after each return for inspection.
- Limits per member: at most 5 items reserved or on loan at once, of which at most 1 may be high-value.
- A reservation not picked up by closing time on the pickup date is cancelled automatically and counts as a no-show. Three no-shows in 60 days is treated the same as a late return for suspension purposes (to be confirmed with the member council).
- Members can cancel a reservation any time before pickup.
- Suspended members cannot create reservations.

Reservation statuses: Pending approval (high-value only), Confirmed, Picked up, Cancelled, No-show, Declined.

### High-value approval

- The threshold is a setting, default $500.
- Reservations for high-value items start as Pending approval and need a purpose note of at least 20 characters.
- A coordinator approves or declines. Declining requires a reason, which the member sees.
- The item is held for the member while the request is pending. If nobody decides within 48 hours, or by noon on the pickup date, whichever is earlier, the request is declined automatically with the reason "not reviewed in time" and coordinators are notified.
- A coordinator cannot approve their own request; the other coordinator must.
- Walk-in checkout of a high-value item without a prior approved reservation is not allowed. The desk screen blocks it and tells the volunteer to ask a coordinator.

### Checkout

1. The volunteer scans or types the member number. The screen shows name, photo (if any), current loans, and any suspension.
2. The volunteer scans each item's asset tag. For a reserved item the reservation is matched automatically. For an unreserved item the system creates a walk-in loan if the item is free for its whole loan period.
3. For each item with kit contents, the volunteer ticks every part. Unticked parts must be noted; checkout is allowed with a missing part only if a coordinator has already recorded that part as missing on the item.
4. The volunteer confirms. Each item becomes On loan with a due date.

Rules:

- Checkout is blocked when the member is suspended, deactivated, or would exceed the 5-item limit.
- Checkout is blocked when the item is Under repair, Missing, Retired, or reserved by someone else for a range that overlaps.
- A volunteer cannot check out items to themselves; another volunteer or a coordinator must sign in to do it.
- Due time is closing time on the due date.
- The member receives an email receipt listing items and due dates.

### Returns

1. The volunteer scans the asset tag. The screen shows the borrower, due date, and kit checklist.
2. The volunteer ticks returned parts, picks a condition (Good / Worn / Needs repair), and may add notes and up to 3 photos.
3. On confirm the loan closes.

Rules:

- If the condition is Needs repair, the item becomes Under repair and any reservations on it within the next 14 days are flagged for coordinator review (not cancelled automatically).
- If parts are missing, the loan closes as "Returned incomplete", the missing parts are recorded on the item, and coordinators are notified.
- Otherwise the item becomes Available after the 1-day inspection buffer, unless the desk volunteer ticks "inspected now", which makes it available immediately.
- Anyone can return an item on the borrower's behalf; the borrower is still the responsible member.
- Returns are accepted for suspended and deactivated members.

Loan statuses: On loan, Overdue, Returned, Returned incomplete, Lost.

### Extensions

- A member can request an extension from the loan detail page starting 2 days before the due date and until the due date.
- The extension adds the item's loan period again, capped so that total time out is at most 14 days.
- It is approved automatically when the item has no reservation overlapping the extended range (including the inspection buffer) and the member is not suspended. Otherwise it is refused with the reason shown.
- At most 1 extension per loan.
- High-value items cannot be extended by the member; a coordinator can change the due date manually.
- Overdue loans cannot be extended.

### Overdue and suspension

- A loan becomes Overdue at closing time on its due date if not returned.
- Reminders by email: 1 day before due, on the due date, then on days 1, 3, and 7 after due. From day 7 coordinators are copied.
- A loan overdue for 30 days is marked Lost automatically; the item's status becomes Missing. A coordinator can also mark it Lost earlier. If the item later turns up, a coordinator records the return and the loan becomes Returned (late).
- Late counts: a loan returned more than 1 day after its due date counts as one late return.
- Suspension: 3 late returns in a rolling 90 days suspends the member for 30 days. A Lost loan suspends the member until a coordinator lifts it.
- While suspended a member can browse and return items but cannot reserve, check out, or extend.
- Coordinators can lift a suspension early with a reason, and can suspend a member manually with a reason and an end date.
- The member is emailed when a suspension starts and when it ends.

### Member import

- Admin uploads a CSV with columns: member_number, first_name, last_name, email, status (active/inactive).
- New member_number: create account and send invitation.
- Existing member_number: update name and email. If the email changes, send a confirmation to the new address.
- Status inactive, or a member missing from the file when the "full sync" box is ticked: deactivate the account.
- The import shows a preview (to create / update / deactivate / rows with errors) and nothing changes until the admin confirms.
- Rows with invalid or duplicate emails are rejected individually; the rest of the file still imports.
- Maximum file size 2 MB or 5,000 rows.

### Stock count (P1)

- A coordinator starts a session for the whole inventory or for one category or shelf prefix.
- During a session, each scan marks an item as Seen with the scanner's name and time.
- Items on loan are excluded from the expected list.
- Closing the session produces: expected-but-not-seen (candidates for Missing), seen-but-expected-elsewhere (wrong shelf), seen-but-status-says-on-loan (unrecorded return), and unknown tags.
- Nothing changes automatically; the coordinator resolves each line (mark Missing, fix shelf, record return).
- Only one session can be open at a time.

### Maintenance (P1)

- A coordinator can move an item to Under repair at any time with a note; existing reservations inside the next 14 days are flagged for review.
- Repair log entries: date, who, what was done, cost (optional), parts replaced.
- Returning an item to service sets condition and makes it Available.

### Notifications

All notifications are email. Members can turn off the "due tomorrow" reminder; nothing else.

| Event | To |
|---|---|
| Invitation | New member |
| Reservation confirmed / declined / auto-cancelled | Member |
| Approval needed | Coordinators |
| Approval timed out | Member and coordinators |
| Checkout receipt | Member |
| Due tomorrow, due today, overdue day 1 / 3 / 7 | Member (coordinators copied from day 7) |
| Returned incomplete, Needs repair | Coordinators |
| Suspension started / ended | Member |
| Loan marked Lost | Member and coordinators |

### Reports (P1)

- Utilization per item and category: days on loan ÷ days available in the period.
- Overdue rate: loans returned late ÷ loans returned, by month.
- Top 20 most-borrowed and a list of items not borrowed in the last 12 months.
- No-show rate for reservations.
- Export any table as CSV.

### Audit log (P1)

Records actor, time, action, and target for: checkout, return, extension, due-date change, approval decisions, suspension changes, item create/edit/retire, status changes, imports, settings changes. Read-only. Kept for 3 years.

## Permissions

| Action | Member | Desk volunteer | Coordinator | Admin |
|---|---|---|---|---|
| Browse catalog, reserve, extend own loans | ✓ | ✓ | ✓ | ✓ |
| Check out and return items for others | | ✓ | ✓ | ✓ |
| Look up members and their loans | | ✓ | ✓ | ✓ |
| Approve high-value reservations | | | ✓ | ✓ |
| Change a due date manually | | | ✓ | ✓ |
| Manage items, categories, maintenance | | | ✓ | ✓ |
| Run stock counts | | ✓ | ✓ | ✓ |
| Manage suspensions | | | ✓ | ✓ |
| Reports and audit log | | | ✓ | ✓ |
| Member import, roles, settings | | | | ✓ |

Desk volunteers see a member's name, member number, and loans, but not their email address.

## Settings (Admin)

| Setting | Default |
|---|---|
| High-value threshold | $300 |
| Default loan period | 7 days |
| Maximum total days out, including extension | 14 |
| Reservation horizon | 21 days |
| Inspection buffer | 1 day |
| Items per member | 5 |
| High-value items per member | 1 |
| Late grace | 1 day |
| Late returns before suspension | 3 in 90 days |
| Suspension length | 30 days |
| Days overdue before Lost | 30 |
| Opening days and hours | Tue–Fri 12:00–20:00, Sat 10:00–17:00 |
| Closed dates | List of dates |

## Non-functional

- The desk checkout flow must work with scanner input alone: scan member, scan items, Enter to confirm.
- Catalog search returns in under 1 second with 1,000 items.
- Two volunteers must not be able to check out the same item at the same time.
- Works on the current and previous major versions of Chrome, Safari, Firefox, and Edge.
- Member emails and names are personal data: no exports outside Admin, and member data is deleted 24 months after deactivation unless a loan is still open (retention period to be confirmed).
- Daily database backup.
- All times in the workshop's local time zone.

## Acceptance Criteria

| ID | Scenario | Expected |
|---|---|---|
| AC-01 | Member opens invitation link after 8 days | Link expired; can request a new one |
| AC-02 | Member reserves an available item 5 days ahead | Reservation Confirmed; item unavailable to others for the range plus buffer |
| AC-03 | Member reserves a 22-days-ahead pickup | Rejected |
| AC-04 | Computed return date is a closed day | Return date moves to the next open day |
| AC-05 | Member with 5 items out reserves another | Rejected with the limit shown |
| AC-06 | Member reserves a second high-value item | Rejected |
| AC-07 | Member reserves a $450 camera | Reservation goes to Pending approval and requires a purpose note |
| AC-08 | Coordinator approves their own request | Not allowed |
| AC-09 | Nobody decides on a request for 48 hours | Auto-declined; member and coordinators notified |
| AC-10 | Reservation not picked up by closing time | Becomes No-show; item is free again |
| AC-11 | Volunteer checks out a reserved item to the right member | Loan created with due date; receipt emailed |
| AC-12 | Volunteer scans an item reserved by someone else for tomorrow | Checkout blocked |
| AC-13 | Volunteer checks out to themselves | Blocked |
| AC-14 | Walk-in checkout of a high-value item with no approved reservation | Blocked |
| AC-15 | Two desks confirm checkout of the same item at once | One succeeds; the other sees it is already on loan |
| AC-16 | Kit part unticked at checkout, not already recorded missing | Checkout blocked until resolved |
| AC-17 | Return in Good condition, "inspected now" not ticked | Loan Returned; item available after the 1-day buffer |
| AC-18 | Return marked Needs repair | Item Under repair; reservations in the next 14 days flagged |
| AC-19 | Return with a missing kit part | Loan Returned incomplete; part recorded; coordinators notified |
| AC-20 | Member requests extension 3 days before due | Not offered yet |
| AC-21 | Extension requested, no conflicting reservation | Approved; due date moves; total days out ≤ 14 |
| AC-22 | Extension requested, another member has it reserved | Refused with reason |
| AC-23 | Second extension on the same loan | Refused |
| AC-24 | Loan not returned by closing on due date | Status Overdue; reminders follow the schedule |
| AC-25 | Third late return within 90 days | Member suspended for 30 days and notified |
| AC-26 | Suspended member tries to reserve | Blocked with end date shown |
| AC-27 | Suspended member returns an item | Accepted |
| AC-28 | Loan 30 days overdue | Loan Lost; item Missing; member suspended until lifted |
| AC-29 | Import file with one invalid email among 200 rows | 199 processed after confirmation; 1 row listed as error |
| AC-30 | Full-sync import omits a member with an open loan | Account deactivated; loan remains and is still tracked |
| AC-31 | Retire an item with a future reservation | Rejected |
| AC-32 | Stock count closes with 3 items not seen | Listed as expected-but-not-seen; statuses unchanged until resolved |
| AC-33 | Desk volunteer opens a member's profile | Email address is not shown |
| AC-34 | Desk laptop idle 30 minutes | Desk session ends |

## Open Questions

1. Do no-shows count toward suspension the same way late returns do?
2. Should members see who currently has an item? (Council is split; default is no.)
3. How do we measure member satisfaction?
4. Data retention period after deactivation.
5. Do we need a "responsible adult" for members under 18 borrowing power tools? Not handled in v1.
6. Should the inspection buffer be skippable per category (e.g. books and cables need no inspection)?
7. Label printer model and label size.

## Rollout

- Weeks 1–6: build P0. Week 7: label all items and import members. Week 8: run alongside the binder. Week 10: retire the binder. P1 follows in weeks 9–14.
