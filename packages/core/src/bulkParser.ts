import { getDaysInMonth } from "./holidays.js";
import { normalizeCorrectionPeriod, parseDayHoursInput, round2 } from "./math.js";
import type {
  BulkImportPreview,
  BulkImportPreviewRow,
  BulkTimesheetGroup,
  BulkTimesheetLineError,
  BulkTimesheetPreview,
  BulkTimesheetTemplateType,
  CostObject,
  PoBudget,
  ServiceCode,
  TimesheetLineInput,
  User
} from "./types.js";

function detectDelimiter(sampleLines: string[]): string {
  const joined = sampleLines
    .slice(0, 5)
    .map((l) => l.replace(/"(?:""|[^"])*"/g, ""))
    .join("\n");
  const tabs = (joined.match(/\t/g) ?? []).length;
  const semis = (joined.match(/;/g) ?? []).length;
  const commas = (joined.match(/,/g) ?? []).length;
  if (tabs >= semis && tabs >= commas && tabs > 0) return "\t";
  if (semis >= commas && semis > 0) return ";";
  return ",";
}

function parseLocalizedNumber(raw: string): number {
  const cleaned = raw.trim().replace(/\s+/g, "");
  if (!cleaned) return Number.NaN;
  // Support both "378,50" (EU) and "378.50" (US) and "1.250,50"
  let normalized = cleaned;
  if (cleaned.includes(",") && cleaned.includes(".")) {
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      normalized = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (cleaned.includes(",")) {
    normalized = cleaned.replace(",", ".");
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? round2(n) : Number.NaN;
}

export function parseBulkPoPaste(
  rawText: string,
  users: User[],
  existingBudgets: PoBudget[]
): BulkImportPreview {
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) {
    return {
      delimiter: "\t",
      totalRows: 0,
      matchedCount: 0,
      newCount: 0,
      updateCount: 0,
      unknownCount: 0,
      duplicateCount: 0,
      invalidCount: 0,
      rows: []
    };
  }

  const delimiter = detectDelimiter(rawLines);
  const userByEmpId = new Map(users.map((u) => [u.externalEmpId.toUpperCase(), u]));
  const budgetByUserId = new Map(existingBudgets.map((b) => [b.userId, b]));

  const rows: BulkImportPreviewRow[] = [];
  const seenEmpIds = new Set<string>();

  rawLines.forEach((line, idx) => {
    const parts = splitDelimitedLine(line, delimiter);
    const empRaw = parts[0] ?? "";
    const hoursRaw = parts[1] ?? "";
    const poNumber = parts[2] ?? "";
    const poItem = parts[3] ?? "00010";

    const parsedHours = parseLocalizedNumber(hoursRaw);

    // Auto-skip header row if first row has non-numeric hours
    if (idx === 0 && Number.isNaN(parsedHours)) {
      return;
    }

    const empKey = empRaw.toUpperCase();
    if (!empKey || Number.isNaN(parsedHours) || parsedHours < 0) {
      rows.push({
        lineNumber: idx + 1,
        externalEmpId: empRaw,
        allocatedHours: 0,
        poNumber,
        poItem,
        status: "INVALID",
        error: Number.isNaN(parsedHours) ? `Invalid hours value "${hoursRaw}"` : "Hours must be >= 0"
      });
      return;
    }

    if (seenEmpIds.has(empKey)) {
      rows.push({
        lineNumber: idx + 1,
        externalEmpId: empRaw,
        allocatedHours: parsedHours,
        poNumber,
        poItem,
        status: "DUPLICATE",
        error: `Duplicate Employee ID "${empRaw}" in pasted batch`
      });
      return;
    }
    seenEmpIds.add(empKey);

    const user = userByEmpId.get(empKey);
    if (!user) {
      rows.push({
        lineNumber: idx + 1,
        externalEmpId: empRaw,
        allocatedHours: parsedHours,
        poNumber,
        poItem,
        status: "UNKNOWN_USER",
        error: `No active user matches Employee ID "${empRaw}"`
      });
      return;
    }

    const existing = budgetByUserId.get(user.id);
    rows.push({
      lineNumber: idx + 1,
      externalEmpId: user.externalEmpId,
      allocatedHours: parsedHours,
      poNumber: poNumber || existing?.poNumber || `PO-2026-${user.externalEmpId}`,
      poItem: poItem || existing?.poItem || "00010",
      status: existing ? "UPDATE" : "NEW",
      userId: user.id,
      employeeName: user.fullName,
      previousHours: existing ? existing.allocatedHours : null
    });
  });

  const newCount = rows.filter((r) => r.status === "NEW").length;
  const updateCount = rows.filter((r) => r.status === "UPDATE").length;
  const unknownCount = rows.filter((r) => r.status === "UNKNOWN_USER").length;
  const duplicateCount = rows.filter((r) => r.status === "DUPLICATE").length;
  const invalidCount = rows.filter((r) => r.status === "INVALID").length;

  return {
    delimiter: delimiter === "\t" ? "TAB (Excel)" : delimiter,
    totalRows: rows.length,
    matchedCount: newCount + updateCount,
    newCount,
    updateCount,
    unknownCount,
    duplicateCount,
    invalidCount,
    rows
  };
}

/** Splits a single CSV/TSV line respecting quoted fields and escaped quotes ("") */
function splitDelimitedLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function isValidCalendarDate(year: number, month1: number, day: number): boolean {
  if (year < 2000 || year > 2100 || month1 < 1 || month1 > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month1 - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month1 && d.getUTCDate() === day;
}

function parseFlexibleDate(raw: string): { isoDate: string; periodYm: string } | null {
  const s = raw.trim();
  // YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    return {
      isoDate: `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`,
      periodYm: `${isoMatch[1]}${isoMatch[2]}`
    };
  }
  // DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY (also single-digit day/month)
  const euMatch = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (euMatch) {
    const d = Number(euMatch[1]);
    const m = Number(euMatch[2]);
    const y = Number(euMatch[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    const dd = String(d).padStart(2, "0");
    const mm = String(m).padStart(2, "0");
    return {
      isoDate: `${euMatch[3]}-${mm}-${dd}`,
      periodYm: `${euMatch[3]}${mm}`
    };
  }
  return null;
}

function isValidYm(raw: string): boolean {
  if (!/^\d{6}$/.test(raw)) return false;
  const m = Number(raw.slice(4, 6));
  return m >= 1 && m <= 12;
}

function normalizeCostObjectKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ");
}

function buildCostObjectLookup(costObjects: CostObject[]): Map<string, CostObject> {
  const map = new Map<string, CostObject>();
  const codeCount = new Map<string, number>();
  for (const co of costObjects) {
    const base = co.code.trim().toUpperCase();
    codeCount.set(base, (codeCount.get(base) ?? 0) + 1);
  }
  // Process CLOSED objects first so ACTIVE objects always win on ambiguous code keys
  const ordered = [...costObjects].sort((a, b) => (a.status === "ACTIVE" ? 1 : 0) - (b.status === "ACTIVE" ? 1 : 0));
  for (const co of ordered) {
    map.set(co.id.toUpperCase(), co);
    const fullSlash = co.subCode ? normalizeCostObjectKey(`${co.code}/${co.subCode}`) : normalizeCostObjectKey(co.code);
    map.set(fullSlash, co);
    if (co.subCode) {
      map.set(normalizeCostObjectKey(`${co.code}-${co.subCode}`), co);
      map.set(normalizeCostObjectKey(`${co.code} ${co.subCode}`), co);
    }
    const base = co.code.trim().toUpperCase();
    if (!co.subCode || codeCount.get(base) === 1) {
      map.set(base, co);
    }
  }
  return map;
}

function looksLikeHeaderRow(parts: string[]): boolean {
  const rawC1 = (parts[1] ?? "").trim();
  if (parseFlexibleDate(rawC1) !== null || isValidYm(rawC1)) {
    return false;
  }
  const c0 = (parts[0] ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const c1 = rawC1.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    c0.includes("employee") ||
    c0.includes("empid") ||
    c0 === "user" ||
    c0 === "consultant" ||
    c1 === "date" ||
    c1 === "workdate" ||
    c1 === "period" ||
    c1 === "periody" ||
    c1 === "periodym"
  );
}

/**
 * Pure parser for Admin Bulk Timesheet CSV / Excel paste.
 * Supports:
 * 1) Daily Template: EmployeeID ; Date (YYYY-MM-DD or DD/MM/YYYY) ; CostObjectCode ; Tariff ; Hours ; CorrectionPeriod (opt YYYYMM)
 * 2) Monthly Matrix Template: EmployeeID ; Period (YYYYMM) ; CostObjectCode ; Tariff ; CorrectionPeriod (opt) ; D01 ; D02 ; ... ; D31
 */
export function parseBulkTimesheetPaste(
  rawText: string,
  users: User[],
  costObjects: CostObject[],
  serviceCodes: ServiceCode[]
): BulkTimesheetPreview {
  const cleanedText = rawText.replace(/^\uFEFF/, "");
  const rawLines = cleanedText
    .split(/\r?\n/)
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l.trim().length > 0);

  if (rawLines.length === 0) {
    return {
      templateType: "UNKNOWN",
      delimiter: ";",
      totalDataRows: 0,
      validGroupCount: 0,
      errorGroupCount: 0,
      globalErrors: [],
      groups: []
    };
  }

  const delimiter = detectDelimiter(rawLines);
  const parsedRows = rawLines.map((line, i) => ({
    lineNumber: i + 1,
    parts: splitDelimitedLine(line, delimiter)
  }));

  const hasHeader = looksLikeHeaderRow(parsedRows[0].parts);
  const headerParts = hasHeader ? parsedRows[0].parts : [];
  const dataRows = hasHeader ? parsedRows.slice(1) : parsedRows;

  // Detect template type: MONTHLY_MATRIX vs DAILY
  let templateType: BulkTimesheetTemplateType = "DAILY";
  const headerHasDayCols = headerParts.some((h) => /^d0?[1-9]$|^d[12]\d$|^d3[01]$/i.test(h.trim()));
  const col1Norm = (headerParts[1] ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const headerHasPeriodCol = col1Norm === "period" || col1Norm === "periodym" || col1Norm === "periody";
  if (headerHasDayCols || headerHasPeriodCol) {
    templateType = "MONTHLY_MATRIX";
  } else if (dataRows.length > 0) {
    const sample = dataRows[0].parts;
    if (sample.length >= 7 && isValidYm(sample[1] ?? "")) {
      templateType = "MONTHLY_MATRIX";
    }
  }

  // For MONTHLY_MATRIX, determine day column mapping
  const dayColMap: { colIdx: number; dayNum: number }[] = [];
  let matrixCorrColIdx: number | null = 4;
  if (templateType === "MONTHLY_MATRIX") {
    if (hasHeader && headerHasDayCols) {
      let foundCorrIdx: number | null = null;
      headerParts.forEach((h, idx) => {
        const norm = h.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
        const dayMatch = /^d0?([1-9]|[12]\d|3[01])$/i.exec(h.trim());
        if (dayMatch) {
          dayColMap.push({ colIdx: idx, dayNum: Number(dayMatch[1]) });
        } else if (idx >= 4 && (norm.includes("corr") || norm.includes("prior"))) {
          foundCorrIdx = idx;
        }
      });
      matrixCorrColIdx = foundCorrIdx;
    } else {
      // Headerless or generic header: check if col 4 looks like D01 or CorrectionPeriod
      const hasExplicitCorrHeader =
        hasHeader && (headerParts[4] ?? "").toLowerCase().includes("corr");
      const firstDayCol = hasHeader && !hasExplicitCorrHeader && /^d?0?1$/i.test((headerParts[4] ?? "").trim()) ? 4 : 5;
      matrixCorrColIdx = firstDayCol === 5 ? 4 : null;
      for (let d = 1; d <= 31; d++) {
        dayColMap.push({ colIdx: firstDayCol + (d - 1), dayNum: d });
      }
    }
  }

  const userByEmpId = new Map(users.map((u) => [u.externalEmpId.trim().toUpperCase(), u]));
  const coLookup = buildCostObjectLookup(costObjects);
  const scByCode = new Map(serviceCodes.map((sc) => [sc.code.trim().toUpperCase(), sc]));

  const globalErrors: BulkTimesheetLineError[] = [];
  const userUnresolvedErrors = new Map<string, string[]>();
  const recordUserUnresolvedError = (userId: string, lineNumber: number, message: string) => {
    globalErrors.push({ lineNumber, message });
    const list = userUnresolvedErrors.get(userId) ?? [];
    list.push(message);
    userUnresolvedErrors.set(userId, list);
  };
  const groupMap = new Map<
    string,
    {
      user: User;
      periodYm: string;
      lines: TimesheetLineInput[];
      errors: string[];
      warnings: string[];
      seenKeys: Set<string>;
      correctionSet: Set<string>;
    }
  >();

  const getOrCreateGroup = (user: User, periodYm: string) => {
    const key = `${user.id}|${periodYm}`;
    let grp = groupMap.get(key);
    if (!grp) {
      grp = {
        user,
        periodYm,
        lines: [],
        errors: [],
        warnings: [],
        seenKeys: new Set<string>(),
        correctionSet: new Set<string>()
      };
      groupMap.set(key, grp);
    }
    return grp;
  };

  for (const row of dataRows) {
    const { lineNumber, parts } = row;
    const empRaw = (parts[0] ?? "").trim();
    if (!empRaw) {
      globalErrors.push({ lineNumber, message: `Line ${lineNumber}: Missing EmployeeID.` });
      continue;
    }

    const user = userByEmpId.get(empRaw.toUpperCase());
    if (!user) {
      globalErrors.push({ lineNumber, message: `Line ${lineNumber}: Unknown EmployeeID "${empRaw}".` });
      continue;
    }
    if (!user.active) {
      globalErrors.push({ lineNumber, message: `Line ${lineNumber}: Employee "${empRaw}" (${user.fullName}) is inactive.` });
      continue;
    }

    if (templateType === "DAILY") {
      const dateRaw = (parts[1] ?? "").trim();
      const coRaw = (parts[2] ?? "").trim();
      const tariffRaw = (parts[3] ?? "").trim();
      const hoursRaw = (parts[4] ?? "").trim();
      const corrRaw = normalizeCorrectionPeriod(parts[5] ?? null);

      const parsedDate = parseFlexibleDate(dateRaw);
      if (!parsedDate) {
        recordUserUnresolvedError(
          user.id,
          lineNumber,
          `Line ${lineNumber} (${user.externalEmpId}): Invalid date "${dateRaw}". Use YYYY-MM-DD or DD/MM/YYYY.`
        );
        continue;
      }

      const grp = getOrCreateGroup(user, parsedDate.periodYm);

      const co = coLookup.get(normalizeCostObjectKey(coRaw));
      if (!co) {
        grp.errors.push(`Line ${lineNumber}: Unknown booking object "${coRaw}".`);
        continue;
      }
      if (co.status !== "ACTIVE") {
        grp.errors.push(`Line ${lineNumber}: Booking object "${coRaw}" is CLOSED/inactive.`);
        continue;
      }

      const sc = scByCode.get(tariffRaw.toUpperCase());
      if (!sc || !sc.active) {
        grp.errors.push(`Line ${lineNumber}: Unknown or inactive tariff code "${tariffRaw}".`);
        continue;
      }

      const parsedHours = parseDayHoursInput(hoursRaw);
      if (!parsedHours.ok || parsedHours.empty) {
        grp.errors.push(
          `Line ${lineNumber}: ${parsedHours.ok ? "Hours value is empty." : parsedHours.error}`
        );
        continue;
      }

      if (corrRaw !== null) {
        if (!isValidYm(corrRaw)) {
          grp.errors.push(`Line ${lineNumber}: Invalid CorrectionPeriod "${corrRaw}". Expected YYYYMM.`);
          continue;
        }
        if (corrRaw > parsedDate.periodYm) {
          grp.errors.push(`Line ${lineNumber}: CorrectionPeriod ${corrRaw} cannot be after period ${parsedDate.periodYm}.`);
          continue;
        }
        if (corrRaw === parsedDate.periodYm) {
          grp.warnings.push(`Line ${lineNumber}: CorrectionPeriod ${corrRaw} matches active period ${parsedDate.periodYm}.`);
        } else {
          const dayNum = Number(parsedDate.isoDate.slice(8, 10));
          const corrDays = getDaysInMonth(corrRaw);
          if (dayNum > corrDays.length) {
            grp.errors.push(`Line ${lineNumber}: Day ${dayNum} does not exist in CorrectionPeriod ${corrRaw}.`);
            continue;
          }
        }
      }

      if (parsedHours.value === 0) continue;

      const dedupKey = `${parsedDate.isoDate}|${co.id}|${sc.code}|${corrRaw ?? ""}`;
      if (grp.seenKeys.has(dedupKey)) {
        grp.errors.push(
          `Line ${lineNumber}: Duplicate booking for ${parsedDate.isoDate} / ${coRaw} / ${sc.code}${corrRaw ? ` (Corr. ${corrRaw})` : ""}.`
        );
        continue;
      }
      grp.seenKeys.add(dedupKey);
      if (corrRaw) grp.correctionSet.add(corrRaw);

      grp.lines.push({
        workDate: parsedDate.isoDate,
        costObjectId: co.id,
        serviceCode: sc.code,
        hours: parsedHours.value,
        correctionPeriod: corrRaw
      });
    } else {
      // MONTHLY_MATRIX
      const periodRaw = (parts[1] ?? "").trim();
      const coRaw = (parts[2] ?? "").trim();
      const tariffRaw = (parts[3] ?? "").trim();
      const corrRaw = matrixCorrColIdx !== null ? normalizeCorrectionPeriod(parts[matrixCorrColIdx] ?? null) : null;

      if (!isValidYm(periodRaw)) {
        recordUserUnresolvedError(
          user.id,
          lineNumber,
          `Line ${lineNumber} (${user.externalEmpId}): Invalid Period "${periodRaw}". Expected YYYYMM (e.g. 202612).`
        );
        continue;
      }

      const grp = getOrCreateGroup(user, periodRaw);

      const co = coLookup.get(normalizeCostObjectKey(coRaw));
      if (!co) {
        grp.errors.push(`Line ${lineNumber}: Unknown booking object "${coRaw}".`);
        continue;
      }
      if (co.status !== "ACTIVE") {
        grp.errors.push(`Line ${lineNumber}: Booking object "${coRaw}" is CLOSED/inactive.`);
        continue;
      }

      const sc = scByCode.get(tariffRaw.toUpperCase());
      if (!sc || !sc.active) {
        grp.errors.push(`Line ${lineNumber}: Unknown or inactive tariff code "${tariffRaw}".`);
        continue;
      }

      if (corrRaw !== null) {
        if (!isValidYm(corrRaw)) {
          grp.errors.push(`Line ${lineNumber}: Invalid CorrectionPeriod "${corrRaw}". Expected YYYYMM.`);
          continue;
        }
        if (corrRaw > periodRaw) {
          grp.errors.push(`Line ${lineNumber}: CorrectionPeriod ${corrRaw} cannot be after period ${periodRaw}.`);
          continue;
        }
        if (corrRaw === periodRaw) {
          grp.warnings.push(`Line ${lineNumber}: CorrectionPeriod ${corrRaw} matches active period ${periodRaw}.`);
        }
      }

      const validDaysInMonth = getDaysInMonth(periodRaw);
      const validCorrDays = corrRaw && isValidYm(corrRaw) && corrRaw < periodRaw ? getDaysInMonth(corrRaw) : null;

      for (const { colIdx, dayNum } of dayColMap) {
        const cellRaw = (parts[colIdx] ?? "").trim();
        if (!cellRaw) continue;
        const parsedHours = parseDayHoursInput(cellRaw);
        if (!parsedHours.ok) {
          grp.errors.push(`Line ${lineNumber}, D${String(dayNum).padStart(2, "0")}: ${parsedHours.error}`);
          continue;
        }
        if (parsedHours.empty || parsedHours.value === 0) continue;

        if (dayNum > validDaysInMonth.length) {
          grp.errors.push(
            `Line ${lineNumber}: Day D${String(dayNum).padStart(2, "0")} does not exist in period ${periodRaw}.`
          );
          continue;
        }
        if (validCorrDays && dayNum > validCorrDays.length) {
          grp.errors.push(
            `Line ${lineNumber}: Day D${String(dayNum).padStart(2, "0")} does not exist in CorrectionPeriod ${corrRaw}.`
          );
          continue;
        }

        const workDate = validDaysInMonth[dayNum - 1];
        const dedupKey = `${workDate}|${co.id}|${sc.code}|${corrRaw ?? ""}`;
        if (grp.seenKeys.has(dedupKey)) {
          grp.errors.push(
            `Line ${lineNumber}: Duplicate entry on ${workDate} for ${coRaw} / ${sc.code}${corrRaw ? ` (Corr. ${corrRaw})` : ""}.`
          );
          continue;
        }
        grp.seenKeys.add(dedupKey);
        if (corrRaw) grp.correctionSet.add(corrRaw);

        grp.lines.push({
          workDate,
          costObjectId: co.id,
          serviceCode: sc.code,
          hours: parsedHours.value,
          correctionPeriod: corrRaw
        });
      }
    }
  }

  const groups: BulkTimesheetGroup[] = [...groupMap.entries()]
    .map(([key, grp]) => {
      const unresolved = userUnresolvedErrors.get(grp.user.id);
      if (unresolved && unresolved.length > 0) {
        for (const msg of unresolved) {
          grp.errors.push(`Unresolved row for ${grp.user.externalEmpId} blocks partial import: ${msg}`);
        }
      }
      const totalHours = round2(grp.lines.reduce((s, l) => s + l.hours, 0));
      if (grp.lines.length === 0 && grp.errors.length === 0) {
        grp.errors.push("No positive hour entries found for this consultant-month.");
      }
      return {
        key,
        userId: grp.user.id,
        externalEmpId: grp.user.externalEmpId,
        employeeName: grp.user.fullName,
        periodYm: grp.periodYm,
        lines: grp.lines,
        lineCount: grp.lines.length,
        totalHours,
        correctionPeriods: [...grp.correctionSet].sort(),
        errors: grp.errors,
        warnings: grp.warnings,
        valid: grp.errors.length === 0 && grp.lines.length > 0
      };
    })
    .sort((a, b) => a.periodYm.localeCompare(b.periodYm) || a.externalEmpId.localeCompare(b.externalEmpId));

  return {
    templateType,
    delimiter: delimiter === "\t" ? "TAB (Excel)" : delimiter,
    totalDataRows: dataRows.length,
    validGroupCount: groups.filter((g) => g.valid).length,
    errorGroupCount: groups.filter((g) => !g.valid).length,
    globalErrors,
    groups
  };
}

export function generateBulkTimesheetDailyTemplateCsv(): string {
  const rows = [
    "EmployeeID;Date;CostObjectCode;Tariff;Hours;CorrectionPeriod",
    "EXT-1001;2026-12-01;PRJ-4200/ARCH;STD;7,50;",
    "EXT-1001;2026-12-02;PRJ-4200/API;STD;7:30;",
    "EXT-1001;2026-12-03;PRJ-4200/API;STD;4;202611",
    "EXT-1002;01/12/2026;PRJ-4200/API;STD;8;"
  ];
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

export function generateBulkTimesheetMatrixTemplateCsv(): string {
  const dayHeaders = Array.from({ length: 31 }, (_, i) => `D${String(i + 1).padStart(2, "0")}`);
  const header = ["EmployeeID", "Period", "CostObjectCode", "Tariff", "CorrectionPeriod", ...dayHeaders].join(";");
  const empty31 = (filled: Record<number, string>) =>
    Array.from({ length: 31 }, (_, i) => filled[i + 1] ?? "").join(";");
  const r1 = `EXT-1001;202612;PRJ-4200/ARCH;STD;;${empty31({ 1: "8", 2: "7,50", 3: "7:30", 4: "8" })}`;
  const r2 = `EXT-1001;202612;PRJ-4200/API;STD;202611;${empty31({ 12: "4" })}`;
  return `\uFEFF${[header, r1, r2].join("\r\n")}\r\n`;
}
