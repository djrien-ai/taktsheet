# Core Business Logic, State Transitions & Edge Cases

This document specifies the exact clean-room backend logic, mathematical formulas, validation algorithms, and edge-case protections required to build a rock-solid, audit-grade **Universal Timesheet Tool**.

---

## 1. Exact Transactional State Machine

Every state transition MUST run inside a single ACID database transaction (`BEGIN ... COMMIT`), verify RBAC + `expected_version` (optimistic concurrency), increment `version = version + 1`, and insert an immutable row into `audit_events`.

| Action | Allowed Roles | Allowed From Status | New Status | Database Layer Operations |
| :--- | :--- | :--- | :--- | :--- |
| **Save Draft** | Consultant (own), Admin | `NONE`, `DRAFT`, `REOPENED` | `DRAFT` | Validate `R1..R4`; replace `DRAFT` layer lines for `(user, period)` atomically. |
| **Release** | Consultant (own) | `DRAFT`, `REOPENED` | `RELEASED` | Validate `R1..R6` (including PO cap!); replace `DRAFT`, copy exact lines into immutable `SUBMITTED_SNAPSHOT` layer AND initialize `WORKING_APPROVED` layer; set `submitted_at = NOW()`. |
| **Approver Save Edit** | Approver (own team), Admin | `RELEASED`, `CORRECTION_REQ` | `RELEASED` | Validate `R1..R4`; replace ONLY `WORKING_APPROVED` layer (NEVER modify `SUBMITTED_SNAPSHOT`!). |
| **Approve** | Approver (own team), Admin | `RELEASED`, `CORRECTION_REQ` | `APPROVED` | Validate `R1`, `R6` (PO cap!), `R8` (concurrency); lock header as `APPROVED`, set `approved_at`, `approved_by`. |
| **Reject / Send Back** | Approver (own team), Admin | `RELEASED`, `CORRECTION_REQ` | `REOPENED` | Validate `R7` (non-empty comment required); copy `WORKING_APPROVED` back to `DRAFT` (so consultant keeps their work to fix), clear `WORKING_APPROVED`, store rejection comment. |
| **Ask for Correction** | Consultant (own) | `RELEASED`, `APPROVED` | `CORRECTION_REQ` (or flag on `APPROVED`) | Requires non-empty comment; surfaces high-priority badge in Approver worklist without unlocking hours yet. |
| **Unapprove** | Approver (if `ALLOW_APPROVER_UNAPPROVE=ON` & <= cutoff), Admin | `APPROVED` | `RELEASED` | Validate `R9`; clear `approved_at`/`approved_by`, keep `WORKING_APPROVED` & `SUBMITTED_SNAPSHOT` intact. If already exported to accounting, flag reversal delta! |
| **Admin Unrelease** | Admin only | `RELEASED`, `CORRECTION_REQ` | `DRAFT` | Copy `WORKING_APPROVED` to `DRAFT`, clear `WORKING_APPROVED` & `SUBMITTED_SNAPSHOT`, log reason. |
| **Admin Force Approve** | Admin only (if `ALLOW_ADMIN_SUPER_APPROVE=ON`) | `RELEASED`, `CORRECTION_REQ` | `APPROVED` | Same as Approve, explicitly skips `R6` (PO cap) and tags audit event `FORCED_PO_BYPASS`. |
| **Admin Replay Snapshot** | Admin only | `RELEASED`, `APPROVED` | Unchanged | Overwrites `WORKING_APPROVED` cleanly from `SUBMITTED_SNAPSHOT` to recover from any discrepancy. |

---

## 2. Precision, Rounding & PO Budget Math (Critical Edge Cases)

1. **Decimal Storage & Rounding:**
   - Store hours as fixed-precision decimal `NUMERIC(8, 2)` (never IEEE-754 floating-point `FLOAT`!).
   - Always round individual cell inputs to 2 decimals (`0.01 h` = 36 seconds) and enforce `hours >= 0` (reject negative hours on input).
   - Edge case learned from real migrations: legacy imports with 3 decimals (e.g., `0.829 h` x 70 rows) accumulate small rounding deltas (`+0.09 h`) if truncated late. Always round/normalize at import time and warn during dry-run.
2. **Tariff Weighting Formula:**
   - For each line: `weighted_hours = round2(hours * service_code.po_weight)`.
   - Monthly consultant totals:
     - `base_total = sum(line.hours)`
     - `weighted_total = sum(line.weighted_hours)`
     - `po_remaining = round2(po_budget.allocated_hours - weighted_total)`
3. **PO Cap Check (`R6`):**
   - Look up `po_budgets` for `(tenant_id, user_id, period_ym)`.
   - If a PO budget row exists and `weighted_total > allocated_hours` (with tiny epsilon `0.005`), fail `R6` with an explicit actionable message:
     `PO budget exceeded: weighted hours (168.00 h) exceed remaining PO balance (160.00 h) by 8.00 h.`
   - If NO PO budget row exists for the user/period: configurable policy (`WARN_NO_PO` default for internal staff, or `BLOCK_NO_PO` for external contractors).

---

## 3. Validation Engine Pseudocode (`packages/core/src/validator.ts`)

Run the **EXACT same pure TypeScript validator** on both Frontend (instant feedback) and Backend (authoritative enforcement):

