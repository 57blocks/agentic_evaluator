# API Contract (mirror of `_contracts/api-routes.json`)

Generated endpoint by endpoint from the authoritative JSON; `_contracts/api-routes.json` wins on any difference (Constitution III). 57 endpoints. Errors: DEC-009 `{ error: { code, message } }`.

## Shared types and notes

- All bodies are JSON unless an endpoint says otherwise. Timestamps are ISO 8601 strings in UTC. A Day is a "YYYY-MM-DD" string and means a day in the workshop's time zone (DEC-007).
- auth: public = no session needed; member = any signed-in active person, whatever their role; desk = a desk volunteer, coordinator or admin; coordinator = a coordinator or admin; admin = an admin.
- Errors follow DEC-009: { error: { code, message } }. errorCodes lists the codes a client relies on. Any endpoint that is not public answers 401 without a session and 403 to a role its auth line excludes.
- A build may add fields to a response; it never renames or drops one listed here.
- Role = "member" | "desk" | "coordinator" | "admin"
- Suspension = { reason: string; startsOn: Day; endsOn: Day | null }. endsOn null: suspended until someone lifts it.
- Member = { id: string; memberNumber: string; firstName: string; lastName: string; email: string | null; role: Role; active: boolean; suspension: Suspension | null; notifyDueTomorrow: boolean }. suspension is null when the member is not suspended now. email is null wherever the PRD hides it from the caller.
- Category = { id: string; name: string; parentId: string | null }
- KitPart = { name: string; quantity: number; missing: boolean }. missing: recorded on the item as missing.
- Item = { id: string; assetTag: string; name: string; categoryId: string; tags: string[]; description: string | null; photos: { id: string; url: string }[]; kitContents: KitPart[]; replacementValue: number; loanPeriodDays: number; condition: "good" | "worn" | "needs_repair"; status: "available" | "reserved" | "on_loan" | "under_repair" | "missing" | "retired"; shelfLocation: string | null; highValue: boolean; nextAvailableDate: Day | null }
- ItemInput = { assetTag: string; name: string; categoryId: string; tags?: string[]; description?: string | null; kitContents?: { name: string; quantity: number; missing?: boolean }[]; replacementValue: number; loanPeriodDays?: number; condition?: "good" | "worn" | "needs_repair"; shelfLocation?: string | null }. loanPeriodDays defaults to the default loan period, condition to "good".
- CatalogGroup = { name: string; categoryId: string; total: number; available: number; highValue: boolean; loanPeriodDays: number; itemIds: string[]; photoUrl: string | null }. One per name and category; total and itemIds leave out what the PRD hides from members.
- Reservation = { id: string; itemId: string; itemName: string; assetTag: string; memberId: string; pickupDate: Day; returnDate: Day; status: "pending_approval" | "confirmed" | "picked_up" | "cancelled" | "no_show" | "declined"; highValue: boolean; purposeNote: string | null; declineReason: string | null; flaggedForReview: boolean; createdAt: string }. highValue is as it was when the reservation was made.
- Loan = { id: string; itemId: string; itemName: string; assetTag: string; memberId: string; reservationId: string | null; checkedOutAt: string; dueDate: Day; dueAt: string; returnedAt: string | null; status: "on_loan" | "overdue" | "returned" | "returned_incomplete" | "lost"; returnedLate: boolean; extended: boolean; canExtend: boolean; checkoutNotes: string | null; returnCondition: "good" | "worn" | "needs_repair" | null; returnNotes: string | null; missingParts: string[]; photos: { id: string; url: string }[] }. dueAt is closing time on dueDate. returnedLate: the return counted as a late return. canExtend: the borrower could extend it right now.
- OpeningHours = { mon: DayHours; tue: DayHours; wed: DayHours; thu: DayHours; fri: DayHours; sat: DayHours; sun: DayHours } where DayHours = { opens: "HH:MM"; closes: "HH:MM" } | null (null: closed that weekday).
- Settings = { highValueThreshold: number; defaultLoanPeriodDays: number; maxTotalDaysOut: number; reservationHorizonDays: number; inspectionBufferDays: number; itemsPerMember: number; highValueItemsPerMember: number; lateGraceDays: number; lateReturnsBeforeSuspension: number; lateReturnsWindowDays: number; suspensionLengthDays: number; daysOverdueBeforeLost: number; openingHours: OpeningHours; closedDates: Day[] }. One field per row of the PRD's Settings table. A change applies to what happens after it.
- ImportRow = { line: number; memberNumber: string; firstName: string; lastName: string; email: string }
- P1 features F-15 (reports) and F-16 (audit log) have no fixed contract: add routes under /api/reports and /api/audit-log as they need.

