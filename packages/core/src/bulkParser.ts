import { round2 } from "./math.js";
import type { BulkImportPreview, BulkImportPreviewRow, PoBudget, User } from "./types.js";

function detectDelimiter(sampleLines: string[]): string {
  const joined = sampleLines.slice(0, 5).join("\n");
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
    const parts = line.split(delimiter).map((p) => p.trim().replace(/^"|"$/g, ""));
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
