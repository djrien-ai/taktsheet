# UI Wireframes, Screen Layouts & Interaction Behavior (3 Roles)

This document defines the exact clean-room screen layouts, controls, columns, dialogs, and state-dependent button visibility for all three roles in the **Universal Timesheet Tool**. Every micro-interaction here reflects battle-tested UX lessons from real enterprise monthly time registration.

---

## Global Design System & Shell

- **Color Palette (Customizable per Tenant):** Primary `#025DA4`, Dark Header `#102A43`, Success `#15803D`, Warning `#D97706`, Danger `#D92D20`, Surface `#F8FAFC`, Border `#E2E8F0`.
- **Top Application Header (persistent on all screens):**
  - Left: Tenant Logo + Application Title & Role Subtitle.
  - Right: Active Role badge (`Consultant` / `Team Lead` / `Administrator`), Environment badge (`LIVE` / `DEMO`), Current User Name & Employee ID, Department/Team pill, `Last refreshed: HH:MM`, and a **Refresh** button.
  - Sub-navigation bar (Role-dependent):
    - Consultant: `[Timesheet]` | `[My Months]` (plus optional Employee Switcher dropdown for Approvers/Admins).
    - Approver / Admin: Direct access to their cockpit (or unified top tab bar switching between Consultant, Approvals, and Admin based on `role_mask`).
- **Sticky Footer Action Bar (on Entry / Edit screens):**
  - Left: Validation Message Counter button (red badge when `errorCount > 0`, blue when warnings/info exist -> opens Message Popover) + **Read-After-Write Verification Status Badge** (e.g., green checkmark `Verified in database at 14:32`).
  - Right: Context-sensitive primary/secondary action buttons.

---

## Screen 1: Consultant - Monthly Time Entry & My Months

### 1.1 Main Time Entry Layout (`1440px` desktop, responsive below)

```text
+------------------------------------------------------------------------------+
| [<] [December 2026 v] [>]   [<] [Week 1: 1-6 Dec (0/32h) v] [>]  User, ID    |
|                                  [ Week view | Full month ]  Show weekends O |
+------------------------------------------------------------------------------+
| [Hours month] [Weighted PO] [PO Remaining] [Days filled] [Status] [Deadline] [Issues] |
+------------------------------------------------------------------------------+
| Booking lines (W1: 1-6 Dec)  [Copy prev month][Fill week 8h][Repeat last wk] |
|                              [+ Add line] [Copy line] [Delete]               |
+------------------------------------------------------------------------------+
| [ ] | Booking Object (Value Help)     | Service Code | Month h | Mo..Su | Wk |
| [ ] | Project A / Task 01       [VH]  | STD Standard | 160 h   | 8 8... | 40 |
| [ ] | Total                           |              | 160 h   | 8 8... | 40 |
+------------------------------------------------------------------------------+
| [(!) 0] [Verified saved 14:32]       [Ask correction][Print][Check][Save][Release] |
+------------------------------------------------------------------------------+
```

### 1.2 The 7 Live KPI Cards (All on 1 Single Row on >= 1280px)
1. **Hours this month:** Total raw base hours (`160 h`).
2. **Weighted PO hours:** Live tariff-weighted hours (`1.0x STD`, `1.5x SAT/NGT`, `2.0x SUN`, `0.0x ONC`).
3. **PO balance remaining:** `Remaining / Allocated` pill (Green when `>= lowPoWarnHours`, Amber when `< lowPoWarnHours`, Red when `< 0`).
4. **Working days filled:** `Filled / Total working days in month` (excluding weekends & country public holidays).
5. **Status:** Colored pill (`Draft` amber, `Released` blue, `Approved` green, `Reopened` orange, `Team Lead Edit` purple).
6. **Deadline:** Consultant cutoff date (`dd/MM/yyyy`) + `(N working days left)`.
7. **Open issues:** Validation error count (`0` green, `> 0` red).

### 1.3 Contextual Banners (above grid, shown only when triggered)
- **PO Warning Banner:** Amber when remaining PO balance drops below configured threshold; Red when exceeded.
- **Lock Banner:** Amber explaining why the grid is read-only (Released, Approved, or Period Closed / Cutoff Passed).
- **Approver / Correction Note Banner:** Shows the latest rejection reason or correction request note clearly at the top.