## Endpoints

### 1. `POST /api/auth/login`

- **Auth**: public
- **prdJustification**: F-01. Starts the session (sets the cookie). Five failed attempts lock the account for 15 minutes.
- **requestSchema**: { email: string; password: string }
- **responseSchema**: { member: Member }
- **errorCodes**: {"401": ["invalid_credentials"], "429": ["account_locked"]}

### 2. `POST /api/auth/logout`

- **Auth**: member
- **prdJustification**: F-01
- **requestSchema**: none
- **responseSchema**: { ok: true }

### 3. `POST /api/auth/request-link`

- **Auth**: public
- **prdJustification**: F-01; AC-01 (request a new link). Emails a fresh set-password link: type invitation to a member who has not set a password yet, password_reset otherwise. Answers the same whether or not the email belongs to an active member.
- **requestSchema**: { email: string }
- **responseSchema**: { ok: true }
- **errorCodes**: {"400": ["invalid_email"]}

### 4. `POST /api/auth/set-password`

- **Auth**: public
- **prdJustification**: F-01; AC-01. Takes the token of an invitation or password-reset link (DEC-006), sets the password and starts the session.
- **requestSchema**: { token: string; password: string }
- **responseSchema**: { member: Member }
- **errorCodes**: {"400": ["invalid_token", "expired_token", "weak_password"]}

### 5. `GET /api/me`

- **Auth**: member
- **prdJustification**: Account page; who is signed in
- **requestSchema**: none
- **responseSchema**: Member

### 6. `PATCH /api/me`

- **Auth**: member
- **prdJustification**: Account page: the one notification a member can turn off
- **requestSchema**: { notifyDueTomorrow?: boolean }
- **responseSchema**: Member

### 7. `GET /api/me/loans`

- **Auth**: member
- **prdJustification**: F-07 My loans: current = my open loans; reservations = my reservations not yet picked up, cancelled, declined or missed; history = my closed loans, newest first
- **requestSchema**: none
- **responseSchema**: { current: Loan[]; reservations: Reservation[]; history: Loan[] }

### 8. `GET /api/calendar`

- **Auth**: member
- **prdJustification**: Reserve page date picker; DEC-007. The workshop's today and, from today on, one entry per day: whether it is open (opening days and closed dates) and its hours.
- **requestSchema**: query: days?: number (default 30, at most 90)
- **responseSchema**: { today: Day; timeZone: string; days: { date: Day; open: boolean; opensAt: string | null; closesAt: string | null }[] }

### 9. `GET /api/categories`

- **Auth**: member
- **prdJustification**: F-02 category filter; Categories and tags page
- **requestSchema**: none
- **responseSchema**: { categories: Category[] }

### 10. `POST /api/categories`

- **Auth**: coordinator
- **prdJustification**: F-11: the category tree has two levels
- **requestSchema**: { name: string; parentId?: string | null }
- **responseSchema**: Category (201)
- **errorCodes**: {"400": ["invalid_category", "too_deep"]}

### 11. `PATCH /api/categories/:categoryId`

- **Auth**: coordinator
- **prdJustification**: F-11: rename a category
- **requestSchema**: { name: string }
- **responseSchema**: Category
- **errorCodes**: {"400": ["invalid_category"], "404": ["not_found"]}

### 12. `DELETE /api/categories/:categoryId`

- **Auth**: coordinator
- **prdJustification**: F-11: remove a category nothing uses
- **requestSchema**: none
- **responseSchema**: { ok: true }
- **errorCodes**: {"409": ["category_in_use"]}

