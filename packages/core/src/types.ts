export type Role = "CONSULTANT" | "APPROVER" | "ADMIN";

export type TimesheetStatus =
  | "DRAFT"
  | "RELEASED"
  | "APPROVED"
  | "REOPENED"
  | "CORRECTION_REQ";

export type TimesheetLayer = "DRAFT" | "SUBMITTED_SNAPSHOT" | "WORKING_APPROVED";

export type CostObjectType = "PROJECT_TASK" | "CLIENT_ENGAGEMENT" | "COST_CENTRE_ORDER" | "INTERNAL_ORDER";

export type CostObjectStatus = "ACTIVE" | "CLOSED";

export type RuleCode = "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7" | "R8" | "R9";

export type RuleMode = "ERROR" | "WARNING" | "OFF";

export type HolidayCountry = "BE" | "NL" | "FR" | "DE" | "US";

export type SidebarStyle = "DARK" | "LIGHT";

export type ObjectTerminology = "PROJECT_TASK" | "CLIENT_ENGAGEMENT" | "FINOPS_ERP";

export type LicenseTier = "COMMUNITY_AGPL" | "COMMERCIAL_PRO" | "COMMERCIAL_ENTERPRISE";

export type LicenseFeature =
  | "WHITE_LABEL"
  | "SSO_ENTRA"
  | "M365_ZERO_DB"
  | "ERP_CONNECTORS"
  | "PRIORITY_SLA";

export interface LicensePayload {
  issuer: string;
  licenseId: string;
  customer: string;
  tier: LicenseTier;
  maxSeats: number;
  features: LicenseFeature[];
  issuedAt: string;
  expiresAt: string;
}

export interface LicenseStatus {
  state: "COMMUNITY_AGPL" | "VALID_COMMERCIAL" | "EXPIRED" | "SEAT_LIMIT_EXCEEDED" | "INVALID_SIGNATURE";
  licenseType: string;
  rawKeyPreview: string | null;
  payload: LicensePayload | null;
  activeSeats: number;
  maxSeats: number | null;
  unlockedFeatures: LicenseFeature[];
  message: string;
}

export interface TenantBranding {
  logoDataUrl: string | null;
  primaryColor: string;
  sidebarStyle: SidebarStyle;
  objectTerminology: ObjectTerminology;
}

export interface Tenant {
  id: string;
  name: string;
  defaultLocale: "EN" | "NL" | "FR" | "DE";
  holidayCountry: HolidayCountry;
  branding: TenantBranding;
}

export interface OrgUnit {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  managerUserId: string;
}

export interface User {
  id: string;
  tenantId: string;
  externalEmpId: string;
  email: string;
  fullName: string;
  roles: Role[];
  orgUnitId: string;
  active: boolean;
}

export interface CostObject {
  id: string;
  tenantId: string;
  objectType: CostObjectType;
  code: string;
  subCode: string;
  label: string;
  orgUnitId: string;
  status: CostObjectStatus;
  validFrom: string; // YYYY-MM-DD
  validTo: string; // YYYY-MM-DD
}

export interface ServiceCode {
  id: string;
  tenantId: string;
  code: string;
  label: string;
  poWeight: number;
  sortOrder: number;
  active: boolean;
}

export interface PeriodCutoff {
  id: string;
  tenantId: string;
  periodYm: string; // YYYYMM
  consultantCutoff: string; // YYYY-MM-DD
  approverCutoff: string; // YYYY-MM-DD
  isOpen: boolean;
}

export interface PoBudget {
  id: string;
  tenantId: string;
  userId: string;
  periodYm: string; // YYYYMM
  poNumber: string;
  poItem: string;
  allocatedHours: number;
  updatedBy: string;
  updatedAt: string;
}

export interface TimesheetLineInput {
  workDate: string; // YYYY-MM-DD
  costObjectId: string;
  serviceCode: string;
  hours: number;
  note?: string;
  correctionPeriod?: string | null; // Optional YYYYMM prior-month correction
}

export interface TimesheetLine extends TimesheetLineInput {
  id: string;
  headerId: string;
  layer: TimesheetLayer;
}

