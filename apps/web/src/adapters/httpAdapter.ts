import {
  ConcurrencyConflictError,
  ValidationFailedError,
  type AdminUnlockCommand,
  type ApprovalWorklistFilter,
  type ApprovalWorklistRow,
  type ApproveCommand,
  type ApproverEditCommand,
  type AuditEvent,
  type AuthSession,
  type BootstrapPayload,
  type BulkTimesheetTargetAction,
  type BulkTimesheetUploadCommand,
  type BulkTimesheetUploadItem,
  type BulkTimesheetUploadResult,
  type BulkUploadPreviewGroup,
  type BulkUploadRun,
  type CorrectionRequestCommand,
  type CostObject,
  type ExportBatch,
  type ExportBatchLine,
  type InitialSetupCommand,
  type LicenseStatus,
  type OrgUnit,
  type PeriodCutoff,
  type PoBudget,
  type PoBudgetImportRow,
  type PoBudgetRow,
  type RejectCommand,
  type ReleaseCommand,
  type RestoreVersionCommand,
  type Role,
  type SaveDraftCommand,
  type ServiceCode,
  type StorageAdapter,
  type SystemParameters,
  type Tenant,
  type TenantUpdateCommand,
  type TimesheetDetail,
  type TimesheetLineInput,
  type TimesheetVersion,
  type UnapproveCommand,
  type User
} from "@taktsheet/core";

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code?: string,
    public readonly details?: string
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

