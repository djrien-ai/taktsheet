import { getWorkingDaysInMonth, proposeWorkingDayCutoffs } from "./holidays.js";
import { calcBaseHours, calcWeightedHours, computeLinesFingerprint } from "./math.js";
import type {
  AuditEvent,
  BulkUploadRun,
  CostObject,
  ExportBatch,
  OrgUnit,
  PeriodCutoff,
  PoBudget,
  ServiceCode,
  SystemParameters,
  Tenant,
  TimesheetHeader,
  TimesheetLine,
  TimesheetVersion,
  User
} from "./types.js";

export const DEFAULT_TENANT_ID = "tenant-demo";

export interface SeedDataset {
  tenant: Tenant;
  orgUnits: OrgUnit[];
  users: User[];
  costObjects: CostObject[];
  serviceCodes: ServiceCode[];
  periodCutoffs: PeriodCutoff[];
  poBudgets: PoBudget[];
  headers: TimesheetHeader[];
  lines: TimesheetLine[];
  versions: TimesheetVersion[];
  bulkUploadRuns: BulkUploadRun[];
  systemParameters: SystemParameters;
  auditEvents: AuditEvent[];
  exportBatches: ExportBatch[];
  licenseKey: string | null;
}

export function createStarterServiceCodes(tenantId: string): ServiceCode[] {
  return [
    { id: "sc-std", tenantId, code: "STD", label: "Standard Weekday", poWeight: 1.0, sortOrder: 1, active: true },
    { id: "sc-sat", tenantId, code: "SAT", label: "Saturday Overtime", poWeight: 1.5, sortOrder: 2, active: true },
    { id: "sc-sun", tenantId, code: "SUN", label: "Sunday / Public Holiday", poWeight: 2.0, sortOrder: 3, active: true },
    { id: "sc-ngt", tenantId, code: "NGT", label: "Night Shift", poWeight: 1.5, sortOrder: 4, active: true },
    { id: "sc-onc", tenantId, code: "ONC", label: "On-Call Stand-by", poWeight: 0.0, sortOrder: 5, active: true }
  ];
}

export function createDefaultSystemParameters(actorId = "system"): SystemParameters {
  return {
    allowApproverUnapprove: true,
    allowApproverBulkUpload: true,
    allowAdminSuperApprove: false,
    lowPoWarnHours: 24,
    maxDailyHours: 12,
    noPoPolicy: "WARN_NO_PO",
    ruleModes: {
      R1: "ERROR",
      R2: "ERROR",
      R3: "ERROR",
      R4: "ERROR",
      R5: "WARNING",
      R6: "ERROR",
      R7: "ERROR",
      R8: "ERROR",
      R9: "ERROR"
    },
    updatedBy: actorId,
    updatedAt: new Date().toISOString()
  };
}