export interface TimesheetHeader {
  id: string;
  tenantId: string;
  userId: string;
  periodYm: string; // YYYYMM
  status: TimesheetStatus;
  version: number;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  lastComment: string | null;
  editedByApprover: boolean;
  updatedAt: string;
}

export type VersionSource =
  | "SAVE_DRAFT"
  | "RELEASE"
  | "APPROVER_EDIT"
  | "APPROVE"
  | "REJECT"
  | "UNAPPROVE"
  | "CORRECTION_REQ"
  | "ADMIN_OVERRIDE"
  | "BULK_UPLOAD"
  | "BULK_UNDO"
  | "RESTORE"
  | "INIT";

export interface TimesheetVersion {
  id: string;
  headerId: string;
  tenantId: string;
  userId: string;
  periodYm: string;
  versionNo: number;
  action: string;
  source: VersionSource;
  statusAtTime: TimesheetStatus;
  actorId: string;
  actorName: string;
  actorRole: Role;
  createdAt: string;
  totalHours: number;
  weightedHours: number;
  fingerprint: string;
  hasLines: boolean;
  lines: TimesheetLineInput[];
  note: string | null;
  runId: string | null;
  sourceVersionNo: number | null;
}

export interface LastModifiedByOtherInfo {
  actorName: string;
  actorRole: Role;
  action: string;
  createdAt: string;
  versionNo: number;
}

export interface TimesheetDetail {
  header: TimesheetHeader;
  activeLines: TimesheetLine[];
  submittedSnapshot: TimesheetLine[];
  workingLines: TimesheetLine[];
  poBudget: PoBudget | null;
  periodCutoff: PeriodCutoff | null;
  baseTotal: number;
  weightedTotal: number;
  poRemaining: number | null;
  fingerprint: string;
  lastModifiedByOther: LastModifiedByOtherInfo | null;
  verifiedAt: string;
}

export interface SystemParameters {
  allowApproverUnapprove: boolean;
  allowApproverBulkUpload: boolean;
  allowAdminSuperApprove: boolean;
  lowPoWarnHours: number;
  maxDailyHours: number;
  noPoPolicy: "WARN_NO_PO" | "BLOCK_NO_PO";
  ruleModes: Record<RuleCode, RuleMode>;
  updatedBy: string;
  updatedAt: string;
}

export interface AuditEvent {
  id: string;
  tenantId: string;
  entityType: "TIMESHEET" | "PO_BUDGET" | "PERIOD_CUTOFF" | "SYSTEM_PARAM" | "EXPORT_BATCH" | "MASTER_DATA" | "BRANDING" | "LICENSE";
  entityId: string;
  action: string;
  actorId: string;
  actorName: string;
  reason: string | null;
  payloadJson: string;
  createdAt: string;
}

export interface ValidationIssue {
  rule: RuleCode;
  severity: "ERROR" | "WARNING";
  rowKey?: string;
  date?: string;
  message: string;
}

export interface ApprovalWorklistFilter {
  tenantId: string;
  periodYm: string;
  orgUnitId?: string;
  status?: "ALL" | "TO_VALIDATE" | "APPROVED" | "DRAFT" | "RELEASED" | "CORRECTION_REQ" | "REOPENED";
  search?: string;
  includeDrafts?: boolean;
}

export interface ApprovalWorklistRow {
  headerId: string;
  userId: string;
  employeeName: string;
  externalEmpId: string;
  orgUnitId: string;
  orgUnitName: string;
  periodYm: string;
  status: TimesheetStatus;
  version: number;
  baseHours: number;
  weightedHours: number;
  poAllocated: number | null;
  poRemaining: number | null;
  serviceTotals: Record<string, number>;
  submittedAt: string | null;
  lastComment: string | null;
  editedByApprover: boolean;
  correctionPeriods: string[];
  advisoryCount: number;
  advisories: ValidationIssue[];
}

export interface PoBudgetRow {
  userId: string;
  externalEmpId: string;
  employeeName: string;
  orgUnitName: string;
  periodYm: string;
  poNumber: string;
  poItem: string;
  allocatedHours: number;
  consumedWeighted: number;
  remainingHours: number;
  utilizationPct: number;
}

