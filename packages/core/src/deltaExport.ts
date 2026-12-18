import { getServiceWeightMap, normalizeCorrectionPeriod, round3 } from "./math.js";
import type {
  CostObject,
  ExportBatch,
  ExportBatchLine,
  ServiceCode,
  TimesheetDetail,
  User
} from "./types.js";

interface NetDeltaKey {
  userId: string;
  costObjectId: string;
  serviceCode: string;
  correctionPeriod: string | null;
}

interface NetDeltaAccumulator extends NetDeltaKey {
  hours: number;
  weightedHours: number;
}

function makeDeltaKey(k: NetDeltaKey): string {
  return JSON.stringify([k.userId, k.costObjectId, k.serviceCode, k.correctionPeriod ?? ""]);
}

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

  const exportedTotals = new Map<string, NetDeltaAccumulator>();
  for (const batch of previousBatches) {
    if (batch.periodYm !== periodYm) continue;
    for (const line of batch.lines) {
      const cp = normalizeCorrectionPeriod(line.correctionPeriod);
      const keyObj: NetDeltaKey = {
        userId: line.userId,
        costObjectId: line.costObjectId,
        serviceCode: line.serviceCode,
        correctionPeriod: cp
      };
      const k = makeDeltaKey(keyObj);
      const prev = exportedTotals.get(k) ?? { ...keyObj, hours: 0, weightedHours: 0 };
      prev.hours = round3(prev.hours + line.hours);
      prev.weightedHours = round3(prev.weightedHours + line.weightedHours);
      exportedTotals.set(k, prev);
    }
  }

  const currentApprovedTotals = new Map<string, NetDeltaAccumulator>();
  for (const ts of approvedTimesheets) {
    if (ts.header.periodYm !== periodYm || ts.header.status !== "APPROVED") continue;
    const sourceLines = ts.header.editedByApprover
      ? ts.workingLines
      : ts.workingLines.length > 0
        ? ts.workingLines
        : ts.activeLines;
    for (const line of sourceLines) {
      if (line.hours === 0) continue;
      const cp = normalizeCorrectionPeriod(line.correctionPeriod);
      const keyObj: NetDeltaKey = {
        userId: ts.header.userId,
        costObjectId: line.costObjectId,
        serviceCode: line.serviceCode,
        correctionPeriod: cp
      };
      const k = makeDeltaKey(keyObj);
      const w = weights.get(line.serviceCode) ?? 1;
      const prev = currentApprovedTotals.get(k) ?? { ...keyObj, hours: 0, weightedHours: 0 };
      prev.hours = round3(prev.hours + round3(line.hours));
      prev.weightedHours = round3(prev.weightedHours + round3(round3(line.hours) * w));
      currentApprovedTotals.set(k, prev);
    }
  }

  const allKeys = new Set([...exportedTotals.keys(), ...currentApprovedTotals.keys()]);
  const deltas: ExportBatchLine[] = [];

  for (const key of allKeys) {
    const prevAcc = exportedTotals.get(key);
    const currAcc = currentApprovedTotals.get(key);
    const meta = currAcc ?? prevAcc!;
    const prev = prevAcc?.hours ?? 0;
    const curr = currAcc?.hours ?? 0;
    const diff = round3(curr - prev);
    const prevWeighted = prevAcc?.weightedHours ?? 0;
    const currWeighted = currAcc?.weightedHours ?? 0;
    const diffWeighted = round3(currWeighted - prevWeighted);
    if (Math.abs(diff) < 0.0005 && Math.abs(diffWeighted) < 0.0005) continue;

    const { userId, costObjectId, serviceCode, correctionPeriod } = meta;
    const user = userMap.get(userId);
    const co = coMap.get(costObjectId);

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
      weightedHours: diffWeighted,
      lineType,
      correctionPeriod
    });
  }

  return deltas.sort(
    (a, b) =>
      a.externalEmpId.localeCompare(b.externalEmpId) ||
      a.costObjectCode.localeCompare(b.costObjectCode) ||
      a.serviceCode.localeCompare(b.serviceCode) ||
      (a.correctionPeriod ?? "").localeCompare(b.correctionPeriod ?? "")
  );
}

/** Neutralizes spreadsheet formula injection (=, +, -, @, TAB, CR) and safely CSV-quotes text cells */
function csvSafeQuotedCell(raw: string): string {
  const cleaned = raw.replace(/\r?\n/g, " ");
  const neutralized = /^[=+\-@\t\r]/.test(cleaned) ? `'${cleaned}` : cleaned;
  return `"${neutralized.replace(/"/g, '""')}"`;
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
    "PostingType",
    "CorrectionPeriod"
  ].join(";");

  const body = lines.map((l) =>
    [
      l.periodYm,
      csvSafeQuotedCell(l.externalEmpId),
      csvSafeQuotedCell(l.employeeName),
      csvSafeQuotedCell(l.costObjectCode),
      csvSafeQuotedCell(l.serviceCode),
      l.hours.toFixed(2),
      l.weightedHours.toFixed(2),
      l.lineType,
      l.correctionPeriod ?? ""
    ].join(";")
  );

  return `\uFEFF${[header, ...body].join("\n")}`;
}
