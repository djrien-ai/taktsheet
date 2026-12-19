# Changelog

All notable changes to **TaktSheet** are documented in this file.

## [0.4.0] - 2026-12-18

### Added
- **Full Version History & Reversible Restore:** Automatic version snapshots on save, release, approver edit, bulk upload, and restore (with 60s same-actor autosave coalescing), pinned Live card with drift detection, exact 3-decimal diff comparison, automatic pre-restore backup, and Consultant Update Banner when a Team Lead or Admin modifies a timesheet.
- **4-Step Bulk Upload Wizard & 1-Click Run Undo:** Guided CSV/Excel upload (Daily and Monthly Matrix `D01..D31`) with server-side Traffic-Light preview (Green / Orange / Red), per-row draft overwrite toggles, 3-choice target actions (`Save as Draft`, `Save & Release`, `Save, Release & Approve`), Recent Bulk Upload Runs tracking, and 1-click Undo for Draft runs.
- **3-Decimal Precision Everywhere:** Exact 3-decimal math across `@taktsheet/core`, SQLite, REST API, and UI, displayed at 2 decimals with a subtle dotted precision indicator and exact 3-decimal tooltip/focus.
- **Governance InfoPopovers & Safety Net:** Visible-disabled buttons (`Unapprove`, `Edit`, `Force Approve`, Team Lead `Bulk Upload`, cutoff-aware `Send Back`) with contextual InfoPopovers, plus an isolated red Safety Net section in Admin for emergency repairs.
- **External-Safe A4 Print by Service Code:** Clean external PDF grouped by Service Code and PO Reference with release date and zero internal project/cost-center leakage.
- **Resilient HTTP Client:** 30-second `AbortController` timeouts and structured `ApiRequestError` diagnostics with expandable/copyable toast details.

### Changed
- **Executive Full-Width UI Overhaul:** Replaced the 248px dark sidebar with a full-width brand top header (or Clean Light Header), strict role-scoped horizontal navigation with dynamic `ResizeObserver` overflow into `More`, clean white Context Bar, collapsible contextual Screen Guides, single-row KPI strips with brand top accents, and a full-width Admin Cockpit.

## [0.3.0] - 2026-12-08

### Added
- Flexible `hh:mm`, `7u52`, `7h30m`, and EU-decimal time entry with strict inline validation.
- Prior-Month Correction rows to log forgotten hours for closed periods without reopening closed books.
- Dual A4 Landscape PDF printing (External-Safe vs. Internal Detailed).
- Admin Bulk Timesheet CSV/Excel upload and two-tier R3 daily cap enforcement.
- Production RBAC and IDOR security hardening + autosave drafts + approval advisory badges.

## [0.2.0] - 2026-12-04

### Added
- Initial public release with weighted PO guardrails (`R1..R9`), Dual-Snapshot audit diff, `HTTP 409` optimistic concurrency, Net-Delta accounting CSV exports, Master Data CRUD, white-label branding, offline Ed25519 license verification, First-Run Setup Wizard, and Docker Compose self-hosting.
