# TaktSheet User Manual (Consultants & Team Leads)

This guide covers everything Consultants and Team Leads need to log hours in under two minutes, handle prior-month corrections, print external-safe or internal A4 Landscape PDFs, and run Dual-Snapshot approvals.

> **Want to try every workflow immediately without installing anything?**  
> Open the **[TaktSheet Live Interactive Demo](https://djrien-ai.github.io/taktsheet/)** and use the **Demo Role View** switcher in the bottom-left sidebar (`Cons.` / `Lead` / `Admin`) or the top Quick-Tour strip.

---

## Contents

1. [Consultant Time Entry (`Workspace -> Timesheet`)](#1-consultant-time-entry-workspace---timesheet)
   - [Supported Hours Input Formats (`hh:mm`, `7u52`, EU Decimals)](#supported-hours-input-formats-hhmm-7u52-eu-decimals)
   - [Keyboard Shortcuts & Spreadsheet Ergonomics](#keyboard-shortcuts--spreadsheet-ergonomics)
   - [Prior-Month Corrections (`Correction (prev. month)`)](#prior-month-corrections-correction-prev-month)
   - [Live Weighted PO Budget Gauge & Daily Pace](#live-weighted-po-budget-gauge--daily-pace)
   - [Saving, Releasing & Post-Release Corrections](#saving-releasing--post-release-corrections)
2. [A4 Landscape PDF Printing (External-Safe vs. Internal Detailed)](#2-a4-landscape-pdf-printing-external-safe-vs-internal-detailed)
3. [My Months Annual History (`Workspace -> My Months`)](#3-my-months-annual-history-workspace---my-months)
4. [Team Lead Approvals & Dual-Snapshot Audit Diff (`Management -> Approvals`)](#4-team-lead-approvals--dual-snapshot-audit-diff-management---approvals)
   - [Filtering, Reviewing & Batch Actions](#filtering-reviewing--batch-actions)
   - [Approver Edit Mode & Dual-Snapshot Audit Diff](#approver-edit-mode--dual-snapshot-audit-diff)

---

## 1. Consultant Time Entry (`Workspace -> Timesheet`)

### Supported Hours Input Formats (`hh:mm`, `7u52`, EU Decimals)

You never need to convert minutes to decimals manually. TaktSheet strictly parses and normalizes every entry on blur, `Enter`, or arrow-key navigation:

| Input Style | Valid Examples | Normalized Result | Notes |
| :--- | :--- | :--- | :--- |
| **Decimals (dot or EU comma)** | `8`, `7.5`, `7,6`, `.5`, `,25` | `8`, `7.5`, `7.6`, `0.5`, `0.25` | Rounded cleanly to 2 decimal places (`0.01 h`) |
| **Whole hours with suffix** | `8h`, `7u` | `8`, `7` | Supports English (`h`) and Dutch (`u`) suffixes |
| **Hours & minutes (`hh:mm`)** | `7:30`, `7:52`, `7u52`, `7h30m`, `0:45` | `7.5`, `7.87`, `7.87`, `7.5`, `0.75` | Minutes must be strictly 2 digits (`00`..`59`); shows a confirmation toast (`7:52 -> 7.87 h`) |
| **Clear cell** | *(empty)* or `0` | *(blank / 0 h)* | Removes hours for that date |
| **Rejected (invalid)** | `7:5`, `7:60`, `-2`, `abc` | Blocked with red ring + inline error banner | Press `Esc` inside the cell to revert to the last valid value |

### Keyboard Shortcuts & Spreadsheet Ergonomics

TaktSheet is built so completing a full month takes under 2 minutes without leaving your keyboard:

| Action | Shortcut / Control | Behavior |
| :--- | :--- | :--- |
| **Move between cells** | `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Enter` | Validates and commits the active cell before moving |
| **Revert invalid / edited cell** | `Esc` | Cancels current cell edit and clears inline parse error |
| **Multi-token Booking Object search** | Click booking object cell -> type keywords -> `ArrowUp`/`ArrowDown` + `Enter` | Matches space-separated tokens (e.g. `PRJ api` or `cloud sre`) across code, sub-code, label, type, and team |
| **Undo / Redo** | `Ctrl+Z` / `Ctrl+Shift+Z` or `Ctrl+Y` (`Cmd+Z` on macOS) | Reverts or reapplies cell edits, fills, and row changes |
| **Drag-to-Fill Handle** | Hover a filled cell -> drag the colored bottom-right handle horizontally | Auto-fills across working days while automatically skipping weekends and national public holidays |
| **1-Click Row Quick-Fill** | Hover a row -> click the lightning icon (**Fill 8h**) | Fills all working days in the current week (or month in Month view), skipping public holidays |
| **Repeat Previous Week** | Toolbar -> **Repeat Prev Wk** | Copies the previous week's weekday pattern into the current week (Week 2+) |
| **Copy Previous Month Lines** | Toolbar -> **Copy Prev Month** | Imports your regular booking object/tariff rows from last month with `0 h` ready to fill |
| **Quick Jump Command Palette** | `Ctrl+K` (`Cmd+K` on macOS) | Jump instantly to Timesheet, My Months, Approvals, Operations & Upload, Master Data, or Branding |

### Prior-Month Corrections (`Correction (prev. month)`)

Need to log forgotten hours from a previously closed month without reopening closed accounting books?

1. Click **Correction (prev. month)** in the grid toolbar.
2. Select the prior accounting period (rolling previous 11 months, newest first) and optionally copy the booking object and tariff from your active row.
3. Correction rows appear with a soft blue highlight and a clear badge (for example `Corr. Nov 2026`).
4. **Calendar-aware working days:** Drag-to-fill, **Fill 8h**, and cell hover tooltips evaluate weekdays and public holidays against the **actual prior month's calendar** (e.g. day 5 on a `Corr. Nov 2026` row evaluates Thursday Nov 5, not Saturday Dec 5). Impossible dates (such as day 31 in a 30-day month) are automatically disabled.
5. **Separate daily caps (`R3`):** Daily hours caps (hard physical `24.00 h/day` ceiling + configurable daily limit) are checked per physical date bucket, so prior-month correction hours do not falsely collide with current-month hours on the same day number.
6. Empty (`0 h`) correction rows are pruned automatically when you click **Save Draft** or **Release Month**.

### Live Weighted PO Budget Gauge & Daily Pace

- **Circular PO Gauge:** Displays your real-time **Weighted PO Budget** burn percentage (including values over `100%` if exceeded) and remaining PO balance.
- **Automatic Tariff Weighting:** Overtime tariffs (`SAT 1.5x`, `SUN 2.0x`, `NGT 1.5x`) multiply PO consumption automatically, while `ONC 0.0x` tracks stand-by hours without burning PO budget.
- **Daily Pace Spark-Bar & 7 KPIs:** Displays all days of the month at a glance against your configured daily cap. Click **7 KPIs** to expand Raw Hours, Weighted PO, PO Left, Working Days, Status, Cutoff, and Validation Issues.

### Saving, Releasing & Post-Release Corrections

1. **Unsaved Edits & Save Draft:** Whenever you have unsaved edits, an **Unsaved edits** pill appears in the sticky footer. Click **Save Draft** anytime; a verified read-after-write timestamp confirms persistence.
2. **Release Month:** When your month is complete, click **Release Month**. TaktSheet validates all active rules (`R1..R6`), freezes your exact submission into an **immutable `SUBMITTED_SNAPSHOT`**, initializes the Team Lead `WORKING_APPROVED` copy, and routes it for approval.
3. **Ask Correction:** If you spot a mistake after releasing (while status is `RELEASED`), click **Ask Correction** to attach a priority note for your Team Lead without unlocking hours prematurely.

---

## 2. A4 Landscape PDF Printing (External-Safe vs. Internal Detailed)

Click **A4 Report** in the Consultant footer (or **Inspect** in Approvals / FinOps Operations) to open the slide-over inspection drawer. If you have unsaved edits in the Consultant grid, TaktSheet alerts you to save first so the PDF matches your latest changes.

Choose between two dedicated A4 Landscape print templates:

| Field / Section | External-Safe PDF (Daily Totals Only) | Internal Detailed PDF (Full 31-Day Matrix) |
| :--- | :---: | :---: |
| Company Logo, Name & Period Header | Included | Included |
| Consultant Name, Employee ID & Org Unit | Included | Included |
| 31-Day Daily Totals Row | Included | Included |
| Internal Booking Object Codes & Descriptions | **Redacted** | Included |
| Tariff / Service Codes & Multipliers (`1.5x`, `2.0x`) | **Redacted** | Included |
| Purchase Order Number, Line & PO Remaining | **Redacted** | Included |
| Prior-Month Correction Breakdown (`Corr. Nov 2026`) | Totals only | Full line-level badges |
| Digital Submission & Approval Audit Stamp | External Certificate Stamp | Full Internal Audit & PO Ledger Stamp |

Use **External-Safe PDF** when sending signed monthly proof of hours to staffing agencies or external clients without exposing internal cost centers, project codes, or PO numbers.

---

## 3. My Months Annual History (`Workspace -> My Months`)

- View all 12 months of any year with Base Hours, Weighted PO Hours, Status badge, Submission date, and Cutoff deadline.
- Use the `< Year >` selector at the top right to review prior or upcoming years, and click **Open Grid** on any month to jump straight into that period.

---

## 4. Team Lead Approvals & Dual-Snapshot Audit Diff (`Management -> Approvals`)

### Filtering, Reviewing & Batch Actions

- Navigate periods with `< Month >` and filter by Team, Status (*All*, *To Validate*, *Approved*), or free-text search (consultant name, Employee ID, or team).
- Rows containing prior-month correction lines show a blue pill badge (e.g. `Corr. Oct`) for immediate reviewer visibility.
- The **PO Left** pill highlights healthy (green), low-balance warning (amber), and exceeded (red) PO budgets, alongside dynamic breakdown columns for your active tariff codes (`STD`, `SAT`, `SUN`, `NGT`, `ONC`, or custom tariffs).
- Select one or more rows to **Approve**, **Send Back** (Rule `R7` requires a clear explanation; working hours are copied back to `DRAFT` so nothing is lost), or **Unapprove** (when permitted by Rule `R9`).

### Approver Edit Mode & Dual-Snapshot Audit Diff

- If a consultant made a minor coding mistake (for example booking Saturday hours under `STD 1.0x` instead of `SAT 1.5x`), click the **Edit** icon on their row to open **Approver Edit Mode**.
- Saving updates **only** the `WORKING_APPROVED` copy; TaktSheet **never overwrites** the consultant's immutable `SUBMITTED_SNAPSHOT`.
- Click **Audit Diff** on any Lead-edited timesheet to review a side-by-side line-level comparison (Consultant Snapshot vs. Team Lead Working Copy + exact Net Delta, including prior-month correction lines) before clicking **Approve**.
