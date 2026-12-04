import {
  calcBaseHours,
  calcPoRemaining,
  calcWeightedHours,
  countWorkingDaysBetween,
  DEFAULT_TENANT_ID,
  getDayOfWeekUtc,
  getDaysInMonth,
  getPoHealthStatus,
  getPublicHolidays,
  getWeeksInMonth,
  getWorkingDaysInMonth,
  isWeekend,
  isWorkingDay,
  round2,
  shiftPeriodYm,
  validateTimesheet,
  type BootstrapPayload,
  type CostObject,
  type Role,
  type StorageAdapter,
  type TimesheetDetail,
  type TimesheetLineInput,
  type ValidationIssue
} from "@taktsheet/core";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  FileText,
  Lock,
  Plus,
  Repeat,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CostObjectModal } from "../components/CostObjectModal";
import { InspectionModal } from "../components/InspectionModal";
import { formatHours, formatPeriodLabel, formatTimeHm, StatusBadge } from "../components/StatusBadge";

interface GridRow {
  rowId: string;
  costObjectId: string;
  serviceCode: string;
  hoursByDate: Record<string, number>;
}

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  activeUserId: string;
  actorId: string;
  actorRole: Role;
  periodYm: string;
  onChangePeriod: (ym: string) => void;
  onChangeUser?: (userId: string) => void;
  approverEditMode?: boolean;
  onExitApproverEdit?: () => void;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function linesToGridRows(lines: { costObjectId: string; serviceCode: string; workDate: string; hours: number }[]): GridRow[] {
  const map = new Map<string, GridRow>();
  for (const l of lines) {
    const key = `${l.costObjectId}|${l.serviceCode}`;
    let row = map.get(key);
    if (!row) {
      row = {
        rowId: `r-${map.size + 1}-${key}`,
        costObjectId: l.costObjectId,
        serviceCode: l.serviceCode,
        hoursByDate: {}
      };
      map.set(key, row);
    }
    row.hoursByDate[l.workDate] = round2((row.hoursByDate[l.workDate] ?? 0) + l.hours);
  }
  return [...map.values()];
}

function gridRowsToLines(rows: GridRow[]): TimesheetLineInput[] {
  const out: TimesheetLineInput[] = [];
  for (const row of rows) {
    for (const [workDate, hours] of Object.entries(row.hoursByDate)) {
      if (hours !== 0) {
        out.push({
          workDate,
          costObjectId: row.costObjectId,
          serviceCode: row.serviceCode,
          hours: round2(hours)
        });
      }
    }
  }
  return out;
}

