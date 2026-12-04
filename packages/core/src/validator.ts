import { getDayOfWeekUtc, getPublicHolidays } from "./holidays.js";
import { calcWeightedHours, round2 } from "./math.js";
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

export function validateTimesheet(ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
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

  const dailyTotals = new Map<string, number>();
  const yearCache = new Map<number, Record<string, string>>();
  const seenRowErrors = new Set<string>();

  for (const line of ctx.lines) {
    const hours = round2(line.hours);
    if (hours === 0) continue;

    const rowKey = `${line.costObjectId}|${line.serviceCode}`;

    if (hours < 0) {
      pushIssue(issues, ctx.params, "R3", `Negative hours (${hours}) are not allowed on ${line.workDate}.`, {
        rowKey,
        date: line.workDate
      });
      continue;
    }

    const co = coMap.get(line.costObjectId);
    if (!co) {
      if (!seenRowErrors.has(`R2:${rowKey}`)) {
        seenRowErrors.add(`R2:${rowKey}`);
        pushIssue(issues, ctx.params, "R2", "Select a valid booking object for every row with hours.", { rowKey });
      }
    } else {
      if (co.status !== "ACTIVE" || line.workDate < co.validFrom || line.workDate > co.validTo) {
        if (!seenRowErrors.has(`R4:${rowKey}`)) {
          seenRowErrors.add(`R4:${rowKey}`);
          pushIssue(
            issues,
            ctx.params,
            "R4",
            `Booking object ${co.code}${co.subCode ? ` / ${co.subCode}` : ""} is closed or inactive for ${line.workDate}.`,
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
    const year = Number(line.workDate.slice(0, 4));
    let holidays = yearCache.get(year);
    if (!holidays) {
      holidays = getPublicHolidays(year, ctx.country);
      yearCache.set(year, holidays);
    }
    const dow = getDayOfWeekUtc(line.workDate);
    const holidayName = holidays[line.workDate];
    if (line.serviceCode === "STD" && (dow === 0 || dow === 6 || holidayName)) {
      pushIssue(
        issues,
        ctx.params,
        "R5",
        `Standard weekday rate booked on ${holidayName ? `${holidayName} (${line.workDate})` : `weekend (${line.workDate})`}. Consider SAT or SUN rate.`,
        { rowKey, date: line.workDate }
      );
    } else if (line.serviceCode === "SAT" && dow !== 6) {
      pushIssue(issues, ctx.params, "R5", `Saturday rate booked on a non-Saturday (${line.workDate}).`, {
        rowKey,
        date: line.workDate
      });
    } else if (line.serviceCode === "SUN" && dow !== 0 && !holidayName) {
      pushIssue(issues, ctx.params, "R5", `Sunday/Holiday rate booked on a regular weekday (${line.workDate}).`, {
        rowKey,
        date: line.workDate
      });
    }

    dailyTotals.set(line.workDate, round2((dailyTotals.get(line.workDate) ?? 0) + hours));
  }

  // R3: Daily hours cap
  for (const [date, sum] of dailyTotals.entries()) {
    if (sum > ctx.params.maxDailyHours + 0.005) {
      pushIssue(
        issues,
        ctx.params,
        "R3",
        `Daily total on ${date} (${sum.toFixed(2)} h) exceeds the ${ctx.params.maxDailyHours.toFixed(2)} h daily cap.`,
        { date }
      );
    }
  }

  // R6: Weighted PO Budget cap check (enforced on Release & Approve)
  const enforcePoCap = (ctx.action === "RELEASE" || ctx.action === "APPROVE") && !ctx.bypassPoCap;
  if (enforcePoCap) {
    if (ctx.poBudget !== null) {
      const weighted = calcWeightedHours(ctx.lines, ctx.serviceCodes);
      if (weighted > ctx.poBudget.allocatedHours + 0.005) {
        const excess = round2(weighted - ctx.poBudget.allocatedHours);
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
