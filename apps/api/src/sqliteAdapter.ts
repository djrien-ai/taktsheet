import { DatabaseSync } from "node:sqlite";
import {
  calcBaseHours,
  calcPoRemaining,
  calcServiceTotals,
  calcWeightedHours,
  computeAccountingNetDelta,
  computeLinesFingerprint,
  ConcurrencyConflictError,
  createDefaultSystemParameters,
  createSeedDataset,
  createStarterServiceCodes,
  DEFAULT_TENANT_ID,
  hasBlockingErrors,
  normalizeCorrectionPeriod,
  proposeWorkingDayCutoffs,
  round2,
  round3,
  shiftPeriodYm,
  validateTimesheet,
  ValidationFailedError,
  verifyLicenseKey,
  type AdminUnlockCommand,
  type ApprovalWorklistFilter,
  type ApprovalWorklistRow,
  type ApproveCommand,
  type ApproverEditCommand,
  type AuditEvent,
  type BootstrapPayload,
  type BulkTimesheetTargetAction,
  type BulkTimesheetUploadCommand,
  type BulkTimesheetUploadItem,
  type BulkTimesheetUploadItemResult,
  type BulkTimesheetUploadResult,
  type BulkUploadPreviewGroup,
  type BulkUploadRun,
  type BulkUploadRunItemSnapshot,
  type CorrectionRequestCommand,
  type CostObject,
  type ExportBatch,
  type ExportBatchLine,
  type InitialSetupCommand,
  type LastModifiedByOtherInfo,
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
  type TenantBranding,
  type TenantUpdateCommand,
  type TimesheetDetail,
  type TimesheetHeader,
  type TimesheetLayer,
  type TimesheetLine,
  type TimesheetLineInput,
  type TimesheetVersion,
  type UnapproveCommand,
  type User,
  type VersionSource
} from "@taktsheet/core";
import { hashPassword, verifyPassword } from "./auth.js";

