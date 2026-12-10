import { computeAccountingNetDelta } from "./deltaExport.js";
import { proposeWorkingDayCutoffs, shiftPeriodYm } from "./holidays.js";
import { verifyLicenseKey } from "./licensing.js";
import { calcBaseHours, calcPoRemaining, calcServiceTotals, calcWeightedHours, normalizeCorrectionPeriod, round2 } from "./math.js";
import { createSeedDataset, DEFAULT_TENANT_ID, type SeedDataset } from "./seed.js";
import type {
  AdminUnlockCommand,
  ApprovalWorklistFilter,
  ApprovalWorklistRow,
  ApproveCommand,
  ApproverEditCommand,
  AuditEvent,
  BootstrapPayload,
  BulkTimesheetUploadCommand,
  BulkTimesheetUploadItemResult,
  BulkTimesheetUploadResult,
  CorrectionRequestCommand,
  CostObject,
  ExportBatch,
  ExportBatchLine,
  LicenseStatus,
  OrgUnit,
  PeriodCutoff,
  PoBudget,
  PoBudgetImportRow,
  PoBudgetRow,
  RejectCommand,
  ReleaseCommand,
  SaveDraftCommand,
  ServiceCode,
  StorageAdapter,
  SystemParameters,
  Tenant,
  TenantUpdateCommand,
  TimesheetDetail,
  TimesheetHeader,
  TimesheetLayer,
  TimesheetLine,
  TimesheetLineInput,
  UnapproveCommand,
  User
} from "./types.js";
import { hasBlockingErrors, validateTimesheet } from "./validator.js";

const STORAGE_KEY = "taktsheet_demo_state_v2";

export class ConcurrencyConflictError extends Error {
  readonly statusCode = 409;
  constructor(message = "This timesheet was updated in another session. Please refresh before continuing.") {
    super(message);
    this.name = "ConcurrencyConflictError";
  }
}

