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

/** Fixed-precision symmetric 3-decimal rounding avoiding IEEE-754 drift */
export function round3(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const sign = value < 0 ? -1 : 1;
  const res = (sign * Math.round((Math.abs(value) + Number.EPSILON) * 1000)) / 1000;
  return res === 0 ? 0 : res;
}

/** True when the 3rd decimal place is non-zero (e.g. 6.705, 7.867) */
export function hasThirdDecimal(value: number): boolean {
  const r3 = round3(value);
  return Math.abs(r3 - round2(r3)) > 0.0004;
}

/** Display 2 decimals by default with exact 3-decimal tooltip when 3rd decimal is non-zero */
export function formatDisplayHours(value: number): { text: string; exact: string; has3rd: boolean } {
  const r3 = round3(value);
  const has3rd = hasThirdDecimal(r3);
  return {
    text: round2(r3).toFixed(2),
    exact: r3.toFixed(3),
    has3rd
  };
}

export function normalizeCorrectionPeriod(cp?: string | null): string | null {
  if (!cp) return null;
  const trimmed = cp.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Compact 2-decimal display for spreadsheet cells (e.g. 8, 7.5, 7.87) */
export function formatCompactHours(value: number): string {
  const r = round2(round3(value));
  if (r === 0) return "0";
  if (Number.isInteger(r)) return String(r);
  return r.toFixed(2).replace(/0$/, "");
}

/** Compact 3-decimal display preserving exact 3rd decimal when non-zero (e.g. 8, 7.5, 6.705) */
export function formatCompact3Hours(value: number): string {
  const r = round3(value);
  if (r === 0) return "0";
  if (Number.isInteger(r)) return String(r);
  return r.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

/** Deterministic content fingerprint for timesheet lines (works identically in browser & Node) */
export function computeLinesFingerprint(
  lines: Pick<TimesheetLineInput, "workDate" | "costObjectId" | "serviceCode" | "hours" | "correctionPeriod">[]
): string {
  const aggregated = new Map<string, number>();
  for (const l of lines) {
    const h = round3(l.hours);
    if (Math.abs(h) < 0.0005) continue;
    const key = `${l.workDate}|${l.costObjectId}|${l.serviceCode}|${normalizeCorrectionPeriod(l.correctionPeriod) ?? ""}`;
    aggregated.set(key, round3((aggregated.get(key) ?? 0) + h));
  }
  const canonical = [...aggregated.entries()]
    .filter(([, h]) => Math.abs(h) >= 0.0005)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, h]) => `${k}=${h.toFixed(3)}`)
    .join(";");

  // Dual 32-bit FNV-1a hash -> 16-char uppercase hex digest
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i++) {
    const c = canonical.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`.toUpperCase();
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
    const value = round3(raw);
    if (value === 0) {
      return { ok: true, empty: true, value: 0, normalized: "", convertedFromHm: false, error: "" };
    }
    return {
      ok: true,
      empty: false,
      value,
      normalized: formatCompact3Hours(value),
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
    const value = round3(hours + mins / 60);
    return {
      ok: true,
      empty: false,
      value,
      normalized: formatCompact3Hours(value),
      convertedFromHm: true,
      error: ""
    };
  }

  // Strict decimal with dot or EU comma ("8", "7.5", "7,6", ".5", ",5", "6.705") - up to 3 decimals preserved; 4+ rejected
  const decMatch = /^(?:(\d+)(?:[.,](\d+))?|[.,](\d+))$/.exec(trimmed);
  if (decMatch) {
    const frac = decMatch[2] ?? decMatch[3] ?? "";
    if (frac.length > 3) {
      return {
        ok: false,
        empty: false,
        value: 0,
        normalized: "",
        convertedFromHm: false,
        error: `Up to 3 decimal places are allowed (got "${trimmed}").`
      };
    }
    const num = Number(trimmed.replace(",", "."));
    if (Number.isFinite(num) && num >= 0 && num <= 1_000_000) {
      const value = round3(num);
      return {
        ok: true,
        empty: false,
        value,
        normalized: formatCompact3Hours(value),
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
    sum = round3(sum + round3(l.hours));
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
    sum = round3(sum + round3(round3(l.hours) * w));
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
    totals[l.serviceCode] = round3((totals[l.serviceCode] ?? 0) + round3(l.hours));
  }
  return totals;
}

export function calcPoRemaining(allocatedHours: number | null, weightedTotal: number): number | null {
  if (allocatedHours === null || allocatedHours === undefined) return null;
  return round3(round3(allocatedHours) - round3(weightedTotal));
}

export function getPoHealthStatus(
  poRemaining: number | null,
  lowPoWarnHours: number
): "OK" | "LOW" | "EXCEEDED" | "NONE" {
  if (poRemaining === null) return "NONE";
  if (poRemaining < -0.0005) return "EXCEEDED";
  if (poRemaining < lowPoWarnHours) return "LOW";
  return "OK";
}

export function computeSnapshotDiff(
  submittedSnapshot: TimesheetLineInput[],
  workingLines: TimesheetLineInput[],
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
    const h = round3(l.hours);
    if (h === 0) continue;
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
    cur.sub = round3(cur.sub + h);
    map.set(k, cur);
  }

  for (const l of workingLines) {
    const h = round3(l.hours);
    if (h === 0) continue;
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
    cur.wrk = round3(cur.wrk + h);
    map.set(k, cur);
  }

  const diffs: SnapshotDiffEntry[] = [];
  for (const [key, item] of map.entries()) {
    const delta = round3(item.wrk - item.sub);
    if (Math.abs(delta) > 0.0005) {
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