function nowIso(): string {
  return new Date().toISOString();
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

const DEFAULT_BRANDING: TenantBranding = {
  logoDataUrl: null,
  primaryColor: "#025DA4",
  sidebarStyle: "DARK",
  objectTerminology: "PROJECT_TASK"
};

export interface SqliteAdapterOptions {
  mode?: "demo" | "production";
  envLicenseKey?: string;
}

export class SqliteStorageAdapter implements StorageAdapter {
  readonly adapterName: string;
  readonly mode: "demo" | "production";
  private envLicenseKey?: string;
  private db: DatabaseSync;

  constructor(private readonly dbPath = ":memory:", options?: SqliteAdapterOptions) {
    this.mode = options?.mode ?? "demo";
    this.envLicenseKey = options?.envLicenseKey;
    this.adapterName = `SqliteStorageAdapter (${this.mode}, ${dbPath})`;
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.initSchema();
    this.migrateSchema();
    if (this.mode === "demo") {
      this.seedDemoIfEmpty();
    }
  }

  close(): void {
    this.db.close();
  }

  private runInTx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const res = fn();
      this.db.exec("COMMIT");
      return res;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tenants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        default_locale TEXT NOT NULL,
        holiday_country TEXT NOT NULL,
        branding_json TEXT,
        license_key TEXT
      );

      CREATE TABLE IF NOT EXISTS org_units (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        manager_user_id TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        external_emp_id TEXT NOT NULL,
        email TEXT NOT NULL,
        full_name TEXT NOT NULL,
        roles_json TEXT NOT NULL,
        org_unit_id TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        password_hash TEXT
      );

      CREATE TABLE IF NOT EXISTS cost_objects (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        object_type TEXT NOT NULL,
        code TEXT NOT NULL,
        sub_code TEXT NOT NULL,
        label TEXT NOT NULL,
        org_unit_id TEXT NOT NULL,
        status TEXT NOT NULL,
        valid_from TEXT NOT NULL,
        valid_to TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS service_codes (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        code TEXT NOT NULL,
        label TEXT NOT NULL,
        po_weight REAL NOT NULL,
        sort_order INTEGER NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS period_cutoffs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        period_ym TEXT NOT NULL,
        consultant_cutoff TEXT NOT NULL,
        approver_cutoff TEXT NOT NULL,
        is_open INTEGER NOT NULL DEFAULT 1,
        UNIQUE(tenant_id, period_ym)
      );

      CREATE TABLE IF NOT EXISTS po_budgets (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        period_ym TEXT NOT NULL,
        po_number TEXT NOT NULL,
        po_item TEXT NOT NULL,
        allocated_hours REAL NOT NULL,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(tenant_id, user_id, period_ym)
      );

      CREATE TABLE IF NOT EXISTS timesheet_headers (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        period_ym TEXT NOT NULL,
        status TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        submitted_at TEXT,
        approved_at TEXT,
        approved_by TEXT,
        last_comment TEXT,
        edited_by_approver INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        UNIQUE(tenant_id, user_id, period_ym)
      );

      CREATE TABLE IF NOT EXISTS timesheet_lines (
        id TEXT PRIMARY KEY,
        header_id TEXT NOT NULL,
        layer TEXT NOT NULL,
        work_date TEXT NOT NULL,
        cost_object_id TEXT NOT NULL,
        service_code TEXT NOT NULL,
        hours REAL NOT NULL,
        note TEXT,
        correction_period TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_ts_lines_header_layer ON timesheet_lines(header_id, layer);

      CREATE TABLE IF NOT EXISTS system_parameters (
        tenant_id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        action TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        reason TEXT,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS export_batches (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        period_ym TEXT NOT NULL,
        exported_at TEXT NOT NULL,
        exported_by TEXT NOT NULL,
        line_count INTEGER NOT NULL,
        total_hours_delta REAL NOT NULL,
        total_weighted_delta REAL NOT NULL,
        lines_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS timesheet_versions (
        id TEXT PRIMARY KEY,
        header_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        period_ym TEXT NOT NULL,
        version_no INTEGER NOT NULL,
        action TEXT NOT NULL,
        source TEXT NOT NULL,
        status_at_time TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        total_hours REAL NOT NULL,
        weighted_hours REAL NOT NULL,
        fingerprint TEXT NOT NULL,
        has_lines INTEGER NOT NULL DEFAULT 1,
        lines_json TEXT NOT NULL,
        note TEXT,
        run_id TEXT,
        source_version_no INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_ts_versions_header ON timesheet_versions(header_id, version_no DESC);

      CREATE TABLE IF NOT EXISTS bulk_upload_runs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        target_action TEXT NOT NULL,
        status TEXT NOT NULL,
        imported_count INTEGER NOT NULL,
        skipped_count INTEGER NOT NULL,
        failed_count INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        undone_at TEXT,
        undone_by TEXT,
        items_json TEXT NOT NULL
      );
    `);
  }

  /** Safe forward migration for existing v0.1.0 SQLite databases */
  private migrateSchema(): void {
    const tenantCols = (this.db.prepare("PRAGMA table_info(tenants)").all() as { name: string }[]).map((c) => c.name);
    if (!tenantCols.includes("branding_json")) {
      this.db.exec("ALTER TABLE tenants ADD COLUMN branding_json TEXT");
    }
    if (!tenantCols.includes("license_key")) {
      this.db.exec("ALTER TABLE tenants ADD COLUMN license_key TEXT");
    }
    const userCols = (this.db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
    if (!userCols.includes("password_hash")) {
      this.db.exec("ALTER TABLE users ADD COLUMN password_hash TEXT");
    }
    const lineCols = (this.db.prepare("PRAGMA table_info(timesheet_lines)").all() as { name: string }[]).map((c) => c.name);
    if (!lineCols.includes("correction_period")) {
      this.db.exec("ALTER TABLE timesheet_lines ADD COLUMN correction_period TEXT");
    }
  }

  isInitialized(): boolean {
    const row = this.db.prepare("SELECT COUNT(*) as cnt FROM tenants").get() as { cnt: number };
    return row.cnt > 0;
  }

  completeInitialSetup(cmd: InitialSetupCommand): User {
    if (this.isInitialized()) {
      throw new Error("TaktSheet is already initialized.");
    }
    if (!cmd.companyName.trim() || !cmd.adminEmail.trim() || cmd.adminPassword.length < 8) {
      throw new Error("Company name, valid admin email, and a password of at least 8 characters are required.");
    }

    const tenantId = DEFAULT_TENANT_ID;
    const adminId = "u-admin-1";
    const orgId = "org-main";
    const branding: TenantBranding = {
      logoDataUrl: cmd.logoDataUrl ?? null,
      primaryColor: cmd.primaryColor || "#025DA4",
      sidebarStyle: "DARK",
      objectTerminology: cmd.objectTerminology || "PROJECT_TASK"
    };
    this.validateBranding(branding);

    const adminUser: User = {
      id: adminId,
      tenantId,
      externalEmpId: "ADM-001",
      email: cmd.adminEmail.trim().toLowerCase(),
      fullName: cmd.adminFullName.trim() || "FinOps Administrator",
      roles: ["CONSULTANT", "APPROVER", "ADMIN"],
      orgUnitId: orgId,
      active: true
    };

    this.runInTx(() => {
      this.db
        .prepare("INSERT INTO tenants (id, name, default_locale, holiday_country, branding_json, license_key) VALUES (?, ?, ?, ?, ?, NULL)")
        .run(tenantId, cmd.companyName.trim(), "EN", cmd.holidayCountry, JSON.stringify(branding));

      this.db
        .prepare("INSERT INTO org_units (id, tenant_id, code, name, manager_user_id) VALUES (?, ?, ?, ?, ?)")
        .run(orgId, tenantId, "MAIN", "General Operations", adminId);

      this.db
        .prepare(
          "INSERT INTO users (id, tenant_id, external_emp_id, email, full_name, roles_json, org_unit_id, active, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)"
        )
        .run(
          adminUser.id,
          tenantId,
          adminUser.externalEmpId,
          adminUser.email,
          adminUser.fullName,
          JSON.stringify(adminUser.roles),
          orgId,
          hashPassword(cmd.adminPassword)
        );

      const serviceCodes = cmd.includeStarterServiceCodes
        ? createStarterServiceCodes(tenantId)
        : [{ id: "sc-std", tenantId, code: "STD", label: "Standard Hours", poWeight: 1.0, sortOrder: 1, active: true }];

      const insSc = this.db.prepare(
        "INSERT INTO service_codes (id, tenant_id, code, label, po_weight, sort_order, active) VALUES (?, ?, ?, ?, ?, ?, 1)"
      );
      for (const s of serviceCodes) insSc.run(s.id, s.tenantId, s.code, s.label, s.poWeight, s.sortOrder);

      // Initialize current year working-day cutoffs automatically
      const curYear = new Date().getUTCFullYear();
      const insCut = this.db.prepare(
        "INSERT INTO period_cutoffs (id, tenant_id, period_ym, consultant_cutoff, approver_cutoff, is_open) VALUES (?, ?, ?, ?, ?, 1)"
      );
      for (let m = 1; m <= 12; m++) {
        const ym = `${curYear}${String(m).padStart(2, "0")}`;
        const p = proposeWorkingDayCutoffs(ym, cmd.holidayCountry);
        insCut.run(`cut-${ym}`, tenantId, ym, p.consultantCutoff, p.approverCutoff);
      }

      this.db
        .prepare("INSERT INTO system_parameters (tenant_id, payload_json) VALUES (?, ?)")
        .run(tenantId, JSON.stringify(createDefaultSystemParameters(adminId)));

      this.recordAudit(tenantId, "MASTER_DATA", tenantId, "INITIAL_SETUP_COMPLETED", adminId, "Workspace initialized via Setup Wizard", {
        companyName: cmd.companyName,
        holidayCountry: cmd.holidayCountry
      });
    });

    return adminUser;
  }

  verifyCredentials(email: string, password: string): User | null {
    const row = this.db
      .prepare("SELECT * FROM users WHERE LOWER(email) = LOWER(?) AND active = 1")
      .get(email.trim()) as Record<string, unknown> | undefined;
    if (!row || !row.password_hash) return null;
    if (!verifyPassword(password, String(row.password_hash))) return null;
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      externalEmpId: String(row.external_emp_id),
      email: String(row.email),
      fullName: String(row.full_name),
      roles: JSON.parse(String(row.roles_json)),
      orgUnitId: String(row.org_unit_id),
      active: Boolean(row.active)
    };
  }

  getUserById(userId: string): User | null {
    const row = this.db.prepare("SELECT * FROM users WHERE id = ? AND active = 1").get(userId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      externalEmpId: String(row.external_emp_id),
      email: String(row.email),
      fullName: String(row.full_name),
      roles: JSON.parse(String(row.roles_json)),
      orgUnitId: String(row.org_unit_id),
      active: Boolean(row.active)
    };
  }

  private seedDemoIfEmpty(): void {
    if (this.isInitialized()) return;

    const seed = createSeedDataset();
    const demoPassHash = hashPassword("demo1234");

    this.runInTx(() => {
      this.db
        .prepare("INSERT INTO tenants (id, name, default_locale, holiday_country, branding_json, license_key) VALUES (?, ?, ?, ?, ?, NULL)")
        .run(
          seed.tenant.id,
          seed.tenant.name,
          seed.tenant.defaultLocale,
          seed.tenant.holidayCountry,
          JSON.stringify(seed.tenant.branding)
        );

      const insOrg = this.db.prepare(
        "INSERT INTO org_units (id, tenant_id, code, name, manager_user_id) VALUES (?, ?, ?, ?, ?)"
      );
      for (const o of seed.orgUnits) insOrg.run(o.id, o.tenantId, o.code, o.name, o.managerUserId);

      const insUser = this.db.prepare(
        "INSERT INTO users (id, tenant_id, external_emp_id, email, full_name, roles_json, org_unit_id, active, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const u of seed.users) {
        insUser.run(
          u.id,
          u.tenantId,
          u.externalEmpId,
          u.email,
          u.fullName,
          JSON.stringify(u.roles),
          u.orgUnitId,
          u.active ? 1 : 0,
          demoPassHash
        );
      }

      const insCo = this.db.prepare(
        "INSERT INTO cost_objects (id, tenant_id, object_type, code, sub_code, label, org_unit_id, status, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const c of seed.costObjects) {
        insCo.run(c.id, c.tenantId, c.objectType, c.code, c.subCode, c.label, c.orgUnitId, c.status, c.validFrom, c.validTo);
      }

      const insSc = this.db.prepare(
        "INSERT INTO service_codes (id, tenant_id, code, label, po_weight, sort_order, active) VALUES (?, ?, ?, ?, ?, ?, ?)"
      );
      for (const s of seed.serviceCodes) {
        insSc.run(s.id, s.tenantId, s.code, s.label, s.poWeight, s.sortOrder, s.active ? 1 : 0);
      }

      const insCut = this.db.prepare(
        "INSERT INTO period_cutoffs (id, tenant_id, period_ym, consultant_cutoff, approver_cutoff, is_open) VALUES (?, ?, ?, ?, ?, ?)"
      );
      for (const p of seed.periodCutoffs) {
        insCut.run(p.id, p.tenantId, p.periodYm, p.consultantCutoff, p.approverCutoff, p.isOpen ? 1 : 0);
      }

      const insPo = this.db.prepare(
        "INSERT INTO po_budgets (id, tenant_id, user_id, period_ym, po_number, po_item, allocated_hours, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const b of seed.poBudgets) {
        insPo.run(b.id, b.tenantId, b.userId, b.periodYm, b.poNumber, b.poItem, b.allocatedHours, b.updatedBy, b.updatedAt);
      }

      const insHdr = this.db.prepare(
        "INSERT INTO timesheet_headers (id, tenant_id, user_id, period_ym, status, version, submitted_at, approved_at, approved_by, last_comment, edited_by_approver, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const h of seed.headers) {
        insHdr.run(
          h.id,
          h.tenantId,
          h.userId,
          h.periodYm,
          h.status,
          h.version,
          h.submittedAt,
          h.approvedAt,
          h.approvedBy,
          h.lastComment,
          h.editedByApprover ? 1 : 0,
          h.updatedAt
        );
      }

      const insLine = this.db.prepare(
        "INSERT INTO timesheet_lines (id, header_id, layer, work_date, cost_object_id, service_code, hours, note, correction_period) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const l of seed.lines) {
        insLine.run(
          l.id,
          l.headerId,
          l.layer,
          l.workDate,
          l.costObjectId,
          l.serviceCode,
          l.hours,
          l.note ?? null,
          normalizeCorrectionPeriod(l.correctionPeriod)
        );
      }

      this.db
        .prepare("INSERT INTO system_parameters (tenant_id, payload_json) VALUES (?, ?)")
        .run(seed.tenant.id, JSON.stringify(seed.systemParameters));

      const insAud = this.db.prepare(
        "INSERT INTO audit_events (id, tenant_id, entity_type, entity_id, action, actor_id, actor_name, reason, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const a of seed.auditEvents) {
        insAud.run(a.id, a.tenantId, a.entityType, a.entityId, a.action, a.actorId, a.actorName, a.reason, a.payloadJson, a.createdAt);
      }

      const insExp = this.db.prepare(
        "INSERT INTO export_batches (id, tenant_id, period_ym, exported_at, exported_by, line_count, total_hours_delta, total_weighted_delta, lines_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const e of seed.exportBatches) {
        insExp.run(
          e.id,
          e.tenantId,
          e.periodYm,
          e.exportedAt,
          e.exportedBy,
          e.lineCount,
          e.totalHoursDelta,
          e.totalWeightedDelta,
          JSON.stringify(e.lines)
        );
      }

      const insVer = this.db.prepare(
        `INSERT INTO timesheet_versions (
          id, header_id, tenant_id, user_id, period_ym, version_no, action, source, status_at_time,
          actor_id, actor_name, actor_role, created_at, total_hours, weighted_hours, fingerprint,
          has_lines, lines_json, note, run_id, source_version_no
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const v of seed.versions) {
        insVer.run(
          v.id,
          v.headerId,
          v.tenantId,
          v.userId,
          v.periodYm,
          v.versionNo,
          v.action,
          v.source,
          v.statusAtTime,
          v.actorId,
          v.actorName,
          v.actorRole,
          v.createdAt,
          v.totalHours,
          v.weightedHours,
          v.fingerprint,
          v.hasLines ? 1 : 0,
          JSON.stringify(v.lines),
          v.note,
          v.runId,
          v.sourceVersionNo
        );
      }
    });
  }

  private getTenant(tenantId: string): Tenant {
    const r = this.db.prepare("SELECT * FROM tenants WHERE id = ?").get(tenantId) as Record<string, unknown>;
    const branding: TenantBranding = r.branding_json
      ? { ...DEFAULT_BRANDING, ...(JSON.parse(String(r.branding_json)) as Partial<TenantBranding>) }
      : { ...DEFAULT_BRANDING };
    return {
      id: String(r.id),
      name: String(r.name),
      defaultLocale: String(r.default_locale) as Tenant["defaultLocale"],
      holidayCountry: String(r.holiday_country) as Tenant["holidayCountry"],
      branding
    };
  }

  private getUsers(tenantId: string): User[] {
    const rows = this.db.prepare("SELECT * FROM users WHERE tenant_id = ? ORDER BY full_name ASC").all(tenantId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      externalEmpId: String(r.external_emp_id),
      email: String(r.email),
      fullName: String(r.full_name),
      roles: JSON.parse(String(r.roles_json)),
      orgUnitId: String(r.org_unit_id),
      active: Boolean(r.active)
    }));
  }

  private getOrgUnits(tenantId: string): OrgUnit[] {
    const rows = this.db.prepare("SELECT * FROM org_units WHERE tenant_id = ? ORDER BY name ASC").all(tenantId) as Record<string, string>[];
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      code: r.code,
      name: r.name,
      managerUserId: r.manager_user_id
    }));
  }

  private getCostObjects(tenantId: string): CostObject[] {
    const rows = this.db.prepare("SELECT * FROM cost_objects WHERE tenant_id = ? ORDER BY code ASC, sub_code ASC").all(tenantId) as Record<string, string>[];
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      objectType: r.object_type as CostObject["objectType"],
      code: r.code,
      subCode: r.sub_code,
      label: r.label,
      orgUnitId: r.org_unit_id,
      status: r.status as CostObject["status"],
      validFrom: r.valid_from,
      validTo: r.valid_to
    }));
  }

  private getServiceCodes(tenantId: string): ServiceCode[] {
    const rows = this.db
      .prepare("SELECT * FROM service_codes WHERE tenant_id = ? ORDER BY sort_order ASC")
      .all(tenantId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      code: String(r.code),
      label: String(r.label),
      poWeight: Number(r.po_weight),
      sortOrder: Number(r.sort_order),
      active: Boolean(r.active)
    }));
  }

  private getSystemParamsSync(tenantId: string): SystemParameters {
    const defaults = createDefaultSystemParameters(tenantId);
    const row = this.db.prepare("SELECT payload_json FROM system_parameters WHERE tenant_id = ?").get(tenantId) as
      | { payload_json: string }
      | undefined;
    if (!row) return defaults;
    const parsed = JSON.parse(row.payload_json) as Partial<SystemParameters>;
    return {
      ...defaults,
      ...parsed,
      ruleModes: {
        ...defaults.ruleModes,
        ...(parsed.ruleModes ?? {})
      }
    };
  }

  private assertVersionSync(tenantId: string, header: TimesheetHeader, expectedVersion: number): void {
    const params = this.getSystemParamsSync(tenantId);
    if (params.ruleModes.R8 !== "OFF" && header.version !== expectedVersion) {
      throw new ConcurrencyConflictError();
    }
  }

  private validateBranding(branding: TenantBranding): void {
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
        const decoded = Buffer.from(b64, "base64").toString("utf8");
        if (/<script[\s>]|on\w+\s*=|javascript:/i.test(decoded)) {
          throw new Error("SVG logos containing scripts or event handlers are not permitted.");
        }
      }
    }
  }

  private getActorName(actorId: string): string {
    const row = this.db.prepare("SELECT full_name FROM users WHERE id = ?").get(actorId) as { full_name: string } | undefined;
    return row?.full_name ?? actorId;
  }

  private recordAudit(
    tenantId: string,
    entityType: AuditEvent["entityType"],
    entityId: string,
    action: string,
    actorId: string,
    reason: string | null,
    payload: unknown
  ): void {
    this.db
      .prepare(
        "INSERT INTO audit_events (id, tenant_id, entity_type, entity_id, action, actor_id, actor_name, reason, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        tenantId,
        entityType,
        entityId,
        action,
        actorId,
        this.getActorName(actorId),
        reason,
        JSON.stringify(payload),
        nowIso()
      );
  }

  private mapHeader(r: Record<string, unknown>): TimesheetHeader {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      userId: String(r.user_id),
      periodYm: String(r.period_ym),
      status: String(r.status) as TimesheetHeader["status"],
      version: Number(r.version),
      submittedAt: r.submitted_at ? String(r.submitted_at) : null,
      approvedAt: r.approved_at ? String(r.approved_at) : null,
      approvedBy: r.approved_by ? String(r.approved_by) : null,
      lastComment: r.last_comment ? String(r.last_comment) : null,
      editedByApprover: Boolean(r.edited_by_approver),
      updatedAt: String(r.updated_at)
    };
  }

  private findOrCreateHeaderSync(tenantId: string, userId: string, periodYm: string): TimesheetHeader {
    const existing = this.db
      .prepare("SELECT * FROM timesheet_headers WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
      .get(tenantId, userId, periodYm) as Record<string, unknown> | undefined;
    if (existing) return this.mapHeader(existing);

    const id = `ts-${userId}-${periodYm}`;
    const ts = nowIso();
    this.db
      .prepare(
        "INSERT INTO timesheet_headers (id, tenant_id, user_id, period_ym, status, version, submitted_at, approved_at, approved_by, last_comment, edited_by_approver, updated_at) VALUES (?, ?, ?, ?, 'DRAFT', 1, NULL, NULL, NULL, NULL, 0, ?)"
      )
      .run(id, tenantId, userId, periodYm, ts);

    return {
      id,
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
      updatedAt: ts
    };
  }

  private getLayerLinesSync(headerId: string, layer: TimesheetLayer): TimesheetLine[] {
    const rows = this.db
      .prepare("SELECT * FROM timesheet_lines WHERE header_id = ? AND layer = ?")
      .all(headerId, layer) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      headerId: String(r.header_id),
      layer: String(r.layer) as TimesheetLayer,
      workDate: String(r.work_date),
      costObjectId: String(r.cost_object_id),
      serviceCode: String(r.service_code),
      hours: Number(r.hours),
      note: r.note ? String(r.note) : undefined,
      correctionPeriod: r.correction_period ? String(r.correction_period) : null
    }));
  }

  private replaceLayerLinesSync(headerId: string, layer: TimesheetLayer, lines: TimesheetLineInput[]): void {
    this.db.prepare("DELETE FROM timesheet_lines WHERE header_id = ? AND layer = ?").run(headerId, layer);
    const ins = this.db.prepare(
      "INSERT INTO timesheet_lines (id, header_id, layer, work_date, cost_object_id, service_code, hours, note, correction_period) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    for (const l of lines) {
      const h = round3(l.hours);
      if (h === 0) continue;
      ins.run(
        `ln-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        headerId,
        layer,
        l.workDate,
        l.costObjectId,
        l.serviceCode,
        h,
        l.note ?? null,
        normalizeCorrectionPeriod(l.correctionPeriod)
      );
    }
  }

  private mapVersion(r: Record<string, unknown>): TimesheetVersion {
    return {
      id: String(r.id),
      headerId: String(r.header_id),
      tenantId: String(r.tenant_id),
      userId: String(r.user_id),
      periodYm: String(r.period_ym),
      versionNo: Number(r.version_no),
      action: String(r.action),
      source: String(r.source) as VersionSource,
      statusAtTime: String(r.status_at_time) as TimesheetHeader["status"],
      actorId: String(r.actor_id),
      actorName: String(r.actor_name),
      actorRole: String(r.actor_role) as Role,
      createdAt: String(r.created_at),
      totalHours: Number(r.total_hours),
      weightedHours: Number(r.weighted_hours),
      fingerprint: String(r.fingerprint),
      hasLines: Boolean(r.has_lines),
      lines: JSON.parse(String(r.lines_json)),
      note: r.note ? String(r.note) : null,
      runId: r.run_id ? String(r.run_id) : null,
      sourceVersionNo: r.source_version_no !== null && r.source_version_no !== undefined ? Number(r.source_version_no) : null
    };
  }

  private recordVersionSync(opts: {
    header: TimesheetHeader;
    action: string;
    source: VersionSource;
    actorId: string;
    actorRole: Role;
    lines: TimesheetLineInput[];
    hasLines: boolean;
    note?: string | null;
    runId?: string | null;
    sourceVersionNo?: number | null;
  }): TimesheetVersion {
    const serviceCodes = this.getServiceCodes(opts.header.tenantId);
    const cleanLines: TimesheetLineInput[] = opts.lines
      .filter((l) => round3(l.hours) !== 0)
      .map((l) => ({
        workDate: l.workDate,
        costObjectId: l.costObjectId,
        serviceCode: l.serviceCode,
        hours: round3(l.hours),
        note: l.note,
        correctionPeriod: normalizeCorrectionPeriod(l.correctionPeriod)
      }));
    const latestRow = this.db
      .prepare("SELECT * FROM timesheet_versions WHERE header_id = ? ORDER BY version_no DESC LIMIT 1")
      .get(opts.header.id) as Record<string, unknown> | undefined;
    const latest = latestRow ? this.mapVersion(latestRow) : null;
    const now = nowIso();
    const fp = computeLinesFingerprint(cleanLines);
    const totalHours = calcBaseHours(cleanLines);
    const weightedHours = calcWeightedHours(cleanLines, serviceCodes);

    if (
      opts.source === "SAVE_DRAFT" &&
      latest &&
      latest.source === "SAVE_DRAFT" &&
      latest.actorId === opts.actorId &&
      Date.now() - Date.parse(latest.createdAt) < 60_000
    ) {
      this.db
        .prepare(
          "UPDATE timesheet_versions SET created_at = ?, total_hours = ?, weighted_hours = ?, fingerprint = ?, has_lines = ?, lines_json = ? WHERE id = ?"
        )
        .run(now, totalHours, weightedHours, fp, opts.hasLines ? 1 : 0, JSON.stringify(opts.hasLines ? cleanLines : []), latest.id);
      return { ...latest, createdAt: now, totalHours, weightedHours, fingerprint: fp, hasLines: opts.hasLines, lines: opts.hasLines ? cleanLines : [] };
    }

    const nextVerNo = (latest?.versionNo ?? 0) + 1;
    const ver: TimesheetVersion = {
      id: `ver-${opts.header.id}-${nextVerNo}-${Math.random().toString(36).slice(2, 6)}`,
      headerId: opts.header.id,
      tenantId: opts.header.tenantId,
      userId: opts.header.userId,
      periodYm: opts.header.periodYm,
      versionNo: nextVerNo,
      action: opts.action,
      source: opts.source,
      statusAtTime: opts.header.status,
      actorId: opts.actorId,
      actorName: this.getActorName(opts.actorId),
      actorRole: opts.actorRole,
      createdAt: now,
      totalHours,
      weightedHours,
      fingerprint: fp,
      hasLines: opts.hasLines,
      lines: opts.hasLines ? cleanLines : [],
      note: opts.note ?? null,
      runId: opts.runId ?? null,
      sourceVersionNo: opts.sourceVersionNo ?? null
    };
    this.db
      .prepare(
        `INSERT INTO timesheet_versions (
          id, header_id, tenant_id, user_id, period_ym, version_no, action, source, status_at_time,
          actor_id, actor_name, actor_role, created_at, total_hours, weighted_hours, fingerprint,
          has_lines, lines_json, note, run_id, source_version_no
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ver.id,
        ver.headerId,
        ver.tenantId,
        ver.userId,
        ver.periodYm,
        ver.versionNo,
        ver.action,
        ver.source,
        ver.statusAtTime,
        ver.actorId,
        ver.actorName,
        ver.actorRole,
        ver.createdAt,
        ver.totalHours,
        ver.weightedHours,
        ver.fingerprint,
        ver.hasLines ? 1 : 0,
        JSON.stringify(ver.lines),
        ver.note,
        ver.runId,
        ver.sourceVersionNo
      );
    return ver;
  }

  private getLastModifiedByOtherSync(header: TimesheetHeader): LastModifiedByOtherInfo | null {
    const row = this.db
      .prepare("SELECT actor_name, actor_role, action, created_at, version_no FROM timesheet_versions WHERE header_id = ? AND actor_id <> ? ORDER BY version_no DESC LIMIT 1")
      .get(header.id, header.userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      actorName: String(row.actor_name),
      actorRole: String(row.actor_role) as Role,
      action: String(row.action),
      createdAt: String(row.created_at),
      versionNo: Number(row.version_no)
    };
  }

  private buildDetailSync(header: TimesheetHeader): TimesheetDetail {
    const serviceCodes = this.getServiceCodes(header.tenantId);
    const draftLines = this.getLayerLinesSync(header.id, "DRAFT");
    const submittedSnapshot = this.getLayerLinesSync(header.id, "SUBMITTED_SNAPSHOT");
    const workingLines = this.getLayerLinesSync(header.id, "WORKING_APPROVED");

    const activeLines =
      header.status === "DRAFT" || header.status === "REOPENED"
        ? draftLines
        : header.editedByApprover
          ? workingLines
          : workingLines.length > 0
            ? workingLines
            : submittedSnapshot;

    const poRow = this.db
      .prepare("SELECT * FROM po_budgets WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
      .get(header.tenantId, header.userId, header.periodYm) as Record<string, unknown> | undefined;

    const poBudget: PoBudget | null = poRow
      ? {
          id: String(poRow.id),
          tenantId: String(poRow.tenant_id),
          userId: String(poRow.user_id),
          periodYm: String(poRow.period_ym),
          poNumber: String(poRow.po_number),
          poItem: String(poRow.po_item),
          allocatedHours: Number(poRow.allocated_hours),
          updatedBy: String(poRow.updated_by),
          updatedAt: String(poRow.updated_at)
        }
      : null;

    const cutRow = this.db
      .prepare("SELECT * FROM period_cutoffs WHERE tenant_id = ? AND period_ym = ?")
      .get(header.tenantId, header.periodYm) as Record<string, unknown> | undefined;

    const periodCutoff: PeriodCutoff | null = cutRow
      ? {
          id: String(cutRow.id),
          tenantId: String(cutRow.tenant_id),
          periodYm: String(cutRow.period_ym),
          consultantCutoff: String(cutRow.consultant_cutoff),
          approverCutoff: String(cutRow.approver_cutoff),
          isOpen: Boolean(cutRow.is_open)
        }
      : null;

    const baseTotal = calcBaseHours(activeLines);
    const weightedTotal = calcWeightedHours(activeLines, serviceCodes);
    const poRemaining = calcPoRemaining(poBudget?.allocatedHours ?? null, weightedTotal);
    const fingerprint = computeLinesFingerprint(activeLines);
    const lastModifiedByOther = this.getLastModifiedByOtherSync(header);

    return {
      header,
      activeLines,
      submittedSnapshot,
      workingLines,
      poBudget,
      periodCutoff,
      baseTotal,
      weightedTotal,
      poRemaining,
      fingerprint,
      lastModifiedByOther,
      verifiedAt: nowIso()
    };
  }

  private updateHeaderOptimistic(
    header: TimesheetHeader,
    expectedVersion: number,
    fields: Partial<Pick<TimesheetHeader, "status" | "submittedAt" | "approvedAt" | "approvedBy" | "lastComment" | "editedByApprover">>
  ): TimesheetHeader {
    const params = this.getSystemParamsSync(header.tenantId);
    const checkVersion = params.ruleModes.R8 !== "OFF";
    const next: TimesheetHeader = { ...header, ...fields, version: header.version + 1, updatedAt: nowIso() };

    const sql = checkVersion
      ? "UPDATE timesheet_headers SET status = ?, version = ?, submitted_at = ?, approved_at = ?, approved_by = ?, last_comment = ?, edited_by_approver = ?, updated_at = ? WHERE id = ? AND version = ?"
      : "UPDATE timesheet_headers SET status = ?, version = ?, submitted_at = ?, approved_at = ?, approved_by = ?, last_comment = ?, edited_by_approver = ?, updated_at = ? WHERE id = ?";

    const args = checkVersion
      ? [next.status, next.version, next.submittedAt, next.approvedAt, next.approvedBy, next.lastComment, next.editedByApprover ? 1 : 0, next.updatedAt, header.id, expectedVersion]
      : [next.status, next.version, next.submittedAt, next.approvedAt, next.approvedBy, next.lastComment, next.editedByApprover ? 1 : 0, next.updatedAt, header.id];

    const res = this.db.prepare(sql).run(...args);
    if (res.changes === 0) throw new ConcurrencyConflictError();
    return next;
  }

  async bootstrap(tenantId = DEFAULT_TENANT_ID): Promise<BootstrapPayload> {
    return {
      tenant: this.getTenant(tenantId),
      users: this.getUsers(tenantId),
      orgUnits: this.getOrgUnits(tenantId),
      costObjects: this.getCostObjects(tenantId),
      serviceCodes: this.getServiceCodes(tenantId),
      periodCutoffs: await this.listPeriodCutoffs(tenantId),
      systemParameters: this.getSystemParamsSync(tenantId),
      licenseStatus: await this.getLicenseStatus(tenantId)
    };
  }

  async getTimesheet(tenantId: string, userId: string, periodYm: string): Promise<TimesheetDetail> {
    const existing = this.db
      .prepare("SELECT * FROM timesheet_headers WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
      .get(tenantId, userId, periodYm) as Record<string, unknown> | undefined;
    if (existing) return this.buildDetailSync(this.mapHeader(existing));
    return this.buildDetailSync({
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
      const existing = this.db
        .prepare("SELECT * FROM timesheet_headers WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
        .get(tenantId, userId, ym) as Record<string, unknown> | undefined;
      if (existing) out.push(this.buildDetailSync(this.mapHeader(existing)));
      else {
        out.push(
          this.buildDetailSync({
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
    const prev = await this.getTimesheet(tenantId, userId, shiftPeriodYm(periodYm, -1));
    const unique = new Map<string, TimesheetLineInput>();
    for (const l of prev.activeLines) {
      if (normalizeCorrectionPeriod(l.correctionPeriod)) continue;
      const k = `${l.costObjectId}|${l.serviceCode}`;
      if (!unique.has(k)) {
        unique.set(k, { workDate: `${periodYm.slice(0, 4)}-${periodYm.slice(4, 6)}-01`, costObjectId: l.costObjectId, serviceCode: l.serviceCode, hours: 0 });
      }
    }
    return [...unique.values()];
  }

  async saveDraft(cmd: SaveDraftCommand): Promise<TimesheetDetail> {
    return this.runInTx(() => {
      const header = this.findOrCreateHeaderSync(cmd.tenantId, cmd.userId, cmd.periodYm);
      this.assertVersionSync(cmd.tenantId, header, cmd.expectedVersion);
      if (header.status !== "DRAFT" && header.status !== "REOPENED") throw new Error(`Cannot save draft while status is ${header.status}.`);
      const detail = this.buildDetailSync(header);
      const issues = validateTimesheet({
        periodYm: cmd.periodYm,
        todayIso: todayIso(),
        role: cmd.actorRole,
        action: "SAVE_DRAFT",
        lines: cmd.lines,
        costObjects: this.getCostObjects(cmd.tenantId),
        serviceCodes: this.getServiceCodes(cmd.tenantId),
        periodCutoff: detail.periodCutoff,
        poBudget: detail.poBudget,
        params: this.getSystemParamsSync(cmd.tenantId),
        country: this.getTenant(cmd.tenantId).holidayCountry
      });
      if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

      const updated = this.updateHeaderOptimistic(header, cmd.expectedVersion, { status: "DRAFT" });
      this.replaceLayerLinesSync(header.id, "DRAFT", cmd.lines);
      this.recordVersionSync({
        header: updated,
        action: "SAVE_DRAFT",
        source: "SAVE_DRAFT",
        actorId: cmd.actorId,
        actorRole: cmd.actorRole,
        lines: cmd.lines,
        hasLines: true,
        note: cmd.actorId !== header.userId ? "Draft updated on behalf of consultant" : "Draft saved"
      });
      this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "SAVED_DRAFT", cmd.actorId, null, { periodYm: cmd.periodYm });
      return this.buildDetailSync(updated);
    });
  }

  async releaseMonth(cmd: ReleaseCommand): Promise<TimesheetDetail> {
    return this.runInTx(() => {
      const header = this.findOrCreateHeaderSync(cmd.tenantId, cmd.userId, cmd.periodYm);
      this.assertVersionSync(cmd.tenantId, header, cmd.expectedVersion);
      if (header.status !== "DRAFT" && header.status !== "REOPENED") throw new Error(`Cannot release from status ${header.status}.`);
      const detail = this.buildDetailSync(header);
      const serviceCodes = this.getServiceCodes(cmd.tenantId);
      const issues = validateTimesheet({
        periodYm: cmd.periodYm,
        todayIso: todayIso(),
        role: cmd.actorRole,
        action: "RELEASE",
        lines: cmd.lines,
        costObjects: this.getCostObjects(cmd.tenantId),
        serviceCodes,
        periodCutoff: detail.periodCutoff,
        poBudget: detail.poBudget,
        params: this.getSystemParamsSync(cmd.tenantId),
        country: this.getTenant(cmd.tenantId).holidayCountry
      });
      if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

      const updated = this.updateHeaderOptimistic(header, cmd.expectedVersion, { status: "RELEASED", submittedAt: nowIso(), editedByApprover: false });
      this.replaceLayerLinesSync(header.id, "DRAFT", cmd.lines);
      this.replaceLayerLinesSync(header.id, "SUBMITTED_SNAPSHOT", cmd.lines);
      this.replaceLayerLinesSync(header.id, "WORKING_APPROVED", cmd.lines);
      this.recordVersionSync({
        header: updated,
        action: "RELEASE",
        source: "RELEASE",
        actorId: cmd.actorId,
        actorRole: cmd.actorRole,
        lines: cmd.lines,
        hasLines: true,
        note: "Released for Team Lead approval"
      });
      this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "RELEASED", cmd.actorId, null, {
        periodYm: cmd.periodYm,
        weightedHours: calcWeightedHours(cmd.lines, serviceCodes)
      });
      return this.buildDetailSync(updated);
    });
  }

  async saveApproverEdits(cmd: ApproverEditCommand): Promise<TimesheetDetail> {
    return this.runInTx(() => {
      const header = this.findOrCreateHeaderSync(cmd.tenantId, cmd.userId, cmd.periodYm);
      this.assertVersionSync(cmd.tenantId, header, cmd.expectedVersion);
      if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") throw new Error(`Cannot edit in Approver mode while status is ${header.status}.`);
      const detail = this.buildDetailSync(header);
      const serviceCodes = this.getServiceCodes(cmd.tenantId);
      const issues = validateTimesheet({
        periodYm: cmd.periodYm,
        todayIso: todayIso(),
        role: cmd.actorRole,
        action: cmd.approveAfterSave ? "APPROVE" : "APPROVER_EDIT",
        lines: cmd.lines,
        costObjects: this.getCostObjects(cmd.tenantId),
        serviceCodes,
        periodCutoff: detail.periodCutoff,
        poBudget: detail.poBudget,
        params: this.getSystemParamsSync(cmd.tenantId),
        country: this.getTenant(cmd.tenantId).holidayCountry
      });
      if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

      const updated = this.updateHeaderOptimistic(header, cmd.expectedVersion, {
        status: cmd.approveAfterSave ? "APPROVED" : "RELEASED",
        editedByApprover: true,
        approvedAt: cmd.approveAfterSave ? nowIso() : header.approvedAt,
        approvedBy: cmd.approveAfterSave ? cmd.actorId : header.approvedBy
      });
      this.replaceLayerLinesSync(header.id, "WORKING_APPROVED", cmd.lines);
      this.recordVersionSync({
        header: updated,
        action: cmd.approveAfterSave ? "APPROVER_EDIT_AND_APPROVE" : "APPROVER_EDIT",
        source: "APPROVER_EDIT",
        actorId: cmd.actorId,
        actorRole: cmd.actorRole,
        lines: cmd.lines,
        hasLines: true,
        note: cmd.approveAfterSave
          ? "Edited and approved by Team Lead (consultant snapshot preserved)"
          : "Working copy updated by Team Lead (consultant snapshot preserved)"
      });
      this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, cmd.approveAfterSave ? "EDITED_AND_APPROVED_BY_APPROVER" : "EDITED_BY_APPROVER", cmd.actorId, "Working copy updated while preserving immutable consultant snapshot.", {
        periodYm: cmd.periodYm,
        weightedHours: calcWeightedHours(cmd.lines, serviceCodes)
      });
      return this.buildDetailSync(updated);
    });
  }

  async approveMonth(cmd: ApproveCommand): Promise<TimesheetDetail> {
    return this.runInTx(() => {
      const header = this.findOrCreateHeaderSync(cmd.tenantId, cmd.userId, cmd.periodYm);
      this.assertVersionSync(cmd.tenantId, header, cmd.expectedVersion);
      if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") throw new Error(`Cannot approve from status ${header.status}.`);
      const detail = this.buildDetailSync(header);
      const params = this.getSystemParamsSync(cmd.tenantId);
      const bypassPoCap = Boolean(cmd.forceBypassPo && cmd.actorRole === "ADMIN" && params.allowAdminSuperApprove);
      const issues = validateTimesheet({
        periodYm: cmd.periodYm,
        todayIso: todayIso(),
        role: cmd.actorRole,
        action: "APPROVE",
        lines: detail.activeLines,
        costObjects: this.getCostObjects(cmd.tenantId),
        serviceCodes: this.getServiceCodes(cmd.tenantId),
        periodCutoff: detail.periodCutoff,
        poBudget: detail.poBudget,
        params,
        country: this.getTenant(cmd.tenantId).holidayCountry,
        bypassPoCap
      });
      if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

      const updated = this.updateHeaderOptimistic(header, cmd.expectedVersion, { status: "APPROVED", approvedAt: nowIso(), approvedBy: cmd.actorId });
      this.recordVersionSync({
        header: updated,
        action: bypassPoCap ? "FORCE_APPROVE" : "APPROVE",
        source: "APPROVE",
        actorId: cmd.actorId,
        actorRole: cmd.actorRole,
        lines: detail.activeLines,
        hasLines: false,
        note: cmd.reason ?? (bypassPoCap ? "Force approved bypassing PO cap" : "Approved")
      });
      this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, bypassPoCap ? "FORCED_PO_BYPASS" : "APPROVED", cmd.actorId, cmd.reason ?? null, {
        periodYm: cmd.periodYm,
        weightedHours: detail.weightedTotal
      });
      return this.buildDetailSync(updated);
    });
  }

  async rejectMonth(cmd: RejectCommand): Promise<TimesheetDetail> {
    return this.runInTx(() => {
      const header = this.findOrCreateHeaderSync(cmd.tenantId, cmd.userId, cmd.periodYm);
      this.assertVersionSync(cmd.tenantId, header, cmd.expectedVersion);
      if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") {
        throw new Error(`Cannot reject timesheet from status ${header.status}. Unapprove first if already Approved.`);
      }
      const detail = this.buildDetailSync(header);
      const issues = validateTimesheet({
        periodYm: cmd.periodYm,
        todayIso: todayIso(),
        role: cmd.actorRole,
        action: "REJECT",
        lines: detail.activeLines,
        costObjects: this.getCostObjects(cmd.tenantId),
        serviceCodes: this.getServiceCodes(cmd.tenantId),
        periodCutoff: detail.periodCutoff,
        poBudget: detail.poBudget,
        params: this.getSystemParamsSync(cmd.tenantId),
        country: this.getTenant(cmd.tenantId).holidayCountry,
        comment: cmd.comment
      });
      if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

      const updated = this.updateHeaderOptimistic(header, cmd.expectedVersion, {
        status: "REOPENED",
        lastComment: cmd.comment.trim(),
        approvedAt: null,
        approvedBy: null
      });
      this.replaceLayerLinesSync(header.id, "DRAFT", detail.activeLines);
      this.replaceLayerLinesSync(header.id, "WORKING_APPROVED", []);
      this.recordVersionSync({
        header: updated,
        action: "REJECT",
        source: "REJECT",
        actorId: cmd.actorId,
        actorRole: cmd.actorRole,
        lines: detail.activeLines,
        hasLines: true,
        note: cmd.comment.trim()
      });
      this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "REJECTED", cmd.actorId, cmd.comment.trim(), { periodYm: cmd.periodYm });
      return this.buildDetailSync(updated);
    });
  }

  async unapproveMonth(cmd: UnapproveCommand): Promise<TimesheetDetail> {
    return this.runInTx(() => {
      const header = this.findOrCreateHeaderSync(cmd.tenantId, cmd.userId, cmd.periodYm);
      this.assertVersionSync(cmd.tenantId, header, cmd.expectedVersion);
      if (header.status !== "APPROVED") throw new Error("Only Approved timesheets can be unapproved.");
      const detail = this.buildDetailSync(header);
      const issues = validateTimesheet({
        periodYm: cmd.periodYm,
        todayIso: todayIso(),
        role: cmd.actorRole,
        action: "UNAPPROVE",
        lines: detail.activeLines,
        costObjects: this.getCostObjects(cmd.tenantId),
        serviceCodes: this.getServiceCodes(cmd.tenantId),
        periodCutoff: detail.periodCutoff,
        poBudget: detail.poBudget,
        params: this.getSystemParamsSync(cmd.tenantId),
        country: this.getTenant(cmd.tenantId).holidayCountry
      });
      if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

      const updated = this.updateHeaderOptimistic(header, cmd.expectedVersion, { status: "RELEASED", approvedAt: null, approvedBy: null });
      this.recordVersionSync({
        header: updated,
        action: "UNAPPROVE",
        source: "UNAPPROVE",
        actorId: cmd.actorId,
        actorRole: cmd.actorRole,
        lines: detail.activeLines,
        hasLines: false,
        note: cmd.reason ?? "Returned to Released"
      });
      this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "UNAPPROVED", cmd.actorId, cmd.reason ?? null, { periodYm: cmd.periodYm });
      return this.buildDetailSync(updated);
    });
  }

  async requestCorrection(cmd: CorrectionRequestCommand): Promise<TimesheetDetail> {
    return this.runInTx(() => {
      const header = this.findOrCreateHeaderSync(cmd.tenantId, cmd.userId, cmd.periodYm);
      this.assertVersionSync(cmd.tenantId, header, cmd.expectedVersion);
      if (header.status !== "RELEASED") {
        throw new Error("Correction requests can only be filed while a timesheet is Released (awaiting approval).");
      }
      if (!cmd.comment.trim()) throw new Error("Correction comment is required.");
      const updated = this.updateHeaderOptimistic(header, cmd.expectedVersion, { status: "CORRECTION_REQ", lastComment: cmd.comment.trim() });
      this.recordVersionSync({
        header: updated,
        action: "CORRECTION_REQ",
        source: "CORRECTION_REQ",
        actorId: cmd.actorId,
        actorRole: cmd.actorRole,
        lines: this.buildDetailSync(updated).activeLines,
        hasLines: false,
        note: cmd.comment.trim()
      });
      this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "CORRECTION_REQUESTED", cmd.actorId, cmd.comment.trim(), { periodYm: cmd.periodYm });
      return this.buildDetailSync(updated);
    });
  }

  async listApprovals(filter: ApprovalWorklistFilter): Promise<ApprovalWorklistRow[]> {
    const users = this.getUsers(filter.tenantId);
    const orgMap = new Map(this.getOrgUnits(filter.tenantId).map((o) => [o.id, o]));
    const costObjects = this.getCostObjects(filter.tenantId);
    const serviceCodes = this.getServiceCodes(filter.tenantId);
    const params = this.getSystemParamsSync(filter.tenantId);
    const country = this.getTenant(filter.tenantId).holidayCountry;
    const rows: ApprovalWorklistRow[] = [];

    for (const user of users) {
      if (!user.active) continue;
      if (filter.orgUnitId && filter.orgUnitId !== "ALL" && user.orgUnitId !== filter.orgUnitId) continue;
      const rawHdr = this.db
        .prepare("SELECT * FROM timesheet_headers WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
        .get(filter.tenantId, user.id, filter.periodYm) as Record<string, unknown> | undefined;

      let header: TimesheetHeader;
      if (!rawHdr) {
        if (!filter.includeDrafts) continue;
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
      } else {
        header = this.mapHeader(rawHdr);
        if (!filter.includeDrafts && (header.status === "DRAFT" || header.status === "REOPENED")) continue;
      }

      if (filter.status === "TO_VALIDATE" && header.status === "APPROVED") continue;
      if (filter.status === "APPROVED" && header.status !== "APPROVED") continue;
      if (filter.status === "DRAFT" && header.status !== "DRAFT" && header.status !== "REOPENED") continue;
      if (filter.status === "RELEASED" && header.status !== "RELEASED") continue;
      if (filter.status === "CORRECTION_REQ" && header.status !== "CORRECTION_REQ") continue;
      if (filter.status === "REOPENED" && header.status !== "REOPENED") continue;

      const detail = this.buildDetailSync(header);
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
        costObjects,
        serviceCodes,
        periodCutoff: detail.periodCutoff,
        poBudget: detail.poBudget,
        params,
        country,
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
        serviceTotals: calcServiceTotals(detail.activeLines, serviceCodes),
        submittedAt: header.submittedAt,
        lastComment: header.lastComment,
        editedByApprover: header.editedByApprover,
        correctionPeriods,
        advisoryCount: advisories.length,
        advisories
      };

      if (filter.search?.trim()) {
        const q = filter.search.trim().toLowerCase();
        if (!`${row.employeeName} ${row.externalEmpId} ${row.orgUnitName} ${row.lastComment ?? ""}`.toLowerCase().includes(q)) continue;
      }
      rows.push(row);
    }

    const priority: Record<ApprovalWorklistRow["status"], number> = { CORRECTION_REQ: 0, RELEASED: 1, APPROVED: 2, DRAFT: 3, REOPENED: 4 };
    return rows.sort((a, b) => priority[a.status] - priority[b.status] || a.employeeName.localeCompare(b.employeeName));
  }

  async listPeriodCutoffs(tenantId: string, year?: number): Promise<PeriodCutoff[]> {
    const rows = year
      ? (this.db.prepare("SELECT * FROM period_cutoffs WHERE tenant_id = ? AND period_ym LIKE ? ORDER BY period_ym DESC").all(tenantId, `${year}%`) as Record<string, unknown>[])
      : (this.db.prepare("SELECT * FROM period_cutoffs WHERE tenant_id = ? ORDER BY period_ym DESC").all(tenantId) as Record<string, unknown>[]);

    return rows.map((r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      periodYm: String(r.period_ym),
      consultantCutoff: String(r.consultant_cutoff),
      approverCutoff: String(r.approver_cutoff),
      isOpen: Boolean(r.is_open)
    }));
  }

  async upsertPeriodCutoff(cutoff: PeriodCutoff, actorId: string): Promise<PeriodCutoff> {
    this.runInTx(() => {
      this.db
        .prepare(
          `INSERT INTO period_cutoffs (id, tenant_id, period_ym, consultant_cutoff, approver_cutoff, is_open)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenant_id, period_ym) DO UPDATE SET
             consultant_cutoff = excluded.consultant_cutoff,
             approver_cutoff = excluded.approver_cutoff,
             is_open = excluded.is_open`
        )
        .run(cutoff.id || `cut-${cutoff.periodYm}`, cutoff.tenantId, cutoff.periodYm, cutoff.consultantCutoff, cutoff.approverCutoff, cutoff.isOpen ? 1 : 0);
      this.recordAudit(cutoff.tenantId, "PERIOD_CUTOFF", cutoff.periodYm, "CUTOFF_SAVED", actorId, null, cutoff);
    });
    return cutoff;
  }

  async initializeYearCutoffs(tenantId: string, year: number, overwrite: boolean, actorId: string): Promise<PeriodCutoff[]> {
    const country = this.getTenant(tenantId).holidayCountry;
    this.runInTx(() => {
      for (let m = 1; m <= 12; m++) {
        const ym = `${year}${String(m).padStart(2, "0")}`;
        const existing = this.db.prepare("SELECT id FROM period_cutoffs WHERE tenant_id = ? AND period_ym = ?").get(tenantId, ym);
        if (existing && !overwrite) continue;
        const p = proposeWorkingDayCutoffs(ym, country);
        this.db
          .prepare(
            `INSERT INTO period_cutoffs (id, tenant_id, period_ym, consultant_cutoff, approver_cutoff, is_open)
             VALUES (?, ?, ?, ?, ?, 1)
             ON CONFLICT(tenant_id, period_ym) DO UPDATE SET
               consultant_cutoff = excluded.consultant_cutoff,
               approver_cutoff = excluded.approver_cutoff,
               is_open = 1`
          )
          .run(`cut-${ym}`, tenantId, ym, p.consultantCutoff, p.approverCutoff);
      }
      this.recordAudit(tenantId, "PERIOD_CUTOFF", String(year), "YEAR_INITIALIZED", actorId, `Initialized 12 months for ${year}`, { year, overwrite });
    });
    return this.listPeriodCutoffs(tenantId, year);
  }

  async listPoBudgets(tenantId: string, periodYm: string): Promise<PoBudgetRow[]> {
    const users = new Map(this.getUsers(tenantId).map((u) => [u.id, u]));
    const orgs = new Map(this.getOrgUnits(tenantId).map((o) => [o.id, o]));
    const rawBudgets = this.db.prepare("SELECT * FROM po_budgets WHERE tenant_id = ? AND period_ym = ?").all(tenantId, periodYm) as Record<string, unknown>[];

    const out: PoBudgetRow[] = [];
    for (const b of rawBudgets) {
      const userId = String(b.user_id);
      const user = users.get(userId);
      if (!user) continue;
      const rawHdr = this.db
        .prepare("SELECT * FROM timesheet_headers WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
        .get(tenantId, userId, periodYm) as Record<string, unknown> | undefined;
      const consumedWeighted = rawHdr ? this.buildDetailSync(this.mapHeader(rawHdr)).weightedTotal : 0;
      const allocatedHours = Number(b.allocated_hours);
      out.push({
        userId,
        externalEmpId: user.externalEmpId,
        employeeName: user.fullName,
        orgUnitName: orgs.get(user.orgUnitId)?.name ?? "-",
        periodYm,
        poNumber: String(b.po_number),
        poItem: String(b.po_item),
        allocatedHours,
        consumedWeighted,
        remainingHours: round3(allocatedHours - consumedWeighted),
        utilizationPct: allocatedHours > 0 ? round2((consumedWeighted / allocatedHours) * 100) : 0
      });
    }
    return out.sort((a, b) => a.remainingHours - b.remainingHours);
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
    const record: PoBudget = {
      id: `po-${userId}-${periodYm}`,
      tenantId,
      userId,
      periodYm,
      poNumber: poNumber || `PO-${periodYm}-${userId}`,
      poItem: poItem || "L1",
      allocatedHours: round3(allocatedHours),
      updatedBy: actorId,
      updatedAt: nowIso()
    };
    this.runInTx(() => {
      this.db
        .prepare(
          `INSERT INTO po_budgets (id, tenant_id, user_id, period_ym, po_number, po_item, allocated_hours, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenant_id, user_id, period_ym) DO UPDATE SET
             po_number = excluded.po_number,
             po_item = excluded.po_item,
             allocated_hours = excluded.allocated_hours,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`
        )
        .run(record.id, record.tenantId, record.userId, record.periodYm, record.poNumber, record.poItem, record.allocatedHours, record.updatedBy, record.updatedAt);
      this.recordAudit(tenantId, "PO_BUDGET", record.id, "PO_BUDGET_UPSERTED", actorId, null, record);
    });
    return record;
  }

  async bulkUpsertPoBudgets(tenantId: string, periodYm: string, rows: PoBudgetImportRow[], actorId: string): Promise<{ inserted: number; updated: number; skipped: number }> {
    const userByEmpId = new Map(this.getUsers(tenantId).map((u) => [u.externalEmpId.toUpperCase(), u]));
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    this.runInTx(() => {
      const ts = nowIso();
      for (const r of rows) {
        const user = userByEmpId.get(r.externalEmpId.toUpperCase());
        if (!user || typeof r.allocatedHours !== "number" || !Number.isFinite(r.allocatedHours) || r.allocatedHours < 0) {
          skipped++;
          continue;
        }
        const existing = this.db
          .prepare("SELECT id, po_number, po_item FROM po_budgets WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
          .get(tenantId, user.id, periodYm) as { id: string; po_number: string; po_item: string } | undefined;

        if (existing) {
          this.db
            .prepare("UPDATE po_budgets SET allocated_hours = ?, po_number = ?, po_item = ?, updated_by = ?, updated_at = ? WHERE id = ?")
            .run(round3(r.allocatedHours), r.poNumber || existing.po_number, r.poItem || existing.po_item, actorId, ts, existing.id);
          updated++;
        } else {
          this.db
            .prepare("INSERT INTO po_budgets (id, tenant_id, user_id, period_ym, po_number, po_item, allocated_hours, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(`po-${user.id}-${periodYm}`, tenantId, user.id, periodYm, r.poNumber || `PO-${periodYm}-${user.externalEmpId}`, r.poItem || "L1", round3(r.allocatedHours), actorId, ts);
          inserted++;
        }
      }
      this.recordAudit(tenantId, "PO_BUDGET", periodYm, "BULK_PO_IMPORT", actorId, `Bulk PO import: ${inserted} new, ${updated} updated.`, { inserted, updated, skipped });
    });

    return { inserted, updated, skipped };
  }

  async adminUnlock(cmd: AdminUnlockCommand): Promise<TimesheetDetail> {
    const reason = (cmd.reason ?? "").trim();
    if (!reason) throw new Error("A mandatory audit reason is required for Admin override actions.");
    return this.runInTx(() => {
      const header = this.findOrCreateHeaderSync(cmd.tenantId, cmd.userId, cmd.periodYm);
      const detail = this.buildDetailSync(header);
      const params = this.getSystemParamsSync(cmd.tenantId);

      let updated = header;
      if (cmd.action === "UNAPPROVE") {
        if (header.status !== "APPROVED") throw new Error("Timesheet is not Approved.");
        updated = this.updateHeaderOptimistic(header, header.version, { status: "RELEASED", approvedAt: null, approvedBy: null });
        this.recordVersionSync({
          header: updated,
          action: "ADMIN_UNAPPROVE",
          source: "ADMIN_OVERRIDE",
          actorId: cmd.actorId,
          actorRole: "ADMIN",
          lines: detail.activeLines,
          hasLines: false,
          note: reason
        });
        this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "ADMIN_UNAPPROVE", cmd.actorId, reason, { periodYm: cmd.periodYm });
      } else if (cmd.action === "UNRELEASE") {
        if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") throw new Error("Timesheet must be Released or Correction Requested.");
        updated = this.updateHeaderOptimistic(header, header.version, { status: "DRAFT", submittedAt: null, editedByApprover: false });
        this.replaceLayerLinesSync(header.id, "DRAFT", detail.activeLines);
        this.replaceLayerLinesSync(header.id, "WORKING_APPROVED", []);
        this.replaceLayerLinesSync(header.id, "SUBMITTED_SNAPSHOT", []);
        this.recordVersionSync({
          header: updated,
          action: "ADMIN_UNRELEASE",
          source: "ADMIN_OVERRIDE",
          actorId: cmd.actorId,
          actorRole: "ADMIN",
          lines: detail.activeLines,
          hasLines: true,
          note: reason
        });
        this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "ADMIN_UNRELEASE", cmd.actorId, reason, { periodYm: cmd.periodYm });
      } else if (cmd.action === "FORCE_APPROVE") {
        if (!params.allowAdminSuperApprove) throw new Error("Admin Force Approve is disabled in System Parameters.");
        const promoteFromDraft = header.status === "DRAFT" || header.status === "REOPENED";
        if (promoteFromDraft) {
          const draftLines = this.getLayerLinesSync(header.id, "DRAFT");
          this.replaceLayerLinesSync(header.id, "SUBMITTED_SNAPSHOT", draftLines);
          this.replaceLayerLinesSync(header.id, "WORKING_APPROVED", draftLines);
        }
        updated = this.updateHeaderOptimistic(header, header.version, {
          status: "APPROVED",
          submittedAt: promoteFromDraft ? (header.submittedAt ?? nowIso()) : header.submittedAt,
          editedByApprover: promoteFromDraft ? false : header.editedByApprover,
          approvedAt: nowIso(),
          approvedBy: cmd.actorId
        });
        this.recordVersionSync({
          header: updated,
          action: "FORCE_APPROVE",
          source: "ADMIN_OVERRIDE",
          actorId: cmd.actorId,
          actorRole: "ADMIN",
          lines: this.buildDetailSync(updated).activeLines,
          hasLines: false,
          note: reason
        });
        this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "FORCED_PO_BYPASS", cmd.actorId, reason, { periodYm: cmd.periodYm });
      } else if (cmd.action === "REPLAY_SNAPSHOT") {
        if (header.status !== "RELEASED" && header.status !== "CORRECTION_REQ") {
          throw new Error("Replay Snapshot is only allowed on Released or Correction Requested timesheets.");
        }
        const snap = this.getLayerLinesSync(header.id, "SUBMITTED_SNAPSHOT");
        if (snap.length === 0) throw new Error("No submitted snapshot available to replay.");
        this.recordVersionSync({
          header,
          action: "PRE_REPLAY_BACKUP",
          source: "ADMIN_OVERRIDE",
          actorId: cmd.actorId,
          actorRole: "ADMIN",
          lines: detail.activeLines,
          hasLines: true,
          note: "Automatic backup before Safety Net rebuild"
        });
        this.replaceLayerLinesSync(header.id, "WORKING_APPROVED", snap);
        updated = this.updateHeaderOptimistic(header, header.version, { editedByApprover: false });
        this.recordVersionSync({
          header: updated,
          action: "ADMIN_REPLAY_SNAPSHOT",
          source: "ADMIN_OVERRIDE",
          actorId: cmd.actorId,
          actorRole: "ADMIN",
          lines: snap,
          hasLines: true,
          note: reason
        });
        this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "ADMIN_REPLAY_SNAPSHOT", cmd.actorId, reason, { restoredLines: snap.length });
      } else {
        throw new Error(`Unsupported admin unlock action "${String(cmd.action)}".`);
      }
      return this.buildDetailSync(updated);
    });
  }

  async listTimesheetVersions(tenantId: string, userId: string, periodYm: string): Promise<TimesheetVersion[]> {
    const headerId = `ts-${userId}-${periodYm}`;
    const rows = this.db
      .prepare("SELECT * FROM timesheet_versions WHERE tenant_id = ? AND header_id = ? ORDER BY version_no DESC")
      .all(tenantId, headerId) as Record<string, unknown>[];
    return rows.map((r) => this.mapVersion(r));
  }

  async restoreTimesheetVersion(cmd: RestoreVersionCommand): Promise<TimesheetDetail> {
    return this.runInTx(() => {
      const header = this.findOrCreateHeaderSync(cmd.tenantId, cmd.userId, cmd.periodYm);
      this.assertVersionSync(cmd.tenantId, header, cmd.expectedVersion);

      if (header.status === "APPROVED") {
        throw new Error("Approved timesheets are locked. Unapprove first before restoring an earlier version.");
      }

      const params = this.getSystemParamsSync(cmd.tenantId);
      const isOtherUser = cmd.actorId !== header.userId;
      if (isOtherUser && cmd.actorRole === "APPROVER" && (header.status === "DRAFT" || header.status === "REOPENED")) {
        if (!params.allowApproverBulkUpload) {
          throw new Error("Restoring a Draft for another consultant is disabled by admin.");
        }
      }
      if ((header.status === "RELEASED" || header.status === "CORRECTION_REQ") && cmd.actorRole === "CONSULTANT") {
        throw new Error("Released timesheets cannot be restored by the consultant. Ask for correction or contact your Team Lead.");
      }

      const targetRow = this.db
        .prepare("SELECT * FROM timesheet_versions WHERE tenant_id = ? AND header_id = ? AND id = ? AND has_lines = 1")
        .get(cmd.tenantId, header.id, cmd.versionId) as Record<string, unknown> | undefined;
      if (!targetRow) {
        throw new Error("Selected version snapshot was not found or has no saved lines.");
      }
      const target = this.mapVersion(targetRow);
      const detail = this.buildDetailSync(header);
      const restoreLines = target.lines;

      const validationAction =
        header.status === "RELEASED" || header.status === "CORRECTION_REQ" ? "APPROVER_EDIT" : "SAVE_DRAFT";
      const issues = validateTimesheet({
        periodYm: cmd.periodYm,
        todayIso: todayIso(),
        role: cmd.actorRole,
        action: validationAction,
        lines: restoreLines,
        costObjects: this.getCostObjects(cmd.tenantId),
        serviceCodes: this.getServiceCodes(cmd.tenantId),
        periodCutoff: detail.periodCutoff,
        poBudget: detail.poBudget,
        params,
        country: this.getTenant(cmd.tenantId).holidayCountry
      });
      if (hasBlockingErrors(issues)) throw new ValidationFailedError(issues);

      const latestSnapRow = this.db
        .prepare("SELECT fingerprint FROM timesheet_versions WHERE header_id = ? AND has_lines = 1 ORDER BY version_no DESC LIMIT 1")
        .get(header.id) as { fingerprint: string } | undefined;
      if (!latestSnapRow || latestSnapRow.fingerprint !== detail.fingerprint) {
        this.recordVersionSync({
          header,
          action: "PRE_RESTORE_SNAPSHOT",
          source: "SAVE_DRAFT",
          actorId: cmd.actorId,
          actorRole: cmd.actorRole,
          lines: detail.activeLines,
          hasLines: true,
          note: `Automatic backup before restoring version v${target.versionNo}`
        });
      }

      let updated: TimesheetHeader;
      if (header.status === "RELEASED" || header.status === "CORRECTION_REQ") {
        updated = this.updateHeaderOptimistic(header, cmd.expectedVersion, { editedByApprover: true });
        this.replaceLayerLinesSync(header.id, "WORKING_APPROVED", restoreLines);
      } else {
        updated = this.updateHeaderOptimistic(header, cmd.expectedVersion, {});
        this.replaceLayerLinesSync(header.id, "DRAFT", restoreLines);
      }

      const restoreNote = (cmd.note ?? "").trim() || `Restored from version v${target.versionNo}`;
      this.recordVersionSync({
        header: updated,
        action: "RESTORE",
        source: "RESTORE",
        actorId: cmd.actorId,
        actorRole: cmd.actorRole,
        lines: restoreLines,
        hasLines: true,
        note: restoreNote,
        sourceVersionNo: target.versionNo
      });
      this.recordAudit(cmd.tenantId, "TIMESHEET", header.id, "VERSION_RESTORED", cmd.actorId, restoreNote, {
        periodYm: cmd.periodYm,
        restoredVersionNo: target.versionNo
      });

      return this.buildDetailSync(updated);
    });
  }

  async previewBulkUpload(
    tenantId: string,
    _actorId: string,
    actorRole: Role,
    targetAction: BulkTimesheetTargetAction,
    items: BulkTimesheetUploadItem[]
  ): Promise<BulkUploadPreviewGroup[]> {
    const users = new Map(this.getUsers(tenantId).map((u) => [u.id, u]));
    const costObjects = this.getCostObjects(tenantId);
    const serviceCodes = this.getServiceCodes(tenantId);
    const params = this.getSystemParamsSync(tenantId);
    const country = this.getTenant(tenantId).holidayCountry;

    const out: BulkUploadPreviewGroup[] = [];
    for (const item of items) {
      const key = `${item.userId}|${item.periodYm}`;
      const user = users.get(item.userId);
      const nonZeroLines = item.lines.filter((l) => round3(l.hours) !== 0);
      const newHours = calcBaseHours(nonZeroLines);
      const newWeightedHours = calcWeightedHours(nonZeroLines, serviceCodes);

      if (!user) {
        out.push({
          key,
          userId: item.userId,
          externalEmpId: item.userId,
          employeeName: "Unknown user",
          periodYm: item.periodYm,
          color: "RED",
          existingStatus: null,
          existingHours: 0,
          newHours,
          newWeightedHours,
          poRemainingAfter: null,
          lineCount: nonZeroLines.length,
          reasons: [`Unknown user ID "${item.userId}".`],
          warnings: [],
          canOverwriteDraft: false
        });
        continue;
      }

      const rawHdr = this.db
        .prepare("SELECT * FROM timesheet_headers WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
        .get(tenantId, item.userId, item.periodYm) as Record<string, unknown> | undefined;
      const existingHeader = rawHdr ? this.mapHeader(rawHdr) : null;
      const existingDetail = existingHeader ? this.buildDetailSync(existingHeader) : null;
      const existingStatus = existingHeader?.status ?? null;
      const existingHours = existingDetail?.baseTotal ?? 0;

      const poRow = this.db
        .prepare("SELECT * FROM po_budgets WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
        .get(tenantId, item.userId, item.periodYm) as Record<string, unknown> | undefined;
      const poBudget: PoBudget | null = poRow
        ? {
            id: String(poRow.id),
            tenantId: String(poRow.tenant_id),
            userId: String(poRow.user_id),
            periodYm: String(poRow.period_ym),
            poNumber: String(poRow.po_number),
            poItem: String(poRow.po_item),
            allocatedHours: Number(poRow.allocated_hours),
            updatedBy: String(poRow.updated_by),
            updatedAt: String(poRow.updated_at)
          }
        : null;

      const cutRow = this.db
        .prepare("SELECT * FROM period_cutoffs WHERE tenant_id = ? AND period_ym = ?")
        .get(tenantId, item.periodYm) as Record<string, unknown> | undefined;
      const periodCutoff: PeriodCutoff | null = cutRow
        ? {
            id: String(cutRow.id),
            tenantId: String(cutRow.tenant_id),
            periodYm: String(cutRow.period_ym),
            consultantCutoff: String(cutRow.consultant_cutoff),
            approverCutoff: String(cutRow.approver_cutoff),
            isOpen: Boolean(cutRow.is_open)
          }
        : null;

      const poRemainingAfter = calcPoRemaining(poBudget?.allocatedHours ?? null, newWeightedHours);
      const reasons: string[] = [];
      const warnings: string[] = [];

      if (actorRole === "APPROVER" && !params.allowApproverBulkUpload) {
        reasons.push("Bulk upload for Team Leads is disabled by admin.");
      }
      if (!user.active) {
        reasons.push(`User ${user.fullName} is inactive.`);
      }
      if (
        existingStatus === "APPROVED" ||
        existingStatus === "RELEASED" ||
        existingStatus === "CORRECTION_REQ"
      ) {
        reasons.push(`Month is locked (${existingStatus}). Unlock or send back first.`);
      }

      const validationAction =
        targetAction === "SAVE_RELEASE_APPROVE"
          ? "APPROVE"
          : targetAction === "SAVE_AND_RELEASE"
            ? "RELEASE"
            : "SAVE_DRAFT";
      const issues = validateTimesheet({
        periodYm: item.periodYm,
        todayIso: todayIso(),
        role: actorRole,
        action: validationAction,
        lines: nonZeroLines,
        costObjects,
        serviceCodes,
        periodCutoff,
        poBudget,
        params,
        country
      });
      for (const iss of issues) {
        if (iss.severity === "ERROR") reasons.push(`${iss.rule}: ${iss.message}`);
        else warnings.push(`${iss.rule}: ${iss.message}`);
      }
      if (poRemainingAfter !== null && poRemainingAfter < params.lowPoWarnHours && poRemainingAfter >= 0) {
        warnings.push(`Low PO balance after import (${poRemainingAfter.toFixed(2)} h left).`);
      }

      const hasExistingDraft =
        (existingStatus === "DRAFT" || existingStatus === "REOPENED") && existingHours > 0;
      const color = reasons.length > 0 ? "RED" : hasExistingDraft ? "ORANGE" : "GREEN";

      out.push({
        key,
        userId: user.id,
        externalEmpId: user.externalEmpId,
        employeeName: user.fullName,
        periodYm: item.periodYm,
        color,
        existingStatus,
        existingHours,
        newHours,
        newWeightedHours,
        poRemainingAfter,
        lineCount: nonZeroLines.length,
        reasons,
        warnings,
        canOverwriteDraft: color === "ORANGE"
      });
    }
    return out;
  }

  async bulkUploadTimesheets(cmd: BulkTimesheetUploadCommand): Promise<BulkTimesheetUploadResult> {
    if (!Array.isArray(cmd.items) || cmd.items.length === 0) {
      throw new Error("No timesheet items provided for bulk upload.");
    }

    const seenKeys = new Set<string>();
    for (const item of cmd.items) {
      if (!Array.isArray(item.lines)) {
        throw new Error(`Invalid lines array for user "${item.userId}" (${item.periodYm}).`);
      }
      const dupKey = `${item.userId}|${item.periodYm}`;
      if (seenKeys.has(dupKey)) {
        throw new Error(`Duplicate bulk upload item for user "${item.userId}" in period ${item.periodYm}.`);
      }
      seenKeys.add(dupKey);
    }

    return this.runInTx(() => {
      const users = new Map(this.getUsers(cmd.tenantId).map((u) => [u.id, u]));
      const costObjects = this.getCostObjects(cmd.tenantId);
      const serviceCodes = this.getServiceCodes(cmd.tenantId);
      const params = this.getSystemParamsSync(cmd.tenantId);
      const country = this.getTenant(cmd.tenantId).holidayCountry;
      const effectiveRole: Role = cmd.actorRole ?? "ADMIN";

      if (effectiveRole === "APPROVER" && !params.allowApproverBulkUpload) {
        throw new Error("Bulk upload for Team Leads is currently disabled by admin.");
      }
      if (cmd.targetAction === "SAVE_RELEASE_APPROVE" && effectiveRole === "CONSULTANT") {
        throw new Error("Only Approvers or Administrators can bulk upload with immediate approval.");
      }

      const overwriteSet = cmd.overwriteUserPeriods ? new Set(cmd.overwriteUserPeriods) : null;
      const runId = `BLK-${new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      const results: BulkTimesheetUploadItemResult[] = [];
      const runItems: BulkUploadRunItemSnapshot[] = [];
      let importedCount = 0;
      let skippedCount = 0;

      for (const item of cmd.items) {
        const user = users.get(item.userId);
        if (!user) {
          throw new Error(`Unknown user ID "${item.userId}" in bulk upload.`);
        }
        if (!user.active) {
          throw new Error(`User ${user.fullName} (${user.externalEmpId}) is inactive and cannot receive bulk timesheet uploads.`);
        }

        const rawHdr = this.db
          .prepare("SELECT * FROM timesheet_headers WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
          .get(cmd.tenantId, item.userId, item.periodYm) as Record<string, unknown> | undefined;
        const existing = rawHdr ? this.mapHeader(rawHdr) : null;

        if (
          existing &&
          (existing.status === "APPROVED" ||
            existing.status === "RELEASED" ||
            existing.status === "CORRECTION_REQ")
        ) {
          if (cmd.skipLockedMonths) {
            skippedCount++;
            const msg = `Skipped locked timesheet (${existing.status}).`;
            results.push({
              userId: user.id,
              externalEmpId: user.externalEmpId,
              employeeName: user.fullName,
              periodYm: item.periodYm,
              status: "SKIPPED_LOCKED",
              resultingStatus: existing.status,
              lineCount: item.lines.filter((l) => round3(l.hours) !== 0).length,
              baseHours: calcBaseHours(item.lines),
              weightedHours: calcWeightedHours(item.lines, serviceCodes),
              message: msg
            });
            runItems.push({
              userId: user.id,
              externalEmpId: user.externalEmpId,
              employeeName: user.fullName,
              periodYm: item.periodYm,
              result: "SKIPPED_LOCKED",
              hadHeaderBefore: true,
              previousStatus: existing.status,
              previousDraftLines: [],
              previousVersion: existing.version,
              newHours: 0,
              message: msg
            });
            continue;
          }
          throw new Error(
            `Timesheet for ${user.fullName} (${item.periodYm}) is locked (${existing.status}). Enable Skip Locked Months or unlock it first.`
          );
        }

        if (overwriteSet && existing && (existing.status === "DRAFT" || existing.status === "REOPENED")) {
          const existingDraftHrs = calcBaseHours(this.getLayerLinesSync(existing.id, "DRAFT"));
          if (existingDraftHrs > 0 && !overwriteSet.has(`${item.userId}|${item.periodYm}`)) {
            skippedCount++;
            const msg = "Skipped existing draft (overwrite not selected).";
            results.push({
              userId: user.id,
              externalEmpId: user.externalEmpId,
              employeeName: user.fullName,
              periodYm: item.periodYm,
              status: "SKIPPED_LOCKED",
              resultingStatus: existing.status,
              lineCount: item.lines.filter((l) => round3(l.hours) !== 0).length,
              baseHours: calcBaseHours(item.lines),
              weightedHours: calcWeightedHours(item.lines, serviceCodes),
              message: msg
            });
            runItems.push({
              userId: user.id,
              externalEmpId: user.externalEmpId,
              employeeName: user.fullName,
              periodYm: item.periodYm,
              result: "SKIPPED_LOCKED",
              hadHeaderBefore: true,
              previousStatus: existing.status,
              previousDraftLines: [],
              previousVersion: existing.version,
              newHours: 0,
              message: msg
            });
            continue;
          }
        }

        const previousDraftLines: TimesheetLineInput[] = existing
          ? this.getLayerLinesSync(existing.id, "DRAFT").map((l) => ({
              workDate: l.workDate,
              costObjectId: l.costObjectId,
              serviceCode: l.serviceCode,
              hours: l.hours,
              note: l.note,
              correctionPeriod: l.correctionPeriod ?? null
            }))
          : [];
        const hadHeaderBefore = Boolean(existing);
        const previousStatus = existing?.status ?? null;
        const previousVersion = existing?.version ?? null;

        const header = this.findOrCreateHeaderSync(cmd.tenantId, item.userId, item.periodYm);
        const detail = this.buildDetailSync(header);
        const validationAction =
          cmd.targetAction === "SAVE_RELEASE_APPROVE"
            ? "APPROVE"
            : cmd.targetAction === "SAVE_AND_RELEASE"
              ? "RELEASE"
              : "SAVE_DRAFT";
        const issues = validateTimesheet({
          periodYm: item.periodYm,
          todayIso: todayIso(),
          role: effectiveRole,
          action: validationAction,
          lines: item.lines,
          costObjects,
          serviceCodes,
          periodCutoff: detail.periodCutoff,
          poBudget: detail.poBudget,
          params,
          country
        });
        if (hasBlockingErrors(issues)) {
          throw new ValidationFailedError(
            issues.map((i) => ({
              ...i,
              message: `[${user.externalEmpId} / ${item.periodYm}] ${i.message}`
            }))
          );
        }

        const nonZeroLines = item.lines.filter((l) => round3(l.hours) !== 0);
        const baseHours = calcBaseHours(nonZeroLines);
        const weightedHours = calcWeightedHours(nonZeroLines, serviceCodes);

        if (previousDraftLines.length > 0) {
          this.recordVersionSync({
            header,
            action: "PRE_BULK_BACKUP",
            source: "SAVE_DRAFT",
            actorId: user.id,
            actorRole: "CONSULTANT",
            lines: previousDraftLines,
            hasLines: true,
            note: `Saved automatically before bulk upload ${runId}`
          });
        }

        const nextStatus: TimesheetHeader["status"] =
          cmd.targetAction === "SAVE_RELEASE_APPROVE"
            ? "APPROVED"
            : cmd.targetAction === "SAVE_AND_RELEASE"
              ? "RELEASED"
              : "DRAFT";
        const tsNow = nowIso();
        const updated = this.updateHeaderOptimistic(header, header.version, {
          status: nextStatus,
          submittedAt: cmd.targetAction !== "SAVE_DRAFT" ? tsNow : header.submittedAt,
          approvedAt: cmd.targetAction === "SAVE_RELEASE_APPROVE" ? tsNow : header.approvedAt,
          approvedBy: cmd.targetAction === "SAVE_RELEASE_APPROVE" ? cmd.actorId : header.approvedBy,
          editedByApprover: cmd.targetAction !== "SAVE_DRAFT" ? false : header.editedByApprover
        });

        this.replaceLayerLinesSync(updated.id, "DRAFT", nonZeroLines);
        if (cmd.targetAction === "SAVE_AND_RELEASE" || cmd.targetAction === "SAVE_RELEASE_APPROVE") {
          this.replaceLayerLinesSync(updated.id, "SUBMITTED_SNAPSHOT", nonZeroLines);
          this.replaceLayerLinesSync(updated.id, "WORKING_APPROVED", nonZeroLines);
        }

        const actionLabel =
          cmd.targetAction === "SAVE_RELEASE_APPROVE"
            ? "BULK_UPLOAD_APPROVED"
            : cmd.targetAction === "SAVE_AND_RELEASE"
              ? "BULK_UPLOAD_RELEASED"
              : "BULK_UPLOAD_DRAFT";
        const resultMsg =
          cmd.targetAction === "SAVE_RELEASE_APPROVE"
            ? "Imported, Released & Approved"
            : cmd.targetAction === "SAVE_AND_RELEASE"
              ? "Imported & Released"
              : "Imported as Draft";

        this.recordVersionSync({
          header: updated,
          action: actionLabel,
          source: "BULK_UPLOAD",
          actorId: cmd.actorId,
          actorRole: effectiveRole,
          lines: nonZeroLines,
          hasLines: true,
          note: `${resultMsg} from ${cmd.fileName || "Bulk Upload"}`,
          runId
        });

        this.recordAudit(
          cmd.tenantId,
          "TIMESHEET",
          updated.id,
          actionLabel,
          cmd.actorId,
          `Bulk CSV/Excel upload ${runId} (${nonZeroLines.length} lines, ${baseHours.toFixed(2)} h)`,
          { runId, periodYm: item.periodYm, lineCount: nonZeroLines.length, baseHours, weightedHours }
        );

        importedCount++;
        results.push({
          userId: user.id,
          externalEmpId: user.externalEmpId,
          employeeName: user.fullName,
          periodYm: item.periodYm,
          status: "IMPORTED",
          resultingStatus: updated.status,
          lineCount: nonZeroLines.length,
          baseHours,
          weightedHours,
          message: resultMsg
        });
        runItems.push({
          userId: user.id,
          externalEmpId: user.externalEmpId,
          employeeName: user.fullName,
          periodYm: item.periodYm,
          result: "IMPORTED",
          hadHeaderBefore,
          previousStatus,
          previousDraftLines,
          previousVersion,
          newHours: baseHours,
          message: resultMsg
        });
      }

      const runStatus = skippedCount > 0 && importedCount > 0 ? "PARTIAL" : "COMPLETED";
      this.db
        .prepare(
          `INSERT INTO bulk_upload_runs (
            id, tenant_id, file_name, actor_id, actor_name, actor_role, target_action, status,
            imported_count, skipped_count, failed_count, created_at, undone_at, undone_by, items_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, NULL, ?)`
        )
        .run(
          runId,
          cmd.tenantId,
          cmd.fileName || "CLIPBOARD_PASTE",
          cmd.actorId,
          this.getActorName(cmd.actorId),
          effectiveRole,
          cmd.targetAction,
          runStatus,
          importedCount,
          skippedCount,
          nowIso(),
          JSON.stringify(runItems)
        );

      return { runId, importedCount, skippedCount, failedCount: 0, results };
    });
  }

  private mapBulkRunRow(r: Record<string, unknown>): BulkUploadRun {
    const items = JSON.parse(String(r.items_json)) as BulkUploadRunItemSnapshot[];
    const tenantId = String(r.tenant_id);
    const status = String(r.status) as BulkUploadRun["status"];
    const targetAction = String(r.target_action) as BulkTimesheetTargetAction;
    const undoneAt = r.undone_at ? String(r.undone_at) : null;
    const undoneBy = r.undone_by ? String(r.undone_by) : null;

    let canUndo = false;
    let noUndoReason: string | null = null;
    if (status === "UNDONE") {
      noUndoReason = `Undone by ${undoneBy ?? "user"} on ${undoneAt?.slice(0, 16).replace("T", " ") ?? ""}`;
    } else if (targetAction !== "SAVE_DRAFT") {
      noUndoReason = "Only Draft runs support 1-click Undo. Unlock or send back first and restore from Version History.";
    } else {
      const imported = items.filter((i) => i.result === "IMPORTED");
      if (imported.length === 0) {
        noUndoReason = "No imported months to undo.";
      } else {
        let lockedLabel: string | null = null;
        for (const it of imported) {
          const hdr = this.db
            .prepare("SELECT status FROM timesheet_headers WHERE tenant_id = ? AND user_id = ? AND period_ym = ?")
            .get(tenantId, it.userId, it.periodYm) as { status: string } | undefined;
          if (hdr && hdr.status !== "DRAFT" && hdr.status !== "REOPENED") {
            lockedLabel = `${it.employeeName} (${it.periodYm}) is no longer in Draft.`;
            break;
          }
        }
        if (lockedLabel) {
          noUndoReason = lockedLabel;
        } else {
          canUndo = true;
        }
      }
    }

    return {
      id: String(r.id),
      tenantId,
      fileName: String(r.file_name),
      actorId: String(r.actor_id),
      actorName: String(r.actor_name),
      actorRole: String(r.actor_role) as Role,
      targetAction,
      status,
      importedCount: Number(r.imported_count),
      skippedCount: Number(r.skipped_count),
      failedCount: Number(r.failed_count),
      createdAt: String(r.created_at),
      undoneAt,
      undoneBy,
      canUndo,
      noUndoReason,
      items
    };
  }

  async listBulkUploadRuns(tenantId: string, limit = 50): Promise<BulkUploadRun[]> {
    const rows = this.db
      .prepare("SELECT * FROM bulk_upload_runs WHERE tenant_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all(tenantId, limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapBulkRunRow(r));
  }

  async undoBulkUploadRun(tenantId: string, runId: string, actorId: string, actorRole: Role): Promise<BulkUploadRun> {
    return this.runInTx(() => {
      const params = this.getSystemParamsSync(tenantId);
      if (actorRole === "APPROVER" && !params.allowApproverBulkUpload) {
        throw new Error("Bulk upload actions for Team Leads are disabled by admin.");
      }
      const row = this.db
        .prepare("SELECT * FROM bulk_upload_runs WHERE tenant_id = ? AND id = ?")
        .get(tenantId, runId) as Record<string, unknown> | undefined;
      if (!row) throw new Error(`Bulk upload run "${runId}" not found.`);
      const run = this.mapBulkRunRow(row);
      if (!run.canUndo) {
        throw new Error(run.noUndoReason || "This bulk upload run cannot be undone.");
      }

      for (const item of run.items) {
        if (item.result !== "IMPORTED") continue;
        const header = this.findOrCreateHeaderSync(tenantId, item.userId, item.periodYm);
        const updated = this.updateHeaderOptimistic(header, header.version, {
          status: item.previousStatus === "REOPENED" ? "REOPENED" : "DRAFT"
        });
        this.replaceLayerLinesSync(updated.id, "DRAFT", item.previousDraftLines);
        this.recordVersionSync({
          header: updated,
          action: "BULK_UNDO",
          source: "BULK_UNDO",
          actorId,
          actorRole,
          lines: item.previousDraftLines,
          hasLines: true,
          note: `Undid bulk upload run ${run.id}`,
          runId: run.id
        });
      }

      const undoneAt = nowIso();
      const undoneBy = this.getActorName(actorId);
      this.db
        .prepare("UPDATE bulk_upload_runs SET status = 'UNDONE', undone_at = ?, undone_by = ? WHERE id = ?")
        .run(undoneAt, undoneBy, run.id);
      this.recordAudit(tenantId, "TIMESHEET", run.id, "BULK_UPLOAD_UNDONE", actorId, `Undid bulk upload run ${run.id} (${run.importedCount} month(s))`, {
        runId: run.id,
        importedCount: run.importedCount
      });

      const refreshed = this.db.prepare("SELECT * FROM bulk_upload_runs WHERE id = ?").get(run.id) as Record<string, unknown>;
      return this.mapBulkRunRow(refreshed);
    });
  }

  private listExportBatchesSync(tenantId: string, periodYm?: string): ExportBatch[] {
    const rows = periodYm
      ? (this.db.prepare("SELECT * FROM export_batches WHERE tenant_id = ? AND period_ym = ? ORDER BY exported_at DESC, rowid DESC").all(tenantId, periodYm) as Record<string, unknown>[])
      : (this.db.prepare("SELECT * FROM export_batches WHERE tenant_id = ? ORDER BY exported_at DESC, rowid DESC").all(tenantId) as Record<string, unknown>[]);
    return rows.map((r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      periodYm: String(r.period_ym),
      exportedAt: String(r.exported_at),
      exportedBy: String(r.exported_by),
      lineCount: Number(r.line_count),
      totalHoursDelta: Number(r.total_hours_delta),
      totalWeightedDelta: Number(r.total_weighted_delta),
      lines: JSON.parse(String(r.lines_json))
    }));
  }

  private previewAccountingExportSync(tenantId: string, periodYm: string): ExportBatchLine[] {
    const rawHeaders = this.db
      .prepare("SELECT * FROM timesheet_headers WHERE tenant_id = ? AND period_ym = ? AND status = 'APPROVED'")
      .all(tenantId, periodYm) as Record<string, unknown>[];
    const approvedDetails = rawHeaders.map((r) => this.buildDetailSync(this.mapHeader(r)));
    const prevBatches = this.listExportBatchesSync(tenantId, periodYm);
    return computeAccountingNetDelta(periodYm, approvedDetails, prevBatches, this.getUsers(tenantId), this.getCostObjects(tenantId), this.getServiceCodes(tenantId));
  }

  async previewAccountingExport(tenantId: string, periodYm: string): Promise<ExportBatchLine[]> {
    return this.previewAccountingExportSync(tenantId, periodYm);
  }

  async executeAccountingExport(tenantId: string, periodYm: string, actorId: string): Promise<ExportBatch> {
    return this.runInTx(() => {
      const lines = this.previewAccountingExportSync(tenantId, periodYm);
      const existing = this.listExportBatchesSync(tenantId, periodYm);
      const batch: ExportBatch = {
        id: `EXP-${periodYm}-${String(existing.length + 1).padStart(3, "0")}`,
        tenantId,
        periodYm,
        exportedAt: nowIso(),
        exportedBy: this.getActorName(actorId),
        lineCount: lines.length,
        totalHoursDelta: round3(lines.reduce((s, l) => s + l.hours, 0)),
        totalWeightedDelta: round3(lines.reduce((s, l) => s + l.weightedHours, 0)),
        lines
      };
      this.db
        .prepare("INSERT INTO export_batches (id, tenant_id, period_ym, exported_at, exported_by, line_count, total_hours_delta, total_weighted_delta, lines_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(batch.id, batch.tenantId, batch.periodYm, batch.exportedAt, batch.exportedBy, batch.lineCount, batch.totalHoursDelta, batch.totalWeightedDelta, JSON.stringify(batch.lines));
      this.recordAudit(tenantId, "EXPORT_BATCH", batch.id, "ACCOUNTING_EXPORT_COMMITTED", actorId, `Exported ${batch.lineCount} net-delta lines.`, { batchId: batch.id });
      return batch;
    });
  }

  async listExportBatches(tenantId: string, periodYm?: string): Promise<ExportBatch[]> {
    return this.listExportBatchesSync(tenantId, periodYm);
  }

  async getSystemParameters(tenantId: string): Promise<SystemParameters> {
    return this.getSystemParamsSync(tenantId);
  }

  async saveSystemParameters(tenantId: string, params: SystemParameters, actorId: string): Promise<SystemParameters> {
    const next: SystemParameters = { ...params, updatedBy: actorId, updatedAt: nowIso() };
    this.runInTx(() => {
      this.db
        .prepare("INSERT INTO system_parameters (tenant_id, payload_json) VALUES (?, ?) ON CONFLICT(tenant_id) DO UPDATE SET payload_json = excluded.payload_json")
        .run(tenantId, JSON.stringify(next));
      this.recordAudit(tenantId, "SYSTEM_PARAM", "TENANT_PARAMS", "PARAMETERS_UPDATED", actorId, null, next);
    });
    return next;
  }

  async listAuditEvents(tenantId: string, limit = 100): Promise<AuditEvent[]> {
    const rows = this.db.prepare("SELECT * FROM audit_events WHERE tenant_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?").all(tenantId, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      entityType: String(r.entity_type) as AuditEvent["entityType"],
      entityId: String(r.entity_id),
      action: String(r.action),
      actorId: String(r.actor_id),
      actorName: String(r.actor_name),
      reason: r.reason ? String(r.reason) : null,
      payloadJson: String(r.payload_json),
      createdAt: String(r.created_at)
    }));
  }

  // --- v0.2.0 Master Data, Branding & Licensing ---

  async updateTenant(tenantId: string, update: TenantUpdateCommand, actorId: string): Promise<Tenant> {
    this.validateBranding(update.branding);
    this.runInTx(() => {
      const existing = this.getTenant(tenantId);
      const nextName = update.name.trim() || existing.name;
      this.db
        .prepare("UPDATE tenants SET name = ?, default_locale = ?, holiday_country = ?, branding_json = ? WHERE id = ?")
        .run(nextName, update.defaultLocale, update.holidayCountry, JSON.stringify(update.branding), tenantId);
      this.recordAudit(tenantId, "BRANDING", tenantId, "TENANT_BRANDING_UPDATED", actorId, `Updated branding (${update.branding.primaryColor})`, {
        name: nextName,
        primaryColor: update.branding.primaryColor
      });
    });
    return this.getTenant(tenantId);
  }

  async upsertOrgUnit(orgUnit: OrgUnit, actorId: string): Promise<OrgUnit> {
    const id = orgUnit.id || `org-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record: OrgUnit = { ...orgUnit, id };
    this.runInTx(() => {
      this.db
        .prepare(
          `INSERT INTO org_units (id, tenant_id, code, name, manager_user_id) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET code = excluded.code, name = excluded.name, manager_user_id = excluded.manager_user_id`
        )
        .run(record.id, record.tenantId, record.code.trim(), record.name.trim(), record.managerUserId);
      this.recordAudit(record.tenantId, "MASTER_DATA", record.id, "ORG_UNIT_SAVED", actorId, record.name, record);
    });
    return record;
  }

  async deleteOrgUnit(tenantId: string, orgUnitId: string, actorId: string): Promise<void> {
    this.runInTx(() => {
      this.db.prepare("DELETE FROM org_units WHERE tenant_id = ? AND id = ?").run(tenantId, orgUnitId);
      this.recordAudit(tenantId, "MASTER_DATA", orgUnitId, "ORG_UNIT_DELETED", actorId, null, { orgUnitId });
    });
  }

  async upsertUser(user: User, actorId: string, password?: string): Promise<User> {
    const id = user.id || `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record: User = { ...user, id, email: user.email.trim().toLowerCase(), externalEmpId: user.externalEmpId.trim() };
    this.runInTx(() => {
      const dupEmail = this.db
        .prepare("SELECT id FROM users WHERE tenant_id = ? AND LOWER(email) = ? AND id != ?")
        .get(record.tenantId, record.email, record.id) as { id: string } | undefined;
      if (dupEmail) throw new Error(`Another user already uses email "${record.email}".`);

      const dupEmp = this.db
        .prepare("SELECT id FROM users WHERE tenant_id = ? AND UPPER(external_emp_id) = ? AND id != ?")
        .get(record.tenantId, record.externalEmpId.toUpperCase(), record.id) as { id: string } | undefined;
      if (dupEmp) throw new Error(`Another user already uses Employee ID "${record.externalEmpId}".`);

      const existing = this.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(id) as { password_hash: string | null } | undefined;
      const trimmedPw = password?.trim() ?? "";
      if (trimmedPw.length > 0 && trimmedPw.length < 8 && this.mode === "production") {
        throw new Error("Password must be at least 8 characters in production mode.");
      }
      const pwHash =
        trimmedPw.length > 0
          ? hashPassword(trimmedPw)
          : existing?.password_hash ?? (this.mode === "production" ? null : hashPassword("demo-user"));
      this.db
        .prepare(
          `INSERT INTO users (id, tenant_id, external_emp_id, email, full_name, roles_json, org_unit_id, active, password_hash)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             external_emp_id = excluded.external_emp_id,
             email = excluded.email,
             full_name = excluded.full_name,
             roles_json = excluded.roles_json,
             org_unit_id = excluded.org_unit_id,
             active = excluded.active,
             password_hash = excluded.password_hash`
        )
        .run(record.id, record.tenantId, record.externalEmpId, record.email, record.fullName.trim(), JSON.stringify(record.roles), record.orgUnitId, record.active ? 1 : 0, pwHash);
      this.recordAudit(record.tenantId, "MASTER_DATA", record.id, existing ? "USER_UPDATED" : "USER_CREATED", actorId, record.fullName, {
        externalEmpId: record.externalEmpId,
        roles: record.roles
      });
    });
    return record;
  }

  async upsertCostObject(costObject: CostObject, actorId: string): Promise<CostObject> {
    const id = costObject.id || `co-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record: CostObject = { ...costObject, id };
    this.runInTx(() => {
      this.db
        .prepare(
          `INSERT INTO cost_objects (id, tenant_id, object_type, code, sub_code, label, org_unit_id, status, valid_from, valid_to)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             object_type = excluded.object_type,
             code = excluded.code,
             sub_code = excluded.sub_code,
             label = excluded.label,
             org_unit_id = excluded.org_unit_id,
             status = excluded.status,
             valid_from = excluded.valid_from,
             valid_to = excluded.valid_to`
        )
        .run(record.id, record.tenantId, record.objectType, record.code.trim(), record.subCode.trim(), record.label.trim(), record.orgUnitId, record.status, record.validFrom, record.validTo);
      this.recordAudit(record.tenantId, "MASTER_DATA", record.id, "COST_OBJECT_SAVED", actorId, `${record.code} ${record.label}`, record);
    });
    return record;
  }

  async upsertServiceCode(serviceCode: ServiceCode, actorId: string): Promise<ServiceCode> {
    const code = serviceCode.code.toUpperCase().trim();
    const existingByCode = this.db
      .prepare("SELECT id FROM service_codes WHERE tenant_id = ? AND UPPER(code) = ?")
      .get(serviceCode.tenantId, code) as { id: string } | undefined;
    const id = serviceCode.id || existingByCode?.id || `sc-${code.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record: ServiceCode = { ...serviceCode, id, code, poWeight: round2(serviceCode.poWeight) };
    this.runInTx(() => {
      this.db
        .prepare(
          `INSERT INTO service_codes (id, tenant_id, code, label, po_weight, sort_order, active)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             code = excluded.code,
             label = excluded.label,
             po_weight = excluded.po_weight,
             sort_order = excluded.sort_order,
             active = excluded.active`
        )
        .run(record.id, record.tenantId, record.code, record.label.trim(), record.poWeight, record.sortOrder, record.active ? 1 : 0);
      this.recordAudit(record.tenantId, "MASTER_DATA", record.code, "SERVICE_CODE_SAVED", actorId, `${record.code} (${record.poWeight}x)`, record);
    });
    return record;
  }

  async getLicenseStatus(tenantId: string): Promise<LicenseStatus> {
    const row = this.db.prepare("SELECT license_key FROM tenants WHERE id = ?").get(tenantId) as { license_key: string | null } | undefined;
    const rawKey = (row?.license_key || this.envLicenseKey || "").trim() || null;
    const activeRow = this.db.prepare("SELECT COUNT(*) as cnt FROM users WHERE tenant_id = ? AND active = 1").get(tenantId) as { cnt: number };
    return verifyLicenseKey(rawKey, activeRow.cnt);
  }

  async activateLicenseKey(tenantId: string, licenseKey: string, actorId: string): Promise<LicenseStatus> {
    const trimmed = licenseKey.trim();
    const activeRow = this.db.prepare("SELECT COUNT(*) as cnt FROM users WHERE tenant_id = ? AND active = 1").get(tenantId) as { cnt: number };
    if (!trimmed) {
      this.runInTx(() => {
        this.db.prepare("UPDATE tenants SET license_key = NULL WHERE id = ?").run(tenantId);
        this.recordAudit(tenantId, "LICENSE", tenantId, "LICENSE_CLEARED", actorId, "Reverted to Community AGPLv3", {});
      });
      return verifyLicenseKey(this.envLicenseKey ?? null, activeRow.cnt);
    }

    const status = await verifyLicenseKey(trimmed, activeRow.cnt);
    if (status.state === "INVALID_SIGNATURE") {
      throw new Error(status.message);
    }

    this.runInTx(() => {
      this.db.prepare("UPDATE tenants SET license_key = ? WHERE id = ?").run(trimmed, tenantId);
      this.recordAudit(tenantId, "LICENSE", status.payload?.licenseId ?? tenantId, "LICENSE_ACTIVATED", actorId, status.message, {
        customer: status.payload?.customer,
        tier: status.payload?.tier,
        expiresAt: status.payload?.expiresAt
      });
    });
    return status;
  }
}