```ts
export function validateTimesheet(ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  // R1: Period open & cutoff check
  if (!ctx.bypassCutoff) {
    if (!ctx.periodCutoff || !ctx.periodCutoff.isOpen) {
      issues.push({ rule: "R1", severity: "ERROR", message: `Period ${ctx.periodYm} is closed.` });
    } else if (ctx.today > ctx.activeCutoffDate) {
      issues.push({ rule: "R1", severity: "ERROR", message: `Submission cutoff (${ctx.activeCutoffDate}) has passed.` });
    }
  }

  // R2 & R4: Per-row cost object pattern & active status
  const dailyTotals = new Map<string, number>();
  for (const [idx, line] of ctx.lines.entries()) {
    if (line.hours === 0) continue;
    if (line.hours < 0) {
      issues.push({ rule: "R3", severity: "ERROR", row: idx, date: line.workDate, message: "Negative hours are not allowed." });
    }
    if (!line.costObject || line.costObject.status !== "ACTIVE") {
      issues.push({ rule: "R4", severity: "ERROR", row: idx, message: `Cost object ${line.costObjectCode} is closed or inactive.` });
    }
    if (!isValidCostObjectPattern(line.costObject, ctx.tenantRules)) {
      issues.push({ rule: "R2", severity: "ERROR", row: idx, message: `Incomplete or invalid cost object combination on row ${idx + 1}.` });
    }
    dailyTotals.set(line.workDate, round2((dailyTotals.get(line.workDate) ?? 0) + line.hours));
  }

  // R3: Daily hours cap (default 24.00h)
  for (const [date, sum] of dailyTotals.entries()) {
    if (sum > ctx.params.maxDailyHours) {
      issues.push({ rule: "R3", severity: "ERROR", date, message: `Daily total on ${date} (${sum.toFixed(2)} h) exceeds maximum (${ctx.params.maxDailyHours} h).` });
    }
  }

  // R6: Weighted PO Budget check (enforced on Release / Approve)
  if (ctx.enforcePoCap && ctx.poBudget !== null) {
    const weighted = calcWeightedHours(ctx.lines, ctx.serviceCodes);
    if (weighted > ctx.poBudget.allocatedHours + 0.005) {
      issues.push({
        rule: "R6",
        severity: "ERROR",
        message: `Weighted PO hours (${weighted.toFixed(2)} h) exceed PO balance (${ctx.poBudget.allocatedHours.toFixed(2)} h).`,
      });
    }
  }

  return issues;
}
```

---

## 4. Key Algorithms & Utility Rules

### 4.1 Propose Working-Day Cutoffs (`Admin Tab 1`)
Given a period `YYYYMM` and a country holiday calendar (e.g., Belgian public holidays):
- **Consultant Cutoff:** N-th working day of the next month (default: **2nd working day** of `M+1`, skipping Saturdays, Sundays, and public holidays).
- **Approver Cutoff:** `Consultant Cutoff + 1 working day` (default: **3rd working day** of `M+1`).
- **Initialize New Year (12 Months):** Loops `01..12` for target year, computes both working-day cutoffs for each month, sets `is_open = true`, and skips already-configured periods unless `overwrite` is checked.

### 4.2 Bulk Excel Paste / CSV Parser (`Admin Tab 2`)
FinOps users copy two or three columns straight from Excel (`EmployeeID`, `Hours`, optional `PONumber`, optional `POItem`):
1. Split lines by `\r?\n`; ignore blank lines and auto-detect/skip header row if non-numeric.
2. Auto-detect delimiter: `\t` (Excel copy-paste), `;` (European CSV), or `,` (US CSV).
3. Normalize decimal separator: accept both `378,50` and `378.50` -> parse strictly to 2-decimal number; reject `NaN` or negative values.
4. Detect duplicate `EmployeeID` rows within the pasted batch and highlight them in the preview table before allowing commit.
5. Show dry-run summary: `Matched users`, `Unknown employee IDs (skipped/flagged)`, `New rows`, `Updated rows (with old -> new diff)`. Only commit when Admin clicks **Confirm Import**.

### 4.3 Optimistic Concurrency & Read-After-Write Verification
- Every `TimesheetHeader` carries an integer `version` starting at `1`.
- Client sends `expectedVersion` on every mutation (`Save`, `Release`, `Approve`, `Reject`, `Unapprove`).
- Server executes `UPDATE timesheet_headers SET ..., version = version + 1 WHERE id = ? AND version = ?`.
- If `rowsAffected === 0`: rollback and return `HTTP 409 Conflict` with message *"This timesheet was updated in another session. Please refresh before continuing."*
- After every successful save/release, the server returns the freshly persisted `TimesheetDetail` (read-after-write) so the UI displays a green **"Verified saved at HH:MM"** badge in the footer.

### 4.4 Accounting Export Delta Integrity (Preventing Double Billing)
- Maintain an `export_batches` table (`id`, `tenant_id`, `period_ym`, `exported_at`, `exported_by`) and `export_batch_lines` storing the exact hours already exported per `(user_id, period_ym, cost_object_id, service_code)`.
- If an Admin unlocks and re-approves a previously exported month, the next accounting export automatically computes **exact net deltas** (`new_approved_hours - previously_exported_hours`), posting `-Old` / `+New` adjustment lines so downstream ERP/billing never double-counts hours!
