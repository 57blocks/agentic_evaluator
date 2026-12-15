# PRD: Pagegather — Event Sign-up for a Book Club

## Overview

Version: 0.2 · Created: 2026-11-22 · Owner: the club's two organizers

> The club and people in this document are fictional.

### One-sentence description

A small web app where book club organizers post meetings and members sign up, so the organizers know who is coming and members know whether they have a seat.

### Background

The Thursday Readers club has about 120 members and meets two or three times a month in cafés and members' homes. Places are limited (usually 8–15 seats). Sign-up happens in a group chat: people reply "me!", someone counts by hand, late replies get lost, and people who drop out forget to say so. Hosts end up with empty seats while others thought the meeting was full.

## Goals

- An organizer can publish a meeting in under two minutes.
- A member can sign up or cancel in one tap and always sees their status.
- When a seat frees up, the next person waiting gets it without anyone doing anything.
- The host has an accurate list on the day and can tick who came.

### Metrics

- 80% of sign-ups happen in the app after one month.
- Empty-seat rate at meetings (seats unfilled while a waitlist existed) under 5%.
- Organizer time spent per meeting on sign-up admin: to be confirmed (currently "about half an hour").

### Not in v1

- Payments or cost splitting.
- Voting on the next book.
- Chat or comments.
- Recurring meetings.
- Native apps.

## Roles

| Role | Can do |
|---|---|
| Member | See upcoming meetings, sign up, cancel, see own history |
| Organizer | Everything a member can, plus create and edit meetings, see attendee lists, check people in, manage members |

There are exactly two roles. Any organizer can promote a member to organizer or demote another organizer, but the last remaining organizer cannot be demoted.

## Features

| ID | Feature | Priority |
|---|---|---|
| F-1 | Sign in with an emailed one-time link | P0 |
| F-2 | Meeting list and detail | P0 |
| F-3 | Sign up and cancel | P0 |
| F-4 | Waitlist with automatic promotion | P0 |
| F-5 | Create, edit, cancel a meeting | P0 |
| F-6 | Attendee list and check-in | P0 |
| F-7 | Email notifications | P0 |
| F-8 | Member management and invitations | P0 |
| F-9 | Attendance history per member | P1 |
| F-10 | Add-to-calendar file | P1 |

## Pages

| Page | Who | Content |
|---|---|---|
| Sign in | All | Email field; "check your inbox" confirmation |
| Upcoming meetings | All | Cards: date, book, place (neighbourhood only), seats left or "Full — waitlist open", my status |
| Meeting detail | All | Book title and author, date and time, full address (signed-up members only), host note, seats, Sign up / Cancel / Join waitlist |
| My meetings | Member | Upcoming (going / waitlisted) and past (attended / missed / cancelled) |
| New / edit meeting | Organizer | Form with the fields below |
| Attendees | Organizer | Going list, waitlist in order, check-in toggles, remove button, add member manually |
| Members | Organizer | List with role and attendance counts; invite; deactivate; change role |
| Profile | All | Display name, email, notification preferences |

## Requirements

### Sign-in

- Members are invited by an organizer by email. Only invited emails can sign in.
- Sign-in is by one-time link, valid for 15 minutes and usable once. At most 5 links per email per hour.
- A session lasts 60 days.
- A deactivated member cannot sign in and their upcoming sign-ups are cancelled.

### Meetings

Fields:

| Field | Required | Notes |
|---|---|---|
| Book title | yes | Up to 120 characters |
| Author | no | Up to 80 characters |
| Date and start time | yes | Must be in the future when created |
| Duration | yes | Default 2 hours |
| Neighbourhood | yes | Shown to everyone |
| Full address | yes | Shown only to members who are going, and to organizers |
| Capacity | yes | 2–40 |
| Host | yes | A member; counts as one of the seats and is signed up automatically |
| Host note | no | Up to 500 characters |
| Sign-up opens | no | Default: immediately on publish |
| Sign-up closes | yes | Default: 24 hours before start |

Rules:

- A meeting is Draft until published. Drafts are visible only to organizers.
- Statuses: Draft, Published, Cancelled, Past. A meeting becomes Past when its end time has passed.
- An organizer can edit a published meeting. If the date, time, or address changes, everyone going or waitlisted is emailed.
- Capacity can be raised at any time; the waitlist is promoted to fill new seats. Capacity cannot be lowered below the number of people going.
- Cancelling a meeting emails everyone going or waitlisted. A cancelled meeting cannot be reopened.
- The meeting list shows published meetings that have not ended, soonest first.