### 13. `GET /api/catalog`

- **Auth**: member
- **prdJustification**: F-02: items grouped by name and category, with how many are available; search matches name, tags and description; groups with something available come first. available=true keeps only groups with something available.
- **requestSchema**: query: search?: string; categoryId?: string; available?: "true"
- **responseSchema**: { groups: CatalogGroup[] }

### 14. `GET /api/items/:itemId`

- **Auth**: member
- **prdJustification**: F-03 item detail. unavailable lists the day ranges on which the item cannot be reserved. An item the PRD hides from members answers 404 to them.
- **requestSchema**: none
- **responseSchema**: Item & { unavailable: { from: Day; to: Day }[] }
- **errorCodes**: {"404": ["not_found"]}

### 15. `GET /api/items`

- **Auth**: coordinator
- **prdJustification**: Items page: every item in every status. search matches asset tag, name, tags and description.
- **requestSchema**: query: search?: string; status?: string; categoryId?: string
- **responseSchema**: { items: Item[] }

### 16. `POST /api/items`

- **Auth**: coordinator
- **prdJustification**: F-11: add an item; the PRD's item field rules
- **requestSchema**: ItemInput
- **responseSchema**: Item (201)
- **errorCodes**: {"400": ["invalid_item"], "409": ["duplicate_asset_tag"]}

### 17. `PATCH /api/items/:itemId`

- **Auth**: coordinator
- **prdJustification**: F-11: edit an item, including recording a kit part as missing or found (kitContents replaces the whole list)
- **requestSchema**: Partial<ItemInput>
- **responseSchema**: Item
- **errorCodes**: {"400": ["invalid_item"], "404": ["not_found"], "409": ["duplicate_asset_tag"]}

### 18. `POST /api/items/:itemId/retire`

- **Auth**: coordinator
- **prdJustification**: F-11; AC-31
- **requestSchema**: none
- **responseSchema**: Item
- **errorCodes**: {"409": ["item_in_use", "already_retired"]}

### 19. `POST /api/items/:itemId/photos`

- **Auth**: coordinator
- **prdJustification**: F-03 / F-11: up to 6 photos, 5 MB each. multipart/form-data with one file field named photo.
- **requestSchema**: multipart: photo
- **responseSchema**: Item (201)
- **errorCodes**: {"400": ["invalid_photo", "too_many_photos", "photo_too_large"]}

### 20. `DELETE /api/items/:itemId/photos/:photoId`

- **Auth**: coordinator
- **prdJustification**: F-11: remove a photo
- **requestSchema**: none
- **responseSchema**: Item

### 21. `POST /api/reservations`

- **Auth**: member
- **prdJustification**: F-04; F-10; AC-02 to AC-07, AC-26. Either itemId (that item) or name and categoryId (a catalog group: the system picks an item of it that is free). returnDate is computed by the server.
- **requestSchema**: { itemId?: string; name?: string; categoryId?: string; pickupDate: Day; purposeNote?: string }
- **responseSchema**: Reservation (201)
- **errorCodes**: {"400": ["invalid_reservation", "purpose_note_required"], "404": ["not_found"], "409": ["outside_horizon", "closed_day", "item_unavailable", "item_limit", "high_value_limit", "suspended"]}

### 22. `GET /api/reservations/:reservationId`

- **Auth**: member
- **prdJustification**: F-07: one reservation, for the member who made it and for desk, coordinators and admins
- **requestSchema**: none
- **responseSchema**: Reservation
- **errorCodes**: {"404": ["not_found"]}

### 23. `POST /api/reservations/:reservationId/cancel`

- **Auth**: member
- **prdJustification**: F-04: the member who made it cancels before pickup
- **requestSchema**: none
- **responseSchema**: Reservation
- **errorCodes**: {"404": ["not_found"], "409": ["not_cancellable"]}

### 24. `GET /api/approvals`

- **Auth**: coordinator
- **prdJustification**: F-10 Approvals page: reservations pending approval, with the member and their history
- **requestSchema**: none
- **responseSchema**: { approvals: (Reservation & { member: Member; memberHistory: { loans: number; lateReturns: number } })[] }

