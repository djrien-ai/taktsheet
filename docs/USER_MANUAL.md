# TaktSheet User Manual (Consultants & Team Leads)

---

## Part 1: Consultant Time Entry (`Workspace -> Timesheet`)

### Fast Keyboard & Spreadsheet Workflow
TaktSheet is engineered so logging an entire month takes under 2 minutes:
- **Arrow Keys & Enter:** Move smoothly between cells (`ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Enter`) without touching your mouse.
- **Drag-to-Fill Handle:** Hover over any cell with hours (e.g. `8`), grab the small colored corner handle, and drag horizontally across the week. Public holidays are skipped automatically.
- **1-Click Row Quick-Fill:** Hover over any row and click the lightning icon (**Fill 8h**) to fill all remaining working days in the current week while skipping public holidays.
- **Undo / Redo:** Press `Ctrl+Z` / `Ctrl+Shift+Z` (or `Cmd+Z` on macOS) to undo or redo cell edits, fills, or row changes.
- **Command Palette:** Press `Ctrl+K` (`Cmd+K`) anywhere in the app to jump instantly between screens.

### Understanding Your Live PO Budget Gauge
- The circular gauge at the top shows your live **Weighted PO Budget** consumption.
- Overtime tariffs (`SAT 1.5x`, `SUN 2.0x`, `NGT 1.5x`) multiply PO consumption automatically, while `ONC 0.0x` tracks stand-by hours without burning PO budget.
- Click **7 KPIs** if you want the expanded FinOps breakdown.

### Saving, Releasing & Post-Release Corrections
1. Click **Save Draft** anytime (verified read-after-write timestamp appears in the footer).
2. Click **Release Month** when finished. TaktSheet runs all rules (`R1..R6`), freezes your exact submission into an **immutable audit snapshot**, and sends it to your Team Lead.
3. Need a change after releasing? Click **Ask Correction** to flag a priority note for your Team Lead.
4. Click **A4 Report** anytime to print or save a clean A4 landscape PDF summary.

---

## Part 2: Team Lead Approvals (`Management -> Approvals`)

### Reviewing & Approving
- Filter by Month, Team, Status (*To Validate* / *Approved*), or free-text search.
- Check the **PO Left** pill for green (healthy), amber (low balance warning), or red (exceeded) alerts.
- Select multiple rows to **Approve** or **Send Back** (requires a mandatory explanation comment so the consultant knows what to fix).

### Dual-Snapshot Audit Diff & Approver Edit Mode
- If a consultant made a minor coding mistake (for example booking Saturday hours under `STD 1.0x` instead of `SAT 1.5x`), click the **Edit** icon on their row to enter **Approver Edit Mode**.
- Your changes update the **Working Copy** only; TaktSheet never overwrites what the consultant originally submitted.
- Click **Audit Diff** on any edited timesheet to inspect a side-by-side line-level comparison between the immutable Consultant Snapshot and the Team Lead Working Copy before approving.
