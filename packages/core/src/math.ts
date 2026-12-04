import type {
  CostObject,
  ServiceCode,
  SnapshotDiffEntry,
  TimesheetLine,
  TimesheetLineInput
} from "./types.js";

/** Fixed-precision 2-decimal rounding avoiding IEEE-754 drift */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getServiceWeightMap(serviceCodes: ServiceCode[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const sc of serviceCodes) {
    map.set(sc.code, sc.poWeight);
  }
  return map;
}

export function calcBaseHours(lines: Pick<TimesheetLineInput, "hours">[]): number {
  let sum = 0;
  for (const l of lines) {
    sum = round2(sum + round2(l.hours));
  }
  return sum;
}

export function calcWeightedHours(
  lines: Pick<TimesheetLineInput, "hours" | "serviceCode">[],
  serviceCodes: ServiceCode[]
): number {
  const weights = getServiceWeightMap(serviceCodes);
  let sum = 0;
  for (const l of lines) {
    const w = weights.get(l.serviceCode) ?? 1;
    sum = round2(sum + round2(round2(l.hours) * w));
  }
  return sum;
}

export function calcServiceTotals(
  lines: Pick<TimesheetLineInput, "hours" | "serviceCode">[],
  serviceCodes: ServiceCode[]
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const sc of serviceCodes) {
    totals[sc.code] = 0;
  }
  for (const l of lines) {
    totals[l.serviceCode] = round2((totals[l.serviceCode] ?? 0) + round2(l.hours));
  }
  return totals;
}

export function calcPoRemaining(allocatedHours: number | null, weightedTotal: number): number | null {
  if (allocatedHours === null || allocatedHours === undefined) return null;
  return round2(allocatedHours - weightedTotal);
}

export function getPoHealthStatus(
  poRemaining: number | null,
  lowPoWarnHours: number
): "OK" | "LOW" | "EXCEEDED" | "NONE" {
  if (poRemaining === null) return "NONE";
  if (poRemaining < -0.005) return "EXCEEDED";
  if (poRemaining < lowPoWarnHours) return "LOW";
  return "OK";
}

export function computeSnapshotDiff(
  submittedSnapshot: TimesheetLine[],
  workingLines: TimesheetLine[],
  costObjects: CostObject[]
): SnapshotDiffEntry[] {
  const coMap = new Map(costObjects.map((c) => [c.id, c]));
  const map = new Map<string, { costObjectId: string; serviceCode: string; workDate: string; sub: number; wrk: number }>();

  const makeKey = (l: TimesheetLineInput) => `${l.costObjectId}|${l.serviceCode}|${l.workDate}`;

  for (const l of submittedSnapshot) {
    if (l.hours === 0) continue;
    const k = makeKey(l);
    const cur = map.get(k) ?? { costObjectId: l.costObjectId, serviceCode: l.serviceCode, workDate: l.workDate, sub: 0, wrk: 0 };
    cur.sub = round2(cur.sub + l.hours);
    map.set(k, cur);
  }

  for (const l of workingLines) {
    if (l.hours === 0) continue;
    const k = makeKey(l);
    const cur = map.get(k) ?? { costObjectId: l.costObjectId, serviceCode: l.serviceCode, workDate: l.workDate, sub: 0, wrk: 0 };
    cur.wrk = round2(cur.wrk + l.hours);
    map.set(k, cur);
  }

  const diffs: SnapshotDiffEntry[] = [];
  for (const [key, item] of map.entries()) {
    const delta = round2(item.wrk - item.sub);
    if (Math.abs(delta) > 0.005) {
      const co = coMap.get(item.costObjectId);
      diffs.push({
        key,
        costObjectId: item.costObjectId,
        costObjectCode: co ? (co.subCode ? `${co.code} / ${co.subCode}` : co.code) : item.costObjectId,
        costObjectLabel: co?.label ?? "Unknown object",
        serviceCode: item.serviceCode,
        workDate: item.workDate,
        submittedHours: item.sub,
        workingHours: item.wrk,
        deltaHours: delta
      });
    }
  }

  return diffs.sort((a, b) => a.workDate.localeCompare(b.workDate) || a.costObjectCode.localeCompare(b.costObjectCode));
}