export function ConsultantView({
  adapter,
  bootstrap,
  activeUserId,
  actorId,
  actorRole,
  periodYm,
  onChangePeriod,
  onChangeUser,
  approverEditMode = false,
  onExitApproverEdit,
  onToast
}: Props) {
  const [subTab, setSubTab] = useState<"GRID" | "MONTHS">("GRID");
  const [detail, setDetail] = useState<TimesheetDetail | null>(null);
  const [rows, setRows] = useState<GridRow[]>([]);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"WEEK" | "MONTH">("WEEK");
  const [weekIdx, setWeekIdx] = useState(0);
  const [showWeekends, setShowWeekends] = useState(true);
  const [showAllKpis, setShowAllKpis] = useState(false);
  const [busy, setBusy] = useState(false);

  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [showIssuesPopover, setShowIssuesPopover] = useState(false);
  const [vhRowId, setVhRowId] = useState<string | null>(null);
  const [inspectOpen, setInspectOpen] = useState(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionComment, setCorrectionComment] = useState("");
  const [myMonths, setMyMonths] = useState<TimesheetDetail[]>([]);

  const activeUser = useMemo(
    () => bootstrap.users.find((u) => u.id === activeUserId) ?? bootstrap.users[0],
    [activeUserId, bootstrap.users]
  );
  const activeOrg = useMemo(
    () => bootstrap.orgUnits.find((o) => o.id === activeUser?.orgUnitId),
    [activeUser, bootstrap.orgUnits]
  );
  const coMap = useMemo(() => new Map(bootstrap.costObjects.map((c) => [c.id, c])), [bootstrap.costObjects]);

  const weeks = useMemo(() => getWeeksInMonth(periodYm), [periodYm]);
  const allDays = useMemo(() => getDaysInMonth(periodYm), [periodYm]);
  const holidays = useMemo(
    () => getPublicHolidays(Number(periodYm.slice(0, 4)), bootstrap.tenant.holidayCountry),
    [bootstrap.tenant.holidayCountry, periodYm]
  );
  const workingDays = useMemo(
    () => getWorkingDaysInMonth(periodYm, bootstrap.tenant.holidayCountry),
    [bootstrap.tenant.holidayCountry, periodYm]
  );

  const loadTimesheet = useCallback(async () => {
    setBusy(true);
    setIssues([]);
    setShowIssuesPopover(false);
    try {
      const data = await adapter.getTimesheet(DEFAULT_TENANT_ID, activeUserId, periodYm);
      setDetail(data);
      const mapped = linesToGridRows(data.activeLines);
      if (mapped.length === 0) {
        const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
        const starter: GridRow = {
          rowId: `r-init-${Date.now()}`,
          costObjectId: defaultCo,
          serviceCode: "STD",
          hoursByDate: {}
        };
        setRows([starter]);
        setSelectedRowId(starter.rowId);
      } else {
        setRows(mapped);
        setSelectedRowId(mapped[0].rowId);
      }
      setWeekIdx(0);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to load timesheet", "error");
    } finally {
      setBusy(false);
    }
  }, [activeUserId, adapter, bootstrap.costObjects, onToast, periodYm]);

  useEffect(() => {
    void loadTimesheet();
  }, [loadTimesheet]);

  useEffect(() => {
    if (subTab === "MONTHS") {
      adapter
        .listUserMonths(DEFAULT_TENANT_ID, activeUserId, Number(periodYm.slice(0, 4)))
        .then(setMyMonths)
        .catch(() => {});
    }
  }, [activeUserId, adapter, periodYm, subTab]);

  // Live computed metrics on every keystroke
  const flatLines = useMemo(() => gridRowsToLines(rows), [rows]);
  const liveBase = useMemo(() => calcBaseHours(flatLines), [flatLines]);
  const liveWeighted = useMemo(() => calcWeightedHours(flatLines, bootstrap.serviceCodes), [bootstrap.serviceCodes, flatLines]);
  const livePoAllocated = detail?.poBudget?.allocatedHours ?? null;
  const livePoRemaining = useMemo(() => calcPoRemaining(livePoAllocated, liveWeighted), [livePoAllocated, liveWeighted]);
  const poHealth = getPoHealthStatus(livePoRemaining, bootstrap.systemParameters.lowPoWarnHours);

  const liveIssues = useMemo(() => {
    if (!detail) return [];
    return validateTimesheet({
      periodYm,
      todayIso: new Date().toISOString().slice(0, 10),
      role: approverEditMode ? actorRole : "CONSULTANT",
      action: approverEditMode ? "APPROVER_EDIT" : "RELEASE",
      lines: flatLines,
      costObjects: bootstrap.costObjects,
      serviceCodes: bootstrap.serviceCodes,
      periodCutoff: detail.periodCutoff,
      poBudget: detail.poBudget,
      params: bootstrap.systemParameters,
      country: bootstrap.tenant.holidayCountry
    });
  }, [actorRole, approverEditMode, bootstrap, detail, flatLines, periodYm]);

  const combinedIssues = issues.length > 0 ? issues : liveIssues;
  const errorCount = combinedIssues.filter((i) => i.severity === "ERROR").length;

  const visibleDays = useMemo(() => {
    const raw = viewMode === "WEEK" ? (weeks[weekIdx]?.days ?? []) : allDays;
    return showWeekends ? raw : raw.filter((d) => !isWeekend(d));
  }, [allDays, showWeekends, viewMode, weekIdx, weeks]);

  const dailyTotals = useMemo(() => {
    const sums: Record<string, number> = {};
    for (const r of rows) {
      for (const [d, h] of Object.entries(r.hoursByDate)) {
        sums[d] = round2((sums[d] ?? 0) + h);
      }
    }
    return sums;
  }, [rows]);

  const workingDaysFilled = useMemo(
    () => workingDays.filter((d) => (dailyTotals[d] ?? 0) > 0).length,
    [dailyTotals, workingDays]
  );

  const isPeriodLocked = useMemo(() => {
    if (!detail) return true;
    if (approverEditMode) {
      return detail.header.status !== "RELEASED" && detail.header.status !== "CORRECTION_REQ";
    }
    const statusReadOnly = detail.header.status !== "DRAFT" && detail.header.status !== "REOPENED";
    const cutoffClosed = detail.periodCutoff ? !detail.periodCutoff.isOpen : false;
    return statusReadOnly || cutoffClosed;
  }, [approverEditMode, detail]);

  const updateCell = (rowId: string, isoDate: string, rawVal: string) => {
    const parsed = rawVal.trim() === "" ? 0 : round2(Number(rawVal.replace(",", ".")));
    if (Number.isNaN(parsed)) return;
    setIssues([]);
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowId !== rowId) return r;
        const nextHours = { ...r.hoursByDate };
        if (parsed === 0) delete nextHours[isoDate];
        else nextHours[isoDate] = parsed;
        return { ...r, hoursByDate: nextHours };
      })
    );
  };

  const handleAddLine = () => {
    const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
    const next: GridRow = {
      rowId: `r-${Date.now()}`,
      costObjectId: defaultCo,
      serviceCode: "STD",
      hoursByDate: {}
    };
    setRows((prev) => [...prev, next]);
    setSelectedRowId(next.rowId);
  };

  const handleCopyLine = () => {
    const target = rows.find((r) => r.rowId === selectedRowId) ?? rows[0];
    if (!target) return;
    const copy: GridRow = {
      rowId: `r-cp-${Date.now()}`,
      costObjectId: target.costObjectId,
      serviceCode: target.serviceCode,
      hoursByDate: {}
    };
    setRows((prev) => [...prev, copy]);
    setSelectedRowId(copy.rowId);
  };

  const handleDeleteLine = () => {
    if (!selectedRowId) return;
    setRows((prev) => {
      const remaining = prev.filter((r) => r.rowId !== selectedRowId);
      setSelectedRowId(remaining[0]?.rowId ?? null);
      return remaining;
    });
  };

  const handleFillWeek8h = () => {
    const targetId = selectedRowId ?? rows[0]?.rowId;
    if (!targetId) return;
    const activeWeekDays = weeks[weekIdx]?.days ?? [];
    const fillable = activeWeekDays.filter((d) => isWorkingDay(d, bootstrap.tenant.holidayCountry));
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowId !== targetId) return r;
        const nextHours = { ...r.hoursByDate };
        for (const d of fillable) {
          nextHours[d] = 8;
        }
        return { ...r, hoursByDate: nextHours };
      })
    );
    onToast(`Filled ${fillable.length} working days with 8h (public holidays skipped).`, "info");
  };

  const handleRepeatLastWeek = () => {
    if (weekIdx === 0) {
      onToast("Switch to Week 2 or later to repeat the previous week.", "info");
      return;
    }
    const prevWeek = weeks[weekIdx - 1]?.days ?? [];
    const currWeek = weeks[weekIdx]?.days ?? [];
    const prevByDow = new Map<number, string>();
    for (const d of prevWeek) prevByDow.set(getDayOfWeekUtc(d), d);

    setRows((prev) =>
      prev.map((r) => {
        const nextHours = { ...r.hoursByDate };
        for (const d of currWeek) {
          if (!isWorkingDay(d, bootstrap.tenant.holidayCountry)) continue;
          const prevDay = prevByDow.get(getDayOfWeekUtc(d));
          if (prevDay && r.hoursByDate[prevDay]) {
            nextHours[d] = r.hoursByDate[prevDay];
          }
        }
        return { ...r, hoursByDate: nextHours };
      })
    );
    onToast("Copied previous week pattern (public holidays skipped).", "info");
  };

  const handleCopyPrevMonth = async () => {
    try {
      const templates = await adapter.copyPreviousMonthLines(DEFAULT_TENANT_ID, activeUserId, periodYm);
      if (templates.length === 0) {
        onToast("No booking lines found in the previous month.", "info");
        return;
      }
      const existingKeys = new Set(rows.map((r) => `${r.costObjectId}|${r.serviceCode}`));
      const toAdd: GridRow[] = [];
      for (const t of templates) {
        const k = `${t.costObjectId}|${t.serviceCode}`;
        if (!existingKeys.has(k)) {
          toAdd.push({
            rowId: `r-prev-${Date.now()}-${toAdd.length}`,
            costObjectId: t.costObjectId,
            serviceCode: t.serviceCode,
            hoursByDate: {}
          });
        }
      }
      if (toAdd.length === 0) {
        onToast("All lines from previous month are already present.", "info");
      } else {
        setRows((prev) => [...prev, ...toAdd]);
        onToast(`Added ${toAdd.length} booking line(s) from previous month.`, "success");
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Copy failed", "error");
    }
  };

  const handleSave = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      const saved = await adapter.saveDraft({
        tenantId: DEFAULT_TENANT_ID,
        userId: activeUserId,
        periodYm,
        expectedVersion: detail.header.version,
        actorId,
        actorRole,
        lines: flatLines
      });
      setDetail(saved);
      setIssues([]);
      onToast("Draft saved and verified in storage.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Save failed", "error");
      setShowIssuesPopover(true);
    } finally {
      setBusy(false);
    }
  };

  const handleRelease = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      const released = await adapter.releaseMonth({
        tenantId: DEFAULT_TENANT_ID,
        userId: activeUserId,
        periodYm,
        expectedVersion: detail.header.version,
        actorId,
        actorRole,
        lines: flatLines
      });
      setDetail(released);
      setIssues([]);
      onToast("Month released! Immutable consultant snapshot created for audit.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Release blocked by validation rules", "error");
      setShowIssuesPopover(true);
    } finally {
      setBusy(false);
    }
  };

  const handleApproverSave = async (approveAfterSave: boolean) => {
    if (!detail) return;
    setBusy(true);
    try {
      const saved = await adapter.saveApproverEdits({
        tenantId: DEFAULT_TENANT_ID,
        userId: activeUserId,
        periodYm,
        expectedVersion: detail.header.version,
        actorId,
        actorRole,
        lines: flatLines,
        approveAfterSave
      });
      setDetail(saved);
      onToast(
        approveAfterSave
          ? "Team Lead changes saved & month approved! Original consultant snapshot preserved."
          : "Team Lead working copy updated. Original consultant snapshot untouched.",
        "success"
      );
      if (approveAfterSave && onExitApproverEdit) {
        onExitApproverEdit();
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Update failed", "error");
      setShowIssuesPopover(true);
    } finally {
      setBusy(false);
    }
  };

  const handleAskCorrection = async () => {
    if (!detail || !correctionComment.trim()) return;
    setBusy(true);
    try {
      const updated = await adapter.requestCorrection({
        tenantId: DEFAULT_TENANT_ID,
        userId: activeUserId,
        periodYm,
        expectedVersion: detail.header.version,
        actorId,
        actorRole,
        comment: correctionComment
      });
      setDetail(updated);
      setCorrectionOpen(false);
      setCorrectionComment("");
      onToast("Correction request flagged for Team Lead.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to submit correction request", "error");
    } finally {
      setBusy(false);
    }
  };

  const workingDaysLeft = detail?.periodCutoff
    ? countWorkingDaysBetween(
        new Date().toISOString().slice(0, 10),
        detail.periodCutoff.consultantCutoff,
        bootstrap.tenant.holidayCountry
      )
    : 0;

  const poUtilizationPct =
    livePoAllocated && livePoAllocated > 0 ? Math.min(100, Math.round((liveWeighted / livePoAllocated) * 100)) : 0;

  return (
    <div className="space-y-4 pb-20">
      {/* Approver Edit Mode Banner */}
      {approverEditMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-300 bg-purple-950 px-5 py-3 text-white shadow-sm">
          <div className="flex items-center gap-3">
            <Sparkles className="h-5 w-5 text-purple-300" />
            <div>
              <div className="text-sm font-semibold">
                Approver Edit Mode - {activeUser?.fullName} ({formatPeriodLabel(periodYm)})
              </div>
              <div className="text-xs text-purple-200">
                Edits update the working copy only. The consultant's original submitted snapshot remains immutable for CFO audit diff.
              </div>
            </div>
          </div>
          {onExitApproverEdit && (
            <button
              type="button"
              onClick={onExitApproverEdit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium hover:bg-white/20"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Worklist
            </button>
          )}
        </div>
      )}

      {/* Top Navigation & Period Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          {!approverEditMode && (
            <div className="mr-2 flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setSubTab("GRID")}
                className={`rounded-md px-3 py-1.5 transition ${
                  subTab === "GRID" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Timesheet
              </button>
              <button
                type="button"
                onClick={() => setSubTab("MONTHS")}
                className={`rounded-md px-3 py-1.5 transition ${
                  subTab === "MONTHS" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                My Months
              </button>
            </div>
          )}

          {/* Month switcher */}
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50">
            <button
              type="button"
              onClick={() => onChangePeriod(shiftPeriodYm(periodYm, -1))}
              className="p-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              title="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[130px] px-2 text-center text-xs font-semibold text-slate-800">
              {formatPeriodLabel(periodYm)}
            </span>
            <button
              type="button"
              onClick={() => onChangePeriod(shiftPeriodYm(periodYm, 1))}
              className="p-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              title="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* Week selector when in Week View */}
          {subTab === "GRID" && viewMode === "WEEK" && (
            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50">
              <button
                type="button"
                disabled={weekIdx === 0}
                onClick={() => setWeekIdx((w) => Math.max(0, w - 1))}
                className="p-1.5 text-slate-600 hover:bg-slate-200/70 disabled:opacity-30"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <select
                value={weekIdx}
                onChange={(e) => setWeekIdx(Number(e.target.value))}
                className="bg-transparent px-2 py-1 text-xs font-medium text-slate-800 focus:outline-none"
              >
                {weeks.map((w, idx) => (
                  <option key={w.index} value={idx}>
                    {w.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={weekIdx >= weeks.length - 1}
                onClick={() => setWeekIdx((w) => Math.min(weeks.length - 1, w + 1))}
                className="p-1.5 text-slate-600 hover:bg-slate-200/70 disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-3">
          {onChangeUser && !approverEditMode && (
            <select
              value={activeUserId}
              onChange={(e) => onChangeUser(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700"
              title="Switch demo consultant"
            >
              {bootstrap.users
                .filter((u) => u.roles.includes("CONSULTANT") && !u.roles.includes("ADMIN"))
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.externalEmpId})
                  </option>
                ))}
            </select>
          )}

          {subTab === "GRID" && (
            <>
              <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setViewMode("WEEK")}
                  className={`rounded-md px-2.5 py-1 transition ${
                    viewMode === "WEEK" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                  }`}
                >
                  Week view
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("MONTH")}
                  className={`rounded-md px-2.5 py-1 transition ${
                    viewMode === "MONTH" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                  }`}
                >
                  Full month
                </button>
              </div>

              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={showWeekends}
                  onChange={(e) => setShowWeekends(e.target.checked)}
                  className="rounded border-slate-300 text-[#025DA4]"
                />
                Weekends
              </label>
            </>
          )}
        </div>
      </div>

      {/* HERO 2-CARD KPI STRIP (Jobs clean default) + 1-click expand to full 7 FinOps KPIs */}
      {subTab === "GRID" && detail && (
        <div className="space-y-2">
          <div className="grid gap-3 md:grid-cols-2">
            {/* Hero KPI 1: Live Weighted PO Guardrail */}
            <div
              className={`rounded-xl border bg-white p-4 shadow-2xs transition ${
                poHealth === "EXCEEDED"
                  ? "border-rose-300 ring-2 ring-rose-100"
                  : poHealth === "LOW"
                    ? "border-amber-300"
                    : "border-slate-200"
              }`}
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                    Live Weighted PO Budget {detail.poBudget ? `(${detail.poBudget.poNumber})` : ""}
                  </div>
                  <div className="mt-1 flex items-baseline gap-2.5">
                    <span
                      className={`tabular-nums text-2xl font-bold ${
                        poHealth === "EXCEEDED"
                          ? "text-rose-600"
                          : poHealth === "LOW"
                            ? "text-amber-600"
                            : "text-emerald-700"
                      }`}
                    >
                      {livePoRemaining !== null ? formatHours(livePoRemaining) : "No PO Cap"}
                    </span>
                    {livePoAllocated !== null && (
                      <span className="tabular-nums text-xs text-slate-500">
                        remaining of {livePoAllocated} h ({liveWeighted.toFixed(1)} h weighted consumed)
                      </span>
                    )}
                  </div>
                </div>
                <StatusBadge status={detail.header.status} editedByApprover={detail.header.editedByApprover} />
              </div>

              {livePoAllocated !== null && (
                <div className="mt-3">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${
                        poHealth === "EXCEEDED"
                          ? "bg-rose-500"
                          : poHealth === "LOW"
                            ? "bg-amber-500"
                            : "bg-[#025DA4]"
                      }`}
                      style={{ width: `${poUtilizationPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Hero KPI 2: Monthly Hours, Working Days & Expand Toggle */}
            <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                    Monthly Hours & Progress
                  </div>
                  <div className="mt-1 flex items-baseline gap-3">
                    <span className="tabular-nums text-2xl font-bold text-slate-900">{formatHours(liveBase)}</span>
                    <span className="tabular-nums text-xs text-slate-500">
                      Weighted: <strong className="text-[#025DA4]">{formatHours(liveWeighted)}</strong>
                    </span>
                    <span className="tabular-nums text-xs text-slate-500">
                      Days: <strong>{workingDaysFilled}/{workingDays.length}</strong>
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAllKpis((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                >
                  {showAllKpis ? "Compact KPIs" : "All 7 FinOps KPIs"}
                  {showAllKpis ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  Deadline:{" "}
                  <strong className="text-slate-700">{detail.periodCutoff?.consultantCutoff ?? "Open"}</strong>{" "}
                  {workingDaysLeft > 0 ? `(${workingDaysLeft} working days left)` : ""}
                </span>
                <span className={errorCount > 0 ? "font-semibold text-rose-600" : "text-emerald-700"}>
                  {errorCount > 0 ? `${errorCount} blocking issue(s)` : "All rules passing"}
                </span>
              </div>
            </div>
          </div>

          {/* Expandable Full 7-KPI FinOps Strip */}
          {showAllKpis && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">Hours Month</div>
                <div className="tabular-nums mt-1 text-base font-bold text-slate-900">{formatHours(liveBase)}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">Weighted PO</div>
                <div className="tabular-nums mt-1 text-base font-bold text-[#025DA4]">{formatHours(liveWeighted)}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">PO Remaining</div>
                <div
                  className={`tabular-nums mt-1 text-base font-bold ${
                    poHealth === "EXCEEDED" ? "text-rose-600" : poHealth === "LOW" ? "text-amber-600" : "text-emerald-700"
                  }`}
                >
                  {livePoRemaining !== null ? formatHours(livePoRemaining) : "-"}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">Working Days</div>
                <div className="tabular-nums mt-1 text-base font-bold text-slate-900">
                  {workingDaysFilled} / {workingDays.length}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">Status</div>
                <div className="mt-1">
                  <StatusBadge status={detail.header.status} />
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">Cutoff Date</div>
                <div className="tabular-nums mt-1 text-sm font-bold text-slate-900">
                  {detail.periodCutoff?.consultantCutoff ?? "-"}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">Open Issues</div>
                <div className={`tabular-nums mt-1 text-base font-bold ${errorCount > 0 ? "text-rose-600" : "text-emerald-700"}`}>
                  {errorCount}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Contextual Banners */}
      {subTab === "GRID" && detail && (
        <div className="space-y-2">
          {poHealth === "EXCEEDED" && (
            <div className="flex items-center gap-2.5 rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
              <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600" />
              PO budget exceeded by {Math.abs(livePoRemaining ?? 0).toFixed(2)} weighted hours. Reduce hours or ask FinOps Admin to extend {detail.poBudget?.poNumber} before releasing.
            </div>
          )}
          {poHealth === "LOW" && (
            <div className="flex items-center gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              Low PO balance warning: only {livePoRemaining?.toFixed(2)} weighted hours left on {detail.poBudget?.poNumber}.
            </div>
          )}
          {isPeriodLocked && !approverEditMode && (
            <div className="flex items-center gap-2.5 rounded-lg border border-slate-300 bg-slate-100 px-4 py-2.5 text-xs font-medium text-slate-700">
              <Lock className="h-4 w-4 shrink-0 text-slate-500" />
              This month is read-only ({detail.header.status}). You can inspect/print the A4 audit report or request a correction below.
            </div>
          )}
          {detail.header.lastComment && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900">
              <strong>Latest Note:</strong> {detail.header.lastComment}
            </div>
          )}
        </div>
      )}

      {/* MAIN GRID OR MY MONTHS */}
      {subTab === "GRID" ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          {/* Grid Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-[#025DA4]" />
              <span className="text-xs font-semibold text-slate-800">
                Booking Lines ({viewMode === "WEEK" ? weeks[weekIdx]?.label : formatPeriodLabel(periodYm)})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={isPeriodLocked}
                onClick={handleCopyPrevMonth}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                <Copy className="h-3.5 w-3.5" /> Copy prev month
              </button>
              {viewMode === "WEEK" && (
                <>
                  <button
                    type="button"
                    disabled={isPeriodLocked}
                    onClick={handleFillWeek8h}
                    className="inline-flex items-center gap-1 rounded-md border border-[#025DA4]/30 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-[#025DA4] hover:bg-sky-100 disabled:opacity-40"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Fill week (8h)
                  </button>
                  <button
                    type="button"
                    disabled={isPeriodLocked}
                    onClick={handleRepeatLastWeek}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    <Repeat className="h-3.5 w-3.5" /> Repeat last week
                  </button>
                </>
              )}
              <span className="mx-1 h-4 w-px bg-slate-200" />
              <button
                type="button"
                disabled={isPeriodLocked}
                onClick={handleAddLine}
                className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" /> Add line
              </button>
              <button
                type="button"
                disabled={isPeriodLocked || !selectedRowId}
                onClick={handleCopyLine}
                className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                title="Duplicate selected row"
              >
                Duplicate
              </button>
              <button
                type="button"
                disabled={isPeriodLocked || !selectedRowId}
                onClick={handleDeleteLine}
                className="rounded-md border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                title="Delete selected row"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Spreadsheet Grid */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="sticky left-0 z-20 w-8 border-r border-slate-200 bg-slate-50 px-2 py-2.5" />
                  <th className="sticky left-8 z-20 min-w-[230px] border-r border-slate-200 bg-slate-50 px-3 py-2.5 text-left font-semibold">
                    Booking Object
                  </th>
                  <th className="sticky left-[262px] z-20 min-w-[130px] border-r border-slate-200 bg-slate-50 px-2.5 py-2.5 text-left font-semibold">
                    Tariff Code
                  </th>
                  <th className="sticky left-[392px] z-20 min-w-[74px] border-r border-slate-200 bg-slate-50 px-2 py-2.5 text-right font-semibold shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]">
                    Month h
                  </th>
                  {visibleDays.map((d) => {
                    const dow = getDayOfWeekUtc(d);
                    const holidayName = holidays[d];
                    const wknd = isWeekend(d);
                    return (
                      <th
                        key={d}
                        title={holidayName ? `Public Holiday: ${holidayName}` : d}
                        className={`min-w-[54px] border-r border-slate-200 px-1 py-2 text-center font-medium ${
                          holidayName
                            ? "bg-amber-100/90 text-amber-900"
                            : wknd
                              ? "bg-slate-100 text-slate-500"
                              : "bg-slate-50 text-slate-700"
                        }`}
                      >
                        <div className="text-[10px] uppercase opacity-75">{WEEKDAY_SHORT[dow]}</div>
                        <div className="tabular-nums text-xs font-bold">{Number(d.slice(8, 10))}</div>
                      </th>
                    );
                  })}
                  <th className="min-w-[66px] bg-slate-100 px-2.5 py-2.5 text-right font-semibold text-slate-800">
                    {viewMode === "WEEK" ? "Wk h" : "Total"}
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const co = coMap.get(row.costObjectId);
                  const monthRowSum = round2(Object.values(row.hoursByDate).reduce((s, h) => s + h, 0));
                  const visibleRowSum = round2(visibleDays.reduce((s, d) => s + (row.hoursByDate[d] ?? 0), 0));
                  const isSelected = selectedRowId === row.rowId;

                  return (
                    <tr
                      key={row.rowId}
                      onClick={() => setSelectedRowId(row.rowId)}
                      className={`group transition ${isSelected ? "bg-sky-50/40" : "bg-white hover:bg-slate-50/60"}`}
                    >
                      <td className="sticky left-0 z-10 border-r border-slate-200 bg-inherit px-2 py-1.5 text-center">
                        <input
                          type="radio"
                          checked={isSelected}
                          onChange={() => setSelectedRowId(row.rowId)}
                          className="accent-[#025DA4]"
                        />
                      </td>
                      <td className="sticky left-8 z-10 border-r border-slate-200 bg-inherit px-2.5 py-1.5">
                        <button
                          type="button"
                          disabled={isPeriodLocked}
                          onClick={() => setVhRowId(row.rowId)}
                          className="flex w-full items-center justify-between gap-2 rounded-md border border-transparent px-1.5 py-1 text-left transition hover:border-slate-300 hover:bg-white disabled:pointer-events-none"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-mono text-xs font-semibold text-slate-900">
                              {co ? (co.subCode ? `${co.code} / ${co.subCode}` : co.code) : "Select object..."}
                            </div>
                            <div className="truncate text-[11px] text-slate-500">{co?.label ?? "Click to search"}</div>
                          </div>
                          {!isPeriodLocked && <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                        </button>
                      </td>

                      <td className="sticky left-[262px] z-10 border-r border-slate-200 bg-inherit px-2 py-1.5">
                        <select
                          disabled={isPeriodLocked}
                          value={row.serviceCode}
                          onChange={(e) => {
                            const val = e.target.value;
                            setRows((prev) =>
                              prev.map((r) => (r.rowId === row.rowId ? { ...r, serviceCode: val } : r))
                            );
                          }}
                          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 focus:border-[#025DA4] focus:outline-none disabled:bg-slate-50"
                        >
                          {bootstrap.serviceCodes.map((sc) => (
                            <option key={sc.code} value={sc.code}>
                              {sc.code} ({sc.poWeight.toFixed(1)}x)
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="tabular-nums sticky left-[392px] z-10 border-r border-slate-200 bg-inherit px-2.5 py-1.5 text-right font-semibold text-slate-700 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]">
                        {monthRowSum > 0 ? monthRowSum.toFixed(1) : "0"}
                      </td>

                      {visibleDays.map((d) => {
                        const val = row.hoursByDate[d];
                        const isHol = Boolean(holidays[d]);
                        const wknd = isWeekend(d);
                        const overCap = (dailyTotals[d] ?? 0) > bootstrap.systemParameters.maxDailyHours;

                        return (
                          <td
                            key={d}
                            className={`border-r border-slate-100 p-0.5 ${
                              overCap
                                ? "bg-rose-50"
                                : isHol
                                  ? "bg-amber-50/80"
                                  : wknd
                                    ? "bg-slate-100/70"
                                    : ""
                            }`}
                          >
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              max="24"
                              disabled={isPeriodLocked}
                              value={val ?? ""}
                              onChange={(e) => updateCell(row.rowId, d, e.target.value)}
                              placeholder="-"
                              className={`tabular-nums w-full rounded px-1 py-1.5 text-center text-xs font-medium transition focus:bg-white focus:ring-2 focus:ring-[#025DA4] focus:outline-none disabled:bg-transparent ${
                                val ? "font-semibold text-slate-900" : "text-slate-400"
                              } ${overCap ? "text-rose-700" : ""}`}
                            />
                          </td>
                        );
                      })}

                      <td className="tabular-nums bg-slate-50/80 px-2.5 py-1.5 text-right font-bold text-slate-900">
                        {visibleRowSum.toFixed(1)}
                      </td>
                    </tr>
                  );
                })}

                {/* Bottom Daily Total Row */}
                <tr className="border-t-2 border-slate-200 bg-slate-100/90 font-bold text-slate-900">
                  <td className="sticky left-0 z-10 border-r border-slate-200 bg-slate-100 px-2 py-2.5" colSpan={3}>
                    <span className="pl-2 text-xs uppercase tracking-wide text-slate-600">Daily Total</span>
                  </td>
                  <td className="tabular-nums sticky left-[392px] z-10 border-r border-slate-200 bg-slate-100 px-2.5 py-2.5 text-right shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]">
                    {liveBase.toFixed(1)}
                  </td>
                  {visibleDays.map((d) => {
                    const sum = dailyTotals[d] ?? 0;
                    const over = sum > bootstrap.systemParameters.maxDailyHours;
                    return (
                      <td
                        key={d}
                        className={`tabular-nums border-r border-slate-200 px-1 py-2.5 text-center text-xs ${
                          over ? "bg-rose-100 text-rose-700" : sum > 0 ? "text-slate-900" : "text-slate-400"
                        }`}
                      >
                        {sum > 0 ? sum.toFixed(1) : "-"}
                      </td>
                    );
                  })}
                  <td className="tabular-nums bg-slate-200/70 px-2.5 py-2.5 text-right">
                    {round2(visibleDays.reduce((s, d) => s + (dailyTotals[d] ?? 0), 0)).toFixed(1)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* MY MONTHS TAB */
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
            <h3 className="text-sm font-semibold text-slate-900">
              My Months - {periodYm.slice(0, 4)} ({activeUser?.fullName})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Period</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Base Hours</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Weighted PO</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Released On</th>
                  <th className="px-4 py-2.5 font-semibold">Deadline</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {myMonths.map((m) => (
                  <tr key={m.header.periodYm} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{formatPeriodLabel(m.header.periodYm)}</td>
                    <td className="tabular-nums px-4 py-2.5 text-right">{formatHours(m.baseTotal)}</td>
                    <td className="tabular-nums px-4 py-2.5 text-right font-medium text-[#025DA4]">
                      {formatHours(m.weightedTotal)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={m.header.status} editedByApprover={m.header.editedByApprover} />
                    </td>
                    <td className="font-mono px-4 py-2.5 text-slate-500">
                      {m.header.submittedAt ? m.header.submittedAt.slice(0, 10) : "-"}
                    </td>
                    <td className="font-mono px-4 py-2.5 text-slate-500">{m.periodCutoff?.consultantCutoff ?? "-"}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          onChangePeriod(m.header.periodYm);
                          setSubTab("GRID");
                        }}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STICKY FOOTER ACTION BAR */}
      {subTab === "GRID" && detail && (
        <div className="no-print fixed right-0 bottom-0 left-0 z-30 border-t border-slate-200 bg-white/95 px-6 py-3 shadow-[0_-4px_16px_rgba(15,23,42,0.06)] backdrop-blur-xs">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
            {/* Left: Validation Popover Trigger + Read-After-Write Badge */}
            <div className="relative flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowIssuesPopover((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  errorCount > 0
                    ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                    : combinedIssues.length > 0
                      ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                      : "border-emerald-200 bg-emerald-50 text-emerald-700"
                }`}
              >
                {errorCount > 0 ? (
                  <ShieldAlert className="h-4 w-4" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {errorCount > 0
                  ? `${errorCount} Blocking Issue(s)`
                  : combinedIssues.length > 0
                    ? `${combinedIssues.length} Notice(s)`
                    : "Validation Clean"}
              </button>

              <span className="hidden items-center gap-1 text-xs text-slate-500 sm:inline-flex">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                Verified at {formatTimeHm(detail.verifiedAt)} (v{detail.header.version})
              </span>

              {showIssuesPopover && (
                <div className="absolute bottom-12 left-0 w-96 max-w-[90vw] rounded-xl border border-slate-200 bg-white p-4 shadow-2xl">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 uppercase">Live Validation Check</span>
                    <button
                      type="button"
                      onClick={() => setShowIssuesPopover(false)}
                      className="text-xs text-slate-400 hover:text-slate-700"
                    >
                      Close
                    </button>
                  </div>
                  {combinedIssues.length === 0 ? (
                    <p className="text-xs text-emerald-700">No issues found. Ready to save or release.</p>
                  ) : (
                    <ul className="max-h-56 space-y-2 overflow-y-auto text-xs">
                      {combinedIssues.map((iss, i) => (
                        <li
                          key={i}
                          className={`rounded-lg border p-2.5 ${
                            iss.severity === "ERROR"
                              ? "border-rose-200 bg-rose-50 text-rose-900"
                              : "border-amber-200 bg-amber-50 text-amber-900"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">{iss.severity === "ERROR" ? "Action required" : "Advisory"}</span>
                            <span className="font-mono text-[10px] opacity-60">{iss.rule}</span>
                          </div>
                          <p className="mt-0.5">{iss.message}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Right: Context-Aware Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setInspectOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FileText className="h-3.5 w-3.5" />
                Inspect / A4 PDF
              </button>

              {approverEditMode ? (
                <>
                  <button
                    type="button"
                    disabled={busy || isPeriodLocked}
                    onClick={() => handleApproverSave(false)}
                    className="rounded-lg border border-purple-300 bg-purple-50 px-3.5 py-2 text-xs font-semibold text-purple-900 hover:bg-purple-100 disabled:opacity-40"
                  >
                    Save Team Lead Changes
                  </button>
                  <button
                    type="button"
                    disabled={busy || isPeriodLocked}
                    onClick={() => handleApproverSave(true)}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    Save & Approve
                  </button>
                </>
              ) : (
                <>
                  {(detail.header.status === "RELEASED" || detail.header.status === "APPROVED") && (
                    <button
                      type="button"
                      onClick={() => setCorrectionOpen(true)}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      Ask for Correction
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || isPeriodLocked}
                    onClick={handleSave}
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    disabled={busy || isPeriodLocked}
                    onClick={handleRelease}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#025DA4] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#024b85] disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Release Month
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Value Help Modal */}
      <CostObjectModal
        open={vhRowId !== null}
        costObjects={bootstrap.costObjects}
        orgUnits={bootstrap.orgUnits}
        userOrgUnitId={activeUser?.orgUnitId ?? ""}
        onSelect={(co: CostObject) => {
          if (!vhRowId) return;
          setRows((prev) => prev.map((r) => (r.rowId === vhRowId ? { ...r, costObjectId: co.id } : r)));
        }}
        onClose={() => setVhRowId(null)}
      />

      {/* Inspection / PDF Modal */}
      <InspectionModal
        open={inspectOpen}
        detail={detail}
        user={activeUser}
        orgUnit={activeOrg}
        costObjects={bootstrap.costObjects}
        serviceCodes={bootstrap.serviceCodes}
        country={bootstrap.tenant.holidayCountry}
        onClose={() => setInspectOpen(false)}
      />

      {/* Ask for Correction Modal */}
      {correctionOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl">
            <h3 className="text-sm font-semibold text-slate-900">Request Post-Release Correction</h3>
            <p className="mt-1 text-xs text-slate-500">
              Your Team Lead will see a high-priority badge in the Approval Worklist and can either edit or send the month back to Draft.
            </p>
            <textarea
              rows={3}
              value={correctionComment}
              onChange={(e) => setCorrectionComment(e.target.value)}
              placeholder="Explain which day or booking code needs correction..."
              className="mt-3 w-full rounded-lg border border-slate-300 p-2.5 text-xs focus:border-[#025DA4] focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCorrectionOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!correctionComment.trim() || busy}
                onClick={handleAskCorrection}
                className="rounded-lg bg-[#025DA4] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                Submit Request
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