### 25. `POST /api/reservations/:reservationId/approve`

- **Auth**: coordinator
- **prdJustification**: F-10; AC-08
- **requestSchema**: none
- **responseSchema**: Reservation
- **errorCodes**: {"409": ["own_request", "not_pending"]}

### 26. `POST /api/reservations/:reservationId/decline`

- **Auth**: coordinator
- **prdJustification**: F-10: declining needs a reason, which the member sees
- **requestSchema**: { reason: string }
- **responseSchema**: Reservation
- **errorCodes**: {"400": ["reason_required"], "409": ["own_request", "not_pending"]}

### 27. `GET /api/desk/home`

- **Auth**: desk
- **prdJustification**: Desk home: today's pickups, today's due returns, the overdue list
- **requestSchema**: none
- **responseSchema**: { pickupsToday: Reservation[]; dueToday: Loan[]; overdue: Loan[] }

### 28. `GET /api/desk/members/:memberNumber`

- **Auth**: desk
- **prdJustification**: F-05 step 1: the member behind a scanned member number, with their current loans; AC-33
- **requestSchema**: none
- **responseSchema**: Member & { loans: Loan[] }
- **errorCodes**: {"404": ["not_found"]}

### 29. `GET /api/desk/items/:assetTag`

- **Auth**: desk
- **prdJustification**: F-05 step 2 and F-06 step 1: the item behind a scanned asset tag, its open loan with the borrower, and its coming reservations
- **requestSchema**: none
- **responseSchema**: { item: Item; loan: (Loan & { borrower: { id: string; memberNumber: string; firstName: string; lastName: string } }) | null; reservations: Reservation[] }
- **errorCodes**: {"404": ["not_found"]}

### 30. `POST /api/desk/checkout`

- **Auth**: desk
- **prdJustification**: F-05; AC-11 to AC-16. One visit: every item goes on loan or none does (DEC-010). A reserved item is matched to the member's reservation; an unreserved one becomes a walk-in loan. kitChecked holds the names of the kit parts ticked.
- **requestSchema**: { memberNumber: string; items: { assetTag: string; kitChecked?: string[]; notes?: string }[] }
- **responseSchema**: { loans: Loan[] } (201)
- **errorCodes**: {"400": ["invalid_checkout"], "404": ["member_not_found", "item_not_found"], "409": ["member_suspended", "member_inactive", "item_limit", "item_unavailable", "already_on_loan", "reserved_by_other", "own_checkout", "approval_required", "kit_incomplete"]}

### 31. `POST /api/desk/returns`

- **Auth**: desk
- **prdJustification**: F-06; AC-17, AC-18, AC-19, AC-27. kitReturned holds the names of the kit parts ticked as returned.
- **requestSchema**: { assetTag: string; kitReturned?: string[]; condition: "good" | "worn" | "needs_repair"; notes?: string; inspectedNow?: boolean }
- **responseSchema**: { loan: Loan; item: Item }
- **errorCodes**: {"400": ["invalid_return"], "404": ["item_not_found"], "409": ["not_on_loan"]}

### 32. `GET /api/loans`

- **Auth**: desk
- **prdJustification**: Look up loans by member, item or status
- **requestSchema**: query: memberId?: string; itemId?: string; status?: string
- **responseSchema**: { loans: Loan[] }

### 33. `GET /api/loans/:loanId`

- **Auth**: member
- **prdJustification**: Loan detail page, for the borrower and for desk, coordinators and admins
- **requestSchema**: none
- **responseSchema**: Loan
- **errorCodes**: {"404": ["not_found"]}

### 34. `POST /api/loans/:loanId/extend`

- **Auth**: member
- **prdJustification**: F-08; AC-20 to AC-23. The borrower asks; the answer is immediate.
- **requestSchema**: none
- **responseSchema**: Loan
- **errorCodes**: {"404": ["not_found"], "409": ["too_early", "already_extended", "reserved_by_other", "overdue", "suspended", "high_value", "not_open"]}

### 35. `PATCH /api/loans/:loanId`

