# Data Model: Gearshelf (SQLite)

Timestamps: ISO 8601 UTC text. Days: `YYYY-MM-DD` text in workshop zone (DEC-007). IDs: text (UUID). Money: integer dollars (DEC-011). Response shapes are those of `contracts/api.md`.

## Tables
| Table | Key fields | Notes / rules |
|---|---|---|
| `members` | id, member_number (unique), first_name, last_name, email (unique, nullable-hidden by API), password_hash, role (`member|desk|coordinator|admin`), active, notify_due_tomorrow (default 1), failed_attempts, locked_until, created_at | FR-001–008, FR-047. Admin seeded (DEC-004). Deactivated: no sign-in, loans kept (FR-006). Deleted 24 months after deactivation unless open loan (FR-073). |
| `sessions` | id_hash, member_id, created_at, last_seen_at, expires_at | DEC-003, FR-005 |
| `auth_tokens` | token_hash, member_id, kind (`invite|reset|email_change`), expires_at (1 h for reset), used_at | single use, hashed (DEC-006) |
| `suspensions` | id, member_id, reason, starts_on, ends_on (nullable), source (`auto|manual`), lifted_at, lift_reason | At most one active (409 `already_suspended`). Ends via reconcile. |
| `categories` | id, name, parent_id (null or a root; max depth 2) | `too_deep`, `category_in_use` |
| `items` | id, asset_tag (unique, `AS-\d{5}`), name ≤80, category_id (leaf), tags (JSON/side table), description, replacement_value, loan_period_days, condition, status (`available|reserved|on_loan|under_repair|missing|retired`), shelf_location, available_after (inspection buffer), retired_at | status derived partly from reservations/loans; `highValue` = value ≥ threshold, `nextAvailableDate` computed |
| `item_kit_parts` | item_id, name, quantity, missing | unique (item_id, name) (DEC-011) |
| `item_photos` | id, item_id, file_path | ≤6, 5 MB |
| `reservations` | id, item_id, member_id, pickup_date, return_date, status (`pending_approval|confirmed|picked_up|cancelled|no_show|declined`), high_value (snapshot, FR-014), purpose_note, decline_reason, flagged_for_review, decided_by, decided_at, created_at | Overlap + 1-day buffer check in transaction (FR-019); high-value starts pending (FR-027); own-request approval refused (FR-030). Transitions: pending→confirmed/declined/cancelled/auto-cancelled; confirmed→picked_up/cancelled/no_show. |
| `loans` | id, item_id, member_id, reservation_id, checked_out_at, due_date, due_at, returned_at, status (`on_loan|overdue|returned|returned_incomplete|lost`), returned_late, extended, checkout_notes, return_condition, return_notes, checked_out_by, returned_by | Transitions: on_loan→overdue (closing time on due date)→returned/returned_incomplete/lost; on_loan→returned/returned_incomplete/lost. `canExtend` computed (FR-048–050). |
| `loan_missing_parts` | loan_id, part_name | FR-041 |
| `loan_photos` | id, loan_id, file_path | ≤3 per return |
| `settings` | key, value (JSON) | one row per PRD Settings row incl. opening hours, closed dates, workshop zone |
| `member_imports` | id, admin_id, rows (JSON preview), counts, confirmed_at, created_at | preview changes nothing; confirm once (`already_confirmed`) |
| `outbox` | id, to_member_id/to_email, type, link, reservation_id, loan_ids, created_at | DEC-005, one row per recipient |
| `reminder_log` | loan_id, kind, sent_at (unique pair) | de-duplicates reminders |
| `stock_count_sessions` / `stock_count_scans` | id, scope (all/category), status, started_by, closed_at / session_id, asset_tag, scanned_at | FR-066–067 (P1) |
| `repair_log` | id, item_id, note, entered_by, created_at, kind | FR-068 (P1) |
| `audit_log` | id, actor_id, at, action, target_type, target_id, detail | FR-070 (P1) |

## Key relationships
Member 1–* Reservation/Loan; Item 1–* Reservation/Loan, KitPart, Photo; Reservation 0..1–1 Loan; Category tree 2 levels; Member 0..1 active Suspension.

## Validation highlights
Passwords ≥10 chars; purpose note ≥20 chars for high-value; reservation within horizon, pickup/return on open days; ≤5 items (≤1 high-value) per member; checkout all-or-nothing; one extension, only within 2 days of due, capped to 14 days total.
