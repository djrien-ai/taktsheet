import { getServiceWeightMap, round2 } from "./math.js";
import type {
  CostObject,
  ExportBatch,
  ExportBatchLine,
  ServiceCode,
  TimesheetDetail,
  User
} from "./types.js";

/**
 * Computes exact net-delta accounting lines for all APPROVED timesheets in a period
 * compared against all previously exported batches for that same period.
 * Guarantees zero double-billing when a previously exported month is unlocked & re-approved.
 */
export function computeAccountingNetDelta(
  periodYm: string,
  approvedTimesheets: TimesheetDetail[],
  previousBatches: ExportBatch[],
  users: User[],
  costObjects: CostObject[],
  serviceCodes: ServiceCode[]
): ExportBatchLine[] {
  const userMap = new Map(users.map((u) => [u.id, u]));
  const coMap = new Map(costObjects.map((c) => [c.id, c]));
  const weights = getServiceWeightMap(serviceCodes);

  // Key: userId|costObjectId|serviceCode
  const exportedTotals = new Map<string, number>();
  for (const batch of previousBatches) {
    if (batch.periodYm !== periodYm) continue;
    for (const line of batch.lines) {
      const k = `${line.userId}|${line.costObjectId}|${line.serviceCode}`;
      exportedTotals.set(k, round2((exportedTotals.get(k) ?? 0) + line.hours));
    }
  }

  const currentApprovedTotals = new Map<string, number>();
  for (const ts of approvedTimesheets) {
    if (ts.header.periodYm !== periodYm || ts.header.status !== "APPROVED") continue;
    const sourceLines = ts.workingLines.length > 0 ? ts.workingLines : ts.activeLines;
    for (const line of sourceLines) {
      if (line.hours === 0) continue;
      const k = `${ts.header.userId}|${line.costObjectId}|${line.serviceCode}`;
      currentApprovedTotals.set(k, round2((currentApprovedTotals.get(k) ?? 0) + line.hours));
    }
  }

  const allKeys = new Set([...exportedTotals.keys(), ...currentApprovedTotals.keys()]);
  const deltas: ExportBatchLine[] = [];

  for (const key of allKeys) {
    const prev = exportedTotals.get(key) ?? 0;
    const curr = currentApprovedTotals.get(key) ?? 0;
    const diff = round2(curr - prev);
    if (Math.abs(diff) < 0.005) continue;

    const [userId, costObjectId, serviceCode] = key.split("|");
    const user = userMap.get(userId);
    const co = coMap.get(costObjectId);
    const weight = weights.get(serviceCode) ?? 1;

    let lineType: ExportBatchLine["lineType"] = "REGULAR";
    if (prev > 0 && diff < 0) lineType = "REVERSAL";
    else if (prev > 0 && diff > 0) lineType = "ADJUSTMENT";

    deltas.push({
      userId,
      externalEmpId: user?.externalEmpId ?? userId,
      employeeName: user?.fullName ?? "Unknown",
      periodYm,
      costObjectId,
      costObjectCode: co ? (co.subCode ? `${co.code}/${co.subCode}` : co.code) : costObjectId,
      serviceCode,
      hours: diff,
      weightedHours: round2(diff * weight),
      lineType
    });
  }

  return deltas.sort(
    (a, b) =>
      a.externalEmpId.localeCompare(b.externalEmpId) ||
      a.costObjectCode.localeCompare(b.costObjectCode) ||
      a.serviceCode.localeCompare(b.serviceCode)
  );
}

export function exportLinesToCsv(lines: ExportBatchLine[]): string {
  const header = [
    "Period",
    "EmployeeID",
    "EmployeeName",
    "CostObject",
    "ServiceCode",
    "DeltaHours",
    "WeightedPOHours",
    "PostingType"
  ].join(";");

  const body = lines.map((l) =>
    [
      l.periodYm,
      l.externalEmpId,
      `"${l.employeeName.replace(/"/g, '""')}"`,
      `"${l.costObjectCode.replace(/"/g, '""')}"`,
      l.serviceCode,
      l.hours.toFixed(2),
      l.weightedHours.toFixed(2),
      l.lineType
    ].join(";")
  );

  return [header, ...body].join("\n");
}