export class ValidationFailedError extends Error {
  readonly statusCode = 422;
  constructor(public readonly issues: ReturnType<typeof validateTimesheet>) {
    super(issues.map((i) => i.message).join(" "));
    this.name = "ValidationFailedError";
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export class DemoStorageAdapter implements StorageAdapter {
  readonly adapterName = "BrowserDemoAdapter (LocalStorage)";
  private state: SeedDataset;
  private persistToBrowser: boolean;

  constructor(options?: { persistToBrowser?: boolean }) {
    this.persistToBrowser = options?.persistToBrowser ?? typeof globalThis.localStorage !== "undefined";
    this.state = this.loadInitialState();
  }

  private loadInitialState(): SeedDataset {
    if (this.persistToBrowser && typeof globalThis.localStorage !== "undefined") {
      try {
        const raw = globalThis.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as SeedDataset;
          if (parsed && parsed.tenant?.branding && Array.isArray(parsed.users)) {
            return parsed;
          }
        }
      } catch {
        // Fallback to clean seed
      }
    }
    return createSeedDataset();
  }

  private persist(): void {
    if (this.persistToBrowser && typeof globalThis.localStorage !== "undefined") {
      try {
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch {
        // Ignore quota errors
      }
    }
  }

  async resetDemo(): Promise<void> {
    this.state = createSeedDataset();
    if (this.persistToBrowser && typeof globalThis.localStorage !== "undefined") {
      globalThis.localStorage.removeItem(STORAGE_KEY);
    }
    this.persist();
  }

  private actorName(actorId: string): string {
    return this.state.users.find((u) => u.id === actorId)?.fullName ?? actorId;
  }

  private recordAudit(
    entityType: AuditEvent["entityType"],
    entityId: string,
    action: string,
    actorId: string,
    reason: string | null,
    payload: unknown
  ): void {
    this.state.auditEvents.unshift({
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      tenantId: this.state.tenant.id,
      entityType,
      entityId,
      action,
      actorId,
      actorName: this.actorName(actorId),
      reason,
      payloadJson: JSON.stringify(payload),
      createdAt: nowIso()
    });
  }

  private findOrCreateHeader(tenantId: string, userId: string, periodYm: string): TimesheetHeader {
    let header = this.state.headers.find(
      (h) => h.tenantId === tenantId && h.userId === userId && h.periodYm === periodYm
    );
    if (!header) {
      header = {
        id: `ts-${userId}-${periodYm}`,
        tenantId,
        userId,
        periodYm,
        status: "DRAFT",
        version: 1,
        submittedAt: null,
        approvedAt: null,
        approvedBy: null,
        lastComment: null,
        editedByApprover: false,
        updatedAt: nowIso()
      };
      this.state.headers.push(header);
    }
    return header;
  }

  private getLayerLines(headerId: string, layer: TimesheetLayer): TimesheetLine[] {
    return this.state.lines.filter((l) => l.headerId === headerId && l.layer === layer);
  }

  private replaceLayerLines(headerId: string, layer: TimesheetLayer, inputs: TimesheetLineInput[]): void {
    this.state.lines = this.state.lines.filter((l) => !(l.headerId === headerId && l.layer === layer));
    for (const input of inputs) {
      const hours = round2(input.hours);
      if (hours === 0) continue;
      this.state.lines.push({
        id: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        headerId,
        layer,
        workDate: input.workDate,
        costObjectId: input.costObjectId,
        serviceCode: input.serviceCode,
        hours,
        note: input.note,
        correctionPeriod: normalizeCorrectionPeriod(input.correctionPeriod)
      });
    }
  }

  private buildDetail(header: TimesheetHeader): TimesheetDetail {
    const draftLines = this.getLayerLines(header.id, "DRAFT");
    const submittedSnapshot = this.getLayerLines(header.id, "SUBMITTED_SNAPSHOT");
    const workingLines = this.getLayerLines(header.id, "WORKING_APPROVED");

    const activeLines =
      header.status === "DRAFT" || header.status === "REOPENED"
        ? draftLines
        : header.editedByApprover
          ? workingLines
          : workingLines.length > 0
            ? workingLines
            : submittedSnapshot;

    const poBudget =
      this.state.poBudgets.find(
        (b) => b.tenantId === header.tenantId && b.userId === header.userId && b.periodYm === header.periodYm
      ) ?? null;

    const periodCutoff =
      this.state.periodCutoffs.find((c) => c.tenantId === header.tenantId && c.periodYm === header.periodYm) ?? null;

    const baseTotal = calcBaseHours(activeLines);
    const weightedTotal = calcWeightedHours(activeLines, this.state.serviceCodes);
    const poRemaining = calcPoRemaining(poBudget?.allocatedHours ?? null, weightedTotal);

    return clone({
      header,
      activeLines,
      submittedSnapshot,
      workingLines,
      poBudget,
      periodCutoff,
      baseTotal,
      weightedTotal,
      poRemaining,
      verifiedAt: nowIso()
    });
  }

  private assertVersion(header: TimesheetHeader, expectedVersion: number): void {
    if (this.state.systemParameters.ruleModes.R8 !== "OFF" && header.version !== expectedVersion) {
      throw new ConcurrencyConflictError();
    }
  }

  async bootstrap(_tenantId = DEFAULT_TENANT_ID): Promise<BootstrapPayload> {
    const licenseStatus = await this.getLicenseStatus(_tenantId);
    return clone({
      tenant: this.state.tenant,
      users: this.state.users,
      orgUnits: this.state.orgUnits,
      costObjects: this.state.costObjects,
      serviceCodes: this.state.serviceCodes,
      periodCutoffs: this.state.periodCutoffs,
      systemParameters: this.state.systemParameters,
      licenseStatus
    });
  }

  async getTimesheet(tenantId: string, userId: string, periodYm: string): Promise<TimesheetDetail> {
    const existing = this.state.headers.find(
      (h) => h.tenantId === tenantId && h.userId === userId && h.periodYm === periodYm
    );
    if (existing) return this.buildDetail(existing);
    return this.buildDetail({
      id: `ts-${userId}-${periodYm}`,
      tenantId,
      userId,
      periodYm,
      status: "DRAFT",
      version: 1,
      submittedAt: null,
      approvedAt: null,
      approvedBy: null,
      lastComment: null,
      editedByApprover: false,
      updatedAt: ""
    });
  }

  async listUserMonths(tenantId: string, userId: string, year: number): Promise<TimesheetDetail[]> {
    const out: TimesheetDetail[] = [];
    for (let m = 12; m >= 1; m--) {
      const ym = `${year}${String(m).padStart(2, "0")}`;
      const existing = this.state.headers.find(
        (h) => h.tenantId === tenantId && h.userId === userId && h.periodYm === ym
      );
      if (existing) {
        out.push(this.buildDetail(existing));
      } else {
        out.push(
          this.buildDetail({
            id: `ts-${userId}-${ym}`,
            tenantId,
            userId,
            periodYm: ym,
            status: "DRAFT",
            version: 1,
            submittedAt: null,
            approvedAt: null,
            approvedBy: null,
            lastComment: null,
            editedByApprover: false,
            updatedAt: ""
          })
        );
      }
    }
    return out;
  }

  async copyPreviousMonthLines(tenantId: string, userId: string, periodYm: string): Promise<TimesheetLineInput[]> {
    const prevYm = shiftPeriodYm(periodYm, -1);
    const prevDetail = await this.getTimesheet(tenantId, userId, prevYm);
    const unique = new Map<string, TimesheetLineInput>();
    for (const l of prevDetail.activeLines) {
      if (normalizeCorrectionPeriod(l.correctionPeriod)) continue;
      const k = `${l.costObjectId}|${l.serviceCode}`;
      if (!unique.has(k)) {
        unique.set(k, {
          workDate: `${periodYm.slice(0, 4)}-${periodYm.slice(4, 6)}-01`,
          costObjectId: l.costObjectId,
          serviceCode: l.serviceCode,
          hours: 0
        });
      }
    }
    return [...unique.values()];
  }

  async saveDraft(cmd: SaveDraftCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    this.assertVersion(header, cmd.expectedVersion);

    if (header.status !== "DRAFT" && header.status !== "REOPENED") {
      throw new Error(`Cannot save draft while status is ${header.status}.`);
    }

    const detail = this.buildDetail(header);
    const issues = validateTimesheet({
      periodYm: cmd.periodYm,
      todayIso: todayIso(),
      role: cmd.actorRole,
      action: "SAVE_DRAFT",
      lines: cmd.lines,
      costObjects: this.state.costObjects,
      serviceCodes: this.state.serviceCodes,
      periodCutoff: detail.periodCutoff,
      poBudget: detail.poBudget,
      params: this.state.systemParameters,
      country: this.state.tenant.holidayCountry
    });
    if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

    this.replaceLayerLines(header.id, "DRAFT", cmd.lines);
    header.status = "DRAFT";
    header.version += 1;
    header.updatedAt = nowIso();

    this.recordAudit("TIMESHEET", header.id, "SAVED_DRAFT", cmd.actorId, null, {
      periodYm: cmd.periodYm,
      lineCount: cmd.lines.filter((l) => l.hours > 0).length
    });
    this.persist();
    return this.buildDetail(header);
  }

  async releaseMonth(cmd: ReleaseCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    this.assertVersion(header, cmd.expectedVersion);

    if (header.status !== "DRAFT" && header.status !== "REOPENED") {
      throw new Error(`Cannot release timesheet from status ${header.status}.`);
    }

    const detail = this.buildDetail(header);
    const issues = validateTimesheet({
      periodYm: cmd.periodYm,
      todayIso: todayIso(),
      role: cmd.actorRole,
      action: "RELEASE",
      lines: cmd.lines,
      costObjects: this.state.costObjects,
      serviceCodes: this.state.serviceCodes,
      periodCutoff: detail.periodCutoff,
      poBudget: detail.poBudget,
      params: this.state.systemParameters,
      country: this.state.tenant.holidayCountry
    });
    if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

    this.replaceLayerLines(header.id, "DRAFT", cmd.lines);
    this.replaceLayerLines(header.id, "SUBMITTED_SNAPSHOT", cmd.lines);
    this.replaceLayerLines(header.id, "WORKING_APPROVED", cmd.lines);

    header.status = "RELEASED";
    header.version += 1;
    header.submittedAt = nowIso();
    header.editedByApprover = false;
    header.updatedAt = nowIso();

    this.recordAudit("TIMESHEET", header.id, "RELEASED", cmd.actorId, null, {
      periodYm: cmd.periodYm,
      baseHours: calcBaseHours(cmd.lines),
      weightedHours: calcWeightedHours(cmd.lines, this.state.serviceCodes)
    });
    this.persist();
    return this.buildDetail(header);
  }

  async saveApproverEdits(cmd: ApproverEditCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    this.assertVersion(header, cmd.expectedVersion);

    if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") {
      throw new Error(`Approver can only edit RELEASED or CORRECTION_REQ timesheets (current: ${header.status}).`);
    }

    const detail = this.buildDetail(header);
    const issues = validateTimesheet({
      periodYm: cmd.periodYm,
      todayIso: todayIso(),
      role: cmd.actorRole,
      action: cmd.approveAfterSave ? "APPROVE" : "APPROVER_EDIT",
      lines: cmd.lines,
      costObjects: this.state.costObjects,
      serviceCodes: this.state.serviceCodes,
      periodCutoff: detail.periodCutoff,
      poBudget: detail.poBudget,
      params: this.state.systemParameters,
      country: this.state.tenant.holidayCountry
    });
    if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

    this.replaceLayerLines(header.id, "WORKING_APPROVED", cmd.lines);
    header.editedByApprover = true;
    header.version += 1;
    header.updatedAt = nowIso();

    if (cmd.approveAfterSave) {
      header.status = "APPROVED";
      header.approvedAt = nowIso();
      header.approvedBy = cmd.actorId;
    } else {
      header.status = "RELEASED";
    }

    this.recordAudit(
      "TIMESHEET",
      header.id,
      cmd.approveAfterSave ? "EDITED_AND_APPROVED_BY_APPROVER" : "EDITED_BY_APPROVER",
      cmd.actorId,
      "Working copy updated while preserving immutable consultant snapshot.",
      { periodYm: cmd.periodYm, weightedHours: calcWeightedHours(cmd.lines, this.state.serviceCodes) }
    );
    this.persist();
    return this.buildDetail(header);
  }

  async approveMonth(cmd: ApproveCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    this.assertVersion(header, cmd.expectedVersion);

    if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") {
      throw new Error(`Cannot approve timesheet from status ${header.status}.`);
    }

    const detail = this.buildDetail(header);
    const bypassPoCap = Boolean(cmd.forceBypassPo && cmd.actorRole === "ADMIN" && this.state.systemParameters.allowAdminSuperApprove);

    const issues = validateTimesheet({
      periodYm: cmd.periodYm,
      todayIso: todayIso(),
      role: cmd.actorRole,
      action: "APPROVE",
      lines: detail.activeLines,
      costObjects: this.state.costObjects,
      serviceCodes: this.state.serviceCodes,
      periodCutoff: detail.periodCutoff,
      poBudget: detail.poBudget,
      params: this.state.systemParameters,
      country: this.state.tenant.holidayCountry,
      bypassPoCap
    });
    if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

    header.status = "APPROVED";
    header.approvedAt = nowIso();
    header.approvedBy = cmd.actorId;
    header.version += 1;
    header.updatedAt = nowIso();

    this.recordAudit(
      "TIMESHEET",
      header.id,
      bypassPoCap ? "FORCED_PO_BYPASS" : "APPROVED",
      cmd.actorId,
      cmd.reason ?? null,
      { periodYm: cmd.periodYm, weightedHours: detail.weightedTotal }
    );
    this.persist();
    return this.buildDetail(header);
  }

