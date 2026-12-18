import { getDayOfWeekUtc, getDaysInMonth, getPublicHolidays } from "./holidays.js";
import { calcWeightedHours, normalizeCorrectionPeriod, round3 } from "./math.js";
import type {
  CostObject,
  HolidayCountry,
  PeriodCutoff,
  PoBudget,
  RuleCode,
  ServiceCode,
  SystemParameters,
  TimesheetLineInput,
  ValidationIssue
} from "./types.js";

export interface ValidationContext {
  periodYm: string;
  todayIso: string;
  role: "CONSULTANT" | "APPROVER" | "ADMIN";
  action: "SAVE_DRAFT" | "RELEASE" | "APPROVER_EDIT" | "APPROVE" | "REJECT" | "UNAPPROVE";
  lines: TimesheetLineInput[];
  costObjects: CostObject[];
  serviceCodes: ServiceCode[];
  periodCutoff: PeriodCutoff | null;
  poBudget: PoBudget | null;
  params: SystemParameters;
  country: HolidayCountry;
  comment?: string;
  bypassCutoff?: boolean;
  bypassPoCap?: boolean;
}

function pushIssue(
  issues: ValidationIssue[],
  params: SystemParameters,
  rule: RuleCode,
  message: string,
  extra?: { rowKey?: string; date?: string }
): void {
  const mode = params.ruleModes[rule] ?? "ERROR";
  if (mode === "OFF") return;
  issues.push({
    rule,
    severity: mode,
    message,
    ...extra
  });
}

function isValidCostObjectPattern(co: CostObject): boolean {
  if (co.objectType === "PROJECT_TASK" || co.objectType === "CLIENT_ENGAGEMENT") {
    return Boolean(co.code.trim() && co.subCode.trim());
  }
  if (co.objectType === "COST_CENTRE_ORDER") {
    return Boolean(co.code.trim() && co.subCode.trim());
  }
  if (co.objectType === "INTERNAL_ORDER") {
    return Boolean(co.code.trim());
  }
  return false;
}

const HARD_MAX_DAILY_HOURS = 24;

function isValidPeriodYm(ym: string): boolean {
  if (!/^\d{6}$/.test(ym)) return false;
  const m = Number(ym.slice(4, 6));
  return m >= 1 && m <= 12;
}

