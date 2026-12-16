# UI Contract: Gearshelf

Routes and `data-testid` anchors every build must provide. They are fixed:
add anchors freely, never rename or drop one. Wording, layout and styling are
free. Where an element repeats (a card, a row), the data attribute named with
it identifies the instance. Dates in data attributes are `YYYY-MM-DD`
(DEC-007).

A signed-out visitor who opens any page except `/sign-in`, `/forgot-password`
and `/set-password` is sent to `/sign-in`.

A signed-in person who opens a page their role may not use sees none of that
page's anchors and gets:

- `forbidden`: this page is not for your role

That applies to every `/desk…` page (for members) and to the `/manage/…`
pages (each says below who it is for).

## `/sign-in` Sign in

- `signin-email-input`
- `signin-password-input`
- `signin-submit-button`
- `signin-error`: why signing in was refused
- `forgot-password-link`: link to `/forgot-password`

After signing in the page goes to `/`.

## `/forgot-password` Ask for a new link

- `forgot-email-input`
- `forgot-submit-button`
- `forgot-confirmation`: shown after submitting, the same for every email

## `/set-password?token=…` Invitation and password-reset link target

- `set-password-input`: the new password, an `<input type="password">`
- `set-password-submit-button`
- `set-password-error`: the password was refused, or the link is invalid or
  expired (shown on opening the page or after submitting); offers a way to
  `/forgot-password`

After a successful submit the visitor is signed in and the page goes to `/`.

## On every signed-in page

- `nav-catalog-link`: link to `/`
- `nav-my-loans-link`: link to `/my-loans`
- `nav-account-link`: link to `/account`
- `nav-desk-link`: link to `/desk`; rendered for desk volunteers, coordinators and admins
- `nav-manage-link`: link to `/manage/items`; rendered for coordinators and admins
- `sign-out-button`

## `/` Catalog

- `catalog-search-input`: searches as the visitor types or on Enter
- `catalog-category-select`: a `<select>` whose option values are category ids (and an empty value for all)
- `catalog-available-toggle`: an `<input type="checkbox">`, only groups with something available
- `catalog-card`: one per group of items sharing a name and category, a link to the detail of one of its items, with `data-name` (the item name) and `data-category-id`
- `catalog-card-availability`: inside the card, with `data-available` and `data-total` (numbers)
- `catalog-empty`: shown instead when nothing matches

## `/items/:itemId` Item detail

- `item-name`
- `item-description`
- `item-condition`: with `data-condition` = `good` | `worn` | `needs_repair`
- `item-loan-period`: with `data-days`
- `item-kit-part`: one per kit part
- `item-high-value`: rendered when the item is high-value
- `item-next-available`: the next available date
- `reserve-button`: link to `/items/:itemId/reserve`
- `item-not-found`: shown instead of all the above when there is no such item for this visitor

## `/items/:itemId/reserve` Reserve

- `reserve-pickup-date-input`: an `<input type="date">`
- `reserve-return-date`: the return date for the chosen pickup date, with `data-date`; rendered once a pickup date is chosen
- `reserve-purpose-textarea`: the purpose note; rendered at least when the item is high-value
- `reserve-submit-button`
- `reserve-error`: why the reservation was refused
- `suspension-notice`: rendered while I am suspended, with `data-ends-on` = the day the suspension ends, or `none` when it has no end date

After a successful reservation the page goes to `/my-loans`.

## `/my-loans` My loans

- `my-loans-tab-current`, `my-loans-tab-reservations`, `my-loans-tab-history`: the three tabs; clicking one shows its rows
- `my-loan-row`: Current tab, one per open loan, a link to `/loans/:loanId`, with `data-loan-id` and `data-status` = `on_loan` | `overdue`
- `my-reservation-row`: Reservations tab, one per reservation, with `data-reservation-id` and `data-status` (a reservation status of the API)
- `cancel-reservation-button`: inside a reservation row that can still be cancelled
- `my-history-row`: History tab, one per closed loan, a link to `/loans/:loanId`, with `data-loan-id` and `data-status` = `returned` | `returned_incomplete` | `lost`
- `my-loans-empty`: shown in a tab that has no rows
- `my-loans-error`: why the last action was refused

