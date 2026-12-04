import { computeAccountingNetDelta } from "./deltaExport.js";
import { proposeWorkingDayCutoffs, shiftPeriodYm } from "./holidays.js";
import { calcBaseHours, calcPoRemaining, calcServiceTotals, calcWeightedHours, round2 } from "./math.js";
import { createSeedDataset, DEFAULT_TENANT_ID, type SeedDataset } from "./seed.js";
import type {
  AdminUnlockCommand,
  ApprovalWorklistFilter,
  ApprovalWorklistRow,
  ApproveCommand,
  ApproverEditCommand,
  AuditEvent,
  BootstrapPayload,
  CorrectionRequestCommand,
  ExportBatch,
  ExportBatchLine,
  PeriodCutoff,
  PoBudget,
  PoBudgetImportRow,
  PoBudgetRow,
  RejectCommand,
  ReleaseCommand,
  SaveDraftCommand,
  StorageAdapter,
  SystemParameters,
  TimesheetDetail,
  TimesheetHeader,
  TimesheetLayer,
  TimesheetLine,
  TimesheetLineInput,
  UnapproveCommand
} from "./types.js";
import { hasBlockingErrors, validateTimesheet } from "./validator.js";

const STORAGE_KEY = "taktsheet_demo_state_v1";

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
          if (parsed && parsed.tenant && Array.isArray(parsed.users)) {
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
        // Ignore quota errors in private browsing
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
        note: input.note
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
    return clone({
      tenant: this.state.tenant,
      users: this.state.users,
      orgUnits: this.state.orgUnits,
      costObjects: this.state.costObjects,
      serviceCodes: this.state.serviceCodes,
      periodCutoffs: this.state.periodCutoffs,
      systemParameters: this.state.systemParameters
    });
  }

  async getTimesheet(tenantId: string, userId: string, periodYm: string): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(tenantId, userId, periodYm);
    return this.buildDetail(header);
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
        const virtualHeader: TimesheetHeader = {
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
        };
        out.push(this.buildDetail(virtualHeader));
      }
    }
    return out;
  }

  async copyPreviousMonthLines(tenantId: string, userId: string, periodYm: string): Promise<TimesheetLineInput[]> {
    const prevYm = shiftPeriodYm(periodYm, -1);
    const prevDetail = await this.getTimesheet(tenantId, userId, prevYm);
    const unique = new Map<string, TimesheetLineInput>();
    for (const l of prevDetail.activeLines) {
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
    if (hasBlockingErrors(issues)) {
      throw new ValidationFailedError(issues);
    }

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
    if (hasBlockingErrors(issues)) {
      throw new ValidationFailedError(issues);
    }

    // Atomic dual-snapshot creation!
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
    if (hasBlockingErrors(issues)) {
      throw new ValidationFailedError(issues);
    }

    // NEVER touch SUBMITTED_SNAPSHOT! Only update WORKING_APPROVED.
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
      {
        periodYm: cmd.periodYm,
        weightedHours: calcWeightedHours(cmd.lines, this.state.serviceCodes)
      }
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
    if (hasBlockingErrors(issues)) {
      throw new ValidationFailedError(issues);
    }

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
      {
        periodYm: cmd.periodYm,
        weightedHours: detail.weightedTotal
      }
    );
    this.persist();
    return this.buildDetail(header);
  }

  async rejectMonth(cmd: RejectCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    this.assertVersion(header, cmd.expectedVersion);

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
    if (hasBlockingErrors(issues)) {
      throw new ValidationFailedError(issues);
    }

    // Copy working lines back to DRAFT so consultant keeps their work to fix
    this.replaceLayerLines(header.id, "DRAFT", detail.activeLines);
    this.replaceLayerLines(header.id, "WORKING_APPROVED", []);

    header.status = "REOPENED";
    header.lastComment = cmd.comment.trim();
    header.approvedAt = null;
    header.approvedBy = null;
    header.version += 1;
    header.updatedAt = nowIso();

    this.recordAudit("TIMESHEET", header.id, "REJECTED", cmd.actorId, cmd.comment.trim(), {
      periodYm: cmd.periodYm
    });
    this.persist();
    return this.buildDetail(header);
  }

  async unapproveMonth(cmd: UnapproveCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    this.assertVersion(header, cmd.expectedVersion);

    if (header.status !== "APPROVED") {
      throw new Error(`Only APPROVED timesheets can be unapproved (current: ${header.status}).`);
    }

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
    if (hasBlockingErrors(issues)) {
      throw new ValidationFailedError(issues);
    }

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

    if (!cmd.comment.trim()) {
      throw new Error("Please describe what needs to be corrected.");
    }
    if (header.status !== "RELEASED" && header.status !== "APPROVED") {
      throw new Error("Correction requests apply to Released or Approved timesheets.");
    }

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
      if (!user.roles.includes("CONSULTANT") || user.roles.includes("ADMIN")) continue;
      if (filter.orgUnitId && filter.orgUnitId !== "ALL" && user.orgUnitId !== filter.orgUnitId) continue;

      const header = this.state.headers.find(
        (h) => h.tenantId === filter.tenantId && h.userId === user.id && h.periodYm === filter.periodYm
      );
      if (!header || header.status === "DRAFT" || header.status === "REOPENED") continue;

      if (filter.status === "TO_VALIDATE" && header.status === "APPROVED") continue;
      if (filter.status === "APPROVED" && header.status !== "APPROVED") continue;

      const detail = this.buildDetail(header);
      const org = orgMap.get(user.orgUnitId);
      const serviceTotals = calcServiceTotals(detail.activeLines, this.state.serviceCodes);

      const row: ApprovalWorklistRow = {
        headerId: header.id,
        userId: user.id,
        employeeName: user.fullName,
        externalEmpId: user.externalEmpId,
        orgUnitId: user.orgUnitId,
        orgUnitName: org?.name ?? "-",
        periodYm: header.periodYm,
        status: header.status,
        version: header.version,
        baseHours: detail.baseTotal,
        weightedHours: detail.weightedTotal,
        poAllocated: detail.poBudget?.allocatedHours ?? null,
        poRemaining: detail.poRemaining,
        serviceTotals,
        submittedAt: header.submittedAt,
        lastComment: header.lastComment,
        editedByApprover: header.editedByApprover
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
    if (idx >= 0) {
      this.state.periodCutoffs[idx] = clone(cutoff);
    } else {
      this.state.periodCutoffs.push(clone(cutoff));
    }
    this.recordAudit("PERIOD_CUTOFF", cutoff.periodYm, "CUTOFF_SAVED", actorId, null, cutoff);
    this.persist();
    return clone(cutoff);
  }

  async initializeYearCutoffs(
    tenantId: string,
    year: number,
    overwrite: boolean,
    actorId: string
  ): Promise<PeriodCutoff[]> {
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
      if (existing) {
        Object.assign(existing, next);
      } else {
        this.state.periodCutoffs.push(next);
      }
    }
    this.recordAudit("PERIOD_CUTOFF", String(year), "YEAR_INITIALIZED", actorId, `Initialized 12 months for ${year}`, {
      year,
      overwrite
    });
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
      const utilizationPct =
        budget.allocatedHours > 0 ? round2((consumedWeighted / budget.allocatedHours) * 100) : 0;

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
    const existing = this.state.poBudgets.find(
      (b) => b.tenantId === tenantId && b.userId === userId && b.periodYm === periodYm
    );
    const record: PoBudget = {
      id: existing?.id ?? `po-${userId}-${periodYm}`,
      tenantId,
      userId,
      periodYm,
      poNumber: poNumber || `PO-${periodYm}-${userId}`,
      poItem: poItem || "00010",
      allocatedHours: round2(allocatedHours),
      updatedBy: actorId,
      updatedAt: nowIso()
    };
    if (existing) {
      Object.assign(existing, record);
    } else {
      this.state.poBudgets.push(record);
    }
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
      if (!user || r.allocatedHours < 0) {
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
          poItem: r.poItem || "00010",
          allocatedHours: round2(r.allocatedHours),
          updatedBy: actorId,
          updatedAt: nowIso()
        });
        inserted++;
      }
    }

    this.recordAudit(
      "PO_BUDGET",
      periodYm,
      "BULK_PO_IMPORT",
      actorId,
      `Bulk PO import for ${periodYm}: ${inserted} new, ${updated} updated, ${skipped} skipped.`,
      { inserted, updated, skipped }
    );
    this.persist();
    return { inserted, updated, skipped };
  }

  async adminUnlock(cmd: AdminUnlockCommand): Promise<TimesheetDetail> {
    const header = this.findOrCreateHeader(cmd.tenantId, cmd.userId, cmd.periodYm);
    const detail = this.buildDetail(header);

    if (cmd.action === "UNAPPROVE") {
      if (header.status !== "APPROVED") throw new Error("Timesheet is not Approved.");
      header.status = "RELEASED";
      header.approvedAt = null;
      header.approvedBy = null;
      header.version += 1;
      header.updatedAt = nowIso();
      this.recordAudit("TIMESHEET", header.id, "ADMIN_UNAPPROVE", cmd.actorId, cmd.reason, { periodYm: cmd.periodYm });
    } else if (cmd.action === "UNRELEASE") {
      if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") {
        throw new Error("Timesheet must be Released or Correction Requested to unrelease.");
      }
      this.replaceLayerLines(header.id, "DRAFT", detail.activeLines);
      this.replaceLayerLines(header.id, "WORKING_APPROVED", []);
      this.replaceLayerLines(header.id, "SUBMITTED_SNAPSHOT", []);
      header.status = "DRAFT";
      header.submittedAt = null;
      header.editedByApprover = false;
      header.version += 1;
      header.updatedAt = nowIso();
      this.recordAudit("TIMESHEET", header.id, "ADMIN_UNRELEASE", cmd.actorId, cmd.reason, { periodYm: cmd.periodYm });
    } else if (cmd.action === "FORCE_APPROVE") {
      if (!this.state.systemParameters.allowAdminSuperApprove) {
        throw new Error("Admin Force Approve is disabled in System Parameters.");
      }
      if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") {
        throw new Error("Timesheet must be Released before Force Approve.");
      }
      header.status = "APPROVED";
      header.approvedAt = nowIso();
      header.approvedBy = cmd.actorId;
      header.version += 1;
      header.updatedAt = nowIso();
      this.recordAudit("TIMESHEET", header.id, "FORCED_PO_BYPASS", cmd.actorId, cmd.reason, {
        periodYm: cmd.periodYm,
        weightedHours: detail.weightedTotal
      });
    } else if (cmd.action === "REPLAY_SNAPSHOT") {
      const snap = this.getLayerLines(header.id, "SUBMITTED_SNAPSHOT");
      if (snap.length === 0) throw new Error("No submitted snapshot exists to replay.");
      this.replaceLayerLines(header.id, "WORKING_APPROVED", snap);
      header.editedByApprover = false;
      header.version += 1;
      header.updatedAt = nowIso();
      this.recordAudit("TIMESHEET", header.id, "ADMIN_REPLAY_SNAPSHOT", cmd.actorId, cmd.reason, {
        periodYm: cmd.periodYm,
        restoredLines: snap.length
      });
    }

    this.persist();
    return this.buildDetail(header);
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
    this.recordAudit(
      "EXPORT_BATCH",
      batch.id,
      "ACCOUNTING_EXPORT_COMMITTED",
      actorId,
      `Exported ${batch.lineCount} net-delta lines (${batch.totalHoursDelta.toFixed(2)} h).`,
      { batchId: batch.id, totalHoursDelta: batch.totalHoursDelta }
    );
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
    this.state.systemParameters = clone({
      ...params,
      updatedBy: actorId,
      updatedAt: nowIso()
    });
    this.recordAudit("SYSTEM_PARAM", "TENANT_PARAMS", "PARAMETERS_UPDATED", actorId, null, this.state.systemParameters);
    this.persist();
    return clone(this.state.systemParameters);
  }

  async listAuditEvents(tenantId: string, limit = 100): Promise<AuditEvent[]> {
    return clone(this.state.auditEvents.filter((a) => a.tenantId === tenantId).slice(0, limit));
  }
}
