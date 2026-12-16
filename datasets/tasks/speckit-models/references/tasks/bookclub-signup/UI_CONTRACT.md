# UI Contract: Pagegather

Routes and `data-testid` anchors every build must provide. They are fixed:
add anchors freely, never rename or drop one. Wording, layout and styling are
free. Where an element repeats (a card, a row), the data attribute named with
it identifies the instance.

A signed-out visitor who opens any page except `/sign-in` and `/auth/verify`
is sent to `/sign-in`.

## `/sign-in` Sign in

- `signin-email-input`: the email `<input>`
- `signin-submit-button`: sends the link
- `signin-confirmation`: the "check your inbox" confirmation, shown after submitting, the same for every email

## `/auth/verify?token=…` Sign-in link target

Signs the visitor in with the token and goes to `/`. With a bad token it shows:

- `verify-error`: the link is invalid or expired; offers a way back to `/sign-in`

## `/` Upcoming meetings

- `meeting-list`: the container of the cards (rendered when there is at least one)
- `meetings-empty`: shown instead when there are no upcoming meetings
- `meeting-card`: one card, a link to the meeting's detail, with `data-meeting-id`
- `meeting-card-title`: the book title, inside the card
- `meeting-card-seats`: seats left, or the "full, waitlist open" text, inside the card
- `meeting-card-status`: my status inside the card, with `data-status` = `going` | `waitlisted` | `none`
- `nav-my-meetings-link`: link to `/my-meetings`
- `nav-profile-link`: link to `/profile`
- `nav-members-link`: link to `/members`; rendered for organizers only
- `new-meeting-button`: link to `/meetings/new`; rendered for organizers only

The three `nav-*` links are on every signed-in page.

## `/meetings/:meetingId` Meeting detail

- `meeting-title`: book title
- `meeting-neighbourhood`: neighbourhood
- `meeting-address`: full address; rendered only for members who are going and for organizers
- `meeting-seats`: seats left
- `meeting-my-status`: with `data-status` = `going` | `waitlisted` | `none`
- `signup-button`: rendered when I can take a seat
- `cancel-signup-button`: rendered when I am going
- `join-waitlist-button`: rendered when the meeting is full and I am neither going nor waitlisted
- `leave-waitlist-button`: rendered when I am waitlisted
- `waitlist-position`: my position, rendered when I am waitlisted; its text contains the number
- `attendee-name`: one per member going, first name only; rendered only when I am going or an organizer
- `meeting-error`: why the last action was refused
- `manage-attendees-link`: link to `/meetings/:meetingId/attendees`; organizers only
- `edit-meeting-link`: link to `/meetings/:meetingId/edit`; organizers only

## `/my-meetings` My meetings

- `my-upcoming-item`: one per upcoming meeting I am going to or waitlisted for, with `data-meeting-id` and `data-status` = `going` | `waitlisted`
- `my-past-item`: one per past meeting, with `data-meeting-id` and `data-outcome` = `attended` | `missed` | `cancelled`
- `my-meetings-empty`: shown when both lists are empty

## `/meetings/new` and `/meetings/:meetingId/edit` New / edit meeting (organizers)

- `meeting-form-title-input`
- `meeting-form-author-input`
- `meeting-form-starts-at-input`: an `<input type="datetime-local">`
- `meeting-form-duration-input`: minutes, an `<input type="number">`
- `meeting-form-neighbourhood-input`
- `meeting-form-address-input`
- `meeting-form-capacity-input`: an `<input type="number">`
- `meeting-form-host-select`: a `<select>` whose option values are member ids
- `meeting-form-host-note-textarea`
- `meeting-form-signup-closes-input`: an `<input type="datetime-local">`; empty means the default
- `meeting-form-save-button`: saves (a new meeting is saved as a draft)
- `meeting-form-publish-button`: saves and publishes; rendered while the meeting is a draft or new
- `meeting-form-error`: why saving was refused
- `meeting-cancel-button`: cancels the meeting; on the edit page of a published meeting

After a successful save or publish the page goes to the meeting's detail.

## `/meetings/:meetingId/attendees` Attendees (organizers)

- `going-row`: one per member going, with `data-member-id`
- `attendance-toggle`: an `<input type="checkbox">` inside a going row
- `remove-attendee-button`: inside a going row
- `waitlist-row`: one per waitlisted member, in waitlist order, with `data-member-id`
- `add-attendee-select`: a `<select>` whose option values are member ids
- `add-attendee-button`
- `member-flag`: inside a going row, rendered when the member is flagged
- `attendees-error`: why the last action was refused

## `/members` Members (organizers)

- `member-row`: one per member, with `data-member-id`
- `member-role`: inside the row, with `data-role` = `member` | `organizer`
- `member-flag`: inside the row, rendered when the member is flagged
- `member-role-button`: inside the row; promotes a member, demotes an organizer
- `member-deactivate-button`: inside the row of an active member
- `invite-emails-input`: one or more addresses, separated by commas or line breaks
- `invite-submit-button`
- `members-error`: why the last action was refused

A member who is not an organizer and opens `/members`, `/meetings/new`, an
edit page or an attendees page sees none of the anchors above and gets:

- `forbidden`: this page is for organizers

## `/profile` Profile

- `profile-name-input`
- `profile-email`: my email, read only
- `profile-notify-toggle`: an `<input type="checkbox">` for "new meeting published" emails
- `profile-save-button`
- `profile-saved`: shown after a successful save
- `profile-error`: why saving was refused
