# UI Contract (reference to `UI_CONTRACT.md`)

`UI_CONTRACT.md` at the repository root is authoritative and is not copied here (Constitution III); every `data-testid` listed there MUST be rendered exactly as named. This file only maps routes to roles and the API they use.

| Route | Roles | Primary API |
|---|---|---|
| `/sign-in` | public | POST /api/auth/login |
| `/forgot-password` | public | POST /api/auth/request-link |
| `/set-password?token=` | public | POST /api/auth/set-password |
| `/` Catalog | any signed in | GET /api/catalog, /api/categories |
| `/items/:itemId` | any | GET /api/items/:itemId |
| `/items/:itemId/reserve` | any | GET /api/calendar, POST /api/reservations |
| `/my-loans` | any | GET /api/me/loans, POST /api/reservations/:id/cancel |
| `/loans/:loanId` | any (own) / desk+ | GET /api/loans/:id, POST …/extend |
| `/account` | any | GET/PATCH /api/me |
| `/desk`, `/desk/checkout`, `/desk/return`, `/desk/members` | desk, coordinator, admin | /api/desk/*, /api/loans, /api/members |
| `/manage/approvals`, `/manage/items`, `/manage/items/new`, `/manage/items/:id/edit`, `/manage/categories`, `/manage/suspensions` | coordinator, admin | /api/approvals, /api/items, /api/categories, /api/suspensions |
| `/manage/members`, `/manage/settings` | admin | /api/members, /api/members/import/*, /api/settings |
| P1: `/stock-count`, `/manage/maintenance`, `/manage/reports`, `/manage/audit-log` | per PRD | /api/stock-counts, /api/items/:id/repair*, /api/reports/*, /api/audit-log |

Rules: signed-out visitors to any page except `/sign-in`, `/forgot-password`, `/set-password` are redirected to `/sign-in`; a signed-in person on a page their role may not use sees only the `forbidden` anchor.