### 1.4 Grid Features & Micro-Interactions
- **Column Pinning:** Left columns (`Select`, `Booking Object`, `Service Code`, `Month h`) stay fixed while day columns scroll horizontally in Full-Month view.
- **Holiday & Weekend Shading:** Belgian/tenant public holidays highlighted soft yellow (`#FEF3C7`); Sat/Sun shaded soft grey (`#F1F5F9`).
- **Instant Live Recalculation:** Typing any cell value immediately updates Row Total, Week Total, Day Column Total (bottom pinned `Total` row), all 7 KPI cards, and clears/updates client-side daily-cap warnings (`> 24h`).
- **Stale Error Reset:** Switching Month or Active Employee ALWAYS clears previous validation messages (`errorCount = 0`) and message popovers immediately.
- **Toolbar Helpers (disabled when read-only):**
  - `Copy from previous month`: Copies distinct `(Booking Object, Service Code)` lines from month `M-1` with all hours set to `0`.
  - `Fill week (8h)` (visible in Week view): Fills Mon-Fri working days (skipping public holidays!) of the active week with `8` on the selected row.
  - `Repeat last week`: Copies daily hour pattern from week `W-1` to current week `W` (skipping holidays).
  - `Add line`, `Copy line`, `Delete`.

### 1.5 Button Visibility Matrix (Consultant Footer)

| Button | Draft (`D`) / Reopened (`O`) | Released (`R`) | Approved (`A`) | Period Closed |
| :--- | :---: | :---: | :---: | :---: |
| `Check` | Enabled | Disabled | Disabled | Disabled |
| `Save` | Enabled | Disabled | Disabled | Disabled |
| `Release` | Enabled | Disabled | Disabled | Disabled |
| `Print timesheet` | Hidden | Visible | Visible | Visible (if `R`/`A`) |
| `Ask for correction` | Hidden | Visible | Visible | Hidden |

### 1.6 Unified Booking Object Value Help Modal
- **Segmented Tabs:** `All` | `Recent & My Team` | `Project + Task` | `Cost Centre + Order` | `Internal Order`.
- **Search Input:** Live filter after 2+ characters across code, sub-code, description, and owning department.
- **Result List:** Shows Code/Sub-code bold title, Description + Status (`Active`), and Object Type tag on the right. Single click selects and closes modal.

### 1.7 "My Months" Tab
- Clean table listing all 12 months of the active year (newest first): `Month`, `Hours`, `Status (+ Note)`, `Released on`, `Deadline`, `Actions`.
- Per-row buttons: `Open` (always), `Print` (when `R` or `A`), `Ask for correction` (when `R` or `A` -> opens modal with mandatory comment textarea).

---

## Screen 2: Team Lead / Approver - Approval Worklist