export interface PoBudgetImportRow {
  lineNumber: number;
  externalEmpId: string;
  allocatedHours: number;
  poNumber?: string;
  poItem?: string;
}

export interface BulkImportPreviewRow extends PoBudgetImportRow {
  status: "NEW" | "UPDATE" | "UNKNOWN_USER" | "DUPLICATE" | "INVALID";
  userId?: string;
  employeeName?: string;
  previousHours?: number | null;
  error?: string;
}

export interface BulkImportPreview {
  delimiter: string;
  totalRows: number;
  matchedCount: number;
  newCount: number;
  updateCount: number;
  unknownCount: number;
  duplicateCount: number;
  invalidCount: number;
  rows: BulkImportPreviewRow[];
}

export type BulkTimesheetTemplateType = "DAILY" | "MONTHLY_MATRIX" | "UNKNOWN";

export interface BulkTimesheetLineError {
  lineNumber: number;
  message: string;
}

export interface BulkTimesheetGroup {
  key: string;
  userId: string;
  externalEmpId: string;
  employeeName: string;
  periodYm: string;
  lines: TimesheetLineInput[];
  lineCount: number;
  totalHours: number;
  correctionPeriods: string[];
  errors: string[];
  warnings: string[];
  valid: boolean;
}

export interface BulkTimesheetPreview {
  templateType: BulkTimesheetTemplateType;
  delimiter: string;
  totalDataRows: number;
  validGroupCount: number;
  errorGroupCount: number;
  globalErrors: BulkTimesheetLineError[];
  groups: BulkTimesheetGroup[];
}

export interface BulkTimesheetUploadItem {
  userId: string;
  periodYm: string;
  lines: TimesheetLineInput[];
}

export type BulkTimesheetTargetAction = "SAVE_DRAFT" | "SAVE_AND_RELEASE" | "SAVE_RELEASE_APPROVE";

export type BulkTrafficColor = "GREEN" | "ORANGE" | "RED";

export interface BulkUploadPreviewGroup {
  key: string;
  userId: string;
  externalEmpId: string;
  employeeName: string;
  periodYm: string;
  color: BulkTrafficColor;
  existingStatus: TimesheetStatus | null;
  existingHours: number;
  newHours: number;
  newWeightedHours: number;
  poRemainingAfter: number | null;
  lineCount: number;
  reasons: string[];
  warnings: string[];
  canOverwriteDraft: boolean;
}

export interface BulkTimesheetUploadCommand {
  tenantId: string;
  actorId: string;
  actorRole?: Role;
  fileName?: string;
  targetAction: BulkTimesheetTargetAction;
  skipLockedMonths: boolean;
  overwriteUserPeriods?: string[];
  items: BulkTimesheetUploadItem[];
}

export interface BulkTimesheetUploadItemResult {
  userId: string;
  externalEmpId: string;
  employeeName: string;
  periodYm: string;
  status: "IMPORTED" | "SKIPPED_LOCKED" | "FAILED";
  resultingStatus?: TimesheetStatus;
  lineCount: number;
  baseHours: number;
  weightedHours: number;
  message: string;
}

export interface BulkTimesheetUploadResult {
  runId?: string;
  importedCount: number;
  skippedCount: number;
  failedCount: number;
  results: BulkTimesheetUploadItemResult[];
}

export interface BulkUploadRunItemSnapshot {
  userId: string;
  externalEmpId: string;
  employeeName: string;
  periodYm: string;
  result: "IMPORTED" | "SKIPPED_LOCKED" | "FAILED";
  hadHeaderBefore: boolean;
  previousStatus: TimesheetStatus | null;
  previousDraftLines: TimesheetLineInput[];
  previousVersion: number | null;
  newHours: number;
  message: string;
}

export interface BulkUploadRun {
  id: string;
  tenantId: string;
  fileName: string;
  actorId: string;
  actorName: string;
  actorRole: Role;
  targetAction: BulkTimesheetTargetAction;
  status: "COMPLETED" | "PARTIAL" | "UNDONE";
  importedCount: number;
  skippedCount: number;
  failedCount: number;
  createdAt: string;
  undoneAt: string | null;
  undoneBy: string | null;
  canUndo: boolean;
  noUndoReason: string | null;
  items: BulkUploadRunItemSnapshot[];
}

