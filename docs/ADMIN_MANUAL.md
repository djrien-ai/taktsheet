# TaktSheet Administrator Manual (FinOps & IT)

This handbook covers everything a FinOps Administrator needs to set up Master Data, customize branding, load Purchase Order budgets, and execute double-billing-proof accounting exports.

---

## 1. Initial Setup & Branding
1. **First-Run Setup Wizard:** On a fresh `TAKTSHEET_MODE=production` server, set your company name, country holiday calendar, accent color, and primary Admin account.
2. **Branding & Theme Studio (`Administration -> Branding & Theme`):**
   - Upload your **Company Logo** (PNG, SVG, or JPG under 512 KB). It renders automatically in the Sidebar Header and on printed A4 PDF reports.
   - Select one of 6 curated accent themes (*Cobalt, Indigo, Emerald, Obsidian, Crimson, Amber*) or pick any custom hex color.
   - Toggle **Dark Executive** vs. **Light Minimal** sidebar appearance.
   - Choose your preferred terminology (*Project & Task*, *Client & Engagement*, or *Cost Centre & Order*).

---

## 2. Loading Master Data (`Administration -> Master Data`)
Before consultants start booking time, populate your four Master Data entities in order:
1. **Teams / Org Units:** Create your departments or delivery squads and assign each Team Lead.
2. **Users / Consultants:** Add each user with their unique **Employee ID** (used for Excel PO matching and ERP exports), Email, Team, Roles (`CONSULTANT`, `APPROVER`, `ADMIN`), and initial password.
3. **Booking Objects:** Add active projects, client engagements, cost centres, or internal orders. Set Status to `CLOSED` when a project ends so Rule `R4` blocks accidental bookings immediately.
4. **Tariff / Service Codes:** Customize your PO weighting multipliers (defaults: `STD 1.0x`, `SAT 1.5x`, `SUN 2.0x`, `NGT 1.5x`, `ONC 0.0x`).

---

## 3. Managing Period Cutoffs (`FinOps -> Period Deadlines`)
- Click **Initialize 12 Months** for any year (e.g., `2027`) to auto-generate all 12 periods with Consultant cutoffs on the **2nd working day** of month `M+1` and Approver cutoffs on the **3rd working day**, automatically skipping weekends and national public holidays.
- Close completed periods by unchecking **Period Open** so historical timesheets remain locked.

---

## 4. Bulk Loading PO Budgets from Excel (`FinOps -> PO Budgets`)
1. Copy 2 to 4 columns straight from Microsoft Excel:
   `EmployeeID [TAB] AllocatedHours [TAB] PONumber [TAB] Line`
2. Click **Bulk Paste from Excel** and paste into the text area.
3. TaktSheet automatically detects TAB/CSV delimiters, converts European decimals (`184,50` -> `184.50`), flags duplicate Employee IDs and unknown users, and shows a live **Old -> New diff** before committing.
4. Click **Confirm Import** to persist all matched rows atomically.

---

## 5. Timesheet Operations, Bulk CSV / Excel Upload & Overrides (`FinOps -> Operations & Upload`)

### Live Consultant Timesheets Table & Audited Overrides
- Select any accounting period dynamically from your configured Period Cutoffs (sorted newest first, defaulting to November 2026 in demo mode or the latest open period in production).
- Filter consultants by status (`All`, `Approved`, `Released`, `Corr. Req`, `Reopened`, `Draft`) or search by name, employee ID, or team. Prior-month correction badges (`Corr. Oct`, `Corr. Nov`), base/weighted hours, and PO remaining appear inline.
- Execute 1-click actions directly from each row (every privileged override requires an explicit, non-empty audit reason):
  - **Inspect:** Open the slide-over 31-day matrix and Audit Diff drawer, with both **External-Safe PDF** and **Internal Detailed PDF** A4 Landscape print modes.
  - **Unapprove:** Returns an `APPROVED` timesheet to `RELEASED` with a mandatory audit reason.
  - **Unrelease:** Returns a `RELEASED` or `CORRECTION_REQ` timesheet to consultant `DRAFT` with a mandatory audit reason.
  - **Replay Snapshot:** Shown on Lead-edited `RELEASED`/`CORRECTION_REQ` timesheets to restore the working copy cleanly from the consultant's immutable `SUBMITTED_SNAPSHOT`.
  - **Force Approve:** Available when *Admin Force Approve* is enabled in Governance Rules to bypass PO cap (`R6`) with mandatory audit logging.

### Bulk Upload Timesheets (CSV / Excel) & Template Downloads
1. Click **Daily CSV Template** or **Matrix CSV Template** to download an Excel-friendly UTF-8 CSV file with ready-to-use headers and sample rows:
   - **Daily Template:** `EmployeeID ; Date (YYYY-MM-DD, DD/MM/YYYY, or DD.MM.YYYY) ; CostObjectCode ; Tariff ; Hours ; CorrectionPeriod (optional YYYYMM)`
   - **Monthly Matrix Template:** `EmployeeID ; Period (YYYYMM) ; CostObjectCode ; Tariff ; CorrectionPeriod (optional) ; D01 ; D02 ; ... ; D31`
2. Click **Bulk Upload Timesheets (CSV / Excel)** and upload a UTF-8 `.csv`/`.txt`/`.tsv` file or paste directly from Microsoft Excel (binary `.xlsx`/`.xls` files should be saved as UTF-8 CSV or pasted directly). TaktSheet auto-detects TAB, semicolon (`;`), and comma (`,`) delimiters, strips UTF-8 BOMs, converts EU comma decimals (`7,50`) and `hh:mm` (`7:30`, `7u52`, `7h30m`), and groups lines by `(Consultant, Period)`.
3. Choose **Save as Draft** or **Save & Release**, and toggle **Skip Locked Months** to skip already-approved or already-released consultant-months instead of aborting the batch.
4. Review the live dry-run preview table (line counts, total hours, correction badges, and any errors/warnings) and click **Commit** to run full server-side validation (`validateTimesheet`, including the hard 24h daily ceiling and PO caps) atomically with an immutable `AuditEvent` per imported timesheet.

---

## 6. Accounting Net-Delta Exports & Governance Rules
- **Net-Delta Export (`FinOps -> Net-Delta Exports`):** Select a period and review pending unexported lines (`REGULAR`, `ADJUSTMENT`, `REVERSAL`), including any prior-month `CorrectionPeriod` attribution. Click **Commit & Download CSV** to record an immutable export batch and download the ERP-ready CSV (with the `CorrectionPeriod` column).
- **Two-Tier Daily Hours Cap (`R3`):** Even when `R3` is configured as `WARNING` or `OFF` for your soft daily limit (default `12 h/day`), TaktSheet always enforces a hard physical `24.00 h/day` blocking ceiling per `(workDate, correctionPeriod)` bucket.

---

## 7. Activating a Bohan VOF Commercial License (`Administration -> License & Plan`)
Paste your signed `TAKTSHEET-V1...` key (or set `TAKTSHEET_LICENSE_KEY` in `.env`) and click **Verify & Activate Key**. Verification runs 100% offline via Ed25519 cryptography.
