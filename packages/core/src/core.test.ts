import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calcWeightedHours,
  computeAccountingNetDelta,
  computeSnapshotDiff,
  ConcurrencyConflictError,
  DEFAULT_TENANT_ID,
  DemoStorageAdapter,
  exportLinesToCsv,
  getPublicHolidays,
  parseBulkPoPaste,
  parseBulkTimesheetPaste,
  parseDayHoursInput,
  proposeWorkingDayCutoffs,
  round2,
  validateTimesheet,
  ValidationFailedError,
  verifyLicenseKey
} from "./index.js";

describe("@taktsheet/core deterministic engine", () => {
  it("computes Belgian public holidays and working-day cutoffs accurately", () => {
    const holidays = getPublicHolidays(2026, "BE");
    assert.equal(holidays["2026-07-21"], "Belgian National Day");
    assert.equal(holidays["2026-11-11"], "Armistice Day");
    assert.equal(holidays["2026-12-25"], "Christmas Day");

    const cutoffs = proposeWorkingDayCutoffs("202612", "BE");
    assert.equal(cutoffs.consultantCutoff, "2027-01-05");
    assert.equal(cutoffs.approverCutoff, "2027-01-06");
  });

  it("enforces tariff weighting and PO cap (R6) on release", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });
    const boot = await adapter.bootstrap(DEFAULT_TENANT_ID);

    const weighted = calcWeightedHours(
      [
        { serviceCode: "STD", hours: 10 },
        { serviceCode: "SAT", hours: 4 },
        { serviceCode: "SUN", hours: 2 },
        { serviceCode: "ONC", hours: 8 }
      ],
      boot.serviceCodes
    );
    assert.equal(weighted, 20);

    const ts = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-1", "202612");
    const overLines = Array.from({ length: 18 }, (_, i) => ({
      workDate: `2026-12-${String(i + 1).padStart(2, "0")}`,
      costObjectId: "co-1",
      serviceCode: "STD",
      hours: 10
    }));

    await assert.rejects(
      () =>
        adapter.releaseMonth({
          tenantId: DEFAULT_TENANT_ID,
          userId: "u-cons-1",
          periodYm: "202612",
          expectedVersion: ts.header.version,
          actorId: "u-cons-1",
          actorRole: "CONSULTANT",
          lines: overLines
        }),
      (err: unknown) => err instanceof ValidationFailedError && err.issues.some((i) => i.rule === "R6")
    );
  });

  it("preserves immutable SUBMITTED_SNAPSHOT during Approver Edit and guards optimistic concurrency (HTTP 409)", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });
    const boot = await adapter.bootstrap(DEFAULT_TENANT_ID);

    const lucas = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-2", "202611");
    const diffs = computeSnapshotDiff(lucas.submittedSnapshot, lucas.workingLines, boot.costObjects);
    assert.equal(diffs.length, 2);

    await assert.rejects(
      () =>
        adapter.approveMonth({
          tenantId: DEFAULT_TENANT_ID,
          userId: "u-cons-2",
          periodYm: "202611",
          expectedVersion: lucas.header.version - 1,
          actorId: "u-lead-1",
          actorRole: "APPROVER"
        }),
      ConcurrencyConflictError
    );
  });

  it("parses Bulk Excel PO paste with EU decimals, duplicates, and unknown IDs", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });
    const boot = await adapter.bootstrap(DEFAULT_TENANT_ID);

    const pasted = [
      "EmployeeID\tHours\tPONumber",
      "EXT-1001\t184,50\tPO-9991",
      "EXT-1001\t200\tPO-9991",
      "EXT-UNKNOWN\t120\tPO-0000"
    ].join("\n");

    const preview = parseBulkPoPaste(pasted, boot.users, []);
    assert.equal(preview.delimiter, "TAB (Excel)");
    assert.equal(preview.matchedCount, 1);
    assert.equal(preview.duplicateCount, 1);
    assert.equal(preview.unknownCount, 1);
    assert.equal(preview.rows[0].allocatedHours, 184.5);
  });

  it("computes exact Net-Delta accounting export after unlocking and editing an already-exported month", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });

    const initialDelta = await adapter.previewAccountingExport(DEFAULT_TENANT_ID, "202611");
    assert.equal(initialDelta.length, 1);
    assert.equal(initialDelta[0].externalEmpId, "EXT-1006");
    assert.equal(initialDelta[0].hours, 128);

    await adapter.adminUnlock({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202611",
      action: "UNAPPROVE",
      actorId: "u-admin-1",
      actorRole: "ADMIN",
      reason: "Add missed Saturday hours"
    });
    const elena = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-1", "202611");
    await adapter.saveApproverEdits({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202611",
      expectedVersion: elena.header.version,
      actorId: "u-admin-1",
      actorRole: "ADMIN",
      approveAfterSave: true,
      lines: [
        ...elena.workingLines.map((l) => ({
          workDate: l.workDate,
          costObjectId: l.costObjectId,
          serviceCode: l.serviceCode,
          hours: l.hours
        })),
        { workDate: "2026-11-14", costObjectId: "co-2", serviceCode: "SAT", hours: 4 }
      ]
    });

    const netDelta = await adapter.previewAccountingExport(DEFAULT_TENANT_ID, "202611");
    const elenaDelta = netDelta.filter((l) => l.externalEmpId === "EXT-1001");
    assert.equal(elenaDelta.length, 1);
    assert.equal(elenaDelta[0].serviceCode, "SAT");
    assert.equal(elenaDelta[0].hours, 4);
    assert.equal(elenaDelta[0].weightedHours, 6);
  });

  it("supports Master Data CRUD, Branding updates, and rejects forged Ed25519 license keys", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });

    // Branding update
    const updatedTenant = await adapter.updateTenant(
      DEFAULT_TENANT_ID,
      {
        name: "Bohan Engineering NV",
        holidayCountry: "NL",
        defaultLocale: "NL",
        branding: {
          logoDataUrl: "data:image/png;base64,iVBORw0KGgo=",
          primaryColor: "#047857",
          sidebarStyle: "LIGHT",
          objectTerminology: "CLIENT_ENGAGEMENT"
        }
      },
      "u-admin-1"
    );
    assert.equal(updatedTenant.name, "Bohan Engineering NV");
    assert.equal(updatedTenant.branding.primaryColor, "#047857");

    // Master Data: create custom service code
    const sc = await adapter.upsertServiceCode(
      { id: "", tenantId: DEFAULT_TENANT_ID, code: "URG", label: "Urgent Dispatch", poWeight: 2.5, sortOrder: 6, active: true },
      "u-admin-1"
    );
    assert.equal(sc.code, "URG");
    assert.equal(sc.poWeight, 2.5);

    // Licensing: empty -> Community AGPLv3; tampered -> INVALID_SIGNATURE
    const community = await verifyLicenseKey(null, 5);
    assert.equal(community.state, "COMMUNITY_AGPL");

    const forged = await verifyLicenseKey("TAKTSHEET-V1.eyJjdXN0b21lciI6IkZha2UifQ.ZmFrZXNpZw", 5);
    assert.equal(forged.state, "INVALID_SIGNATURE");
  });

  it("parses day hours strictly (decimals, EU commas, hh:mm, 7u52, 7h30m, 8h) and rejects malformed values", () => {
    // Empty inputs
    assert.deepEqual(parseDayHoursInput(""), {
      ok: true,
      empty: true,
      value: 0,
      normalized: "",
      convertedFromHm: false,
      error: ""
    });
    assert.deepEqual(parseDayHoursInput("   "), {
      ok: true,
      empty: true,
      value: 0,
      normalized: "",
      convertedFromHm: false,
      error: ""
    });

    // Strict decimals & EU commas
    for (const [raw, expected] of [
      ["8", 8],
      ["7.5", 7.5],
      ["7,6", 7.6],
      [".5", 0.5],
      [",5", 0.5],
      ["0.25", 0.25],
      ["7.876", 7.876],
      ["6,705", 6.705]
    ] as const) {
      const res = parseDayHoursInput(raw);
      assert.equal(res.ok, true, `expected ${raw} to succeed`);
      assert.equal(res.empty, false);
      assert.equal(res.value, expected);
      assert.equal(res.convertedFromHm, false);
    }

    // Strict hh:mm / 7u52 / 7h30m / 0:45 (3-decimal precision)
    for (const [raw, expected] of [
      ["7:30", 7.5],
      ["7:52", 7.867],
      ["7u52", 7.867],
      ["7h30m", 7.5],
      ["0:45", 0.75],
      ["08:05", 8.083]
    ] as const) {
      const res = parseDayHoursInput(raw);
      assert.equal(res.ok, true, `expected ${raw} to succeed`);
      assert.equal(res.value, expected);
      assert.equal(res.convertedFromHm, true);
    }

    // Whole hours with unit suffix
    assert.equal(parseDayHoursInput("8h").value, 8);
    assert.equal(parseDayHoursInput("8h").convertedFromHm, false);
    assert.equal(parseDayHoursInput("7u").value, 7);
    assert.equal(parseDayHoursInput("7u").convertedFromHm, false);

    // Numeric inputs
    assert.equal(parseDayHoursInput(7.5).value, 7.5);
    assert.equal(parseDayHoursInput(0).empty, true);
    assert.equal(parseDayHoursInput(-1).ok, false);
    assert.equal(parseDayHoursInput(Number.NaN).ok, false);

    // Rejected malformed / ambiguous / negative inputs
    for (const bad of [
      "7:5",
      "7:60",
      "7s52",
      "7::20",
      "7.5.2",
      "abc",
      "-7:30",
      "-5",
      "7:",
      "7.",
      "7:30m",
      "7:005",
      "7.5h",
      "6.7051",
      "6,7051",
      `${"9".repeat(310)}h`,
      `${"9".repeat(310)}:00`
    ]) {
      const res = parseDayHoursInput(bad);
      assert.equal(res.ok, false, `expected "${bad}" to be rejected`);
      assert.ok(res.error.length > 0, `expected error message for "${bad}"`);
    }
  });

  it("enforces two-tier R3 daily cap (hard 24h ceiling even in WARNING/OFF mode + separate correction buckets)", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });
    const boot = await adapter.bootstrap(DEFAULT_TENANT_ID);

    const warnParams = {
      ...boot.systemParameters,
      maxDailyHours: 12,
      ruleModes: { ...boot.systemParameters.ruleModes, R3: "WARNING" as const }
    };

    // 1. 25h on a single day MUST be ERROR even when R3 is WARNING, and must NOT emit duplicate soft cap warning
    const hardIssues = validateTimesheet({
      periodYm: "202612",
      todayIso: "2026-12-15",
      role: "CONSULTANT",
      action: "SAVE_DRAFT",
      lines: [
        { workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: 15 },
        { workDate: "2026-12-10", costObjectId: "co-2", serviceCode: "STD", hours: 10 }
      ],
      costObjects: boot.costObjects,
      serviceCodes: boot.serviceCodes,
      periodCutoff: boot.periodCutoffs.find((c) => c.periodYm === "202612") ?? null,
      poBudget: null,
      params: warnParams,
      country: "BE"
    });
    const r3Hard = hardIssues.filter((i) => i.rule === "R3");
    assert.equal(r3Hard.length, 1);
    assert.equal(r3Hard[0].severity, "ERROR");
    assert.match(r3Hard[0].message, /24\.00/);

    // 1b. 25h on a single day MUST ALSO be ERROR even when R3 is OFF
    const offParams = {
      ...boot.systemParameters,
      maxDailyHours: 12,
      ruleModes: { ...boot.systemParameters.ruleModes, R3: "OFF" as const }
    };
    const hardOffIssues = validateTimesheet({
      periodYm: "202612",
      todayIso: "2026-12-15",
      role: "CONSULTANT",
      action: "SAVE_DRAFT",
      lines: [{ workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: 25 }],
      costObjects: boot.costObjects,
      serviceCodes: boot.serviceCodes,
      periodCutoff: boot.periodCutoffs.find((c) => c.periodYm === "202612") ?? null,
      poBudget: null,
      params: offParams,
      country: "BE"
    });
    assert.equal(hardOffIssues.filter((i) => i.rule === "R3" && i.severity === "ERROR").length, 1);

    // 2. 14h on a single day with R3=WARNING produces a WARNING (soft cap)
    const softIssues = validateTimesheet({
      periodYm: "202612",
      todayIso: "2026-12-15",
      role: "CONSULTANT",
      action: "SAVE_DRAFT",
      lines: [{ workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: 14 }],
      costObjects: boot.costObjects,
      serviceCodes: boot.serviceCodes,
      periodCutoff: boot.periodCutoffs.find((c) => c.periodYm === "202612") ?? null,
      poBudget: null,
      params: warnParams,
      country: "BE"
    });
    const r3Soft = softIssues.filter((i) => i.rule === "R3");
    assert.equal(r3Soft.length, 1);
    assert.equal(r3Soft[0].severity, "WARNING");

    // 3. Separate (workDate, correctionPeriod ?? "") buckets: 10h normal + 8h correction on Dec 10 -> NO R3 violation!
    const bucketIssues = validateTimesheet({
      periodYm: "202612",
      todayIso: "2026-12-15",
      role: "CONSULTANT",
      action: "SAVE_DRAFT",
      lines: [
        { workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: 10 },
        { workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: 8, correctionPeriod: "202611" }
      ],
      costObjects: boot.costObjects,
      serviceCodes: boot.serviceCodes,
      periodCutoff: boot.periodCutoffs.find((c) => c.periodYm === "202612") ?? null,
      poBudget: null,
      params: { ...boot.systemParameters, maxDailyHours: 12 },
      country: "BE"
    });
    assert.equal(bucketIssues.filter((i) => i.rule === "R3").length, 0);

    // 4. Future correctionPeriod -> ERROR; same-month correctionPeriod -> WARNING; impossible day 31 in Nov -> ERROR; out-of-period workDate & unknown tariff -> ERROR
    const corrIssues = validateTimesheet({
      periodYm: "202612",
      todayIso: "2026-12-15",
      role: "CONSULTANT",
      action: "SAVE_DRAFT",
      lines: [
        { workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: 4, correctionPeriod: "202701" },
        { workDate: "2026-12-11", costObjectId: "co-1", serviceCode: "STD", hours: 4, correctionPeriod: "202612" },
        { workDate: "2026-12-31", costObjectId: "co-1", serviceCode: "STD", hours: 4, correctionPeriod: "202611" },
        { workDate: "2026-11-15", costObjectId: "co-1", serviceCode: "STD", hours: 4 },
        { workDate: "2026-12-09", costObjectId: "co-1", serviceCode: "UNKNOWN_RATE", hours: 4 }
      ],
      costObjects: boot.costObjects,
      serviceCodes: boot.serviceCodes,
      periodCutoff: boot.periodCutoffs.find((c) => c.periodYm === "202612") ?? null,
      poBudget: null,
      params: boot.systemParameters,
      country: "BE"
    });
    assert.ok(corrIssues.some((i) => i.severity === "ERROR" && i.message.includes("202701")));
    assert.ok(corrIssues.some((i) => i.severity === "WARNING" && i.message.includes("202612")));
    assert.ok(corrIssues.some((i) => i.severity === "ERROR" && i.message.includes("Day 31")));
    assert.ok(corrIssues.some((i) => i.severity === "ERROR" && i.message.includes("2026-11-15")));
    assert.ok(corrIssues.some((i) => i.severity === "ERROR" && i.message.includes("UNKNOWN_RATE")));
  });

  it("handles prior-month correction lines in Snapshot Diff, Net-Delta Export, and CSV export", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });
    const boot = await adapter.bootstrap(DEFAULT_TENANT_ID);

    const ts = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-1", "202612");
    const released = await adapter.releaseMonth({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202612",
      expectedVersion: ts.header.version,
      actorId: "u-cons-1",
      actorRole: "CONSULTANT",
      lines: [
        { workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 8 },
        { workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 4, correctionPeriod: "202611" }
      ]
    });

    // Approver modifies only the correction line (4h -> 6h)
    const edited = await adapter.saveApproverEdits({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202612",
      expectedVersion: released.header.version,
      actorId: "u-lead-1",
      actorRole: "APPROVER",
      approveAfterSave: true,
      lines: [
        { workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 8 },
        { workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 6, correctionPeriod: "202611" }
      ]
    });

    // Snapshot diff must isolate the correction line diff cleanly
    const diffs = computeSnapshotDiff(edited.submittedSnapshot, edited.workingLines, boot.costObjects);
    assert.equal(diffs.length, 1);
    assert.equal(diffs[0].correctionPeriod, "202611");
    assert.equal(diffs[0].deltaHours, 2);

    // Approval worklist reports correctionPeriods
    const worklist = await adapter.listApprovals({ tenantId: DEFAULT_TENANT_ID, periodYm: "202612" });
    const elenaRow = worklist.find((r) => r.userId === "u-cons-1");
    assert.ok(elenaRow);
    assert.deepEqual(elenaRow.correctionPeriods, ["202611"]);

    // Accounting Net-Delta keeps regular and correction rows separate and includes CorrectionPeriod in CSV
    const deltas = computeAccountingNetDelta("202612", [edited], [], boot.users, boot.costObjects, boot.serviceCodes);
    assert.equal(deltas.length, 2);
    const regularLine = deltas.find((d) => !d.correctionPeriod);
    const corrLine = deltas.find((d) => d.correctionPeriod === "202611");
    assert.equal(regularLine?.hours, 8);
    assert.equal(corrLine?.hours, 6);

    const csv = exportLinesToCsv(deltas);
    assert.match(csv, /;CorrectionPeriod$/m);
    assert.match(csv, /;REGULAR;202611/m);
  });

  it("parses Bulk Timesheet CSV/Excel paste for Daily and Monthly Matrix (D01..D31) templates", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });
    const boot = await adapter.bootstrap(DEFAULT_TENANT_ID);

    // 1. Daily Template with BOM, EU commas, hh:mm, DD/MM/YYYY, correction period, duplicate & invalid rows
    const dailyCsv = [
      "\uFEFFEmployeeID;Date;CostObjectCode;Tariff;Hours;CorrectionPeriod",
      "EXT-1001;2026-12-01;PRJ-4200/ARCH;STD;7,50;",
      "EXT-1001;02/12/2026;PRJ-4200/API;STD;7:52;",
      "EXT-1001;2026-12-03;PRJ-4200/API;STD;4;202611",
      "EXT-1002;2026-12-01;PRJ-4200/API;STD;8h;",
      "EXT-1002;2026-12-01;PRJ-4200/API;STD;8;", // duplicate conflict
      "EXT-UNKNOWN;2026-12-01;PRJ-4200/ARCH;STD;8;", // unknown user
      "EXT-1003;2026-12-01;PRJ-1999/LEG;STD;8;" // closed booking object
    ].join("\r\n");

    const dailyPreview = parseBulkTimesheetPaste(dailyCsv, boot.users, boot.costObjects, boot.serviceCodes);
    assert.equal(dailyPreview.templateType, "DAILY");
    assert.equal(dailyPreview.delimiter, ";");
    assert.equal(dailyPreview.validGroupCount, 1);
    assert.equal(dailyPreview.errorGroupCount, 2);
    assert.equal(dailyPreview.globalErrors.length, 1);

    const elenaGroup = dailyPreview.groups.find((g) => g.externalEmpId === "EXT-1001");
    assert.ok(elenaGroup?.valid);
    assert.equal(elenaGroup.lineCount, 3);
    assert.equal(elenaGroup.totalHours, 19.367); // 7.500 + 7.867 + 4.000
    assert.deepEqual(elenaGroup.correctionPeriods, ["202611"]);

    // 2. Monthly Matrix Template (TAB-delimited Excel paste) with D01..D31, hh:mm, EU comma, invalid day D31 in Nov
    const dayHeaders = Array.from({ length: 31 }, (_, i) => `D${String(i + 1).padStart(2, "0")}`);
    const mkDays = (vals: Record<number, string>) =>
      Array.from({ length: 31 }, (_, i) => vals[i + 1] ?? "").join("\t");
    const matrixTsv = [
      ["EmployeeID", "Period", "CostObjectCode", "Tariff", "CorrectionPeriod", ...dayHeaders].join("\t"),
      `EXT-1001\t202612\tPRJ-4200/ARCH\tSTD\t\t${mkDays({ 1: "8", 2: "7,50", 3: "7u30" })}`,
      `EXT-1001\t202612\tPRJ-4200/API\tSTD\t202611\t${mkDays({ 12: "4" })}`,
      `EXT-1004\t202611\tCLI-5100/FINOPS\tSTD\t\t${mkDays({ 31: "8" })}` // Nov has only 30 days
    ].join("\n");

    const matrixPreview = parseBulkTimesheetPaste(matrixTsv, boot.users, boot.costObjects, boot.serviceCodes);
    assert.equal(matrixPreview.templateType, "MONTHLY_MATRIX");
    assert.equal(matrixPreview.delimiter, "TAB (Excel)");
    assert.equal(matrixPreview.validGroupCount, 1);
    assert.equal(matrixPreview.errorGroupCount, 1);

    const mElena = matrixPreview.groups.find((g) => g.externalEmpId === "EXT-1001");
    assert.ok(mElena?.valid);
    assert.equal(mElena.lineCount, 4);
    assert.equal(mElena.totalHours, 27); // 8 + 7.5 + 7.5 + 4
    assert.deepEqual(mElena.correctionPeriods, ["202611"]);

    const mThomas = matrixPreview.groups.find((g) => g.externalEmpId === "EXT-1004");
    assert.equal(mThomas?.valid, false);
    assert.ok(mThomas?.errors.some((e) => e.includes("D31")));

    // 3. Edge cases: comma delimiter with quoted EU decimal, invalid date taints same user's group, impossible correction day 31 in Nov, and headerless EMPID- user not dropped
    const empIdUser = { ...boot.users[0], id: "u-empid", externalEmpId: "EMPID-01" };
    const headerlessEmpIdCsv = `EMPID-01,2026-12-01,PRJ-4200/ARCH,STD,"7,50",`;
    const headerlessPreview = parseBulkTimesheetPaste(headerlessEmpIdCsv, [...boot.users, empIdUser], boot.costObjects, boot.serviceCodes);
    assert.equal(headerlessPreview.validGroupCount, 1);
    assert.equal(headerlessPreview.groups[0].totalHours, 7.5);

    const partialCorruptCsv = [
      "EmployeeID;Date;CostObjectCode;Tariff;Hours;CorrectionPeriod",
      "EXT-1001;2026-12-01;PRJ-4200/ARCH;STD;8;",
      "EXT-1001;2026-13-99;PRJ-4200/ARCH;STD;8;", // invalid date must taint EXT-1001's group
      "EXT-1002;2026-12-31;PRJ-4200/API;STD;4;202611" // Nov 31 does not exist
    ].join("\n");
    const corruptPreview = parseBulkTimesheetPaste(partialCorruptCsv, boot.users, boot.costObjects, boot.serviceCodes);
    assert.equal(corruptPreview.validGroupCount, 0);
    assert.equal(corruptPreview.groups.find((g) => g.externalEmpId === "EXT-1001")?.valid, false);
    assert.equal(corruptPreview.groups.find((g) => g.externalEmpId === "EXT-1002")?.valid, false);
  });

  it("executes DemoStorageAdapter bulkUploadTimesheets with lock-skip, atomic rollback, and audit events", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });

    // Skip locked (u-cons-1 / 202611 is APPROVED) while importing & releasing u-cons-3 / 202612
    const res = await adapter.bulkUploadTimesheets({
      tenantId: DEFAULT_TENANT_ID,
      actorId: "u-admin-1",
      targetAction: "SAVE_AND_RELEASE",
      skipLockedMonths: true,
      items: [
        {
          userId: "u-cons-1",
          periodYm: "202611",
          lines: [{ workDate: "2026-11-02", costObjectId: "co-1", serviceCode: "STD", hours: 8 }]
        },
        {
          userId: "u-cons-3",
          periodYm: "202612",
          lines: [
            { workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 7.5 },
            { workDate: "2026-12-02", costObjectId: "co-3", serviceCode: "STD", hours: 4, correctionPeriod: "202611" }
          ]
        }
      ]
    });
    assert.equal(res.importedCount, 1);
    assert.equal(res.skippedCount, 1);

    const ts3 = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-3", "202612");
    assert.equal(ts3.header.status, "RELEASED");
    assert.equal(ts3.baseTotal, 11.5);
    assert.ok(ts3.submittedSnapshot.some((l) => l.correctionPeriod === "202611"));

    // Atomic validation rollback: u-cons-4 must remain untouched when batch has >24h hard ceiling violation
    await assert.rejects(
      () =>
        adapter.bulkUploadTimesheets({
          tenantId: DEFAULT_TENANT_ID,
          actorId: "u-admin-1",
          targetAction: "SAVE_DRAFT",
          skipLockedMonths: true,
          items: [
            {
              userId: "u-cons-4",
              periodYm: "202612",
              lines: [{ workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 8 }]
            },
            {
              userId: "u-cons-5",
              periodYm: "202612",
              lines: [{ workDate: "2026-12-01", costObjectId: "co-4", serviceCode: "STD", hours: 25 }]
            }
          ]
        }),
      ValidationFailedError
    );
    const ts4 = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-4", "202612");
    assert.equal(ts4.baseTotal, 0);

    const audits = await adapter.listAuditEvents(DEFAULT_TENANT_ID, 10);
    assert.ok(audits.some((a) => a.action === "BULK_UPLOAD_RELEASED"));

    // FORCE_APPROVE on a DRAFT timesheet must preserve all hours in snapshot, working layer, and net-delta export
    const params = await adapter.getSystemParameters(DEFAULT_TENANT_ID);
    await adapter.saveSystemParameters(DEFAULT_TENANT_ID, { ...params, allowAdminSuperApprove: true }, "u-admin-1");
    const beforeDraft = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-1", "202612");
    assert.ok(beforeDraft.baseTotal > 0);
    const forced = await adapter.adminUnlock({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202612",
      action: "FORCE_APPROVE",
      actorId: "u-admin-1",
      actorRole: "ADMIN",
      reason: "Force approve consultant draft for year-end close"
    });
    assert.equal(forced.header.status, "APPROVED");
    assert.equal(forced.baseTotal, beforeDraft.baseTotal);
    assert.equal(forced.submittedSnapshot.length, beforeDraft.activeLines.length);
    assert.equal(forced.workingLines.length, beforeDraft.activeLines.length);
  });

  it("hardens rounding, R3 same-month correction cap, NaN guards, zero-hour approver edits, CSV formula safety & Ed25519 licenses", async () => {
    // 1. Symmetric round2 for negative half-cents & overflow guard on parseDayHoursInput
    assert.equal(round2(0.525), 0.53);
    assert.equal(round2(-0.525), -0.53);
    assert.equal(Object.is(round2(-0.001), -0), false);
    assert.equal(parseDayHoursInput(1e307).ok, false);

    const adapter = new DemoStorageAdapter({ persistToBrowser: false });
    const boot = await adapter.bootstrap(DEFAULT_TENANT_ID);

    // 2. Same-month correctionPeriod cannot bypass R3 24h ceiling; NaN hours and invalid periodYm are rejected
    const sameMonthCapIssues = validateTimesheet({
      periodYm: "202612",
      todayIso: "2026-12-15",
      role: "CONSULTANT",
      action: "SAVE_DRAFT",
      lines: [
        { workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: 20 },
        { workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: 10, correctionPeriod: "202612" }
      ],
      costObjects: boot.costObjects,
      serviceCodes: boot.serviceCodes,
      periodCutoff: boot.periodCutoffs.find((c) => c.periodYm === "202612") ?? null,
      poBudget: null,
      params: boot.systemParameters,
      country: "BE"
    });
    assert.ok(sameMonthCapIssues.some((i) => i.rule === "R3" && i.severity === "ERROR" && i.message.includes("24.00")));

    const nanIssues = validateTimesheet({
      periodYm: "202612",
      todayIso: "2026-12-15",
      role: "CONSULTANT",
      action: "SAVE_DRAFT",
      lines: [{ workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: Number.NaN }],
      costObjects: boot.costObjects,
      serviceCodes: boot.serviceCodes,
      periodCutoff: boot.periodCutoffs.find((c) => c.periodYm === "202612") ?? null,
      poBudget: null,
      params: boot.systemParameters,
      country: "BE"
    });
    assert.ok(nanIssues.some((i) => i.rule === "R3" && i.severity === "ERROR"));

    const badPeriodIssues = validateTimesheet({
      periodYm: "202613",
      todayIso: "2026-12-15",
      role: "CONSULTANT",
      action: "SAVE_DRAFT",
      lines: [{ workDate: "2026-12-10", costObjectId: "co-1", serviceCode: "STD", hours: 8 }],
      costObjects: boot.costObjects,
      serviceCodes: boot.serviceCodes,
      periodCutoff: null,
      poBudget: null,
      params: boot.systemParameters,
      country: "BE"
    });
    assert.ok(badPeriodIssues.some((i) => i.rule === "R1" && i.severity === "ERROR"));

    // 3. Zero-hour Approver Edit must NOT fall back to submittedSnapshot in detail or Net-Delta export
    const tsDec = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-3", "202612");
    const rel = await adapter.releaseMonth({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-3",
      periodYm: "202612",
      expectedVersion: tsDec.header.version,
      actorId: "u-cons-3",
      actorRole: "CONSULTANT",
      lines: [{ workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 8 }]
    });
    const zeroApproved = await adapter.saveApproverEdits({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-3",
      periodYm: "202612",
      expectedVersion: rel.header.version,
      actorId: "u-lead-1",
      actorRole: "APPROVER",
      approveAfterSave: true,
      lines: []
    });
    assert.equal(zeroApproved.baseTotal, 0);
    assert.equal(zeroApproved.activeLines.length, 0);
    const zeroDelta = computeAccountingNetDelta("202612", [zeroApproved], [], boot.users, boot.costObjects, boot.serviceCodes);
    assert.equal(zeroDelta.length, 0);

    // 4. rejectMonth and requestCorrection must reject APPROVED timesheets
    await assert.rejects(() =>
      adapter.rejectMonth({
        tenantId: DEFAULT_TENANT_ID,
        userId: "u-cons-3",
        periodYm: "202612",
        expectedVersion: zeroApproved.header.version,
        actorId: "u-lead-1",
        actorRole: "APPROVER",
        comment: "Should not bypass R9"
      })
    );
    await assert.rejects(() =>
      adapter.requestCorrection({
        tenantId: DEFAULT_TENANT_ID,
        userId: "u-cons-3",
        periodYm: "202612",
        expectedVersion: zeroApproved.header.version,
        actorId: "u-cons-3",
        actorRole: "CONSULTANT",
        comment: "Cannot request correction on Approved"
      })
    );

    // 5. CSV formula injection neutralization & quoted EU decimals in parseBulkPoPaste
    const csv = exportLinesToCsv([
      {
        userId: "u-1",
        externalEmpId: "=CMD",
        employeeName: "+Evil, Name",
        periodYm: "202612",
        costObjectId: "co-1",
        costObjectCode: "@PRJ/1",
        serviceCode: "-STD",
        hours: 8,
        weightedHours: 8,
        lineType: "REGULAR",
        correctionPeriod: null
      }
    ]);
    assert.ok(csv.startsWith("\uFEFFPeriod;"));
    assert.ok(csv.includes(`"'=CMD";"'` + `+Evil, Name";"'@PRJ/1";"'-STD"`));

    const poPreview = parseBulkPoPaste(`EXT-1001,"184,50",PO-9991,L1`, boot.users, []);
    assert.equal(poPreview.matchedCount, 1);
    assert.equal(poPreview.rows[0].allocatedHours, 184.5);
    assert.equal(poPreview.rows[0].poNumber, "PO-9991");

    // 6. Real Ed25519 keypair cryptographic verification (VALID_COMMERCIAL, EXPIRED, SEAT_LIMIT_EXCEEDED)
    const kp = await globalThis.crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const spkiBuf = await globalThis.crypto.subtle.exportKey("spki", kp.publicKey);
    const pubB64 = Buffer.from(spkiBuf).toString("base64");
    const signPayload = async (payloadObj: Record<string, unknown>) => {
      const payloadB64Url = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
      const sigBuf = await globalThis.crypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, Buffer.from(payloadB64Url, "utf8"));
      return `TAKTSHEET-V1.${payloadB64Url}.${Buffer.from(sigBuf).toString("base64url")}`;
    };

    const validKey = await signPayload({
      licenseId: "LIC-TEST-001",
      customer: "Acme Corp",
      tier: "COMMERCIAL_ENTERPRISE",
      maxSeats: 50,
      features: ["WHITE_LABEL", "SSO_ENTRA"],
      issuedAt: "2026-01-01",
      expiresAt: "2027-12-31"
    });
    const validStatus = await verifyLicenseKey(validKey, 10, "2026-12-08", pubB64);
    assert.equal(validStatus.state, "VALID_COMMERCIAL");
    assert.deepEqual(validStatus.unlockedFeatures, ["WHITE_LABEL", "SSO_ENTRA"]);

    const expiredStatus = await verifyLicenseKey(validKey, 10, "2028-01-01", pubB64);
    assert.equal(expiredStatus.state, "EXPIRED");
    assert.deepEqual(expiredStatus.unlockedFeatures, []);

    const overSeatStatus = await verifyLicenseKey(validKey, 75, "2026-12-08", pubB64);
    assert.equal(overSeatStatus.state, "SEAT_LIMIT_EXCEEDED");
  });

  it("surfaces open tariff advisories on ApprovalWorklistRow and rejects invalid PO budget allocations", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });

    // Release Dec 2026 for u-cons-1 with STD booked on Saturday 2026-12-05 (R5 WARNING)
    const ts = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-1", "202612");
    await adapter.releaseMonth({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202612",
      expectedVersion: ts.header.version,
      actorId: "u-cons-1",
      actorRole: "CONSULTANT",
      lines: [
        { workDate: "2026-12-04", costObjectId: "co-1", serviceCode: "STD", hours: 8 },
        { workDate: "2026-12-05", costObjectId: "co-1", serviceCode: "STD", hours: 4 }
      ]
    });

    const rows = await adapter.listApprovals({ tenantId: DEFAULT_TENANT_ID, periodYm: "202612" });
    const elenaRow = rows.find((r) => r.userId === "u-cons-1");
    assert.ok(elenaRow);
    assert.equal(elenaRow.advisoryCount, 1);
    assert.equal(elenaRow.advisories.length, 1);
    assert.equal(elenaRow.advisories[0].rule, "R5");
    assert.equal(elenaRow.advisories[0].severity, "WARNING");

    // Approver corrects Saturday tariff from STD to SAT -> advisory clears
    await adapter.saveApproverEdits({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-1",
      periodYm: "202612",
      expectedVersion: elenaRow.version,
      actorId: "u-lead-1",
      actorRole: "APPROVER",
      lines: [
        { workDate: "2026-12-04", costObjectId: "co-1", serviceCode: "STD", hours: 8 },
        { workDate: "2026-12-05", costObjectId: "co-1", serviceCode: "SAT", hours: 4 }
      ]
    });

    const rowsAfterFix = await adapter.listApprovals({ tenantId: DEFAULT_TENANT_ID, periodYm: "202612" });
    const elenaFixed = rowsAfterFix.find((r) => r.userId === "u-cons-1");
    assert.ok(elenaFixed);
    assert.equal(elenaFixed.advisoryCount, 0);
    assert.equal(elenaFixed.advisories.length, 0);

    // PO budget validation: reject negative / NaN / Infinity, accept 0
    await assert.rejects(
      () => adapter.upsertPoBudget(DEFAULT_TENANT_ID, "u-cons-1", "202612", -10, "PO-2026-101", "L1", "u-admin-1"),
      /greater than or equal to 0/i
    );
    await assert.rejects(
      () => adapter.upsertPoBudget(DEFAULT_TENANT_ID, "u-cons-1", "202612", Number.NaN, "PO-2026-101", "L1", "u-admin-1"),
      /greater than or equal to 0/i
    );
    const zeroBudget = await adapter.upsertPoBudget(DEFAULT_TENANT_ID, "u-cons-1", "202612", 0, "PO-2026-101", "L1", "u-admin-1");
    assert.equal(zeroBudget.allocatedHours, 0);
  });

  it("tracks full Version History, supports reversible Restore, Traffic-Light Bulk Preview, and 1-Click Draft Undo", async () => {
    const adapter = new DemoStorageAdapter({ persistToBrowser: false });

    // 1. Seeded Version History for Lucas Nov 2026 (Consultant Release + Team Lead Approver Edit)
    const lucasVersions = await adapter.listTimesheetVersions(DEFAULT_TENANT_ID, "u-cons-2", "202611");
    assert.equal(lucasVersions.length, 2);
    assert.equal(lucasVersions[0].source, "APPROVER_EDIT");
    assert.equal(lucasVersions[1].source, "RELEASE");

    const lucasDetail = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-2", "202611");
    assert.ok(lucasDetail.fingerprint.length === 16);
    assert.equal(lucasDetail.lastModifiedByOther?.actorName, "Marc Willems");

    // 2. Approver restores Lucas's original v1 submission -> creates new RESTORE version (reversible!)
    const restored = await adapter.restoreTimesheetVersion({
      tenantId: DEFAULT_TENANT_ID,
      userId: "u-cons-2",
      periodYm: "202611",
      versionId: lucasVersions[1].id,
      expectedVersion: lucasDetail.header.version,
      actorId: "u-lead-1",
      actorRole: "APPROVER",
      note: "Revert Saturday recoding"
    });
    assert.equal(restored.fingerprint, lucasVersions[1].fingerprint);
    const lucasVersionsAfter = await adapter.listTimesheetVersions(DEFAULT_TENANT_ID, "u-cons-2", "202611");
    assert.equal(lucasVersionsAfter[0].source, "RESTORE");
    assert.equal(lucasVersionsAfter[0].sourceVersionNo, 1);

    // 3. Traffic-Light Preview: u-cons-1/202612 is ORANGE (existing Draft), u-cons-4/202612 is GREEN (empty), u-cons-1/202611 is RED (Approved)
    const preview = await adapter.previewBulkUpload(DEFAULT_TENANT_ID, "u-lead-1", "APPROVER", "SAVE_DRAFT", [
      { userId: "u-cons-1", periodYm: "202612", lines: [{ workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 6.705 }] },
      { userId: "u-cons-4", periodYm: "202612", lines: [{ workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 7.867 }] },
      { userId: "u-cons-1", periodYm: "202611", lines: [{ workDate: "2026-11-02", costObjectId: "co-1", serviceCode: "STD", hours: 8 }] }
    ]);
    assert.equal(preview.find((g) => g.userId === "u-cons-1" && g.periodYm === "202612")?.color, "ORANGE");
    assert.equal(preview.find((g) => g.userId === "u-cons-4" && g.periodYm === "202612")?.color, "GREEN");
    assert.equal(preview.find((g) => g.userId === "u-cons-1" && g.periodYm === "202611")?.color, "RED");

    // 4. Execute Draft bulk upload with explicit overwriteUserPeriods (only overwrite u-cons-4, skip u-cons-1 existing draft)
    const elenaBefore = await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-1", "202612");
    const bulkRes = await adapter.bulkUploadTimesheets({
      tenantId: DEFAULT_TENANT_ID,
      actorId: "u-lead-1",
      actorRole: "APPROVER",
      fileName: "dec-import.csv",
      targetAction: "SAVE_DRAFT",
      skipLockedMonths: true,
      overwriteUserPeriods: [],
      items: [
        { userId: "u-cons-1", periodYm: "202612", lines: [{ workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 6.705 }] },
        { userId: "u-cons-4", periodYm: "202612", lines: [{ workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 7.867 }] }
      ]
    });
    assert.ok(bulkRes.runId);
    assert.equal(bulkRes.importedCount, 1);
    assert.equal(bulkRes.skippedCount, 1);
    // Elena untouched, Thomas got exact 3-decimal 7.867 h
    assert.equal((await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-1", "202612")).baseTotal, elenaBefore.baseTotal);
    assert.equal((await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-4", "202612")).baseTotal, 7.867);

    // 5. 1-Click Undo of Draft Bulk Run restores Thomas back to 0 h
    const runs = await adapter.listBulkUploadRuns(DEFAULT_TENANT_ID);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].canUndo, true);
    const undone = await adapter.undoBulkUploadRun(DEFAULT_TENANT_ID, runs[0].id, "u-lead-1", "APPROVER");
    assert.equal(undone.status, "UNDONE");
    assert.equal(undone.canUndo, false);
    assert.equal((await adapter.getTimesheet(DEFAULT_TENANT_ID, "u-cons-4", "202612")).baseTotal, 0);

    // 6. Disabling allowApproverBulkUpload blocks Team Lead bulk uploads
    const params = await adapter.getSystemParameters(DEFAULT_TENANT_ID);
    await adapter.saveSystemParameters(DEFAULT_TENANT_ID, { ...params, allowApproverBulkUpload: false }, "u-admin-1");
    await assert.rejects(
      () =>
        adapter.bulkUploadTimesheets({
          tenantId: DEFAULT_TENANT_ID,
          actorId: "u-lead-1",
          actorRole: "APPROVER",
          targetAction: "SAVE_DRAFT",
          skipLockedMonths: true,
          items: [{ userId: "u-cons-4", periodYm: "202612", lines: [{ workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 8 }] }]
        }),
      /disabled by admin/i
    );
  });
});