export interface ExportBatchLine {
  userId: string;
  externalEmpId: string;
  employeeName: string;
  periodYm: string;
  costObjectId: string;
  costObjectCode: string;
  serviceCode: string;
  hours: number;
  weightedHours: number;
  lineType: "REGULAR" | "REVERSAL" | "ADJUSTMENT";
  correctionPeriod?: string | null;
}

export interface ExportBatch {
  id: string;
  tenantId: string;
  periodYm: string;
  exportedAt: string;
  exportedBy: string;
  lineCount: number;
  totalHoursDelta: number;
  totalWeightedDelta: number;
  lines: ExportBatchLine[];
}

export interface SnapshotDiffEntry {
  key: string;
  costObjectId: string;
  costObjectCode: string;
  costObjectLabel: string;
  serviceCode: string;
  workDate: string;
  submittedHours: number;
  workingHours: number;
  deltaHours: number;
  correctionPeriod?: string | null;
}

export interface BootstrapPayload {
  tenant: Tenant;
  users: User[];
  orgUnits: OrgUnit[];
  costObjects: CostObject[];
  serviceCodes: ServiceCode[];
  periodCutoffs: PeriodCutoff[];
  systemParameters: SystemParameters;
  licenseStatus: LicenseStatus;
}

export interface AuthSession {
  mode: "demo" | "production";
  needsSetup: boolean;
  authenticated: boolean;
  user: User | null;
}

export interface InitialSetupCommand {
  companyName: string;
  holidayCountry: HolidayCountry;
  primaryColor: string;
  logoDataUrl: string | null;
  objectTerminology: ObjectTerminology;
  adminFullName: string;
  adminEmail: string;
  adminPassword: string;
  includeStarterServiceCodes: boolean;
}

export interface MutationActor {
  actorId: string;
  actorRole: Role;
}

export interface SaveDraftCommand extends MutationActor {
  tenantId: string;
  userId: string;
  periodYm: string;
  expectedVersion: number;
  lines: TimesheetLineInput[];
}

export interface ReleaseCommand extends SaveDraftCommand {}

export interface ApproverEditCommand extends MutationActor {
  tenantId: string;
  userId: string;
  periodYm: string;
  expectedVersion: number;
  lines: TimesheetLineInput[];
  approveAfterSave?: boolean;
}

export interface ApproveCommand extends MutationActor {
  tenantId: string;
  userId: string;
  periodYm: string;
  expectedVersion: number;
  forceBypassPo?: boolean;
  reason?: string;
}

export interface RejectCommand extends MutationActor {
  tenantId: string;
  userId: string;
  periodYm: string;
  expectedVersion: number;
  comment: string;
}

export interface UnapproveCommand extends MutationActor {
  tenantId: string;
  userId: string;
  periodYm: string;
  expectedVersion: number;
  reason?: string;
}

export interface CorrectionRequestCommand extends MutationActor {
  tenantId: string;
  userId: string;
  periodYm: string;
  expectedVersion: number;
  comment: string;
}

export interface RestoreVersionCommand extends MutationActor {
  tenantId: string;
  userId: string;
  periodYm: string;
  versionId: string;
  expectedVersion: number;
  note?: string;
}

export interface AdminUnlockCommand extends MutationActor {
  tenantId: string;
  userId: string;
  periodYm: string;
  action: "UNAPPROVE" | "UNRELEASE" | "FORCE_APPROVE" | "REPLAY_SNAPSHOT";
  reason: string;
}

export interface TenantUpdateCommand {
  name: string;
  holidayCountry: HolidayCountry;
  defaultLocale: Tenant["defaultLocale"];
  branding: TenantBranding;
}

export interface StorageAdapter {
  readonly adapterName: string;
  bootstrap(tenantId: string): Promise<BootstrapPayload>;
  getTimesheet(tenantId: string, userId: string, periodYm: string): Promise<TimesheetDetail>;
  listUserMonths(tenantId: string, userId: string, year: number): Promise<TimesheetDetail[]>;
  copyPreviousMonthLines(tenantId: string, userId: string, periodYm: string): Promise<TimesheetLineInput[]>;