export function createSeedDataset(): SeedDataset {
  const nowIso = "2026-12-04T10:00:00.000Z";

  const tenant: Tenant = {
    id: DEFAULT_TENANT_ID,
    name: "Northstar Engineering Group",
    defaultLocale: "EN",
    holidayCountry: "BE",
    branding: {
      logoDataUrl: null,
      primaryColor: "#025DA4",
      sidebarStyle: "DARK",
      objectTerminology: "PROJECT_TASK"
    }
  };

  const orgUnits: OrgUnit[] = [
    { id: "org-plat", tenantId: DEFAULT_TENANT_ID, code: "PLAT", name: "Platform Engineering", managerUserId: "u-lead-1" },
    { id: "org-data", tenantId: DEFAULT_TENANT_ID, code: "DATA", name: "Data & FinOps", managerUserId: "u-lead-2" },
    { id: "org-cloud", tenantId: DEFAULT_TENANT_ID, code: "CLD", name: "Cloud Infrastructure", managerUserId: "u-lead-1" }
  ];

  const users: User[] = [
    {
      id: "u-cons-1",
      tenantId: DEFAULT_TENANT_ID,
      externalEmpId: "EXT-1001",
      email: "elena.vermeulen@northstar.example",
      fullName: "Elena Vermeulen",
      roles: ["CONSULTANT"],
      orgUnitId: "org-plat",
      active: true
    },
    {
      id: "u-cons-2",
      tenantId: DEFAULT_TENANT_ID,
      externalEmpId: "EXT-1002",
      email: "lucas.peeters@northstar.example",
      fullName: "Lucas Peeters",
      roles: ["CONSULTANT"],
      orgUnitId: "org-plat",
      active: true
    },
    {
      id: "u-cons-3",
      tenantId: DEFAULT_TENANT_ID,
      externalEmpId: "EXT-1003",
      email: "sophie.laurent@northstar.example",
      fullName: "Sophie Laurent",
      roles: ["CONSULTANT"],
      orgUnitId: "org-data",
      active: true
    },
    {
      id: "u-cons-4",
      tenantId: DEFAULT_TENANT_ID,
      externalEmpId: "EXT-1004",
      email: "thomas.de.vries@northstar.example",
      fullName: "Thomas De Vries",
      roles: ["CONSULTANT"],
      orgUnitId: "org-data",
      active: true
    },
    {
      id: "u-cons-5",
      tenantId: DEFAULT_TENANT_ID,
      externalEmpId: "EXT-1005",
      email: "amira.benali@northstar.example",
      fullName: "Amira Benali",
      roles: ["CONSULTANT"],
      orgUnitId: "org-cloud",
      active: true
    },
    {
      id: "u-cons-6",
      tenantId: DEFAULT_TENANT_ID,
      externalEmpId: "EXT-1006",
      email: "jonas.maes@northstar.example",
      fullName: "Jonas Maes",
      roles: ["CONSULTANT"],
      orgUnitId: "org-cloud",
      active: true
    },
    {
      id: "u-lead-1",
      tenantId: DEFAULT_TENANT_ID,
      externalEmpId: "MGR-2001",
      email: "marc.willems@northstar.example",
      fullName: "Marc Willems",
      roles: ["CONSULTANT", "APPROVER"],
      orgUnitId: "org-plat",
      active: true
    },
    {
      id: "u-lead-2",
      tenantId: DEFAULT_TENANT_ID,
      externalEmpId: "MGR-2002",
      email: "claire.dubois@northstar.example",
      fullName: "Claire Dubois",
      roles: ["CONSULTANT", "APPROVER"],
      orgUnitId: "org-data",
      active: true
    },
    {
      id: "u-admin-1",
      tenantId: DEFAULT_TENANT_ID,
      externalEmpId: "FIN-9001",
      email: "nadia.vandamme@northstar.example",
      fullName: "Nadia Van Damme",
      roles: ["CONSULTANT", "APPROVER", "ADMIN"],
      orgUnitId: "org-data",
      active: true
    }
  ];

  const costObjects: CostObject[] = [
    {
      id: "co-1",
      tenantId: DEFAULT_TENANT_ID,
      objectType: "PROJECT_TASK",
      code: "PRJ-4200",
      subCode: "ARCH",
      label: "Core Platform Modernization - Architecture",
      orgUnitId: "org-plat",
      status: "ACTIVE",
      validFrom: "2026-01-01",
      validTo: "2027-12-31"
    },
    {
      id: "co-2",
      tenantId: DEFAULT_TENANT_ID,
      objectType: "PROJECT_TASK",
      code: "PRJ-4200",
      subCode: "API",
      label: "Core Platform Modernization - API Migration",
      orgUnitId: "org-plat",
      status: "ACTIVE",
      validFrom: "2026-01-01",
      validTo: "2027-12-31"
    },
    {
      id: "co-3",
      tenantId: DEFAULT_TENANT_ID,
      objectType: "CLIENT_ENGAGEMENT",
      code: "CLI-5100",
      subCode: "FINOPS",
      label: "Cloud FinOps Lakehouse Rollout",
      orgUnitId: "org-data",
      status: "ACTIVE",
      validFrom: "2026-01-01",
      validTo: "2027-12-31"
    },
    {
      id: "co-4",
      tenantId: DEFAULT_TENANT_ID,
      objectType: "COST_CENTRE_ORDER",
      code: "CC-7010",
      subCode: "SRE-01",
      label: "24/7 Production SRE Operations",
      orgUnitId: "org-cloud",
      status: "ACTIVE",
      validFrom: "2026-01-01",
      validTo: "2027-12-31"
    },
    {
      id: "co-5",
      tenantId: DEFAULT_TENANT_ID,
      objectType: "INTERNAL_ORDER",
      code: "IO-9901",
      subCode: "",
      label: "Security & ISO-27001 Compliance Audit",
      orgUnitId: "org-plat",
      status: "ACTIVE",
      validFrom: "2026-01-01",
      validTo: "2027-12-31"
    },
    {
      id: "co-6",
      tenantId: DEFAULT_TENANT_ID,
      objectType: "PROJECT_TASK",
      code: "PRJ-1999",
      subCode: "LEG",
      label: "Decommissioned Legacy Portal (Closed)",
      orgUnitId: "org-plat",
      status: "CLOSED",
      validFrom: "2025-01-01",
      validTo: "2025-12-31"
    }
  ];

  const serviceCodes = createStarterServiceCodes(DEFAULT_TENANT_ID);

  const periodCutoffs: PeriodCutoff[] = [];
  for (let m = 1; m <= 12; m++) {
    const ym = `2026${String(m).padStart(2, "0")}`;
    const proposed = proposeWorkingDayCutoffs(ym, "BE");
    periodCutoffs.push({
      id: `cut-${ym}`,
      tenantId: DEFAULT_TENANT_ID,
      periodYm: ym,
      consultantCutoff: m >= 11 ? "2027-01-15" : proposed.consultantCutoff,
      approverCutoff: m >= 11 ? "2027-01-20" : proposed.approverCutoff,
      isOpen: m >= 10
    });
  }

  // Vendor-neutral PO numbers + realistic healthy/warning balance across November & December
  const poBudgets: PoBudget[] = [
    // December 2026
    { id: "po-1-dec", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-1", periodYm: "202612", poNumber: "PO-2026-101", poItem: "L1", allocatedHours: 176, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-2-dec", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-2", periodYm: "202612", poNumber: "PO-2026-102", poItem: "L1", allocatedHours: 184, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-3-dec", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-3", periodYm: "202612", poNumber: "PO-2026-103", poItem: "L2", allocatedHours: 168, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-4-dec", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-4", periodYm: "202612", poNumber: "PO-2026-104", poItem: "L1", allocatedHours: 160, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-5-dec", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-5", periodYm: "202612", poNumber: "PO-2026-105", poItem: "L1", allocatedHours: 192, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-6-dec", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-6", periodYm: "202612", poNumber: "PO-2026-106", poItem: "L1", allocatedHours: 144, updatedBy: "u-admin-1", updatedAt: nowIso },
    // November 2026 (2 low PO alerts: Lucas 4h left, Sophie 0h left; 4 healthy green!)
    { id: "po-1-nov", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-1", periodYm: "202611", poNumber: "PO-2026-101", poItem: "L1", allocatedHours: 200, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-2-nov", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-2", periodYm: "202611", poNumber: "PO-2026-102", poItem: "L1", allocatedHours: 170, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-3-nov", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-3", periodYm: "202611", poNumber: "PO-2026-103", poItem: "L2", allocatedHours: 160, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-4-nov", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-4", periodYm: "202611", poNumber: "PO-2026-104", poItem: "L1", allocatedHours: 192, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-5-nov", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-5", periodYm: "202611", poNumber: "PO-2026-105", poItem: "L1", allocatedHours: 210, updatedBy: "u-admin-1", updatedAt: nowIso },
    { id: "po-6-nov", tenantId: DEFAULT_TENANT_ID, userId: "u-cons-6", periodYm: "202611", poNumber: "PO-2026-106", poItem: "L1", allocatedHours: 176, updatedBy: "u-admin-1", updatedAt: nowIso }
  ];

  const headers: TimesheetHeader[] = [];
  const lines: TimesheetLine[] = [];

  const novWorkingDays = getWorkingDaysInMonth("202611", "BE");
  const decWorkingDays = getWorkingDaysInMonth("202612", "BE");

  let lineSeq = 1;
  const pushLine = (
    headerId: string,
    layer: TimesheetLine["layer"],
    workDate: string,
    costObjectId: string,
    serviceCode: string,
    hours: number,
    correctionPeriod?: string | null
  ) => {
    lines.push({
      id: `ln-${lineSeq++}`,
      headerId,
      layer,
      workDate,
      costObjectId,
      serviceCode,
      hours,
      correctionPeriod: correctionPeriod ?? null
    });
  };

  // 1. Elena - Dec 2026 (DRAFT)
  const hElenaDec = "ts-u-cons-1-202612";
  headers.push({
    id: hElenaDec,
    tenantId: DEFAULT_TENANT_ID,
    userId: "u-cons-1",
    periodYm: "202612",
    status: "DRAFT",
    version: 2,
    submittedAt: null,
    approvedAt: null,
    approvedBy: null,
    lastComment: null,
    editedByApprover: false,
    updatedAt: nowIso
  });
  for (const d of decWorkingDays.slice(0, 12)) {
    pushLine(hElenaDec, "DRAFT", d, "co-1", "STD", 6);
    pushLine(hElenaDec, "DRAFT", d, "co-2", "STD", 2);
  }
  pushLine(hElenaDec, "DRAFT", "2026-12-05", "co-2", "SAT", 4);
  // Seed 1 realistic prior-month correction line so first-time demo visitors see Corr. Nov 2026 out of the box
  pushLine(hElenaDec, "DRAFT", "2026-12-03", "co-2", "STD", 4, "202611");

  // 2. Elena - Nov 2026 (APPROVED, exported in Batch 1)
  const hElenaNov = "ts-u-cons-1-202611";
  headers.push({
    id: hElenaNov,
    tenantId: DEFAULT_TENANT_ID,
    userId: "u-cons-1",
    periodYm: "202611",
    status: "APPROVED",
    version: 3,
    submittedAt: "2026-12-01T16:40:00.000Z",
    approvedAt: "2026-12-02T09:15:00.000Z",
    approvedBy: "u-lead-1",
    lastComment: null,
    editedByApprover: false,
    updatedAt: "2026-12-02T09:15:00.000Z"
  });
  for (const d of novWorkingDays) {
    pushLine(hElenaNov, "DRAFT", d, "co-1", "STD", 6);
    pushLine(hElenaNov, "DRAFT", d, "co-2", "STD", 2);
    pushLine(hElenaNov, "SUBMITTED_SNAPSHOT", d, "co-1", "STD", 6);
    pushLine(hElenaNov, "SUBMITTED_SNAPSHOT", d, "co-2", "STD", 2);
    pushLine(hElenaNov, "WORKING_APPROVED", d, "co-1", "STD", 6);
    pushLine(hElenaNov, "WORKING_APPROVED", d, "co-2", "STD", 2);
  }

  // 3. Lucas - Nov 2026 (RELEASED + Dual-Snapshot Audit Diff showcase)
  const hLucasNov = "ts-u-cons-2-202611";
  headers.push({
    id: hLucasNov,
    tenantId: DEFAULT_TENANT_ID,
    userId: "u-cons-2",
    periodYm: "202611",
    status: "RELEASED",
    version: 4,
    submittedAt: "2026-12-01T17:10:00.000Z",
    approvedAt: null,
    approvedBy: null,
    lastComment: "Team Lead recoded 4h Saturday migration from STD to SAT (1.5x) while keeping original snapshot.",
    editedByApprover: true,
    updatedAt: "2026-12-02T11:30:00.000Z"
  });
  for (const d of novWorkingDays) {
    pushLine(hLucasNov, "DRAFT", d, "co-2", "STD", 8);
    pushLine(hLucasNov, "SUBMITTED_SNAPSHOT", d, "co-2", "STD", 8);
    pushLine(hLucasNov, "WORKING_APPROVED", d, "co-2", "STD", 8);
  }
  pushLine(hLucasNov, "SUBMITTED_SNAPSHOT", "2026-11-14", "co-2", "STD", 4);
  pushLine(hLucasNov, "WORKING_APPROVED", "2026-11-14", "co-2", "SAT", 4);

  // 4. Sophie - Nov 2026 (RELEASED - 0h PO left)
  const hSophieNov = "ts-u-cons-3-202611";
  headers.push({
    id: hSophieNov,
    tenantId: DEFAULT_TENANT_ID,
    userId: "u-cons-3",
    periodYm: "202611",
    status: "RELEASED",
    version: 2,
    submittedAt: "2026-12-01T14:05:00.000Z",
    approvedAt: null,
    approvedBy: null,
    lastComment: null,
    editedByApprover: false,
    updatedAt: "2026-12-01T14:05:00.000Z"
  });
  for (const d of novWorkingDays) {
    pushLine(hSophieNov, "DRAFT", d, "co-3", "STD", 8);
    pushLine(hSophieNov, "SUBMITTED_SNAPSHOT", d, "co-3", "STD", 8);
    pushLine(hSophieNov, "WORKING_APPROVED", d, "co-3", "STD", 8);
  }

  // 5. Thomas - Nov 2026 (CORRECTION_REQ)
  const hThomasNov = "ts-u-cons-4-202611";
  headers.push({
    id: hThomasNov,
    tenantId: DEFAULT_TENANT_ID,
    userId: "u-cons-4",
    periodYm: "202611",
    status: "CORRECTION_REQ",
    version: 3,
    submittedAt: "2026-12-01T15:20:00.000Z",
    approvedAt: null,
    approvedBy: null,
    lastComment: "Forgot to log 6h on-call stand-by (ONC 0.0x) on Nov 22. Please send back or add.",
    editedByApprover: false,
    updatedAt: "2026-12-02T08:45:00.000Z"
  });
  for (const d of novWorkingDays.slice(0, 18)) {
    pushLine(hThomasNov, "DRAFT", d, "co-3", "STD", 8);
    pushLine(hThomasNov, "SUBMITTED_SNAPSHOT", d, "co-3", "STD", 8);
    pushLine(hThomasNov, "WORKING_APPROVED", d, "co-3", "STD", 8);
  }

  // 6. Amira - Nov 2026 (RELEASED - NGT + ONC)
  const hAmiraNov = "ts-u-cons-5-202611";
  headers.push({
    id: hAmiraNov,
    tenantId: DEFAULT_TENANT_ID,
    userId: "u-cons-5",
    periodYm: "202611",
    status: "RELEASED",
    version: 2,
    submittedAt: "2026-12-01T18:00:00.000Z",
    approvedAt: null,
    approvedBy: null,
    lastComment: null,
    editedByApprover: false,
    updatedAt: "2026-12-01T18:00:00.000Z"
  });
  for (const d of novWorkingDays) {
    pushLine(hAmiraNov, "DRAFT", d, "co-4", "STD", 8);
    pushLine(hAmiraNov, "SUBMITTED_SNAPSHOT", d, "co-4", "STD", 8);
    pushLine(hAmiraNov, "WORKING_APPROVED", d, "co-4", "STD", 8);
  }
  // Seed 1 prior-month correction line in Approvals worklist (Oct 26 2026 = Monday)
  pushLine(hAmiraNov, "DRAFT", "2026-11-26", "co-4", "STD", 4, "202610");
  pushLine(hAmiraNov, "SUBMITTED_SNAPSHOT", "2026-11-26", "co-4", "STD", 4, "202610");
  pushLine(hAmiraNov, "WORKING_APPROVED", "2026-11-26", "co-4", "STD", 4, "202610");
  pushLine(hAmiraNov, "SUBMITTED_SNAPSHOT", "2026-11-19", "co-4", "NGT", 4);
  pushLine(hAmiraNov, "WORKING_APPROVED", "2026-11-19", "co-4", "NGT", 4);
  pushLine(hAmiraNov, "SUBMITTED_SNAPSHOT", "2026-11-21", "co-4", "ONC", 8);
  pushLine(hAmiraNov, "WORKING_APPROVED", "2026-11-21", "co-4", "ONC", 8);

  // 7. Jonas - Nov 2026 (APPROVED, awaiting Net-Delta Export)
  const hJonasNov = "ts-u-cons-6-202611";
  headers.push({
    id: hJonasNov,
    tenantId: DEFAULT_TENANT_ID,
    userId: "u-cons-6",
    periodYm: "202611",
    status: "APPROVED",
    version: 3,
    submittedAt: "2026-12-01T13:15:00.000Z",
    approvedAt: "2026-12-02T10:10:00.000Z",
    approvedBy: "u-lead-1",
    lastComment: null,
    editedByApprover: false,
    updatedAt: "2026-12-02T10:10:00.000Z"
  });
  for (const d of novWorkingDays.slice(0, 16)) {
    pushLine(hJonasNov, "DRAFT", d, "co-4", "STD", 8);
    pushLine(hJonasNov, "SUBMITTED_SNAPSHOT", d, "co-4", "STD", 8);
    pushLine(hJonasNov, "WORKING_APPROVED", d, "co-4", "STD", 8);
  }

  const exportBatches: ExportBatch[] = [
    {
      id: "EXP-202611-001",
      tenantId: DEFAULT_TENANT_ID,
      periodYm: "202611",
      exportedAt: "2026-12-02T14:00:00.000Z",
      exportedBy: "Nadia Van Damme",
      lineCount: 2,
      totalHoursDelta: 160,
      totalWeightedDelta: 160,
      lines: [
        {
          userId: "u-cons-1",
          externalEmpId: "EXT-1001",
          employeeName: "Elena Vermeulen",
          periodYm: "202611",
          costObjectId: "co-1",
          costObjectCode: "PRJ-4200/ARCH",
          serviceCode: "STD",
          hours: 120,
          weightedHours: 120,
          lineType: "REGULAR"
        },
        {
          userId: "u-cons-1",
          externalEmpId: "EXT-1001",
          employeeName: "Elena Vermeulen",
          periodYm: "202611",
          costObjectId: "co-2",
          costObjectCode: "PRJ-4200/API",
          serviceCode: "STD",
          hours: 40,
          weightedHours: 40,
          lineType: "REGULAR"
        }
      ]
    }
  ];

  const systemParameters = createDefaultSystemParameters("u-admin-1");
  systemParameters.updatedAt = nowIso;

  const auditEvents: AuditEvent[] = [
    {
      id: "aud-1",
      tenantId: DEFAULT_TENANT_ID,
      entityType: "TIMESHEET",
      entityId: hElenaNov,
      action: "APPROVED",
      actorId: "u-lead-1",
      actorName: "Marc Willems",
      reason: "November hours verified against PO-2026-101.",
      payloadJson: JSON.stringify({ periodYm: "202611", weightedHours: 160 }),
      createdAt: "2026-12-02T09:15:00.000Z"
    },
    {
      id: "aud-2",
      tenantId: DEFAULT_TENANT_ID,
      entityType: "TIMESHEET",
      entityId: hLucasNov,
      action: "EDITED_BY_APPROVER",
      actorId: "u-lead-1",
      actorName: "Marc Willems",
      reason: "Recoded 4h Saturday Nov 14 from STD to SAT (1.5x); original submitted snapshot preserved.",
      payloadJson: JSON.stringify({ date: "2026-11-14", fromCode: "STD", toCode: "SAT", hours: 4 }),
      createdAt: "2026-12-02T11:30:00.000Z"
    },
    {
      id: "aud-3",
      tenantId: DEFAULT_TENANT_ID,
      entityType: "EXPORT_BATCH",
      entityId: "EXP-202611-001",
      action: "ACCOUNTING_EXPORT_COMMITTED",
      actorId: "u-admin-1",
      actorName: "Nadia Van Damme",
      reason: "Initial November accounting batch exported (2 lines, 160.00 h).",
      payloadJson: JSON.stringify({ batchId: "EXP-202611-001", totalHoursDelta: 160 }),
      createdAt: "2026-12-02T14:00:00.000Z"
    }
  ];

  // Seed realistic Version History snapshots so History, Compare, Restore & Consultant Update Banner work immediately
  const makeLineInputs = (headerId: string, layer: TimesheetLine["layer"]) =>
    lines
      .filter((l) => l.headerId === headerId && l.layer === layer)
      .map((l) => ({
        workDate: l.workDate,
        costObjectId: l.costObjectId,
        serviceCode: l.serviceCode,
        hours: l.hours,
        correctionPeriod: l.correctionPeriod ?? null
      }));

  const elenaDecDraft = makeLineInputs(hElenaDec, "DRAFT");
  const elenaNovSub = makeLineInputs(hElenaNov, "SUBMITTED_SNAPSHOT");
  const lucasNovSub = makeLineInputs(hLucasNov, "SUBMITTED_SNAPSHOT");
  const lucasNovWrk = makeLineInputs(hLucasNov, "WORKING_APPROVED");

  const versions: TimesheetVersion[] = [
    {
      id: "ver-elena-dec-1",
      headerId: hElenaDec,
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202612",
      versionNo: 1,
      action: "SAVE_DRAFT",
      source: "SAVE_DRAFT",
      statusAtTime: "DRAFT",
      actorId: "u-cons-1",
      actorName: "Elena Vermeulen",
      actorRole: "CONSULTANT",
      createdAt: "2026-12-04T09:45:00.000Z",
      totalHours: calcBaseHours(elenaDecDraft),
      weightedHours: calcWeightedHours(elenaDecDraft, serviceCodes),
      fingerprint: computeLinesFingerprint(elenaDecDraft),
      hasLines: true,
      lines: elenaDecDraft,
      note: "Saved draft hours including Nov 2026 correction line",
      runId: null,
      sourceVersionNo: null
    },
    {
      id: "ver-elena-nov-1",
      headerId: hElenaNov,
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202611",
      versionNo: 1,
      action: "RELEASE",
      source: "RELEASE",
      statusAtTime: "RELEASED",
      actorId: "u-cons-1",
      actorName: "Elena Vermeulen",
      actorRole: "CONSULTANT",
      createdAt: "2026-12-01T16:40:00.000Z",
      totalHours: calcBaseHours(elenaNovSub),
      weightedHours: calcWeightedHours(elenaNovSub, serviceCodes),
      fingerprint: computeLinesFingerprint(elenaNovSub),
      hasLines: true,
      lines: elenaNovSub,
      note: "Released by consultant for approval",
      runId: null,
      sourceVersionNo: null
    },
    {
      id: "ver-elena-nov-2",
      headerId: hElenaNov,
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202611",
      versionNo: 2,
      action: "APPROVE",
      source: "APPROVE",
      statusAtTime: "APPROVED",
      actorId: "u-lead-1",
      actorName: "Marc Willems",
      actorRole: "APPROVER",
      createdAt: "2026-12-02T09:15:00.000Z",
      totalHours: calcBaseHours(elenaNovSub),
      weightedHours: calcWeightedHours(elenaNovSub, serviceCodes),
      fingerprint: computeLinesFingerprint(elenaNovSub),
      hasLines: false,
      lines: [],
      note: "Approved against PO-2026-101",
      runId: null,
      sourceVersionNo: 1
    },
    {
      id: "ver-lucas-nov-1",
      headerId: hLucasNov,
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-2",
      periodYm: "202611",
      versionNo: 1,
      action: "RELEASE",
      source: "RELEASE",
      statusAtTime: "RELEASED",
      actorId: "u-cons-2",
      actorName: "Lucas Peeters",
      actorRole: "CONSULTANT",
      createdAt: "2026-12-01T17:10:00.000Z",
      totalHours: calcBaseHours(lucasNovSub),
      weightedHours: calcWeightedHours(lucasNovSub, serviceCodes),
      fingerprint: computeLinesFingerprint(lucasNovSub),
      hasLines: true,
      lines: lucasNovSub,
      note: "Original consultant submission",
      runId: null,
      sourceVersionNo: null
    },
    {
      id: "ver-lucas-nov-2",
      headerId: hLucasNov,
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-2",
      periodYm: "202611",
      versionNo: 2,
      action: "APPROVER_EDIT",
      source: "APPROVER_EDIT",
      statusAtTime: "RELEASED",
      actorId: "u-lead-1",
      actorName: "Marc Willems",
      actorRole: "APPROVER",
      createdAt: "2026-12-02T11:30:00.000Z",
      totalHours: calcBaseHours(lucasNovWrk),
      weightedHours: calcWeightedHours(lucasNovWrk, serviceCodes),
      fingerprint: computeLinesFingerprint(lucasNovWrk),
      hasLines: true,
      lines: lucasNovWrk,
      note: "Recoded 4h Saturday migration from STD to SAT (1.5x)",
      runId: null,
      sourceVersionNo: 1
    }
  ];

  return {
    tenant,
    orgUnits,
    users,
    costObjects,
    serviceCodes,
    periodCutoffs,
    poBudgets,
    headers,
    lines,
    versions,
    bulkUploadRuns: [],
    systemParameters,
    auditEvents,
    exportBatches,
    licenseKey: null
  };
}
