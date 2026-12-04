import {
  ConcurrencyConflictError,
  ValidationFailedError,
  type AdminUnlockCommand,
  type ApprovalWorklistFilter,
  type ApprovalWorklistRow,
  type ApproveCommand,
  type ApproverEditCommand,
  type AuditEvent,
  type BootstrapPayload,
  type CorrectionRequestCommand,
  type ExportBatch,
  type ExportBatchLine,
  type PeriodCutoff,
  type PoBudget,
  type PoBudgetImportRow,
  type PoBudgetRow,
  type RejectCommand,
  type ReleaseCommand,
  type SaveDraftCommand,
  type StorageAdapter,
  type SystemParameters,
  type TimesheetDetail,
  type TimesheetLineInput,
  type UnapproveCommand
} from "@taktsheet/core";

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 409) {
      throw new ConcurrencyConflictError(body.error);
    }
    if (res.status === 422 && Array.isArray(body.issues)) {
      throw new ValidationFailedError(body.issues);
    }
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export class HttpApiAdapter implements StorageAdapter {
  readonly adapterName = "SQLite REST API";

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
    return reqJson(`/api/approvals?${q.toString()}`);
  }

  async listPeriodCutoffs(_t: string, year?: number): Promise<PeriodCutoff[]> {
    const q = year ? `?year=${year}` : "";
    return reqJson(`/api/admin/cutoffs${q}`);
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

  async upsertPoBudget(
    _t: string,
    userId: string,
    periodYm: string,
    allocatedHours: number,
    poNumber: string,
    poItem: string,
    actorId: string
  ): Promise<PoBudget> {
    return reqJson("/api/admin/po-budgets", {
      method: "POST",
      body: JSON.stringify({ userId, periodYm, allocatedHours, poNumber, poItem, actorId })
    });
  }

  async bulkUpsertPoBudgets(
    _t: string,
    periodYm: string,
    rows: PoBudgetImportRow[],
    actorId: string
  ): Promise<{ inserted: number; updated: number; skipped: number }> {
    return reqJson("/api/admin/po-budgets/bulk", {
      method: "POST",
      body: JSON.stringify({ periodYm, rows, actorId })
    });
  }

  async adminUnlock(cmd: AdminUnlockCommand): Promise<TimesheetDetail> {
    return reqJson("/api/admin/unlock", { method: "POST", body: JSON.stringify(cmd) });
  }

  async previewAccountingExport(_t: string, periodYm: string): Promise<ExportBatchLine[]> {
    return reqJson(`/api/admin/exports/preview?periodYm=${encodeURIComponent(periodYm)}`);
  }

  async executeAccountingExport(_t: string, periodYm: string, actorId: string): Promise<ExportBatch> {
    return reqJson("/api/admin/exports/execute", { method: "POST", body: JSON.stringify({ periodYm, actorId }) });
  }

  async listExportBatches(_t: string, periodYm?: string): Promise<ExportBatch[]> {
    const q = periodYm ? `?periodYm=${encodeURIComponent(periodYm)}` : "";
    return reqJson(`/api/admin/exports/batches${q}`);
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
}