  saveDraft(cmd: SaveDraftCommand): Promise<TimesheetDetail>;
  releaseMonth(cmd: ReleaseCommand): Promise<TimesheetDetail>;
  saveApproverEdits(cmd: ApproverEditCommand): Promise<TimesheetDetail>;
  approveMonth(cmd: ApproveCommand): Promise<TimesheetDetail>;
  rejectMonth(cmd: RejectCommand): Promise<TimesheetDetail>;
  unapproveMonth(cmd: UnapproveCommand): Promise<TimesheetDetail>;
  requestCorrection(cmd: CorrectionRequestCommand): Promise<TimesheetDetail>;

  listApprovals(filter: ApprovalWorklistFilter): Promise<ApprovalWorklistRow[]>;
  listPeriodCutoffs(tenantId: string, year?: number): Promise<PeriodCutoff[]>;
  upsertPeriodCutoff(cutoff: PeriodCutoff, actorId: string): Promise<PeriodCutoff>;
  initializeYearCutoffs(tenantId: string, year: number, overwrite: boolean, actorId: string): Promise<PeriodCutoff[]>;

  listPoBudgets(tenantId: string, periodYm: string): Promise<PoBudgetRow[]>;
  upsertPoBudget(
    tenantId: string,
    userId: string,
    periodYm: string,
    allocatedHours: number,
    poNumber: string,
    poItem: string,
    actorId: string
  ): Promise<PoBudget>;
  bulkUpsertPoBudgets(
    tenantId: string,
    periodYm: string,
    rows: PoBudgetImportRow[],
    actorId: string
  ): Promise<{ inserted: number; updated: number; skipped: number }>;

  adminUnlock(cmd: AdminUnlockCommand): Promise<TimesheetDetail>;
  listTimesheetVersions(tenantId: string, userId: string, periodYm: string): Promise<TimesheetVersion[]>;
  restoreTimesheetVersion(cmd: RestoreVersionCommand): Promise<TimesheetDetail>;
  previewBulkUpload(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    targetAction: BulkTimesheetTargetAction,
    items: BulkTimesheetUploadItem[]
  ): Promise<BulkUploadPreviewGroup[]>;
  bulkUploadTimesheets(cmd: BulkTimesheetUploadCommand): Promise<BulkTimesheetUploadResult>;
  listBulkUploadRuns(tenantId: string, limit?: number): Promise<BulkUploadRun[]>;
  undoBulkUploadRun(tenantId: string, runId: string, actorId: string, actorRole: Role): Promise<BulkUploadRun>;
  previewAccountingExport(tenantId: string, periodYm: string): Promise<ExportBatchLine[]>;
  executeAccountingExport(tenantId: string, periodYm: string, actorId: string): Promise<ExportBatch>;
  listExportBatches(tenantId: string, periodYm?: string): Promise<ExportBatch[]>;

  getSystemParameters(tenantId: string): Promise<SystemParameters>;
  saveSystemParameters(tenantId: string, params: SystemParameters, actorId: string): Promise<SystemParameters>;
  listAuditEvents(tenantId: string, limit?: number): Promise<AuditEvent[]>;

  // Master Data, Branding & Licensing (v0.2.0)
  updateTenant(tenantId: string, update: TenantUpdateCommand, actorId: string): Promise<Tenant>;
  upsertOrgUnit(orgUnit: OrgUnit, actorId: string): Promise<OrgUnit>;
  deleteOrgUnit(tenantId: string, orgUnitId: string, actorId: string): Promise<void>;
  upsertUser(user: User, actorId: string, password?: string): Promise<User>;
  upsertCostObject(costObject: CostObject, actorId: string): Promise<CostObject>;
  upsertServiceCode(serviceCode: ServiceCode, actorId: string): Promise<ServiceCode>;
  getLicenseStatus(tenantId: string): Promise<LicenseStatus>;
  activateLicenseKey(tenantId: string, licenseKey: string, actorId: string): Promise<LicenseStatus>;

  resetDemo?(): Promise<void>;
}
