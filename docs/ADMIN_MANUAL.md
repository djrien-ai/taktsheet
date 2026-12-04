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

## 5. Accounting Net-Delta Exports & Overrides
- **Net-Delta Export (`FinOps -> Net-Delta Exports`):** Select a period and review pending unexported lines (`REGULAR`, `ADJUSTMENT`, `REVERSAL`). Click **Commit & Download CSV** to record an immutable export batch and download the ERP-ready CSV.
- **Unlock & Snapshot Replay (`FinOps -> Unlock & Replay`):** If an already-approved and exported month must be corrected, run **Unapprove** with a mandatory audit reason. After the Team Lead edits and re-approves, the next accounting export posts **only the exact net delta** so payroll and billing never double-count hours.
- **Replay Snapshot:** Restores a Team Lead's working copy cleanly from the consultant's immutable `SUBMITTED_SNAPSHOT`.

---

## 6. Activating a Bohan VOF Commercial License (`Administration -> License & Plan`)
Paste your signed `TAKTSHEET-V1...` key (or set `TAKTSHEET_LICENSE_KEY` in `.env`) and click **Verify & Activate Key**. Verification runs 100% offline via Ed25519 cryptography.
