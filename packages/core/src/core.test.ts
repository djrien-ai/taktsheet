import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calcWeightedHours,
  computeSnapshotDiff,
  ConcurrencyConflictError,
  DEFAULT_TENANT_ID,
  DemoStorageAdapter,
  getPublicHolidays,
  parseBulkPoPaste,
  proposeWorkingDayCutoffs,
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
});