function resolveCorrectionEffectiveDate(workDate: string, correctionPeriod: string): string | null {
  if (!isValidPeriodYm(correctionPeriod) || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return null;
  const day = Number(workDate.slice(8, 10));
  const days = getDaysInMonth(correctionPeriod);
  return day >= 1 && day <= days.length ? days[day - 1] : null;
}

export function validateTimesheet(ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isValidPeriodYm(ctx.periodYm)) {
    issues.push({
      rule: "R1",
      severity: "ERROR",
      message: `Invalid accounting period "${ctx.periodYm}". Expected YYYYMM (e.g. 202612).`
    });
    return issues;
  }
  const coMap = new Map(ctx.costObjects.map((c) => [c.id, c]));

  // R1: Period open & cutoff check
  if (!ctx.bypassCutoff && ctx.role !== "ADMIN") {
    const activeCutoffDate =
      ctx.role === "APPROVER" ? ctx.periodCutoff?.approverCutoff : ctx.periodCutoff?.consultantCutoff;

    if (!ctx.periodCutoff || !ctx.periodCutoff.isOpen) {
      pushIssue(
        issues,
        ctx.params,
        "R1",
        `Period ${ctx.periodYm} is closed. Ask FinOps Admin to reopen it.`
      );
    } else if (activeCutoffDate && ctx.todayIso > activeCutoffDate) {
      pushIssue(
        issues,
        ctx.params,
        "R1",
        `Submission deadline (${activeCutoffDate}) has passed for ${ctx.periodYm}.`
      );
    }
  }

  // R7: Mandatory rejection reason
  if (ctx.action === "REJECT" && (!ctx.comment || !ctx.comment.trim())) {
    pushIssue(issues, ctx.params, "R7", "Please provide a clear reason before sending the timesheet back.");
  }

  // R9: Unapprove governance gate
  if (ctx.action === "UNAPPROVE" && ctx.role === "APPROVER") {
    if (!ctx.params.allowApproverUnapprove) {
      pushIssue(
        issues,
        ctx.params,
        "R9",
        "Approver unapprove is currently disabled by FinOps policy. Contact an Administrator."
      );
    }
  }

  if (ctx.action === "REJECT" || ctx.action === "UNAPPROVE") {
    return issues;
  }

  const dailyTotals = new Map<
    string,
    { workDate: string; effectiveDate: string; correctionPeriod: string | null; sum: number }
  >();
  const yearCache = new Map<number, Record<string, string>>();
  const seenRowErrors = new Set<string>();
  const validPeriodDays = new Set(getDaysInMonth(ctx.periodYm));
  const serviceCodeMap = new Map(ctx.serviceCodes.map((sc) => [sc.code, sc]));

  for (const line of ctx.lines) {
    const cp = normalizeCorrectionPeriod(line.correctionPeriod);
    const rowKey = `${line.costObjectId}|${line.serviceCode}|${cp ?? ""}`;

    if (typeof line.hours !== "number" || !Number.isFinite(line.hours)) {
      issues.push({
        rule: "R3",
        severity: "ERROR",
        rowKey,
        date: line.workDate,
        message: `Invalid non-numeric hours value on ${line.workDate}.`
      });
      continue;
    }

    const hours = round3(line.hours);
    if (hours === 0) continue;

    if (hours < 0) {
      issues.push({
        rule: "R3",
        severity: "ERROR",
        rowKey,
        date: line.workDate,
        message: `Negative hours (${hours}) are not allowed on ${line.workDate}.`
      });
      continue;
    }

    if (!validPeriodDays.has(line.workDate)) {
      issues.push({
        rule: "R1",
        severity: "ERROR",
        rowKey,
        date: line.workDate,
        message: `Work date "${line.workDate}" is not a valid calendar date in period ${ctx.periodYm}.`
      });
      continue;
    }

    const sc = serviceCodeMap.get(line.serviceCode);
    if (!sc) {
      if (!seenRowErrors.has(`SC:${rowKey}`)) {
        seenRowErrors.add(`SC:${rowKey}`);
        issues.push({
          rule: "R2",
          severity: "ERROR",
          rowKey,
          message: `Unknown tariff code "${line.serviceCode}".`
        });
      }
    } else if (!sc.active && (ctx.action === "SAVE_DRAFT" || ctx.action === "RELEASE" || ctx.action === "APPROVER_EDIT")) {
      if (!seenRowErrors.has(`SC_INACTIVE:${rowKey}`)) {
        seenRowErrors.add(`SC_INACTIVE:${rowKey}`);
        issues.push({
          rule: "R2",
          severity: "ERROR",
          rowKey,
          message: `Tariff code "${line.serviceCode}" is inactive and cannot be booked.`
        });
      }
    }

    // Prior-month correction period validation
    let correctionEffectiveDate: string | null = null;
    if (cp !== null) {
      if (!isValidPeriodYm(cp)) {
        if (!seenRowErrors.has(`CP_FMT:${rowKey}`)) {
          seenRowErrors.add(`CP_FMT:${rowKey}`);
          issues.push({
            rule: "R1",
            severity: "ERROR",
            rowKey,
            message: `Invalid correction period "${cp}". Expected YYYYMM (e.g. 202611).`
          });
        }
      } else if (cp > ctx.periodYm) {
        if (!seenRowErrors.has(`CP_FUT:${rowKey}`)) {
          seenRowErrors.add(`CP_FUT:${rowKey}`);
          issues.push({
            rule: "R1",
            severity: "ERROR",
            rowKey,
            message: `Correction period ${cp} cannot be in the future relative to active period ${ctx.periodYm}.`
          });
        }
      } else {
        if (cp === ctx.periodYm && !seenRowErrors.has(`CP_SAME:${rowKey}`)) {
          seenRowErrors.add(`CP_SAME:${rowKey}`);
          issues.push({
            rule: "R1",
            severity: "WARNING",
            rowKey,
            message: `Correction period ${cp} matches active period ${ctx.periodYm}. Use a regular booking row instead.`
          });
        }
        correctionEffectiveDate = resolveCorrectionEffectiveDate(line.workDate, cp);
        if (!correctionEffectiveDate) {
          issues.push({
            rule: "R1",
            severity: "ERROR",
            rowKey,
            date: line.workDate,
            message: `Day ${Number(line.workDate.slice(8, 10))} does not exist in correction period ${cp}.`
          });
        }
      }
    }

    const effectiveDate = correctionEffectiveDate ?? line.workDate;

    const co = coMap.get(line.costObjectId);
    if (!co) {
      if (!seenRowErrors.has(`R2:${rowKey}`)) {
        seenRowErrors.add(`R2:${rowKey}`);
        pushIssue(issues, ctx.params, "R2", "Select a valid booking object for every row with hours.", { rowKey });
      }
    } else {
      if (co.status !== "ACTIVE" || effectiveDate < co.validFrom || effectiveDate > co.validTo) {
        if (!seenRowErrors.has(`R4:${rowKey}`)) {
          seenRowErrors.add(`R4:${rowKey}`);
          pushIssue(
            issues,
            ctx.params,
            "R4",
            `Booking object ${co.code}${co.subCode ? ` / ${co.subCode}` : ""} is closed or inactive for ${effectiveDate}.`,
            { rowKey, date: line.workDate }
          );
        }
      }
      if (!isValidCostObjectPattern(co)) {
        if (!seenRowErrors.has(`R2:${rowKey}`)) {
          seenRowErrors.add(`R2:${rowKey}`);
          pushIssue(issues, ctx.params, "R2", `Incomplete booking object code on ${co.label}.`, { rowKey });
        }
      }
    }

    // R5: Holiday / Weekend tariff consistency check
    const r5Date = cp ? correctionEffectiveDate : line.workDate;
    if (r5Date) {
      const year = Number(r5Date.slice(0, 4));
      let holidays = yearCache.get(year);
      if (!holidays) {
        holidays = getPublicHolidays(year, ctx.country);
        yearCache.set(year, holidays);
      }
      const dow = getDayOfWeekUtc(r5Date);
      const holidayName = holidays[r5Date];
      if (line.serviceCode === "STD" && (dow === 0 || dow === 6 || holidayName)) {
        pushIssue(
          issues,
          ctx.params,
          "R5",
          `Standard weekday rate booked on ${holidayName ? `${holidayName} (${r5Date})` : `weekend (${r5Date})`}. Consider SAT or SUN rate.`,
          { rowKey, date: line.workDate }
        );
      } else if (line.serviceCode === "SAT" && dow !== 6) {
        pushIssue(issues, ctx.params, "R5", `Saturday rate booked on a non-Saturday (${r5Date}).`, {
          rowKey,
          date: line.workDate
        });
      } else if (line.serviceCode === "SUN" && dow !== 0 && !holidayName) {
        pushIssue(issues, ctx.params, "R5", `Sunday/Holiday rate booked on a regular weekday (${r5Date}).`, {
          rowKey,
          date: line.workDate
        });
      }
    }

    // Bucket by physical effectiveDate so distinct prior months stay separate
    // while same-month correctionPeriod (cp === ctx.periodYm) cannot bypass the 24h/day ceiling.
    const effectiveCp = cp && cp !== ctx.periodYm ? cp : null;
    const bucketKey = effectiveDate;
    const existingBucket = dailyTotals.get(bucketKey) ?? {
      workDate: line.workDate,
      effectiveDate,
      correctionPeriod: effectiveCp,
      sum: 0
    };
    existingBucket.sum = round3(existingBucket.sum + hours);
    dailyTotals.set(bucketKey, existingBucket);
  }

  // R3: Two-tier daily hours cap per physical effectiveDate bucket
  // Tier 1: Hard physical 24.00 h/day ceiling (ALWAYS ERROR, regardless of ruleModes.R3)
  // Tier 2: Configurable soft/hard cap (params.maxDailyHours, governed by ruleModes.R3)
  for (const bucket of dailyTotals.values()) {
    const label = bucket.correctionPeriod
      ? `${bucket.workDate} (Correction ${bucket.correctionPeriod})`
      : bucket.workDate;

    if (bucket.sum > HARD_MAX_DAILY_HOURS + 0.0005) {
      issues.push({
        rule: "R3",
        severity: "ERROR",
        date: bucket.workDate,
        message: `Daily total on ${label} (${bucket.sum.toFixed(2)} h) exceeds the physical 24.00 h/day limit.`
      });
      continue;
    }

    if (bucket.sum > ctx.params.maxDailyHours + 0.0005) {
      pushIssue(
        issues,
        ctx.params,
        "R3",
        `Daily total on ${label} (${bucket.sum.toFixed(2)} h) exceeds the ${ctx.params.maxDailyHours.toFixed(2)} h daily cap.`,
        { date: bucket.workDate }
      );
    }
  }

  // R6: Weighted PO Budget cap check (enforced on Release & Approve)
  const enforcePoCap = (ctx.action === "RELEASE" || ctx.action === "APPROVE") && !ctx.bypassPoCap;
  if (enforcePoCap) {
    if (ctx.poBudget !== null) {
      const weighted = calcWeightedHours(ctx.lines, ctx.serviceCodes);
      if (weighted > ctx.poBudget.allocatedHours + 0.0005) {
        const excess = round3(weighted - ctx.poBudget.allocatedHours);
        pushIssue(
          issues,
          ctx.params,
          "R6",
          `PO budget exceeded: weighted hours (${weighted.toFixed(2)} h) exceed allocated PO balance (${ctx.poBudget.allocatedHours.toFixed(2)} h) by ${excess.toFixed(2)} h.`
        );
      }
    } else if (ctx.params.noPoPolicy === "BLOCK_NO_PO") {
      pushIssue(
        issues,
        ctx.params,
        "R6",
        `No Purchase Order budget found for period ${ctx.periodYm}. Ask FinOps Admin to load a PO budget.`
      );
    }
  }

  return issues;
}

export function hasBlockingErrors(issues: ValidationIssue[]): boolean {
  return issues.some((i) => i.severity === "ERROR");
}
