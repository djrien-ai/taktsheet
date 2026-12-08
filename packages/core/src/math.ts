import type {
  CostObject,
  ServiceCode,
  SnapshotDiffEntry,
  TimesheetLine,
  TimesheetLineInput
} from "./types.js";

/** Fixed-precision symmetric 2-decimal rounding avoiding IEEE-754 drift */
export function round2(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const sign = value < 0 ? -1 : 1;
  const res = (sign * Math.round((Math.abs(value) + Number.EPSILON) * 100)) / 100;
  return res === 0 ? 0 : res;
}

export function normalizeCorrectionPeriod(cp?: string | null): string | null {
  if (!cp) return null;
  const trimmed = cp.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function formatCompactHours(value: number): string {
  const r = round2(value);
  if (r === 0) return "0";
  if (Number.isInteger(r)) return String(r);
  return r.toFixed(2).replace(/0$/, "");
}

export interface ParsedHoursResult {
  ok: boolean;
  empty: boolean;
  value: number;
  normalized: string;
  convertedFromHm: boolean;
  error: string;
}

/**
 * Watertight day hours parser supporting:
 * - Empty input -> 0 (empty: true)
 * - Strict decimals with dot or EU comma ("8", "7.5", "7,6", ".5", ",5", "0.25")
 * - Strict hours+minutes with ":", "u", or "h" separator and EXACTLY 2 minute digits 00..59 ("7:30", "7:52", "7u52", "7h30m", "0:45")
 * - Whole hours with "u" or "h" suffix ("8h", "7u")
 * Rejects malformed, negative, or ambiguous values with a clear error message.
 */
export function parseDayHoursInput(raw: string | number): ParsedHoursResult {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return {
        ok: false,
        empty: false,
        value: 0,
        normalized: "",
        convertedFromHm: false,
        error: "Enter a valid number of hours (e.g. 7.5 or 7:30)."
      };
    }
    if (raw < 0) {
      return {
        ok: false,
        empty: false,
        value: 0,
        normalized: "",
        convertedFromHm: false,
        error: "Negative hours are not allowed."
      };
    }
    if (raw > 1_000_000) {
      return {
        ok: false,
        empty: false,
        value: 0,
        normalized: "",
        convertedFromHm: false,
        error: `Hours value "${raw}" is out of range.`
      };
    }
    const value = round2(raw);
    if (value === 0) {
      return { ok: true, empty: true, value: 0, normalized: "", convertedFromHm: false, error: "" };
    }
    return {
      ok: true,
      empty: false,
      value,
      normalized: formatCompactHours(value),
      convertedFromHm: false,
      error: ""
    };
  }

  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, empty: true, value: 0, normalized: "", convertedFromHm: false, error: "" };
  }

  if (trimmed.startsWith("-")) {
    return {
      ok: false,
      empty: false,
      value: 0,
      normalized: "",
      convertedFromHm: false,
      error: "Negative hours are not allowed."
    };
  }

  // Whole hours with h or u suffix (e.g. "8h", "7u")
  const wholeUnitMatch = /^(\d+)[hu]$/i.exec(trimmed);
  if (wholeUnitMatch) {
    const hours = Number.parseInt(wholeUnitMatch[1], 10);
    if (!Number.isFinite(hours) || hours > 1_000_000) {
      return {
        ok: false,
        empty: false,
        value: 0,
        normalized: "",
        convertedFromHm: false,
        error: `Hours value "${trimmed}" is out of range.`
      };
    }
    const value = round2(hours);
    return {
      ok: true,
      empty: false,
      value,
      normalized: formatCompactHours(value),
      convertedFromHm: false,
      error: ""
    };
  }

  // Hours + minutes with :, u, or h separator and optional trailing m (strictly 2 minute digits 00..59)
  const hmMatch = /^(\d+)([:uh])(\d+)(m?)$/i.exec(trimmed);
  if (hmMatch) {
    const [, hStr, sep, mStr, mSuffix] = hmMatch;
    if (sep === ":" && mSuffix) {
      return {
        ok: false,
        empty: false,
        value: 0,
        normalized: "",
        convertedFromHm: false,
        error: `Invalid hours format "${trimmed}". Use 7:30 or 7h30m.`
      };
    }
    if (mStr.length !== 2) {
      return {
        ok: false,
        empty: false,
        value: 0,
        normalized: "",
        convertedFromHm: false,
        error: `Minutes must have exactly 2 digits (00 to 59), e.g. ${hStr}:05 or ${hStr}:30.`
      };
    }
    const mins = Number.parseInt(mStr, 10);
    if (mins < 0 || mins > 59) {
      return {
        ok: false,
        empty: false,
        value: 0,
        normalized: "",
        convertedFromHm: false,
        error: `Minutes must be between 00 and 59 (got "${mStr}").`
      };
    }
    const hours = Number.parseInt(hStr, 10);
    if (!Number.isFinite(hours) || hours > 1_000_000) {
      return {
        ok: false,
        empty: false,
        value: 0,
        normalized: "",
        convertedFromHm: false,
        error: `Hours value "${trimmed}" is out of range.`
      };
    }
    const value = round2(hours + mins / 60);
    return {
      ok: true,
      empty: false,
      value,
      normalized: formatCompactHours(value),
      convertedFromHm: true,
      error: ""
    };
  }

  // Strict decimal with dot or EU comma ("8", "7.5", "7,6", ".5", ",5", "0.25")
  if (/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(trimmed)) {
    const num = Number(trimmed.replace(",", "."));
    if (Number.isFinite(num) && num >= 0 && num <= 1_000_000) {
      const value = round2(num);
      return {
        ok: true,
        empty: false,
        value,
        normalized: formatCompactHours(value),
        convertedFromHm: false,
        error: ""
      };
    }
  }

  return {
    ok: false,
    empty: false,
    value: 0,
    normalized: "",
    convertedFromHm: false,
    error: `Invalid hours "${trimmed}". Use decimal (7.5 / 7,5) or hh:mm (7:30 / 7u52 / 7h30m).`
  };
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
  const map = new Map<
    string,
    { costObjectId: string; serviceCode: string; workDate: string; correctionPeriod: string | null; sub: number; wrk: number }
  >();

  const makeKey = (l: TimesheetLineInput) =>
    `${l.costObjectId}|${l.serviceCode}|${l.workDate}|${normalizeCorrectionPeriod(l.correctionPeriod) ?? ""}`;

  for (const l of submittedSnapshot) {
    if (l.hours === 0) continue;
    const cp = normalizeCorrectionPeriod(l.correctionPeriod);
    const k = makeKey(l);
    const cur = map.get(k) ?? {
      costObjectId: l.costObjectId,
      serviceCode: l.serviceCode,
      workDate: l.workDate,
      correctionPeriod: cp,
      sub: 0,
      wrk: 0
    };
    cur.sub = round2(cur.sub + l.hours);
    map.set(k, cur);
  }

  for (const l of workingLines) {
    if (l.hours === 0) continue;
    const cp = normalizeCorrectionPeriod(l.correctionPeriod);
    const k = makeKey(l);
    const cur = map.get(k) ?? {
      costObjectId: l.costObjectId,
      serviceCode: l.serviceCode,
      workDate: l.workDate,
      correctionPeriod: cp,
      sub: 0,
      wrk: 0
    };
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
        deltaHours: delta,
        correctionPeriod: item.correctionPeriod
      });
    }
  }

  return diffs.sort(
    (a, b) =>
      a.workDate.localeCompare(b.workDate) ||
      a.costObjectCode.localeCompare(b.costObjectCode) ||
      (a.correctionPeriod ?? "").localeCompare(b.correctionPeriod ?? "")
  );
}