### Sign-up and cancel

- A member can sign up for a published meeting between "sign-up opens" and "sign-up closes" if seats remain.
- One seat per member; no guests in v1.
- A member cannot be signed up for two meetings that overlap in time.
- A member can cancel their seat at any time before the meeting starts. Cancelling after sign-up closes is recorded as a late cancellation.
- Two people taking the last seat at once: one gets it, the other is offered the waitlist.
- An organizer can add or remove any member on the Attendees page, even after sign-up closes and beyond no rule except capacity.

### Waitlist

- When a meeting is full, members can join the waitlist until sign-up closes. Waitlist order is by time joined.
- When a seat frees up, the first person on the waitlist is given the seat automatically and emailed. They do not need to confirm.
- Automatic promotion runs until 24 hours before the meeting starts. After that, a freed seat stays empty unless an organizer fills it by hand.
- A waitlisted member who is signed up for another meeting that overlaps is skipped and stays on the waitlist.
- A member can leave the waitlist at any time.
- The member sees their position ("2nd on the waitlist").

### Attendance

- From 1 hour before start until 24 hours after the end, organizers and the host can tick each going member as Attended.
- When the check-in window closes, anyone going and not ticked is recorded as Missed.
- A member with 3 Missed or late cancellations in their last 10 sign-ups is shown with a flag on organizer screens. There is no automatic penalty.

### Notifications

Email only.

| Event | To |
|---|---|
| Invitation to the club | Invited person |
| New meeting published | All active members (unless they opted out) |
| Signed up / waitlisted confirmation | Member |
| Promoted from the waitlist | Member |
| Reminder | Going members, 48 hours before start |
| Meeting changed or cancelled | Going and waitlisted members |
| Removed by an organizer | Member |

Members can opt out of "new meeting published" emails only.

### Members

- Organizers invite by entering one or more email addresses. An invitation does not expire.
- Display name is set by the member on first sign-in (2–40 characters).
- Deactivating a member cancels their upcoming seats and waitlist entries (promoting others as usual) and blocks sign-in. History is kept.
- Members see the first names of others going to a meeting they are also going to. They do not see email addresses.

## Non-functional

- Works well on a phone; every action reachable with one hand.
- Pages load in under 2 seconds on a typical mobile connection.
- Emails are the only personal data besides display names; no analytics trackers.
- All times shown in the club's local time zone.
- No seat is ever given to two people; the going count never exceeds capacity.

## Acceptance Criteria

| ID | Scenario | Expected |
|---|---|---|
| AC-1 | Uninvited email requests a sign-in link | No link sent; the same neutral confirmation is shown |
| AC-2 | Sign-in link opened after 20 minutes | Rejected; can request a new one |
| AC-3 | Organizer publishes a meeting with capacity 10 and a host | Host is going; 9 seats left |
| AC-4 | Member signs up with seats left | Status Going; confirmation email; seats left decreases |
| AC-5 | Member signs up for a meeting overlapping one they are going to | Rejected |
| AC-6 | Two members take the last seat simultaneously | One Going; the other offered the waitlist |
| AC-7 | Member joins the waitlist of a full meeting | Status Waitlisted with position shown |
| AC-8 | A going member cancels 3 days before the meeting | First waitlisted member becomes Going and is emailed |
| AC-9 | A going member cancels 6 hours before the meeting | Seat stays empty; recorded as late cancellation; waitlist unchanged |
| AC-10 | First waitlisted member has an overlapping meeting | Skipped; the next one is promoted |
| AC-11 | Organizer raises capacity by 2 with 3 waitlisted | First 2 promoted |
| AC-12 | Organizer lowers capacity below the going count | Rejected |
| AC-13 | Organizer changes the address | Going and waitlisted members emailed |
| AC-14 | Member not going opens meeting detail | Sees neighbourhood, not the full address |
| AC-15 | Member tries to sign up after sign-up closes | Rejected; told to contact an organizer |
| AC-16 | Check-in window closes with one going member unticked | Recorded as Missed |
| AC-17 | Organizer deactivates a going member | Seat freed and waitlist promoted; member cannot sign in |
| AC-18 | The only organizer tries to demote themselves | Rejected |
| AC-19 | Member opted out of new-meeting emails | No publish email; still receives reminders and changes |

## Open Questions

1. Should the host be able to see the waitlist, or only organizers?
2. Do we want a "+1 guest" option later, and would guests count toward capacity?
3. Is 48 hours the right reminder time, or should there also be a same-day reminder?
4. Should late-cancellation flags reset every year?