- **Auth**: coordinator
- **prdJustification**: Permissions: change a due date manually
- **requestSchema**: { dueDate: Day }
- **responseSchema**: Loan
- **errorCodes**: {"400": ["invalid_due_date"], "409": ["not_open"]}

### 36. `POST /api/loans/:loanId/mark-lost`

- **Auth**: coordinator
- **prdJustification**: F-09: a coordinator marks a loan Lost before it happens by itself
- **requestSchema**: none
- **responseSchema**: Loan
- **errorCodes**: {"409": ["not_open"]}

### 37. `POST /api/loans/:loanId/photos`

- **Auth**: desk
- **prdJustification**: F-06: up to 3 photos with a return. multipart/form-data with one file field named photo.
- **requestSchema**: multipart: photo
- **responseSchema**: Loan (201)
- **errorCodes**: {"400": ["invalid_photo", "too_many_photos", "photo_too_large"]}

### 38. `GET /api/members`

- **Auth**: desk
- **prdJustification**: Member lookup and Members page: search by name, email or member number; AC-33
- **requestSchema**: query: search?: string
- **responseSchema**: { members: Member[] }

### 39. `GET /api/members/:memberId`

- **Auth**: desk
- **prdJustification**: Member lookup: one member with their current loans; AC-33
- **requestSchema**: none
- **responseSchema**: Member & { loans: Loan[] }
- **errorCodes**: {"404": ["not_found"]}

### 40. `PATCH /api/members/:memberId`

- **Auth**: admin
- **prdJustification**: Members page: role assignment
- **requestSchema**: { role: Role }
- **responseSchema**: Member
- **errorCodes**: {"400": ["invalid_role"], "404": ["not_found"]}

### 41. `POST /api/members/import/preview`

- **Auth**: admin
- **prdJustification**: F-12; AC-29, AC-30. csv is the file's text, first line the header member_number,first_name,last_name,email,status. Changes nothing. line is the row's line number in the file (the header is line 1).
- **requestSchema**: { csv: string; fullSync?: boolean }
- **responseSchema**: { importId: string; toCreate: ImportRow[]; toUpdate: ImportRow[]; toDeactivate: { memberNumber: string; firstName: string; lastName: string }[]; errors: { line: number; memberNumber: string | null; reason: string }[] }
- **errorCodes**: {"400": ["invalid_csv", "file_too_large"]}

### 42. `POST /api/members/import/:importId/confirm`

- **Auth**: admin
- **prdJustification**: F-12: applies a previewed import, once
- **requestSchema**: none
- **responseSchema**: { created: number; updated: number; deactivated: number; errors: number }
- **errorCodes**: {"404": ["not_found"], "409": ["already_confirmed"]}

### 43. `GET /api/suspensions`

- **Auth**: coordinator
- **prdJustification**: Suspensions page: members suspended now
- **requestSchema**: none
- **responseSchema**: { members: Member[] }

### 44. `POST /api/members/:memberId/suspension`

- **Auth**: coordinator
- **prdJustification**: F-09: suspend a member manually with a reason and an end date
- **requestSchema**: { reason: string; endsOn: Day }
- **responseSchema**: Member
- **errorCodes**: {"400": ["invalid_suspension"], "409": ["already_suspended"]}

### 45. `POST /api/members/:memberId/suspension/lift`

- **Auth**: coordinator
- **prdJustification**: F-09: lift a suspension early, with a reason
- **requestSchema**: { reason: string }
- **responseSchema**: Member
- **errorCodes**: {"400": ["reason_required"], "409": ["not_suspended"]}

### 46. `GET /api/settings`

- **Auth**: admin
- **prdJustification**: Settings page
- **requestSchema**: none
- **responseSchema**: Settings

### 47. `PATCH /api/settings`

- **Auth**: admin
- **prdJustification**: Settings page: loan rules, thresholds, opening hours, closed dates
- **requestSchema**: Partial<Settings>
- **responseSchema**: Settings
- **errorCodes**: {"400": ["invalid_settings"]}

### 48. `POST /api/stock-counts`

