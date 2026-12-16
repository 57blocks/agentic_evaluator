# UI Contract (pointer)

Source of truth: `/UI_CONTRACT.md` (unchanged). Routes: `/sign-in`, `/auth/verify`, `/`, `/meetings/:meetingId`, `/my-meetings`, `/meetings/new`, `/meetings/:meetingId/edit`, `/meetings/:meetingId/attendees`, `/members`, `/profile`.

Implementation notes (nothing here renames or drops an anchor):
- A route guard sends signed-out visitors to `/sign-in` for every route except `/sign-in` and `/auth/verify`.
- The three `nav-*` links are rendered by one `Nav` component on every signed-in page; `nav-members-link` and `new-meeting-button` only for organizers.
- Organizer pages render only the `forbidden` element for non-organizers (the API's 403 also backs this).
- Repeated elements carry `data-meeting-id`, `data-member-id`, `data-status`, `data-outcome`, `data-role` exactly as in the contract.
- `datetime-local` values are interpreted in `CLUB_TIME_ZONE` and sent as UTC ISO strings.
- Component tests select by `data-testid` only.