### 2.1 Filter Bar & 6 Team KPI Cards
- **Filter Bar:** Period Selector (`< [November 2026 v] >`), Team/Department Selector (defaults to manager's own org unit), Search input (name, ID, department, note), Status Segmented Toggle (`All (N)` | `To validate (N)` | `Approved (N)`).
- **6 Team KPI Cards:**
  1. `Open for validation` (warning if `> 0`)
  2. `Approved timesheets` (`X / Y`)
  3. `Team base hours`
  4. `Weighted PO hours`
  5. `Low PO balance (< threshold)` (warning count)
  6. `Approver cutoff` (`dd/MM/yyyy`)

### 2.2 Worklist Table Columns & Toolbar
- **Toolbar:** `Sort by` dropdown (`Action required first`, `Name`, `Employee ID`, `Period`, `Total hours`, `Weighted PO`, `Remaining PO`, `Released date`) + Asc/Desc toggle + **Batch Action Buttons**:
  - `Approve / Reopen selected` (Green primary)
  - `Send back / Refuse` (Red -> opens modal requiring mandatory comment)
  - `Unapprove` (Ghost button, visible ONLY when >= 1 Approved row is ticked AND `ALLOW_APPROVER_UNAPPROVE = ON` AND within approver cutoff)
- **14 Compact Columns (Multi-select checkboxes on left):**
  1. `Consultant` (Full Name + Employee ID)
  2. `Department / Team`
  3. `Period` (short format e.g. `Nov 2026`)
  4. `Total` (raw hours)
  5. `Weighted` (PO-weighted hours)
  6. `PO Remaining` (colored badge + warning icon if low/exceeded)
  7. `STD` | `SAT` | `SUN` | `NGT` | `ONC` (5 compact service-code columns)
  8. `Released` (date)
  9. `Status` (colored pill)
  10. `Note` (shows correction request badge or rejection comment)
  11. `Actions`: `Edit` (opens Approver Edit Mode) + `Inspect` (magnifying glass -> opens 31-day modal)

### 2.3 Full 31-Day Inspection Modal (and A4 PDF Print Sheet)
- Header Banner: Tenant Logo + `MONTHLY TIMESHEET REPORT` + Period badge + Status pill.
- 5 Summary Cards: Consultant, Department, Working Days Booked, Submission & Print Date, Total Booked Hours.
- **Section 1:** Full 31-day horizontal matrix (Days 1..31 with weekday letters and holiday yellow shading, 1 row per booking line, bottom Daily Total row).
- **Section 2:** Summary table by Service Code (`Code`, `Booked Hours`, `Tariff Weight`, `Weighted Hours`, `Total`).
- **Section 3:** Digital Submission & Approval Stamp card (submitted date + digital validation status).
- **Modal Footer:** `Edit hours as Team Lead` | `Send back with comment` | `Approve` / `Unapprove` | `Print / Save as PDF` | `Close`.

### 2.4 Approver Edit Mode
- Reuses Screen 1's entry grid with a prominent top **Approver Edit Mode Banner** explaining that edits update the working copy while keeping the consultant's original submitted snapshot immutable for audit.
- Footer buttons switch to: `Back to Approval Worklist` | `Print timesheet` | `Check` | `Save Team Lead Changes` | `Save & Approve`.

---

## Screen 3: FinOps / System Administrator Cockpit

### 3.1 Top 5 Admin KPI Cards
1. `Open periods` (`X / Y`)
2. `Active cutoff (YYYYMM)`
3. `PO budgets loaded` (count for active period)
4. `Low PO balance alerts`
5. `Export / Sync status` (e.g., `Ready for export` green vs `Pending approvals / open batch` amber)

### 3.2 Five Cockpit Tabs
1. **Tab 1 - Period Deadlines:**
   - Top-right CTA: `+ Initialize New Year (12 Months)` modal (generates all 12 rows using working-day cutoff rules).
   - Editor Form: Year, Month, Period (`YYYYMM`), Consultant Cutoff (`DatePicker`), Approver Cutoff (`DatePicker`), Period Status (`1 - Active / Open` vs `0 - Closed / Locked`), `Save Period Cutoff`, `Propose Working-Day Cutoffs`.
   - Table with Year filter pills (`All | 2028 | 2027 | 2026 | ...`), search, sort, and `Load in editor` button per row.
2. **Tab 2 - PO Budgets:**
   - Top-right CTA: `Bulk Paste from Excel / Upload CSV` modal (paste tab/comma rows `EmployeeID <tab> Hours [<tab> PONumber]`, live dry-run preview showing matched/unmatched users and diff before commit!).
   - Single-consultant editor: Employee ID, Accounting Period (`MMMM yyyy (YYYYMM)`), PO Number (optional), PO Item, Open PO Balance Hours, `Save PO Budget`.
   - Table: Period selector, search, sort by Employee / Remaining Balance, columns `Employee`, `Period`, `PO Number/Item`, `Budget`, `Consumed (Weighted)`, `Remaining`, `Utilization %` badge, `Load in editor`.
3. **Tab 3 - Timesheet Unlock & Direct Override:**
   - Target Employee ID + Target Accounting Period + 3 explicit audited action buttons:
     - `Unapprove (Approved -> Released)`
     - `Unrelease / Reopen (Released -> Draft)`
     - `Force Approve (bypass PO budget)` (hidden unless `ALLOW_ADMIN_SUPER_APPROVE = ON` in Tab 5!)
4. **Tab 4 - Accounting Export & Recovery Safety Net:**
   - Section 1: **Reconcile / Replay Working Copy from Submitted Snapshot** (recovers working hours cleanly from the consultant's immutable snapshot without asking the consultant to resubmit).
   - Section 2: **Accounting / Payroll Export Readiness** (preview approved hours not yet exported, trigger CSV/Excel/Webhook batch export, mark batch exported with immutable batch ID).
5. **Tab 5 - Runtime System Parameters & Rule Configuration:**
   - Live client/tenant toggles persisted with `updated_by` + `updated_at` audit trail (no redeployment required):
     - `ALLOW_APPROVER_UNAPPROVE` (Default: `ON`)
     - `ALLOW_ADMIN_SUPER_APPROVE` (Default: `OFF`)
     - `LOW_PO_WARN_HOURS` (Default: `160`)
     - `MAX_DAILY_HOURS` (Default: `24`)
     - `VALIDATION_RULE_MODES` (`ERROR` / `WARNING` / `OFF` per rule `R1..R9`)
   - Prominent `Save System Parameters` button.