- **Auth**: coordinator, and whoever else the PRD lets run a stock count
- **prdJustification**: F-13 (P1): start a session for the whole inventory (empty body), one category, or one shelf prefix. Only one session is open at a time.
- **requestSchema**: { categoryId?: string; shelfPrefix?: string }
- **responseSchema**: { id: string; status: "open"; expected: number } (201)
- **errorCodes**: {"409": ["session_open"]}

### 49. `POST /api/stock-counts/:countId/scans`

- **Auth**: coordinator, and whoever else the PRD lets run a stock count
- **prdJustification**: F-13 (P1): one scan; an unknown tag is recorded, not refused
- **requestSchema**: { assetTag: string }
- **responseSchema**: { assetTag: string; known: boolean } (201)
- **errorCodes**: {"409": ["session_closed"]}

### 50. `POST /api/stock-counts/:countId/close`

- **Auth**: coordinator, and whoever else the PRD lets run a stock count
- **prdJustification**: F-13 (P1); AC-32. Closes the session and returns the discrepancy report. Changes no item.
- **requestSchema**: none
- **responseSchema**: { id: string; status: "closed"; notSeen: Item[]; wrongShelf: Item[]; seenOnLoan: Item[]; unknownTags: string[] }
- **errorCodes**: {"409": ["session_closed"]}

### 51. `POST /api/items/:itemId/repair`

- **Auth**: coordinator
- **prdJustification**: F-14 (P1): move an item to Under repair with a note
- **requestSchema**: { note: string }
- **responseSchema**: Item

### 52. `POST /api/items/:itemId/return-to-service`

- **Auth**: coordinator
- **prdJustification**: F-14 (P1): set the condition and make the item Available
- **requestSchema**: { condition: "good" | "worn" }
- **responseSchema**: Item

### 53. `GET /api/items/:itemId/repair-log`

- **Auth**: coordinator
- **prdJustification**: F-14 (P1)
- **requestSchema**: none
- **responseSchema**: { entries: { id: string; date: Day; by: string; work: string; cost: number | null; partsReplaced: string | null }[] }

### 54. `POST /api/items/:itemId/repair-log`

- **Auth**: coordinator
- **prdJustification**: F-14 (P1)
- **requestSchema**: { work: string; cost?: number | null; partsReplaced?: string | null }
- **responseSchema**: { id: string; date: Day; by: string; work: string; cost: number | null; partsReplaced: string | null } (201)

### 55. `GET /api/dev/outbox`

- **Auth**: public
- **prdJustification**: DEC-005. Development only: not in production. Oldest first; ?to= filters by recipient. One row per recipient. reservationId and loanIds name what the email is about: reservationId is set on reservation_confirmed, reservation_declined, reservation_auto_cancelled, approval_needed and approval_timed_out; loanIds holds the loan or loans on checkout_receipt (every loan of the visit), due_tomorrow, due_today, overdue_reminder, returned_incomplete, needs_repair and loan_lost. Otherwise null / empty.
- **requestSchema**: query: to?: string
- **responseSchema**: { emails: { id: string; to: string; type: "invitation" | "password_reset" | "email_change_confirmation" | "reservation_confirmed" | "reservation_declined" | "reservation_auto_cancelled" | "approval_needed" | "approval_timed_out" | "checkout_receipt" | "due_tomorrow" | "due_today" | "overdue_reminder" | "returned_incomplete" | "needs_repair" | "suspension_started" | "suspension_ended" | "loan_lost"; link: string | null; reservationId: string | null; loanIds: string[]; createdAt: string }[] }

### 56. `POST /api/dev/loans/:loanId/age`

- **Auth**: public
- **prdJustification**: DEC-008. Development only: not in production. Moves this loan's stored dates and times days whole days into the past.
- **requestSchema**: { days: number }
- **responseSchema**: { ok: true }
- **errorCodes**: {"400": ["invalid_days"], "404": ["not_found"]}

### 57. `POST /api/dev/reservations/:reservationId/age`

- **Auth**: public
- **prdJustification**: DEC-008. Development only: not in production. Moves this reservation's stored dates and times days whole days into the past.
- **requestSchema**: { days: number }
- **responseSchema**: { ok: true }
- **errorCodes**: {"400": ["invalid_days"], "404": ["not_found"]}