const REQUEST_TIMEOUT_MS = 30_000;

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(init?.headers as Record<string, string> | undefined)
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      credentials: "include",
      ...init,
      signal: controller.signal,
      headers
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 409) throw new ConcurrencyConflictError(body.error);
      if (res.status === 422 && Array.isArray(body.issues)) throw new ValidationFailedError(body.issues);
      if (res.status === 401) {
        throw new ApiRequestError(
          body.error || "Your session has expired. Please sign in again.",
          401,
          body.code || "UNAUTHORIZED",
          `${init?.method || "GET"} ${url} -> HTTP 401`
        );
      }
      if (res.status === 403) {
        throw new ApiRequestError(
          body.error || "You do not have permission to perform this action.",
          403,
          body.code || "FORBIDDEN",
          `${init?.method || "GET"} ${url} -> HTTP 403`
        );
      }
      throw new ApiRequestError(
        body.error || `Request failed (HTTP ${res.status})`,
        res.status,
        body.code,
        `${init?.method || "GET"} ${url} -> HTTP ${res.status}${body.error ? `: ${body.error}` : ""}`
      );
    }
    return body as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiRequestError(
        "The request timed out before the server responded. Refresh to verify whether your change was saved before retrying.",
        408,
        "REQUEST_TIMEOUT",
        `${init?.method || "GET"} ${url} timed out after ${REQUEST_TIMEOUT_MS / 1000}s`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export class HttpApiAdapter implements StorageAdapter {
  readonly adapterName = "SQLite REST API";

  async getSession(): Promise<AuthSession> {
    return reqJson("/api/auth/session");
  }

  async completeSetup(cmd: InitialSetupCommand): Promise<{ user: User }> {
    return reqJson("/api/auth/setup", { method: "POST", body: JSON.stringify(cmd) });
  }

  async login(email: string, password: string): Promise<{ user: User }> {
    return reqJson("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
  }

  async logout(): Promise<void> {
    await reqJson("/api/auth/logout", { method: "POST", body: "{}" });
  }

  async bootstrap(): Promise<BootstrapPayload> {
    return reqJson("/api/bootstrap");
  }

  async getTimesheet(_t: string, userId: string, periodYm: string): Promise<TimesheetDetail> {
    return reqJson(`/api/timesheets/${encodeURIComponent(userId)}/${encodeURIComponent(periodYm)}`);
  }

  async listUserMonths(_t: string, userId: string, year: number): Promise<TimesheetDetail[]> {
    return reqJson(`/api/users/${encodeURIComponent(userId)}/months/${year}`);
  }

  async copyPreviousMonthLines(_t: string, userId: string, periodYm: string): Promise<TimesheetLineInput[]> {
    return reqJson(`/api/timesheets/${encodeURIComponent(userId)}/${encodeURIComponent(periodYm)}/copy-previous`);
  }

  async saveDraft(cmd: SaveDraftCommand): Promise<TimesheetDetail> {
    return reqJson("/api/timesheets/draft", { method: "POST", body: JSON.stringify(cmd) });
  }

  async releaseMonth(cmd: ReleaseCommand): Promise<TimesheetDetail> {
    return reqJson("/api/timesheets/release", { method: "POST", body: JSON.stringify(cmd) });
  }

  async saveApproverEdits(cmd: ApproverEditCommand): Promise<TimesheetDetail> {
    return reqJson("/api/timesheets/approver-edit", { method: "POST", body: JSON.stringify(cmd) });
  }

  async approveMonth(cmd: ApproveCommand): Promise<TimesheetDetail> {
    return reqJson("/api/timesheets/approve", { method: "POST", body: JSON.stringify(cmd) });
  }

  async rejectMonth(cmd: RejectCommand): Promise<TimesheetDetail> {
    return reqJson("/api/timesheets/reject", { method: "POST", body: JSON.stringify(cmd) });
  }

  async unapproveMonth(cmd: UnapproveCommand): Promise<TimesheetDetail> {
    return reqJson("/api/timesheets/unapprove", { method: "POST", body: JSON.stringify(cmd) });
  }

  async requestCorrection(cmd: CorrectionRequestCommand): Promise<TimesheetDetail> {
    return reqJson("/api/timesheets/correction", { method: "POST", body: JSON.stringify(cmd) });
  }

  async listApprovals(filter: ApprovalWorklistFilter): Promise<ApprovalWorklistRow[]> {
    const q = new URLSearchParams({ periodYm: filter.periodYm });
    if (filter.orgUnitId) q.set("orgUnitId", filter.orgUnitId);
    if (filter.status) q.set("status", filter.status);
    if (filter.search) q.set("search", filter.search);
    if (filter.includeDrafts) q.set("includeDrafts", "true");
    return reqJson(`/api/approvals?${q.toString()}`);
  }

  async listPeriodCutoffs(_t: string, year?: number): Promise<PeriodCutoff[]> {
    return reqJson(`/api/admin/cutoffs${year ? `?year=${year}` : ""}`);
  }

  async upsertPeriodCutoff(cutoff: PeriodCutoff, actorId: string): Promise<PeriodCutoff> {
    return reqJson("/api/admin/cutoffs", { method: "POST", body: JSON.stringify({ cutoff, actorId }) });
  }

  async initializeYearCutoffs(_t: string, year: number, overwrite: boolean, actorId: string): Promise<PeriodCutoff[]> {
    return reqJson("/api/admin/cutoffs/init-year", { method: "POST", body: JSON.stringify({ year, overwrite, actorId }) });
  }

  async listPoBudgets(_t: string, periodYm: string): Promise<PoBudgetRow[]> {
    return reqJson(`/api/admin/po-budgets?periodYm=${encodeURIComponent(periodYm)}`);
  }

  async upsertPoBudget(_t: string, userId: string, periodYm: string, allocatedHours: number, poNumber: string, poItem: string, actorId: string): Promise<PoBudget> {
    return reqJson("/api/admin/po-budgets", {
      method: "POST",
      body: JSON.stringify({ userId, periodYm, allocatedHours, poNumber, poItem, actorId })
    });
  }

  async bulkUpsertPoBudgets(_t: string, periodYm: string, rows: PoBudgetImportRow[], actorId: string): Promise<{ inserted: number; updated: number; skipped: number }> {
    return reqJson("/api/admin/po-budgets/bulk", { method: "POST", body: JSON.stringify({ periodYm, rows, actorId }) });
  }

  async adminUnlock(cmd: AdminUnlockCommand): Promise<TimesheetDetail> {
    return reqJson("/api/admin/unlock", { method: "POST", body: JSON.stringify(cmd) });
  }

  async listTimesheetVersions(_t: string, userId: string, periodYm: string): Promise<TimesheetVersion[]> {
    return reqJson(`/api/timesheets/${encodeURIComponent(userId)}/${encodeURIComponent(periodYm)}/versions`);
  }

  async restoreTimesheetVersion(cmd: RestoreVersionCommand): Promise<TimesheetDetail> {
    return reqJson("/api/timesheets/restore", { method: "POST", body: JSON.stringify(cmd) });
  }

  async previewBulkUpload(
    _t: string,
    actorId: string,
    actorRole: Role,
    targetAction: BulkTimesheetTargetAction,
    items: BulkTimesheetUploadItem[]
  ): Promise<BulkUploadPreviewGroup[]> {
    return reqJson("/api/bulk-upload/preview", {
      method: "POST",
      body: JSON.stringify({ actorId, actorRole, targetAction, items })
    });
  }

  async bulkUploadTimesheets(cmd: BulkTimesheetUploadCommand): Promise<BulkTimesheetUploadResult> {
    return reqJson("/api/bulk-upload/execute", { method: "POST", body: JSON.stringify(cmd) });
  }

  async listBulkUploadRuns(_t: string, limit = 50): Promise<BulkUploadRun[]> {
    return reqJson(`/api/bulk-upload/runs?limit=${limit}`);
  }

  async undoBulkUploadRun(_t: string, runId: string, actorId: string, actorRole: Role): Promise<BulkUploadRun> {
    return reqJson(`/api/bulk-upload/runs/${encodeURIComponent(runId)}/undo`, {
      method: "POST",
      body: JSON.stringify({ actorId, actorRole })
    });
  }

  async previewAccountingExport(_t: string, periodYm: string): Promise<ExportBatchLine[]> {
    return reqJson(`/api/admin/exports/preview?periodYm=${encodeURIComponent(periodYm)}`);
  }

  async executeAccountingExport(_t: string, periodYm: string, actorId: string): Promise<ExportBatch> {
    return reqJson("/api/admin/exports/execute", { method: "POST", body: JSON.stringify({ periodYm, actorId }) });
  }

  async listExportBatches(_t: string, periodYm?: string): Promise<ExportBatch[]> {
    return reqJson(`/api/admin/exports/batches${periodYm ? `?periodYm=${encodeURIComponent(periodYm)}` : ""}`);
  }

  async getSystemParameters(): Promise<SystemParameters> {
    return reqJson("/api/admin/parameters");
  }

  async saveSystemParameters(_t: string, params: SystemParameters, actorId: string): Promise<SystemParameters> {
    return reqJson("/api/admin/parameters", { method: "POST", body: JSON.stringify({ params, actorId }) });
  }

  async listAuditEvents(_t: string, limit = 100): Promise<AuditEvent[]> {
    return reqJson(`/api/audit?limit=${limit}`);
  }

  async updateTenant(_t: string, update: TenantUpdateCommand, actorId: string): Promise<Tenant> {
    return reqJson("/api/admin/tenant", { method: "POST", body: JSON.stringify({ update, actorId }) });
  }

  async upsertOrgUnit(orgUnit: OrgUnit, actorId: string): Promise<OrgUnit> {
    return reqJson("/api/admin/org-units", { method: "POST", body: JSON.stringify({ orgUnit, actorId }) });
  }

  async deleteOrgUnit(_t: string, orgUnitId: string, actorId: string): Promise<void> {
    await reqJson(`/api/admin/org-units/${encodeURIComponent(orgUnitId)}?actorId=${encodeURIComponent(actorId)}`, { method: "DELETE" });
  }

  async upsertUser(user: User, actorId: string, password?: string): Promise<User> {
    return reqJson("/api/admin/users", { method: "POST", body: JSON.stringify({ user, password, actorId }) });
  }

  async upsertCostObject(costObject: CostObject, actorId: string): Promise<CostObject> {
    return reqJson("/api/admin/cost-objects", { method: "POST", body: JSON.stringify({ costObject, actorId }) });
  }

  async upsertServiceCode(serviceCode: ServiceCode, actorId: string): Promise<ServiceCode> {
    return reqJson("/api/admin/service-codes", { method: "POST", body: JSON.stringify({ serviceCode, actorId }) });
  }

  async getLicenseStatus(): Promise<LicenseStatus> {
    return reqJson("/api/admin/license");
  }

  async activateLicenseKey(_t: string, licenseKey: string, actorId: string): Promise<LicenseStatus> {
    return reqJson("/api/admin/license", { method: "POST", body: JSON.stringify({ licenseKey, actorId }) });
  }
}