  async rejectMonth(cmd: RejectCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    this.assertVersion(header, cmd.expectedVersion);

    if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") {
      throw new Error(`Cannot reject timesheet from status ${header.status}. Unapprove first if already Approved.`);
    }

    const detail = this.buildDetail(header);
    const issues = validateTimesheet({
      periodYm: cmd.periodYm,
      todayIso: todayIso(),
      role: cmd.actorRole,
      action: "REJECT",
      lines: detail.activeLines,
      costObjects: this.state.costObjects,
      serviceCodes: this.state.serviceCodes,
      periodCutoff: detail.periodCutoff,
      poBudget: detail.poBudget,
      params: this.state.systemParameters,
      country: this.state.tenant.holidayCountry,
      comment: cmd.comment
    });
    if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

    this.replaceLayerLines(header.id, "DRAFT", detail.activeLines);
    this.replaceLayerLines(header.id, "WORKING_APPROVED", []);

    header.status = "REOPENED";
    header.lastComment = cmd.comment.trim();
    header.approvedAt = null;
    header.approvedBy = null;
    header.version += 1;
    header.updatedAt = nowIso();

    this.recordAudit("TIMESHEET", header.id, "REJECTED", cmd.actorId, cmd.comment.trim(), { periodYm: cmd.periodYm });
    this.persist();
    return this.buildDetail(header);
  }

  async unapproveMonth(cmd: UnapproveCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    this.assertVersion(header, cmd.expectedVersion);

    if (header.status !== "APPROVED") throw new Error("Only APPROVED timesheets can be unapproved.");

    const detail = this.buildDetail(header);
    const issues = validateTimesheet({
      periodYm: cmd.periodYm,
      todayIso: todayIso(),
      role: cmd.actorRole,
      action: "UNAPPROVE",
      lines: detail.activeLines,
      costObjects: this.state.costObjects,
      serviceCodes: this.state.serviceCodes,
      periodCutoff: detail.periodCutoff,
      poBudget: detail.poBudget,
      params: this.state.systemParameters,
      country: this.state.tenant.holidayCountry
    });
    if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

    header.status = "RELEASED";
    header.approvedAt = null;
    header.approvedBy = null;
    header.version += 1;
    header.updatedAt = nowIso();

    this.recordAudit("TIMESHEET", header.id, "UNAPPROVED", cmd.actorId, cmd.reason ?? "Returned to Released", {
      periodYm: cmd.periodYm
    });
    this.persist();
    return this.buildDetail(header);
  }

  async requestCorrection(cmd: CorrectionRequestCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    this.assertVersion(header, cmd.expectedVersion);
    if (header.status !== "RELEASED") {
      throw new Error("Correction requests can only be filed while a timesheet is Released (awaiting approval).");
    }
    if (!cmd.comment.trim()) throw new Error("Please describe what needs to be corrected.");

    header.status = "CORRECTION_REQ";
    header.lastComment = cmd.comment.trim();
    header.version += 1;
    header.updatedAt = nowIso();

    this.recordAudit("TIMESHEET", header.id, "CORRECTION_REQUESTED", cmd.actorId, cmd.comment.trim(), {
      periodYm: cmd.periodYm
    });
    this.persist();
    return this.buildDetail(header);
  }

  async listApprovals(filter: ApprovalWorklistFilter): Promise<ApprovalWorklistRow[]> {
    const orgMap = new Map(this.state.orgUnits.map((o) => [o.id, o]));
    const rows: ApprovalWorklistRow[] = [];

    for (const user of this.state.users) {
      if (!user.active) continue;
      if (filter.orgUnitId && filter.orgUnitId !== "ALL" && user.orgUnitId !== filter.orgUnitId) continue;

      let header = this.state.headers.find(
        (h) => h.tenantId === filter.tenantId && h.userId === user.id && h.periodYm === filter.periodYm
      );

      if (!filter.includeDrafts) {
        if (!header || header.status === "DRAFT" || header.status === "REOPENED") continue;
      } else if (!header) {
        header = {
          id: `ts-${user.id}-${filter.periodYm}`,
          tenantId: filter.tenantId,
          userId: user.id,
          periodYm: filter.periodYm,
          status: "DRAFT",
          version: 1,
          submittedAt: null,
          approvedAt: null,
          approvedBy: null,
          lastComment: null,
          editedByApprover: false,
          updatedAt: ""
        };
      }

      if (filter.status === "TO_VALIDATE" && header.status === "APPROVED") continue;
      if (filter.status === "APPROVED" && header.status !== "APPROVED") continue;
      if (filter.status === "DRAFT" && header.status !== "DRAFT" && header.status !== "REOPENED") continue;
      if (filter.status === "RELEASED" && header.status !== "RELEASED") continue;
      if (filter.status === "CORRECTION_REQ" && header.status !== "CORRECTION_REQ") continue;
      if (filter.status === "REOPENED" && header.status !== "REOPENED") continue;

      const detail = this.buildDetail(header);
      const correctionPeriods = [
        ...new Set(
          detail.activeLines
            .filter((l) => l.hours !== 0 && normalizeCorrectionPeriod(l.correctionPeriod))
            .map((l) => normalizeCorrectionPeriod(l.correctionPeriod) as string)
        )
      ].sort();

      const advisories = validateTimesheet({
        periodYm: header.periodYm,
        todayIso: todayIso(),
        role: "APPROVER",
        action: "APPROVE",
        lines: detail.activeLines,
        costObjects: this.state.costObjects,
        serviceCodes: this.state.serviceCodes,
        periodCutoff: detail.periodCutoff,
        poBudget: detail.poBudget,
        params: this.state.systemParameters,
        country: this.state.tenant.holidayCountry,
        bypassCutoff: true
      }).filter((i) => i.severity === "WARNING");

      const row: ApprovalWorklistRow = {
        headerId: header.id,
        userId: user.id,
        employeeName: user.fullName,
        externalEmpId: user.externalEmpId,
        orgUnitId: user.orgUnitId,
        orgUnitName: orgMap.get(user.orgUnitId)?.name ?? "-",
        periodYm: header.periodYm,
        status: header.status,
        version: header.version,
        baseHours: detail.baseTotal,
        weightedHours: detail.weightedTotal,
        poAllocated: detail.poBudget?.allocatedHours ?? null,
        poRemaining: detail.poRemaining,
        serviceTotals: calcServiceTotals(detail.activeLines, this.state.serviceCodes),
        submittedAt: header.submittedAt,
        lastComment: header.lastComment,
        editedByApprover: header.editedByApprover,
        correctionPeriods,
        advisoryCount: advisories.length,
        advisories
      };

      if (filter.search?.trim()) {
        const q = filter.search.trim().toLowerCase();
        const hay = `${row.employeeName} ${row.externalEmpId} ${row.orgUnitName} ${row.lastComment ?? ""}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      rows.push(row);
    }

    const priority: Record<ApprovalWorklistRow["status"], number> = {
      CORRECTION_REQ: 0,
      RELEASED: 1,
      APPROVED: 2,
      DRAFT: 3,
      REOPENED: 4
    };
    return rows.sort((a, b) => priority[a.status] - priority[b.status] || a.employeeName.localeCompare(b.employeeName));
  }

  async listPeriodCutoffs(tenantId: string, year?: number): Promise<PeriodCutoff[]> {
    return clone(
      this.state.periodCutoffs
        .filter((c) => c.tenantId === tenantId && (!year || c.periodYm.startsWith(String(year))))
        .sort((a, b) => b.periodYm.localeCompare(a.periodYm))
    );
  }

  async upsertPeriodCutoff(cutoff: PeriodCutoff, actorId: string): Promise<PeriodCutoff> {
    const idx = this.state.periodCutoffs.findIndex(
      (c) => c.tenantId === cutoff.tenantId && c.periodYm === cutoff.periodYm
    );
    if (idx >= 0) this.state.periodCutoffs[idx] = clone(cutoff);
    else this.state.periodCutoffs.push(clone(cutoff));
    this.recordAudit("PERIOD_CUTOFF", cutoff.periodYm, "CUTOFF_SAVED", actorId, null, cutoff);
    this.persist();
    return clone(cutoff);
  }

  async initializeYearCutoffs(tenantId: string, year: number, overwrite: boolean, actorId: string): Promise<PeriodCutoff[]> {
    for (let m = 1; m <= 12; m++) {
      const ym = `${year}${String(m).padStart(2, "0")}`;
      const existing = this.state.periodCutoffs.find((c) => c.tenantId === tenantId && c.periodYm === ym);
      if (existing && !overwrite) continue;
      const proposed = proposeWorkingDayCutoffs(ym, this.state.tenant.holidayCountry);
      const next: PeriodCutoff = {
        id: `cut-${ym}`,
        tenantId,
        periodYm: ym,
        consultantCutoff: proposed.consultantCutoff,
        approverCutoff: proposed.approverCutoff,
        isOpen: true
      };
      if (existing) Object.assign(existing, next);
      else this.state.periodCutoffs.push(next);
    }
    this.recordAudit("PERIOD_CUTOFF", String(year), "YEAR_INITIALIZED", actorId, `Initialized 12 months for ${year}`, { year, overwrite });
    this.persist();
    return this.listPeriodCutoffs(tenantId, year);
  }

  async listPoBudgets(tenantId: string, periodYm: string): Promise<PoBudgetRow[]> {
    const orgMap = new Map(this.state.orgUnits.map((o) => [o.id, o]));
    const rows: PoBudgetRow[] = [];

    for (const budget of this.state.poBudgets) {
      if (budget.tenantId !== tenantId || budget.periodYm !== periodYm) continue;
      const user = this.state.users.find((u) => u.id === budget.userId);
      if (!user) continue;
      const header = this.state.headers.find(
        (h) => h.tenantId === tenantId && h.userId === user.id && h.periodYm === periodYm
      );
      const consumedWeighted = header ? this.buildDetail(header).weightedTotal : 0;
      const remainingHours = round2(budget.allocatedHours - consumedWeighted);
      const utilizationPct = budget.allocatedHours > 0 ? round2((consumedWeighted / budget.allocatedHours) * 100) : 0;

      rows.push({
        userId: user.id,
        externalEmpId: user.externalEmpId,
        employeeName: user.fullName,
        orgUnitName: orgMap.get(user.orgUnitId)?.name ?? "-",
        periodYm,
        poNumber: budget.poNumber,
        poItem: budget.poItem,
        allocatedHours: budget.allocatedHours,
        consumedWeighted,
        remainingHours,
        utilizationPct
      });
    }
    return rows.sort((a, b) => a.remainingHours - b.remainingHours);
  }

  async upsertPoBudget(
    tenantId: string,
    userId: string,
    periodYm: string,
    allocatedHours: number,
    poNumber: string,
    poItem: string,
    actorId: string
  ): Promise<PoBudget> {
    if (!userId || !userId.trim()) {
      throw new Error("Consultant selection is required.");
    }
    if (!/^\d{6}$/.test(periodYm) || Number(periodYm.slice(4, 6)) < 1 || Number(periodYm.slice(4, 6)) > 12) {
      throw new Error(`Invalid period "${periodYm}". Expected YYYYMM.`);
    }
    if (typeof allocatedHours !== "number" || !Number.isFinite(allocatedHours) || allocatedHours < 0) {
      throw new Error("Allocated hours must be a number greater than or equal to 0.");
    }
    const existing = this.state.poBudgets.find(
      (b) => b.tenantId === tenantId && b.userId === userId && b.periodYm === periodYm
    );
    const record: PoBudget = {
      id: existing?.id ?? `po-${userId}-${periodYm}`,
      tenantId,
      userId,
      periodYm,
      poNumber: poNumber || `PO-${periodYm}-${userId}`,
      poItem: poItem || "L1",
      allocatedHours: round2(allocatedHours),
      updatedBy: actorId,
      updatedAt: nowIso()
    };
    if (existing) Object.assign(existing, record);
    else this.state.poBudgets.push(record);
    this.recordAudit("PO_BUDGET", record.id, "PO_BUDGET_UPSERTED", actorId, null, record);
    this.persist();
    return clone(record);
  }

  async bulkUpsertPoBudgets(
    tenantId: string,
    periodYm: string,
    rows: PoBudgetImportRow[],
    actorId: string
  ): Promise<{ inserted: number; updated: number; skipped: number }> {
    const userByEmpId = new Map(this.state.users.map((u) => [u.externalEmpId.toUpperCase(), u]));
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    for (const r of rows) {
      const user = userByEmpId.get(r.externalEmpId.toUpperCase());
      if (!user || typeof r.allocatedHours !== "number" || !Number.isFinite(r.allocatedHours) || r.allocatedHours < 0) {
        skipped++;
        continue;
      }
      const existing = this.state.poBudgets.find(
        (b) => b.tenantId === tenantId && b.userId === user.id && b.periodYm === periodYm
      );
      if (existing) {
        existing.allocatedHours = round2(r.allocatedHours);
        if (r.poNumber) existing.poNumber = r.poNumber;
        if (r.poItem) existing.poItem = r.poItem;
        existing.updatedBy = actorId;
        existing.updatedAt = nowIso();
        updated++;
      } else {
        this.state.poBudgets.push({
          id: `po-${user.id}-${periodYm}`,
          tenantId,
          userId: user.id,
          periodYm,
          poNumber: r.poNumber || `PO-${periodYm}-${user.externalEmpId}`,
          poItem: r.poItem || "L1",
          allocatedHours: round2(r.allocatedHours),
          updatedBy: actorId,
          updatedAt: nowIso()
        });
        inserted++;
      }
    }

    this.recordAudit("PO_BUDGET", periodYm, "BULK_PO_IMPORT", actorId, `Bulk PO import: ${inserted} new, ${updated} updated.`, {
      inserted,
      updated,
      skipped
    });
    this.persist();
    return { inserted, updated, skipped };
  }

  async adminUnlock(cmd: AdminUnlockCommand): Promise<TimesheetDetail> {
    const reason = (cmd.reason ?? "").trim();
    if (!reason) throw new Error("A mandatory audit reason is required for Admin override actions.");
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    const detail = this.buildDetail(header);

    if (cmd.action === "UNAPPROVE") {
      if (header.status !== "APPROVED") throw new Error("Timesheet is not Approved.");
      header.status = "RELEASED";
      header.approvedAt = null;
      header.approvedBy = null;
      header.version += 1;
      header.updatedAt = nowIso();
      this.recordAudit("TIMESHEET", header.id, "ADMIN_UNAPPROVE", cmd.actorId, reason, { periodYm: cmd.periodYm });
    } else if (cmd.action === "UNRELEASE") {
      if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") {
        throw new Error("Timesheet must be Released or Correction Requested.");
      }
      this.replaceLayerLines(header.id, "DRAFT", detail.activeLines);
      this.replaceLayerLines(header.id, "WORKING_APPROVED", []);
      this.replaceLayerLines(header.id, "SUBMITTED_SNAPSHOT", []);
      header.status = "DRAFT";
      header.submittedAt = null;
      header.editedByApprover = false;
      header.version += 1;
      header.updatedAt = nowIso();
      this.recordAudit("TIMESHEET", header.id, "ADMIN_UNRELEASE", cmd.actorId, reason, { periodYm: cmd.periodYm });
    } else if (cmd.action === "FORCE_APPROVE") {
      if (!this.state.systemParameters.allowAdminSuperApprove) {
        throw new Error("Admin Force Approve is disabled in System Parameters.");
      }
      if (header.status === "DRAFT" || header.status === "REOPENED") {
        const draftLines = this.getLayerLines(header.id, "DRAFT");
        this.replaceLayerLines(header.id, "SUBMITTED_SNAPSHOT", draftLines);
        this.replaceLayerLines(header.id, "WORKING_APPROVED", draftLines);
        header.submittedAt = header.submittedAt ?? nowIso();
        header.editedByApprover = false;
      }
      header.status = "APPROVED";
      header.approvedAt = nowIso();
      header.approvedBy = cmd.actorId;
      header.version += 1;
      header.updatedAt = nowIso();
      this.recordAudit("TIMESHEET", header.id, "FORCED_PO_BYPASS", cmd.actorId, reason, { periodYm: cmd.periodYm });
    } else if (cmd.action === "REPLAY_SNAPSHOT") {
      if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") {
        throw new Error("Replay Snapshot is only allowed on Released or Correction Requested timesheets.");
      }
      const snap = this.getLayerLines(header.id, "SUBMITTED_SNAPSHOT");
      if (snap.length === 0) throw new Error("No submitted snapshot exists to replay.");
      this.replaceLayerLines(header.id, "WORKING_APPROVED", snap);
      header.editedByApprover = false;
      header.version += 1;
      header.updatedAt = nowIso();
      this.recordAudit("TIMESHEET", header.id, "ADMIN_REPLAY_SNAPSHOT", cmd.actorId, reason, { restoredLines: snap.length });
    } else {
      throw new Error(`Unsupported admin unlock action "${String(cmd.action)}".`);
    }

    this.persist();
    return this.buildDetail(header);
  }

  async bulkUploadTimesheets(cmd: BulkTimesheetUploadCommand): Promise<BulkTimesheetUploadResult> {
    if (!Array.isArray(cmd.items) || cmd.items.length === 0) {
      throw new Error("No timesheet items provided for bulk upload.");
    }

    const seenKeys = new Set<string>();
    const userMap = new Map(this.state.users.map((u) => [u.id, u]));
    const planned: {
      item: BulkTimesheetUploadCommand["items"][number];
      user: User;
      skip: boolean;
      existingStatus?: TimesheetHeader["status"];
    }[] = [];

    // Phase 1: Validate every non-skipped consultant-month atomically before mutating state
    for (const item of cmd.items) {
      if (!Array.isArray(item.lines)) {
        throw new Error(`Invalid lines array for user "${item.userId}" (${item.periodYm}).`);
      }
      const dupKey = `${item.userId}|${item.periodYm}`;
      if (seenKeys.has(dupKey)) {
        throw new Error(`Duplicate bulk upload item for user "${item.userId}" in period ${item.periodYm}.`);
      }
      seenKeys.add(dupKey);

      const user = userMap.get(item.userId);
      if (!user) {
        throw new Error(`Unknown user ID "${item.userId}" in bulk upload.`);
      }
      if (!user.active) {
        throw new Error(`User ${user.fullName} (${user.externalEmpId}) is inactive and cannot receive bulk timesheet uploads.`);
      }

      const existingHeader = this.state.headers.find(
        (h) => h.tenantId === cmd.tenantId && h.userId === item.userId && h.periodYm === item.periodYm
      );

      if (
        existingHeader &&
        (existingHeader.status === "APPROVED" ||
          existingHeader.status === "RELEASED" ||
          existingHeader.status === "CORRECTION_REQ")
      ) {
        if (cmd.skipLockedMonths) {
          planned.push({ item, user, skip: true, existingStatus: existingHeader.status });
          continue;
        }
        throw new Error(
          `Timesheet for ${user.fullName} (${item.periodYm}) is locked (${existingHeader.status}). Enable Skip Locked Months or unlock it first.`
        );
      }

      const poBudget =
        this.state.poBudgets.find(
          (b) => b.tenantId === cmd.tenantId && b.userId === item.userId && b.periodYm === item.periodYm
        ) ?? null;
      const periodCutoff =
        this.state.periodCutoffs.find((c) => c.tenantId === cmd.tenantId && c.periodYm === item.periodYm) ?? null;

      const issues = validateTimesheet({
        periodYm: item.periodYm,
        todayIso: todayIso(),
        role: "ADMIN",
        action: cmd.targetAction === "SAVE_AND_RELEASE" ? "RELEASE" : "SAVE_DRAFT",
        lines: item.lines,
        costObjects: this.state.costObjects,
        serviceCodes: this.state.serviceCodes,
        periodCutoff,
        poBudget,
        params: this.state.systemParameters,
        country: this.state.tenant.holidayCountry
      });

      if (hasBlockingErrors(issues)) {
        throw new ValidationFailedError(
          issues.map((i) => ({
            ...i,
            message: `[${user.externalEmpId} / ${item.periodYm}] ${i.message}`
          }))
        );
      }

      planned.push({ item, user, skip: false });
    }

    // Phase 2: Commit all non-skipped items and write AuditEvents
    const results: BulkTimesheetUploadItemResult[] = [];
    let importedCount = 0;
    let skippedCount = 0;

    for (const p of planned) {
      if (p.skip) {
        skippedCount++;
        results.push({
          userId: p.user.id,
          externalEmpId: p.user.externalEmpId,
          employeeName: p.user.fullName,
          periodYm: p.item.periodYm,
          status: "SKIPPED_LOCKED",
          resultingStatus: p.existingStatus,
          lineCount: p.item.lines.filter((l) => round2(l.hours) !== 0).length,
          baseHours: calcBaseHours(p.item.lines),
          weightedHours: calcWeightedHours(p.item.lines, this.state.serviceCodes),
          message: `Skipped locked timesheet (${p.existingStatus}).`
        });
        continue;
      }

      const header = this.findOrCreateHeader(cmd.tenantId, p.user.id, p.item.periodYm);
      const nonZeroLines = p.item.lines.filter((l) => round2(l.hours) !== 0);
      const baseHours = calcBaseHours(nonZeroLines);
      const weightedHours = calcWeightedHours(nonZeroLines, this.state.serviceCodes);

      this.replaceLayerLines(header.id, "DRAFT", nonZeroLines);
      if (cmd.targetAction === "SAVE_AND_RELEASE") {
        this.replaceLayerLines(header.id, "SUBMITTED_SNAPSHOT", nonZeroLines);
        this.replaceLayerLines(header.id, "WORKING_APPROVED", nonZeroLines);
        header.status = "RELEASED";
        header.submittedAt = nowIso();
        header.editedByApprover = false;
      } else {
        header.status = "DRAFT";
      }
      header.version += 1;
      header.updatedAt = nowIso();

      this.recordAudit(
        "TIMESHEET",
        header.id,
        cmd.targetAction === "SAVE_AND_RELEASE" ? "BULK_UPLOAD_RELEASED" : "BULK_UPLOAD_DRAFT",
        cmd.actorId,
        `Bulk CSV/Excel upload (${nonZeroLines.length} lines, ${baseHours.toFixed(2)} h)`,
        { periodYm: p.item.periodYm, lineCount: nonZeroLines.length, baseHours, weightedHours }
      );

      importedCount++;
      results.push({
        userId: p.user.id,
        externalEmpId: p.user.externalEmpId,
        employeeName: p.user.fullName,
        periodYm: p.item.periodYm,
        status: "IMPORTED",
        resultingStatus: header.status,
        lineCount: nonZeroLines.length,
        baseHours,
        weightedHours,
        message: cmd.targetAction === "SAVE_AND_RELEASE" ? "Imported & Released" : "Imported as Draft"
      });
    }

    this.persist();
    return { importedCount, skippedCount, failedCount: 0, results };
  }

  async previewAccountingExport(tenantId: string, periodYm: string): Promise<ExportBatchLine[]> {
    const approvedDetails = this.state.headers
      .filter((h) => h.tenantId === tenantId && h.periodYm === periodYm && h.status === "APPROVED")
      .map((h) => this.buildDetail(h));

    return computeAccountingNetDelta(
      periodYm,
      approvedDetails,
      this.state.exportBatches,
      this.state.users,
      this.state.costObjects,
      this.state.serviceCodes
    );
  }

  async executeAccountingExport(tenantId: string, periodYm: string, actorId: string): Promise<ExportBatch> {
    const lines = await this.previewAccountingExport(tenantId, periodYm);
    const seq = this.state.exportBatches.filter((b) => b.periodYm === periodYm).length + 1;
    const batch: ExportBatch = {
      id: `EXP-${periodYm}-${String(seq).padStart(3, "0")}`,
      tenantId,
      periodYm,
      exportedAt: nowIso(),
      exportedBy: this.actorName(actorId),
      lineCount: lines.length,
      totalHoursDelta: round2(lines.reduce((s, l) => s + l.hours, 0)),
      totalWeightedDelta: round2(lines.reduce((s, l) => s + l.weightedHours, 0)),
      lines
    };
    this.state.exportBatches.unshift(batch);
    this.recordAudit("EXPORT_BATCH", batch.id, "ACCOUNTING_EXPORT_COMMITTED", actorId, `Exported ${batch.lineCount} net-delta lines.`, {
      batchId: batch.id,
      totalHoursDelta: batch.totalHoursDelta
    });
    this.persist();
    return clone(batch);
  }

  async listExportBatches(tenantId: string, periodYm?: string): Promise<ExportBatch[]> {
    return clone(
      this.state.exportBatches.filter((b) => b.tenantId === tenantId && (!periodYm || b.periodYm === periodYm))
    );
  }

  async getSystemParameters(_tenantId: string): Promise<SystemParameters> {
    return clone(this.state.systemParameters);
  }

  async saveSystemParameters(_tenantId: string, params: SystemParameters, actorId: string): Promise<SystemParameters> {
    this.state.systemParameters = clone({ ...params, updatedBy: actorId, updatedAt: nowIso() });
    this.recordAudit("SYSTEM_PARAM", "TENANT_PARAMS", "PARAMETERS_UPDATED", actorId, null, this.state.systemParameters);
    this.persist();
    return clone(this.state.systemParameters);
  }

  async listAuditEvents(tenantId: string, limit = 100): Promise<AuditEvent[]> {
    return clone(this.state.auditEvents.filter((a) => a.tenantId === tenantId).slice(0, limit));
  }

  // --- v0.2.0 Master Data, Branding & Licensing ---

  private validateBranding(branding: Tenant["branding"]): void {
    if (!/^#[0-9a-fA-F]{6}$/.test(branding.primaryColor)) {
      throw new Error("Primary brand color must be a valid 6-digit hex color (e.g. #025DA4).");
    }
    if (branding.logoDataUrl) {
      if (branding.logoDataUrl.length > 720_000) {
        throw new Error("Logo data URL exceeds maximum allowed size (512 KB).");
      }
      const safeImagePrefix = /^data:image\/(png|jpeg|webp|svg\+xml);base64,/i.test(branding.logoDataUrl);
      if (!safeImagePrefix) {
        throw new Error("Logo must be a base64 PNG, JPG, WebP, or SVG data URL.");
      }
      if (/^data:image\/svg\+xml;base64,/i.test(branding.logoDataUrl)) {
        const b64 = branding.logoDataUrl.split(",")[1] ?? "";
        const decoded =
          typeof globalThis.atob === "function"
            ? globalThis.atob(b64)
            : Buffer.from(b64, "base64").toString("utf8");
        if (/<script[\s>]|on\w+\s*=|javascript:/i.test(decoded)) {
          throw new Error("SVG logos containing scripts or event handlers are not permitted.");
        }
      }
    }
  }

  async updateTenant(_tenantId: string, update: TenantUpdateCommand, actorId: string): Promise<Tenant> {
    this.validateBranding(update.branding);
    this.state.tenant = clone({
      ...this.state.tenant,
      name: update.name.trim() || this.state.tenant.name,
      holidayCountry: update.holidayCountry,
      defaultLocale: update.defaultLocale,
      branding: update.branding
    });
    this.recordAudit("BRANDING", this.state.tenant.id, "TENANT_BRANDING_UPDATED", actorId, `Updated branding (${update.branding.primaryColor}, ${update.branding.sidebarStyle})`, {
      name: this.state.tenant.name,
      primaryColor: update.branding.primaryColor
    });
    this.persist();
    return clone(this.state.tenant);
  }

  async upsertOrgUnit(orgUnit: OrgUnit, actorId: string): Promise<OrgUnit> {
    const id = orgUnit.id || `org-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record: OrgUnit = { ...orgUnit, id, tenantId: this.state.tenant.id };
    const idx = this.state.orgUnits.findIndex((o) => o.id === id);
    if (idx >= 0) this.state.orgUnits[idx] = record;
    else this.state.orgUnits.push(record);
    this.recordAudit("MASTER_DATA", id, idx >= 0 ? "ORG_UNIT_UPDATED" : "ORG_UNIT_CREATED", actorId, record.name, record);
    this.persist();
    return clone(record);
  }

  async deleteOrgUnit(_tenantId: string, orgUnitId: string, actorId: string): Promise<void> {
    this.state.orgUnits = this.state.orgUnits.filter((o) => o.id !== orgUnitId);
    this.recordAudit("MASTER_DATA", orgUnitId, "ORG_UNIT_DELETED", actorId, null, { orgUnitId });
    this.persist();
  }

  async upsertUser(user: User, actorId: string): Promise<User> {
    const id = user.id || `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record: User = { ...user, id, email: user.email.trim().toLowerCase(), tenantId: this.state.tenant.id };
    const dupEmail = this.state.users.find((u) => u.id !== id && u.email.toLowerCase() === record.email);
    if (dupEmail) throw new Error(`Another user already uses email "${record.email}".`);
    const dupEmp = this.state.users.find(
      (u) => u.id !== id && u.externalEmpId.trim().toUpperCase() === record.externalEmpId.trim().toUpperCase()
    );
    if (dupEmp) throw new Error(`Another user already uses Employee ID "${record.externalEmpId}".`);
    const idx = this.state.users.findIndex((u) => u.id === id);
    if (idx >= 0) this.state.users[idx] = record;
    else this.state.users.push(record);
    this.recordAudit("MASTER_DATA", id, idx >= 0 ? "USER_UPDATED" : "USER_CREATED", actorId, record.fullName, {
      externalEmpId: record.externalEmpId,
      roles: record.roles
    });
    this.persist();
    return clone(record);
  }

  async upsertCostObject(costObject: CostObject, actorId: string): Promise<CostObject> {
    const id = costObject.id || `co-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record: CostObject = { ...costObject, id, tenantId: this.state.tenant.id };
    const idx = this.state.costObjects.findIndex((c) => c.id === id);
    if (idx >= 0) this.state.costObjects[idx] = record;
    else this.state.costObjects.push(record);
    this.recordAudit("MASTER_DATA", id, idx >= 0 ? "COST_OBJECT_UPDATED" : "COST_OBJECT_CREATED", actorId, `${record.code} ${record.label}`, record);
    this.persist();
    return clone(record);
  }

  async upsertServiceCode(serviceCode: ServiceCode, actorId: string): Promise<ServiceCode> {
    const code = serviceCode.code.toUpperCase().trim();
    const existingByCode = this.state.serviceCodes.find((s) => s.code === code);
    const id = serviceCode.id || existingByCode?.id || `sc-${code.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record: ServiceCode = {
      ...serviceCode,
      id,
      tenantId: this.state.tenant.id,
      code,
      poWeight: round2(serviceCode.poWeight)
    };
    const idx = this.state.serviceCodes.findIndex((s) => s.id === id || s.code === record.code);
    if (idx >= 0) this.state.serviceCodes[idx] = record;
    else this.state.serviceCodes.push(record);
    this.state.serviceCodes.sort((a, b) => a.sortOrder - b.sortOrder);
    this.recordAudit("MASTER_DATA", record.code, idx >= 0 ? "SERVICE_CODE_UPDATED" : "SERVICE_CODE_CREATED", actorId, `${record.code} (${record.poWeight}x)`, record);
    this.persist();
    return clone(record);
  }

  async getLicenseStatus(_tenantId: string): Promise<LicenseStatus> {
    const activeSeats = this.state.users.filter((u) => u.active).length;
    return verifyLicenseKey(this.state.licenseKey, activeSeats);
  }

  async activateLicenseKey(tenantId: string, licenseKey: string, actorId: string): Promise<LicenseStatus> {
    const trimmed = licenseKey.trim();
    const activeSeats = this.state.users.filter((u) => u.active).length;
    if (!trimmed) {
      this.state.licenseKey = null;
      this.recordAudit("LICENSE", tenantId, "LICENSE_CLEARED", actorId, "Reverted to Community AGPLv3", {});
      this.persist();
      return verifyLicenseKey(null, activeSeats);
    }
    const status = await verifyLicenseKey(trimmed, activeSeats);
    if (status.state === "INVALID_SIGNATURE") {
      throw new Error(status.message);
    }
    this.state.licenseKey = trimmed;
    this.recordAudit("LICENSE", status.payload?.licenseId ?? tenantId, "LICENSE_ACTIVATED", actorId, status.message, {
      tier: status.payload?.tier,
      customer: status.payload?.customer,
      expiresAt: status.payload?.expiresAt
    });
    this.persist();
    return status;
  }
}