## `/loans/:loanId` Loan detail

- `loan-item-name`
- `loan-status`: with `data-status` (a loan status of the API)
- `loan-due-date`: with `data-date`
- `extend-button`: rendered only while the loan can be extended now
- `loan-error`: why the extension was refused
- `loan-checkout-notes`: condition notes at checkout, when there are any
- `loan-return-notes`: condition and notes at return, when returned

## `/account` Account

- `account-name`
- `account-email`
- `account-member-number`
- `suspension-notice`: rendered while I am suspended, with `data-ends-on` as on the Reserve page
- `account-due-reminder-toggle`: an `<input type="checkbox">` for the "due tomorrow" reminder; a change is saved when it is made
- `account-error`: why saving was refused

## `/desk` Desk home (desk volunteers, coordinators, admins)

- `desk-scan-input`: a member number opens `/desk/checkout` for that member; the asset tag of an item on loan opens `/desk/return` for it
- `desk-pickup-row`: one per reservation to be picked up today, with `data-reservation-id`
- `desk-due-row`: one per loan due today, with `data-loan-id`
- `desk-overdue-row`: one per overdue loan, with `data-loan-id`
- `desk-checkout-link`: link to `/desk/checkout`
- `desk-return-link`: link to `/desk/return`
- `desk-members-link`: link to `/desk/members`

## `/desk/checkout` Checkout (desk volunteers, coordinators, admins)

- `checkout-member-input`: the member number; Enter loads the member
- `checkout-member-name`: the loaded member's name
- `checkout-member-suspended`: rendered when the loaded member is suspended
- `checkout-item-input`: an asset tag; Enter adds the item to this visit
- `checkout-item-row`: one per item of this visit, with `data-asset-tag`
- `kit-part-checkbox`: inside an item row, an `<input type="checkbox">` per kit part, with `data-part-name`; unticked to begin with, except parts already recorded missing, which have no checkbox
- `checkout-item-notes-input`: inside an item row
- `checkout-item-remove-button`: inside an item row
- `checkout-confirm-button`: confirms the visit
- `checkout-error`: why adding an item or confirming was refused
- `checkout-done`: shown after a confirmed checkout

## `/desk/return` Return (desk volunteers, coordinators, admins)

- `return-item-input`: an asset tag; Enter loads the open loan
- `return-borrower-name`
- `return-due-date`: with `data-date`
- `kit-part-checkbox`: an `<input type="checkbox">` per kit part to come back, with `data-part-name`; unticked to begin with
- `return-condition-select`: a `<select>` with the values `good`, `worn`, `needs_repair`
- `return-notes-input`
- `return-inspected-checkbox`: an `<input type="checkbox">` for "inspected now"
- `return-photo-input`: an `<input type="file">`
- `return-confirm-button`
- `return-error`: why loading the item or confirming was refused
- `return-done`: shown after a confirmed return

## `/desk/members` Member lookup (desk volunteers, coordinators, admins)

- `member-search-input`: name, email or member number; searches as typed or on Enter
- `member-result`: one per member found, with `data-member-id`
- `member-result-name`, `member-result-number`: inside a result
- `member-result-email`: inside a result; rendered only to those the PRD lets see a member's email address
- `member-result-suspended`: inside a result, rendered when the member is suspended
- `member-result-loan`: inside a result, one per current loan, with `data-loan-id`

## `/manage/approvals` Approvals (coordinators, admins)

- `approval-row`: one per reservation pending approval, with `data-reservation-id`
- `approve-button`: inside the row
- `decline-reason-input`: inside the row
- `decline-button`: inside the row; declines with the reason typed in the row
- `approvals-empty`: shown when nothing is pending
- `approvals-error`: why the last action was refused

## `/manage/items` Items (coordinators, admins)

