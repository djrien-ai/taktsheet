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
  ValidationFailedError
} from "./index.js";

describe("@taktsheet/core deterministic engine", () => {
  it("computes Belgian public holidays and working-day cutoffs accurately", () => {
    const holidays = getPublicHolidays(2026, "BE");
    assert.equal(holidays["2026-07-21"], "Belgian National Day");
    assert.equal(holidays["2026-11-11"], "Armistice Day");
    assert.equal(holidays["2026-12-25"], "Christmas Day");

    // Dec 2026 -> Jan 2027: Jan 1 is holiday (Fri), Jan 2-3 weekend -> 1st working day Jan 4, 2nd Jan 5, 3rd Jan 6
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
    // 10*1.0 + 4*1.5 + 2*2.0 + 8*0.0 = 20.0
    assert.equal(weighted, 20);

    // Elena Dec 2026 has 176h PO budget -> try releasing 180 weighted hours (should fail R6!)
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
    assert.equal(diffs.length, 2); // -4h STD and +4h SAT on 2026-11-14

    // Stale version MUST trigger ConcurrencyConflictError (HTTP 409)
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

    // Before changes: Jonas (128h) is approved & unexported; Elena (160h) was already exported in Batch 1
    const initialDelta = await adapter.previewAccountingExport(DEFAULT_TENANT_ID, "202611");
    assert.equal(initialDelta.length, 1);
    assert.equal(initialDelta[0].externalEmpId, "EXT-1006");
    assert.equal(initialDelta[0].hours, 128);

    // Unlock Elena (already exported 120h co-1 + 40h co-2), edit +4h SAT on co-2, re-approve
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
});
