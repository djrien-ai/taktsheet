# TaktSheet Configuration Reference

All server-level settings are configured via environment variables (see [`.env.example`](../.env.example)), while all business governance rules, branding, and tariff multipliers are configured live inside the FinOps Admin UI without restarting the server.

---

## 1. Server Environment Variables

| Variable | Default | Required (Prod) | Description |
| :--- | :--- | :---: | :--- |
| `TAKTSHEET_MODE` | `demo` | Yes (`production`) | `production` starts with an empty DB, First-Run Setup Wizard, and authenticated sessions. `demo` seeds sample users with an instant role switcher. |
| `PORT` | `3001` (`3000` in Docker) | No | HTTP port the unified API + Web server listens on. |
| `HOST` | `0.0.0.0` | No | Network interface bind address. |
| `TAKTSHEET_DB_PATH` | `./taktsheet.db` (`/data/taktsheet.db` in Docker) | No | File path for the SQLite WAL database. |
| `TAKTSHEET_AUTH_SECRET` | Random ephemeral key | **Yes** | 32+ character secret used to sign `HttpOnly` session cookies (`HMAC-SHA256`). If omitted, sessions reset on container restart. |
| `COOKIE_SECURE` | `false` | **Yes (`true`)** | Sets the `Secure` cookie flag when running behind HTTPS. |
| `TAKTSHEET_CORS_ORIGINS` | *(empty)* | No | Optional comma-separated origin allowlist in `production` mode (leave empty when serving the SPA from the same origin). |
| `TAKTSHEET_LICENSE_KEY` | *(empty)* | No | Optional Bohan VOF offline Ed25519 commercial license key (`TAKTSHEET-V1...`). Can also be pasted in **Admin -> License & Plan**. |

---

## 2. Live Runtime Governance Rules (`R1..R9`)

Configured live in **Administration -> Rules & Audit**. Each rule can be set to `ERROR` (blocks action), `WARNING` (advisory notice), or `OFF`:

| Rule | Name | Enforced Behavior |
| :--- | :--- | :--- |
| `R1` | Period & Cutoff Lock | Blocks consultant/approver mutations if period is closed or deadline passed. |
| `R2` | Booking Object Pattern | Validates that every booked row references a complete, valid Booking Object. |
| `R3` | Two-Tier Daily Hours Cap | Always enforces a hard physical `24.00 h/day` blocking ceiling (`ERROR`, even if `R3` is `WARNING`/`OFF`), plus a configurable soft/hard daily cap (`maxDailyHours`, default `12.00 h`) evaluated per physical effective-date bucket. |
| `R4` | Active Booking Object | Prevents booking hours on `CLOSED` or expired booking objects. |
| `R5` | Holiday / Weekend Advisory | Warns when standard `STD` hours are booked on weekends/public holidays (or vice versa). |
| `R6` | Weighted PO Budget Cap | Blocks Release/Approve if weighted hours exceed the consultant's allocated PO balance. |
| `R7` | Mandatory Rejection Reason | Blocks Team Lead Send Back unless a non-empty comment is provided. |
| `R8` | Optimistic Concurrency Guard | Returns `HTTP 409 Conflict` if another tab or user modified the timesheet since load. |
| `R9` | Unapprove Governance Gate | Checks `allowApproverUnapprove` before allowing Team Leads to revert Approved -> Released. |

---

## 3. Supported Public Holiday Calendars

Configured in **Administration -> Branding & Theme**:
- `BE` (Belgium - includes Easter Monday, Ascension, Whit Monday, Jul 21, Aug 15, Nov 1, Nov 11, Dec 25)
- `NL` (Netherlands - includes King's Day, Liberation Day, Boxing Day)
- `FR` (France - includes May 8, Bastille Day, Assumption, Toussaint, Armistice)
- `DE` (Germany - includes Good Friday, Tag der Deutschen Einheit)
- `US` (United States - federal core holidays)

Holiday calendars automatically shade cells in the Consultant Grid, skip holidays during `Fill Week (8h)` and Drag-to-Fill, and calculate working-day cutoffs during **Initialize 12 Months**.
