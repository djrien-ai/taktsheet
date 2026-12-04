# Functional Specification & Universal Domain Model

This document captures the clean-room functional blueprint and data model for the **Universal Timesheet Tool**, distilled into a generic, configurable enterprise-ready specification.

---

## 1. Three-Role Governance Model (RBAC)

| Role | Core Capabilities | Visibility Scope |
| :--- | :--- | :--- |
| **1. Consultant / Contributor** | Enter hours (Week or Full-Month grid), search active cost objects via unified Value Help, copy lines from previous month, Fill Week (8h), Repeat Last Week, run live validation checks, Save Draft, Release month, print A4 PDF, request post-release correction. | Own timesheets & own PO balance only. |
| **2. Team Lead / Approver** | View department/team worklist, filter by period/team/status/search, inspect full 31-day calendar & tariff breakdown, batch Approve or Reject with mandatory comment, edit consultant hours in **Approver Edit Mode** (updating working copy while preserving consultant's original submitted snapshot), optionally Unapprove (if enabled by Admin policy). | Assigned Organizational Unit(s) / Team(s). |
| **3. FinOps / System Administrator** | Maintain monthly period cutoffs (Consultant deadline + Approver deadline + Open/Closed lock), initialize a full calendar year in 1 click, manage PO budgets (single edit + **Bulk Paste from Excel / CSV Upload**), direct Timesheet Unlock / Reopen / Force Approve, configure runtime governance toggles & validation rules, export approved data to payroll/ERP. | Organization-wide (per tenant). |

---

## 2. Timesheet Lifecycle & Dual-Snapshot Audit Model

```text
[Draft]  --(Consultant: Release)-->  [Released]  --(Approver: Approve)-->  [Approved]
   ^                                    |  ^                                   |
   |                                    |  |                                   |
   +---(Approver/Admin: Reject/Reopen)--+  +---(Approver/Admin: Unapprove)-----+
```

### Key Audit Design Principle (What Sets This Apart)
1. **Immutable Submission Snapshot (`submitted_snapshot`):** The moment a Consultant clicks **Release**, the exact submitted lines are frozen for audit.
2. **Approver Working Copy (`working_lines`):** If a Team Lead fixes a minor coding/tariff error before approving, the edit updates the working copy and logs an audit event (`EDITED_BY_APPROVER`), while the consultant's original submitted snapshot remains intact for compliance and dispute resolution.
3. **Optimistic Concurrency Guard (`version`):** Every write/approval checks `expected_version == current_version`. If another tab or user modified the timesheet in the meantime, the API returns `HTTP 409 Conflict` so silent overwrites are impossible.
4. **Immutable Audit Log (`audit_events`):** Every status change, approval, rejection comment, unlock, PO budget change, and parameter toggle records `actor_id`, `timestamp`, `action`, `reason`, and before/after delta.

---

## 3. Configurable Service Codes & Tariff Weighting Engine

Organizations define their own service/tariff codes in Admin settings (no hardcoded payroll rules):

| Default Code | Label | Default PO Weight | Notes |
| :--- | :--- | :---: | :--- |
| `STD` | Standard Weekday Hours | `1.0x` | Mon-Fri excluding configured public holidays |
| `SAT` | Saturday Hours | `1.5x` | Weekend overtime multiplier |
| `SUN` | Sunday / Public Holiday | `2.0x` | Highlighted automatically via country holiday calendar |
| `NGT` | Night Shift | `1.5x` | Configurable per company |
| `ONC` | On-Call / Guard Duty | `0.0x` | Tracked in base hours, does not consume PO budget |

- **Base Hours:** Sum of raw hours across all codes.
- **Weighted PO Hours:** `sum(hours * code.po_weight)`.
- **Remaining PO Balance:** `allocated_po_hours - cumulative_weighted_po_hours`.

---

## 4. Configurable Validation Rule Engine (`R1` to `R9`)

Every rule can be configured as `ERROR` (blocks Save/Release), `WARNING` (allows with notice), or `OFF` per organization:

| Rule | Name | Description |
| :--- | :--- | :--- |
| `R1` | Period & Cutoff Lock | Blocks edits/releases if period status is `CLOSED` or current date > `consultant_cutoff_date` (or > `approver_cutoff_date` for Team Leads). |
| `R2` | Cost Object Pattern | Enforces valid cost-object combinations (e.g., `Project + Task`, `Cost Centre + Order`, or `Internal Order`; rejects incomplete or mixed pairs). |
| `R3` | Daily Hours Cap | Ensures daily sum across all rows for a single calendar date is `>= 0` and `<= 24.00` (or configurable cap such as `16.00`). |
| `R4` | Active Cost Object | Verifies that every booked project, task, cost centre, or order has status `ACTIVE` and is valid on the booked date. |
| `R5` | Holiday / Weekend Tariff Check | Optional warning/check when booking `STD` on a public holiday or `SAT`/`SUN` on a weekday. |
| `R6` | PO Budget Cap | Ensures `weighted_po_hours <= remaining_po_budget` (unless Admin Force Approve is explicitly used). |
| `R7` | Mandatory Rejection Reason | Blocks `Reject / Send Back` unless a non-empty comment is provided. |
| `R8` | Concurrency Guard | Rejects stale writes/approvals if the record `version` changed since load (`HTTP 409`). |
| `R9` | Unapprove Governance Gate | Checks `ALLOW_APPROVER_UNAPPROVE` runtime toggle and approver cutoff before allowing `Approved -> Released`. |

---

## 5. Relational Database Schema Blueprint (SQLite / PostgreSQL)

Core tables for Adapter 1 (clean, normalized, multi-tenant ready):

1. `tenants` (`id`, `name`, `default_locale`, `holiday_country`, `created_at`)
2. `users` (`id`, `tenant_id`, `external_emp_id`, `email`, `full_name`, `role_mask`, `org_unit_id`, `active`)
3. `org_units` (`id`, `tenant_id`, `code`, `name`, `manager_user_id`)
4. `cost_objects` (`id`, `tenant_id`, `object_type`, `code`, `sub_code`, `label`, `org_unit_id`, `status`, `valid_from`, `valid_to`)
5. `service_codes` (`id`, `tenant_id`, `code`, `label`, `po_weight`, `sort_order`, `active`)
6. `period_cutoffs` (`id`, `tenant_id`, `period_ym`, `consultant_cutoff`, `approver_cutoff`, `is_open`)
7. `po_budgets` (`id`, `tenant_id`, `user_id`, `period_ym`, `po_number`, `po_item`, `allocated_hours`, `updated_by`, `updated_at`)
8. `timesheet_headers` (`id`, `tenant_id`, `user_id`, `period_ym`, `status`, `version`, `submitted_at`, `approved_at`, `approved_by`, `last_comment`)
9. `timesheet_lines` (`id`, `header_id`, `layer` [`DRAFT` | `SUBMITTED_SNAPSHOT` | `WORKING_APPROVED`], `work_date`, `cost_object_id`, `service_code`, `hours`, `note`)
10. `system_parameters` (`tenant_id`, `param_key`, `param_value`, `updated_by`, `updated_at`)
11. `audit_events` (`id`, `tenant_id`, `entity_type`, `entity_id`, `action`, `actor_id`, `reason`, `payload_json`, `created_at`)

---

## 6. Pluggable Storage Adapter Contract (TypeScript Interface)

```ts
export interface StorageAdapter {
  // Timesheet lifecycle
  getTimesheet(tenantId: string, userId: string, periodYm: string): Promise<TimesheetDetail>;
  saveDraft(cmd: SaveDraftCommand): Promise<TimesheetDetail>;
  releaseMonth(cmd: ReleaseCommand): Promise<TimesheetDetail>;
  saveApproverEdits(cmd: ApproverEditCommand): Promise<TimesheetDetail>;
  approveMonth(cmd: ApproveCommand): Promise<TimesheetDetail>;
  rejectMonth(cmd: RejectCommand): Promise<TimesheetDetail>;
  unapproveMonth(cmd: UnapproveCommand): Promise<TimesheetDetail>;

  // Worklists & FinOps Admin
  listApprovals(filter: ApprovalWorklistFilter): Promise<ApprovalWorklistRow[]>;
  listPeriodCutoffs(tenantId: string, year?: number): Promise<PeriodCutoff[]>;
  upsertPeriodCutoff(cutoff: PeriodCutoff): Promise<void>;
  listPoBudgets(tenantId: string, periodYm: string): Promise<PoBudgetRow[]>;
  bulkUpsertPoBudgets(tenantId: string, periodYm: string, rows: PoBudgetImportRow[]): Promise<BulkImportResult>;

  // Masterdata & Governance
  searchCostObjects(tenantId: string, query: string, type?: string): Promise<CostObject[]>;
  getSystemParameters(tenantId: string): Promise<SystemParameters>;
  saveSystemParameters(tenantId: string, params: SystemParameters, actorId: string): Promise<void>;
}
```

---

## 7. Proven UX Patterns to Include from Day 1

1. **7-Card Live KPI Strip (Consultant):** Hours this month, Weighted PO hours, Remaining PO balance (green/amber/red), Working days filled, Status badge, Cutoff deadline (with working days left), Open validation issues.
2. **Week View + Full Month Toggle:** Calm weekly input by default, 1-click switch to full 31-day horizontal matrix, plus a *Show weekends* switch.
3. **High-Speed Entry Helpers:** *Copy from previous month* (objects copied, hours 0), *Fill week (8h)*, *Repeat last week*, *Add / Copy / Delete line*.
4. **Unified Search Value Help Dialog:** Tabbed filter (*All*, *Recent & My Team*, *Projects*, *Cost Centres*, *Orders*) with instant 2-char search.
5. **1-Click 31-Day Inspection Modal + A4 PDF Report:** Clean printable summary with holiday shading, service-code weight breakdown, and digital approval stamp.
6. **Bulk Paste from Excel / CSV Upload for PO Budgets:** Paste 2 columns (`Employee ID` + `Hours`) straight from Excel with instant validation preview before committing.
7. **Full i18n from Day 1:** JSON translation bundles for `EN`, `NL`, `FR`, `DE`.
