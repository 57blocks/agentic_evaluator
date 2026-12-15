# Data Model: Pagegather

SQLite, file under `server/`. Times are UTC ISO 8601 text. Ids are random text (UUID).

## members (F-1, F-8)
| Field | Type | Notes |
|---|---|---|
| id | text PK | |
| email | text unique, lower-cased | invited address |
| display_name | text null | 2–40 chars when set |
| role | text | `member` \| `organizer` |
| active | integer | 1/0; deactivation blocks sign-in |
| notify_new_meetings | integer | default 1 |
| created_at | text | |

Rules: at least one active organizer always (`last_organizer` 409 on demote or deactivate of the last). Seeded organizer per DEC-004.
API `Member` maps 1:1 (`displayName`, `notifyNewMeetings`).

## login_tokens (F-1)
id, email, token_hash (SHA-256), created_at, expires_at (+15 min), used_at null. Counted per email per hour for rate limit.

## sessions (DEC-003)
id (opaque, random), member_id, created_at, expires_at (+60 days). Deleted on logout; ignored when the member is inactive.

## meetings (F-2, F-5)
| Field | Notes |
|---|---|
| id | |
| book_title (≤120), author (≤80, null) | |
| starts_at, duration_minutes (default 120) | start must be future on create |
| neighbourhood, address | address visible only to going members/organizers |
| capacity | 2–40 |
| host_id → members | host holds a seat |
| host_note (≤500, null) | |
| signup_opens_at (null), signup_closes_at | default `starts_at − 24h`; must be ≤ start |
| state | stored: `draft` \| `published` \| `cancelled` |
| created_at, published_at | |

API `status` = stored state, except `published` with `now ≥ starts_at + duration` → `past`.

State transitions: draft → published (publish) ; draft/published → cancelled (cancel; draft cancel not required); cancelled is terminal; past is derived.

## signups (F-3, F-4, F-6)
| Field | Notes |
|---|---|
| id, meeting_id, member_id | unique (meeting_id, member_id) active row |
| state | `going` \| `waitlisted` \| `cancelled` \| `removed` |
| seq | monotonically increasing; waitlist order by join time |
| joined_at | |
| ended_at, late | set on cancel; `late=1` when cancelled after sign-up closes |
| attended | 0/1, set by check-in |
| promoted_at | null unless promoted |

Derived outcomes: `attended` (attended=1), `missed` (going, attended=0, window closed), `cancelled` (state cancelled or removed, or meeting cancelled). Flag: ≥3 of {missed, late cancellation} in the member's last 10 sign-ups (by joined_at).

Seat invariants: `count(going) ≤ capacity` enforced inside each transaction (DEC-009); one active row per member per meeting; no two going rows overlapping in time for a member (checked in the same transaction).

## outbox (DEC-005)
id, to_email, type (`invitation` \| `sign_in_link` \| `meeting_published` \| `signed_up` \| `waitlisted` \| `promoted` \| `reminder` \| `meeting_changed` \| `meeting_cancelled` \| `removed`), meeting_id null, member_id null, link null, created_at. Read via `GET /api/dev/outbox` (non-production). The reminder de-dup uses (type=`reminder`, meeting_id, member_id).

## Traceability
| Entity | PRD / spec |
|---|---|
| members | F-1, F-8, F-9, AC-17, AC-18, AC-19 |
| login_tokens, sessions | F-1, AC-1, AC-2 |
| meetings | F-2, F-5, AC-3, AC-11–AC-15 |
| signups | F-3, F-4, F-6, F-9, AC-4–AC-10, AC-16 |
| outbox | F-7, DEC-005 |