- `items-search-input`
- `item-row`: one per item, a link to its editor, with `data-item-id` and `data-asset-tag`
- `item-row-status`: inside the row, with `data-status` (an item status of the API)
- `new-item-button`: link to `/manage/items/new`
- `manage-approvals-link`, `manage-categories-link`, `manage-suspensions-link`: links to those pages; on every `/manage/…` page
- `manage-members-link`, `manage-settings-link`: links to those pages; on every `/manage/…` page, rendered for admins only

## `/manage/items/new` and `/manage/items/:itemId/edit` Item editor (coordinators, admins)

- `item-form-asset-tag-input`
- `item-form-name-input`
- `item-form-category-select`: a `<select>` whose option values are the ids of the categories an item can be put in
- `item-form-tags-input`: tags separated by commas
- `item-form-description-textarea`
- `item-form-value-input`: replacement value in dollars, an `<input type="number">`
- `item-form-loan-period-input`: days, an `<input type="number">`
- `item-form-condition-select`: a `<select>` with the values `good`, `worn`, `needs_repair`
- `item-form-shelf-input`
- `item-form-kit-add-button`: adds an empty kit row
- `item-form-kit-row`: one per kit part, holding `item-form-kit-name-input`, `item-form-kit-quantity-input` (an `<input type="number">`), `item-form-kit-missing-checkbox` and `item-form-kit-remove-button`
- `item-form-photo-input`: an `<input type="file">`
- `item-form-save-button`
- `item-form-error`: why saving or retiring was refused
- `item-retire-button`: on the edit page of an item that is not retired
- `item-print-label-button`: on the edit page; opens a printable barcode label for the asset tag

After a successful save the page goes to `/manage/items`.

## `/manage/categories` Categories and tags (coordinators, admins)

- `category-row`: one per category, with `data-category-id` and `data-parent-id` (empty for a top-level one)
- `category-name-input`, `category-parent-select` (option values are top-level category ids, empty for none), `category-add-button`
- `categories-error`: why the last action was refused

## `/manage/suspensions` Suspensions (coordinators, admins)

- `suspension-row`: one per suspended member, with `data-member-id` and `data-ends-on` (as `suspension-notice`)
- `suspension-lift-reason-input`: inside the row
- `suspension-lift-button`: inside the row; lifts with the reason typed in the row
- `suspend-member-number-input`, `suspend-reason-input`, `suspend-end-date-input` (an `<input type="date">`), `suspend-submit-button`: suspend a member manually
- `suspensions-error`: why the last action was refused

## `/manage/members` Members (admins)

- `members-search-input`
- `member-row`: one per member, with `data-member-id`
- `member-role-select`: inside the row, a `<select>` with the values `member`, `desk`, `coordinator`, `admin`; a change is saved when it is made
- `import-file-input`: an `<input type="file">` taking a `.csv` file
- `import-full-sync-checkbox`: an `<input type="checkbox">`
- `import-preview-button`: shows the preview of the chosen file
- `import-preview`: the preview, holding `import-create-count`, `import-update-count`, `import-deactivate-count` and `import-error-count`, each with `data-count`
- `import-error-row`: one per rejected row, inside the preview
- `import-confirm-button`: applies the previewed import
- `import-done`: shown after a confirmed import
- `members-error`: why the last action was refused

## `/manage/settings` Settings (admins)

- `settings-threshold-input`, `settings-default-loan-period-input`, `settings-max-days-out-input`, `settings-horizon-input`, `settings-buffer-input`, `settings-items-per-member-input`, `settings-high-value-per-member-input`: each an `<input type="number">`
- `settings-closed-dates-input`: closed dates, one `YYYY-MM-DD` per line
- `settings-hours-row`: one per weekday, with `data-day` = `mon` … `sun`
- `settings-save-button`
- `settings-saved`: shown after a successful save
- `settings-error`: why saving was refused

## P1 pages

Their routes are fixed, their anchors are free: `/stock-count`,
`/manage/maintenance`, `/manage/reports`, `/manage/audit-log`. Each is open
to the roles the PRD gives it.
