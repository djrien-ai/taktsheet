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
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  FileText,
  Lock,
  Plus,
  Redo2,
  Repeat,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Undo2,
  Zap
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  viewTab?: "GRID" | "MONTHS";
  onChangePeriod: (ym: string) => void;
  onChangeUser?: (userId: string) => void;
  onSwitchToGrid?: () => void;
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
      row = { rowId: `r-${map.size + 1}-${key}`, costObjectId: l.costObjectId, serviceCode: l.serviceCode, hoursByDate: {} };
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
        out.push({ workDate, costObjectId: row.costObjectId, serviceCode: row.serviceCode, hours: round2(hours) });
      }
    }
  }
  return out;
}

function cloneRows(rows: GridRow[]): GridRow[] {
  return rows.map((r) => ({ ...r, hoursByDate: { ...r.hoursByDate } }));
}

export function ConsultantView({
  adapter,
  bootstrap,
  activeUserId,
  actorId,
  actorRole,
  periodYm,
  viewTab = "GRID",
  onChangePeriod,
  onChangeUser,
  onSwitchToGrid,
  approverEditMode = false,
  onExitApproverEdit,
  onToast
}: Props) {
  const [detail, setDetail] = useState<TimesheetDetail | null>(null);
  const [rows, setRows] = useState<GridRow[]>([]);
  const [undoStack, setUndoStack] = useState<GridRow[][]>([]);
  const [redoStack, setRedoStack] = useState<GridRow[][]>([]);

  const [gridMode, setGridMode] = useState<"WEEK" | "MONTH">("WEEK");
  const [weekIdx, setWeekIdx] = useState(0);
  const [showWeekends, setShowWeekends] = useState(true);
  const [showAllKpis, setShowAllKpis] = useState(false);
  const [busy, setBusy] = useState(false);

  // Drag-to-fill state
  const [dragFill, setDragFill] = useState<{ rowId: string; value: number; startCol: number; endCol: number } | null>(null);
  const gridContainerRef = useRef<HTMLDivElement>(null);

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

  const objectColTitle =
    bootstrap.tenant.branding.objectTerminology === "CLIENT_ENGAGEMENT"
      ? "Client & Engagement"
      : bootstrap.tenant.branding.objectTerminology === "FINOPS_ERP"
        ? "Cost Object"
        : "Project & Task";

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

  const commitRowsChange = useCallback((updater: (prev: GridRow[]) => GridRow[]) => {
    setRows((prev) => {
      const next = updater(prev);
      setUndoStack((u) => [...u.slice(-29), cloneRows(prev)]);
      setRedoStack([]);
      return next;
    });
    setIssues([]);
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const previous = u[u.length - 1];
      setRows((cur) => {
        setRedoStack((r) => [...r, cloneRows(cur)]);
        return previous;
      });
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setRows((cur) => {
        setUndoStack((u) => [...u, cloneRows(cur)]);
        return next;
      });
      return r.slice(0, -1);
    });
  }, []);

  // Ctrl+Z / Ctrl+Shift+Z shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (document.activeElement?.tagName === "TEXTAREA") return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleRedo, handleUndo]);

  const loadTimesheet = useCallback(async () => {
    setBusy(true);
    setIssues([]);
    setShowIssuesPopover(false);
    setUndoStack([]);
    setRedoStack([]);
    try {
      const data = await adapter.getTimesheet(DEFAULT_TENANT_ID, activeUserId, periodYm);
      setDetail(data);
      const mapped = linesToGridRows(data.activeLines);
      if (mapped.length === 0) {
        const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
        setRows([{ rowId: `r-init-${Date.now()}`, costObjectId: defaultCo, serviceCode: "STD", hoursByDate: {} }]);
      } else {
        setRows(mapped);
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
    if (viewTab === "MONTHS") {
      adapter
        .listUserMonths(DEFAULT_TENANT_ID, activeUserId, Number(periodYm.slice(0, 4)))
        .then(setMyMonths)
        .catch(() => {});
    }
  }, [activeUserId, adapter, periodYm, viewTab]);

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
    const raw = gridMode === "WEEK" ? (weeks[weekIdx]?.days ?? []) : allDays;
    return showWeekends ? raw : raw.filter((d) => !isWeekend(d));
  }, [allDays, gridMode, showWeekends, weekIdx, weeks]);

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
    if (approverEditMode) return detail.header.status !== "RELEASED" && detail.header.status !== "CORRECTION_REQ";
    return (detail.header.status !== "DRAFT" && detail.header.status !== "REOPENED") || Boolean(detail.periodCutoff && !detail.periodCutoff.isOpen);
  }, [approverEditMode, detail]);

  // Finish drag-to-fill on mouseup
  useEffect(() => {
    if (!dragFill) return;
    const onUp = () => {
      const minC = Math.min(dragFill.startCol, dragFill.endCol);
      const maxC = Math.max(dragFill.startCol, dragFill.endCol);
      if (maxC > minC) {
        const targetDays = visibleDays.slice(minC, maxC + 1);
        commitRowsChange((prev) =>
          prev.map((r) => {
            if (r.rowId !== dragFill.rowId) return r;
            const nextH = { ...r.hoursByDate };
            for (const d of targetDays) {
              if (isWorkingDay(d, bootstrap.tenant.holidayCountry) || d === visibleDays[dragFill.startCol]) {
                nextH[d] = dragFill.value;
              }
            }
            return { ...r, hoursByDate: nextH };
          })
        );
      }
      setDragFill(null);
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, [bootstrap.tenant.holidayCountry, commitRowsChange, dragFill, visibleDays]);

  const updateCell = (rowId: string, isoDate: string, rawVal: string) => {
    const parsed = rawVal.trim() === "" ? 0 : round2(Number(rawVal.replace(",", ".")));
    if (Number.isNaN(parsed)) return;
    commitRowsChange((prev) =>
      prev.map((r) => {
        if (r.rowId !== rowId) return r;
        const nextHours = { ...r.hoursByDate };
        if (parsed === 0) delete nextHours[isoDate];
        else nextHours[isoDate] = parsed;
        return { ...r, hoursByDate: nextHours };
      })
    );
  };

  const handleCellKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, rIdx: number, cIdx: number) => {
    let nextR = rIdx;
    let nextC = cIdx;
    if (e.key === "ArrowRight") nextC = Math.min(visibleDays.length - 1, cIdx + 1);
    else if (e.key === "ArrowLeft") nextC = Math.max(0, cIdx - 1);
    else if (e.key === "ArrowDown" || e.key === "Enter") nextR = Math.min(rows.length - 1, rIdx + 1);
    else if (e.key === "ArrowUp") nextR = Math.max(0, rIdx - 1);
    else return;

    if (nextR !== rIdx || nextC !== cIdx) {
      e.preventDefault();
      const el = gridContainerRef.current?.querySelector<HTMLInputElement>(
        `input[data-grid-row="${nextR}"][data-grid-col="${nextC}"]`
      );
      el?.focus();
      el?.select();
    }
  };

  const handleAddLine = () => {
    const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
    commitRowsChange((prev) => [...prev, { rowId: `r-${Date.now()}`, costObjectId: defaultCo, serviceCode: "STD", hoursByDate: {} }]);
  };

  const handleDuplicateRow = (row: GridRow) => {
    commitRowsChange((prev) => [
      ...prev,
      { rowId: `r-cp-${Date.now()}`, costObjectId: row.costObjectId, serviceCode: row.serviceCode, hoursByDate: {} }
    ]);
  };

  const handleDeleteRow = (rowId: string) => {
    commitRowsChange((prev) => prev.filter((r) => r.rowId !== rowId));
  };

  const handleFillRowWeek = (rowId: string, hours = 8) => {
    const activeWeekDays = (gridMode === "WEEK" ? weeks[weekIdx]?.days : allDays) ?? [];
    const fillable = activeWeekDays.filter((d) => isWorkingDay(d, bootstrap.tenant.holidayCountry));
    commitRowsChange((prev) =>
      prev.map((r) => {
        if (r.rowId !== rowId) return r;
        const nextHours = { ...r.hoursByDate };
        for (const d of fillable) nextHours[d] = hours;
        return { ...r, hoursByDate: nextHours };
      })
    );
    onToast(`Filled ${fillable.length} working days with ${hours}h (holidays skipped).`, "info");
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

    commitRowsChange((prev) =>
      prev.map((r) => {
        const nextHours = { ...r.hoursByDate };
        for (const d of currWeek) {
          if (!isWorkingDay(d, bootstrap.tenant.holidayCountry)) continue;
          const prevDay = prevByDow.get(getDayOfWeekUtc(d));
          if (prevDay && r.hoursByDate[prevDay]) nextHours[d] = r.hoursByDate[prevDay];
        }
        return { ...r, hoursByDate: nextHours };
      })
    );
    onToast("Repeated previous week pattern (public holidays skipped).", "info");
  };

  const handleCopyPrevMonth = async () => {
    try {
      const templates = await adapter.copyPreviousMonthLines(DEFAULT_TENANT_ID, activeUserId, periodYm);
      if (templates.length === 0) {
        onToast("No booking lines found in previous month.", "info");
        return;
      }
      const existingKeys = new Set(rows.map((r) => `${r.costObjectId}|${r.serviceCode}`));
      const toAdd: GridRow[] = [];
      for (const t of templates) {
        if (!existingKeys.has(`${t.costObjectId}|${t.serviceCode}`)) {
          toAdd.push({ rowId: `r-prev-${Date.now()}-${toAdd.length}`, costObjectId: t.costObjectId, serviceCode: t.serviceCode, hoursByDate: {} });
        }
      }
      if (toAdd.length === 0) onToast("All previous month lines are already in the grid.", "info");
      else {
        commitRowsChange((prev) => [...prev, ...toAdd]);
        onToast(`Added ${toAdd.length} line(s) from previous month.`, "success");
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
      onToast("Draft saved & verified.", "success");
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
      onToast("Month released! Immutable consultant snapshot frozen for audit.", "success");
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
          ? "Team Lead edits saved & month approved (consultant snapshot preserved)."
          : "Working copy updated (consultant snapshot preserved).",
        "success"
      );
      if (approveAfterSave && onExitApproverEdit) onExitApproverEdit();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Save failed", "error");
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
      onToast(e instanceof Error ? e.message : "Failed to submit correction", "error");
    } finally {
      setBusy(false);
    }
  };

  const workingDaysLeft = detail?.periodCutoff
    ? countWorkingDaysBetween(new Date().toISOString().slice(0, 10), detail.periodCutoff.consultantCutoff, bootstrap.tenant.holidayCountry)
    : 0;
  const poPct = livePoAllocated && livePoAllocated > 0 ? Math.min(100, Math.round((liveWeighted / livePoAllocated) * 100)) : 0;

  // MY MONTHS VIEW
  if (viewTab === "MONTHS") {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">My Months ({periodYm.slice(0, 4)})</h1>
            <p className="text-xs text-slate-500">Annual submission history, PO utilization, and audit status for {activeUser?.fullName}.</p>
          </div>
          {onChangeUser && (
            <select
              value={activeUserId}
              onChange={(e) => onChangeUser(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs"
            >
              {bootstrap.users.filter((u) => u.active).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName} ({u.externalEmpId})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-semibold">Period</th>
                <th className="px-4 py-3 text-right font-semibold">Base Hours</th>
                <th className="px-4 py-3 text-right font-semibold">Weighted PO</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Submitted</th>
                <th className="px-4 py-3 font-semibold">Deadline</th>
                <th className="px-5 py-3 text-right font-semibold">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {myMonths.map((m) => (
                <tr key={m.header.periodYm} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-semibold text-slate-900">{formatPeriodLabel(m.header.periodYm)}</td>
                  <td className="tabular-nums px-4 py-3 text-right font-medium">{formatHours(m.baseTotal)}</td>
                  <td className="text-brand tabular-nums px-4 py-3 text-right font-semibold">{formatHours(m.weightedTotal)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={m.header.status} editedByApprover={m.header.editedByApprover} />
                  </td>
                  <td className="font-mono px-4 py-3 text-slate-500">{m.header.submittedAt ? m.header.submittedAt.slice(0, 10) : "-"}</td>
                  <td className="font-mono px-4 py-3 text-slate-500">{m.periodCutoff?.consultantCutoff ?? "-"}</td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        onChangePeriod(m.header.periodYm);
                        onSwitchToGrid?.();
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Open Grid
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-20">
      {/* Approver Edit Mode Banner */}
      {approverEditMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-purple-200 bg-purple-950 px-5 py-3.5 text-white shadow-sm">
          <div className="flex items-center gap-3">
            <Sparkles className="h-5 w-5 text-purple-300" />
            <div>
              <div className="text-sm font-semibold">
                Approver Edit Mode · {activeUser?.fullName} ({formatPeriodLabel(periodYm)})
              </div>
              <div className="text-xs text-purple-200">
                Changes update only the working copy. The consultant's original submitted snapshot remains immutable.
              </div>
            </div>
          </div>
          {onExitApproverEdit && (
            <button
              type="button"
              onClick={onExitApproverEdit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium hover:bg-white/20"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Approvals
            </button>
          )}
        </div>
      )}

      {/* UNIFIED CLEAN PAGE HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-slate-900">{formatPeriodLabel(periodYm)}</h1>
              {detail && <StatusBadge status={detail.header.status} editedByApprover={detail.header.editedByApprover} />}
            </div>
            <p className="text-xs text-slate-500">
              {activeUser?.fullName} ({activeUser?.externalEmpId}) · {activeOrg?.name ?? "-"}
            </p>
          </div>

          <div className="flex items-center rounded-xl border border-slate-200 bg-white p-0.5 shadow-2xs">
            <button
              type="button"
              onClick={() => onChangePeriod(shiftPeriodYm(periodYm, -1))}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              title="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangePeriod(shiftPeriodYm(periodYm, 1))}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              title="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {gridMode === "WEEK" && (
            <div className="flex items-center rounded-xl border border-slate-200 bg-white px-1 py-0.5 shadow-2xs">
              <button
                type="button"
                disabled={weekIdx === 0}
                onClick={() => setWeekIdx((w) => Math.max(0, w - 1))}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <select
                value={weekIdx}
                onChange={(e) => setWeekIdx(Number(e.target.value))}
                className="bg-transparent px-1.5 text-xs font-semibold text-slate-700 focus:outline-none"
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
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {onChangeUser && !approverEditMode && (
            <select
              value={activeUserId}
              onChange={(e) => onChangeUser(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-2xs"
            >
              {bootstrap.users.filter((u) => u.active).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </select>
          )}

          <div className="flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-semibold shadow-2xs">
            <button
              type="button"
              onClick={() => setGridMode("WEEK")}
              className={`rounded-lg px-2.5 py-1 transition ${gridMode === "WEEK" ? "bg-slate-900 text-white" : "text-slate-600"}`}
            >
              Week
            </button>
            <button
              type="button"
              onClick={() => setGridMode("MONTH")}
              className={`rounded-lg px-2.5 py-1 transition ${gridMode === "MONTH" ? "bg-slate-900 text-white" : "text-slate-600"}`}
            >
              Month
            </button>
          </div>

          <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 shadow-2xs">
            <input type="checkbox" checked={showWeekends} onChange={(e) => setShowWeekends(e.target.checked)} className="rounded" />
            Wknd
          </label>
        </div>
      </div>

      {/* COMPACT VISUAL PO PULSE & DAILY SPARK-BAR STRIP */}
      {detail && (
        <div className="space-y-2.5">
          <div className="grid gap-3 lg:grid-cols-12">
            {/* PO Ledger Visual Ring + Bar */}
            <div
              className={`flex items-center gap-4 rounded-2xl border bg-white p-4 shadow-2xs lg:col-span-7 ${
                poHealth === "EXCEEDED"
                  ? "border-rose-300 ring-2 ring-rose-100"
                  : poHealth === "LOW"
                    ? "border-amber-300"
                    : "border-slate-200/90"
              }`}
            >
              {/* SVG Circular Gauge */}
              <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
                <svg className="h-14 w-14 -rotate-90" viewBox="0 0 36 36">
                  <circle cx="18" cy="18" r="15.5" fill="none" stroke="#f1f5f9" strokeWidth="3.2" />
                  <circle
                    cx="18"
                    cy="18"
                    r="15.5"
                    fill="none"
                    stroke={poHealth === "EXCEEDED" ? "#e11d48" : poHealth === "LOW" ? "#d97706" : "var(--brand-primary)"}
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    strokeDasharray={`${poPct}, 100`}
                  />
                </svg>
                <span className="tabular-nums absolute text-xs font-bold text-slate-800">{poPct}%</span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                    Weighted PO Budget {detail.poBudget ? `· ${detail.poBudget.poNumber}` : ""}
                  </span>
                  <span className="text-xs text-slate-500">
                    Cutoff: <strong className="font-mono text-slate-700">{detail.periodCutoff?.consultantCutoff ?? "Open"}</strong>
                    {workingDaysLeft > 0 ? ` (${workingDaysLeft}d left)` : ""}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-baseline gap-3">
                  <span
                    className={`tabular-nums text-2xl font-bold ${
                      poHealth === "EXCEEDED" ? "text-rose-600" : poHealth === "LOW" ? "text-amber-600" : "text-emerald-700"
                    }`}
                  >
                    {livePoRemaining !== null ? formatHours(livePoRemaining) : "No Cap"}
                  </span>
                  {livePoAllocated !== null && (
                    <span className="tabular-nums text-xs text-slate-500">
                      left of {livePoAllocated} h · <strong className="text-brand">{liveWeighted.toFixed(1)} h</strong> weighted ({liveBase.toFixed(1)} h raw)
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Mini Daily Spark-Bar Chart + Expand 7 KPIs */}
            <div className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs lg:col-span-5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
                  <span>Daily Pace ({workingDaysFilled}/{workingDays.length} days)</span>
                  <button
                    type="button"
                    onClick={() => setShowAllKpis((v) => !v)}
                    className="inline-flex items-center gap-0.5 font-semibold text-slate-600 normal-case hover:text-slate-900"
                  >
                    {showAllKpis ? "Less" : "7 KPIs"}
                    {showAllKpis ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                </div>

                {/* Crisp SVG Mini Bar Chart */}
                <div className="mt-2 flex h-10 items-end gap-1">
                  {visibleDays.slice(0, 22).map((d) => {
                    const h = dailyTotals[d] ?? 0;
                    const heightPct = Math.min(100, Math.round((h / 10) * 100));
                    const isHol = Boolean(holidays[d]);
                    return (
                      <div key={d} className="group relative flex h-full flex-1 flex-col justify-end" title={`${d}: ${h}h${isHol ? ` (${holidays[d]})` : ""}`}>
                        <div
                          className={`w-full rounded-t-xs transition-all ${
                            h > 10 ? "bg-amber-500" : h > 0 ? "bg-[var(--brand-primary)]" : isHol ? "bg-amber-200" : "bg-slate-100"
                          }`}
                          style={{ height: `${Math.max(12, heightPct)}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Expandable Full 7 FinOps KPIs */}
          {showAllKpis && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
              {[
                { label: "Raw Hours", value: formatHours(liveBase), cls: "text-slate-900" },
                { label: "Weighted PO", value: formatHours(liveWeighted), cls: "text-brand" },
                { label: "PO Left", value: livePoRemaining !== null ? formatHours(livePoRemaining) : "-", cls: poHealth === "EXCEEDED" ? "text-rose-600" : "text-emerald-700" },
                { label: "Working Days", value: `${workingDaysFilled}/${workingDays.length}`, cls: "text-slate-900" },
                { label: "Status", value: detail.header.status, cls: "text-slate-800" },
                { label: "Cutoff", value: detail.periodCutoff?.consultantCutoff ?? "-", cls: "text-slate-800 font-mono" },
                { label: "Open Issues", value: String(errorCount), cls: errorCount > 0 ? "text-rose-600" : "text-emerald-700" }
              ].map((k) => (
                <div key={k.label} className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
                  <div className="text-[10px] font-semibold text-slate-400 uppercase">{k.label}</div>
                  <div className={`tabular-nums mt-0.5 text-sm font-bold ${k.cls}`}>{k.value}</div>
                </div>
              ))}
            </div>
          )}

          {/* Contextual Alerts */}
          {poHealth === "EXCEEDED" && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
              <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600" />
              PO budget exceeded by {Math.abs(livePoRemaining ?? 0).toFixed(2)} weighted hours. Adjust bookings or request a PO extension before releasing.
            </div>
          )}
          {poHealth === "LOW" && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              Approaching PO cap: {livePoRemaining?.toFixed(2)} weighted hours remaining on {detail.poBudget?.poNumber}.
            </div>
          )}
          {isPeriodLocked && !approverEditMode && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-100/80 px-4 py-2.5 text-xs font-medium text-slate-700">
              <Lock className="h-4 w-4 shrink-0 text-slate-500" />
              Month locked ({detail.header.status}). Inspect/print A4 PDF or request a correction from the footer bar.
            </div>
          )}
          {detail.header.lastComment && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900">
              <strong>Note:</strong> {detail.header.lastComment}
            </div>
          )}
        </div>
      )}

      {/* MODERN KEYBOARD-FIRST SPREADSHEET WORKSPACE (ZERO RADIO BUTTONS!) */}
      <div ref={gridContainerRef} className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isPeriodLocked}
              onClick={handleAddLine}
              className="btn-brand inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" /> Add Line
            </button>
            <button
              type="button"
              disabled={isPeriodLocked}
              onClick={handleCopyPrevMonth}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <Copy className="h-3.5 w-3.5" /> Copy Prev Month
            </button>
            {gridMode === "WEEK" && (
              <button
                type="button"
                disabled={isPeriodLocked}
                onClick={handleRepeatLastWeek}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <Repeat className="h-3.5 w-3.5" /> Repeat Last Week
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <span className="hidden md:inline">Arrow keys to navigate · Drag cell corner to fill ·</span>
            <button
              type="button"
              disabled={undoStack.length === 0 || isPeriodLocked}
              onClick={handleUndo}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0 || isPeriodLocked}
              onClick={handleRedo}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
              title="Redo (Ctrl+Shift+Z)"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto select-none">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-500">
                <th className="sticky left-0 z-20 min-w-[240px] border-r border-slate-200/80 bg-slate-50 px-4 py-2.5 text-left font-semibold">
                  {objectColTitle}
                </th>
                <th className="sticky left-[240px] z-20 min-w-[125px] border-r border-slate-200/80 bg-slate-50 px-2.5 py-2.5 text-left font-semibold">
                  Tariff
                </th>
                <th className="sticky left-[365px] z-20 min-w-[68px] border-r border-slate-200/80 bg-slate-50 px-2.5 py-2.5 text-right font-semibold shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)]">
                  Month
                </th>
                {visibleDays.map((d) => {
                  const dow = getDayOfWeekUtc(d);
                  const holidayName = holidays[d];
                  const wknd = isWeekend(d);
                  return (
                    <th
                      key={d}
                      title={holidayName ? `Public Holiday: ${holidayName}` : d}
                      className={`min-w-[58px] border-r border-slate-100 px-1 py-2 text-center font-medium ${
                        holidayName ? "bg-amber-50 text-amber-800" : wknd ? "bg-slate-100/70 text-slate-400" : "text-slate-600"
                      }`}
                    >
                      <div className="text-[10px] uppercase opacity-75">{WEEKDAY_SHORT[dow]}</div>
                      <div className="tabular-nums text-xs font-bold">{Number(d.slice(8, 10))}</div>
                    </th>
                  );
                })}
                <th className="min-w-[68px] bg-slate-50 px-3 py-2.5 text-right font-semibold text-slate-700">
                  {gridMode === "WEEK" ? "Week" : "Total"}
                </th>
                <th className="w-24 bg-slate-50 px-2 py-2.5 text-right font-semibold text-slate-400" />
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {rows.map((row, rIdx) => {
                const co = coMap.get(row.costObjectId);
                const monthRowSum = round2(Object.values(row.hoursByDate).reduce((s, h) => s + h, 0));
                const visibleRowSum = round2(visibleDays.reduce((s, d) => s + (row.hoursByDate[d] ?? 0), 0));

                return (
                  <tr key={row.rowId} className="group bg-white transition hover:bg-slate-50/70">
                    <td className="sticky left-0 z-10 border-r border-slate-200/70 bg-inherit px-3 py-2">
                      <button
                        type="button"
                        disabled={isPeriodLocked}
                        onClick={() => setVhRowId(row.rowId)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left transition hover:bg-white hover:ring-1 hover:ring-slate-200 disabled:pointer-events-none"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono text-xs font-semibold text-slate-900">
                            {co ? (co.subCode ? `${co.code} / ${co.subCode}` : co.code) : "Select booking object..."}
                          </div>
                          <div className="truncate text-[11px] text-slate-500">{co?.label ?? "Click to search"}</div>
                        </div>
                        {!isPeriodLocked && <Search className="h-3.5 w-3.5 shrink-0 text-slate-300 group-hover:text-slate-500" />}
                      </button>
                    </td>

                    <td className="sticky left-[240px] z-10 border-r border-slate-200/70 bg-inherit px-2 py-2">
                      <select
                        disabled={isPeriodLocked}
                        value={row.serviceCode}
                        onChange={(e) => {
                          const val = e.target.value;
                          commitRowsChange((prev) => prev.map((r) => (r.rowId === row.rowId ? { ...r, serviceCode: val } : r)));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 focus:border-slate-400 focus:outline-none disabled:bg-slate-50"
                      >
                        {bootstrap.serviceCodes.filter((sc) => sc.active || sc.code === row.serviceCode).map((sc) => (
                          <option key={sc.code} value={sc.code}>
                            {sc.code} ({sc.poWeight.toFixed(1)}x)
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="tabular-nums sticky left-[365px] z-10 border-r border-slate-200/70 bg-inherit px-2.5 py-2 text-right font-semibold text-slate-600 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)]">
                      {monthRowSum > 0 ? monthRowSum.toFixed(1) : "0"}
                    </td>

                    {visibleDays.map((d, cIdx) => {
                      const val = row.hoursByDate[d];
                      const isHol = Boolean(holidays[d]);
                      const wknd = isWeekend(d);
                      const overCap = (dailyTotals[d] ?? 0) > bootstrap.systemParameters.maxDailyHours;
                      const inDragRange =
                        dragFill &&
                        dragFill.rowId === row.rowId &&
                        cIdx >= Math.min(dragFill.startCol, dragFill.endCol) &&
                        cIdx <= Math.max(dragFill.startCol, dragFill.endCol);

                      return (
                        <td
                          key={d}
                          onMouseEnter={() => {
                            if (dragFill && dragFill.rowId === row.rowId) {
                              setDragFill({ ...dragFill, endCol: cIdx });
                            }
                          }}
                          className={`relative border-r border-slate-100 p-1 ${
                            inDragRange
                              ? "bg-brand-soft ring-1 ring-inset ring-[var(--brand-primary)]"
                              : overCap
                                ? "bg-rose-50"
                                : isHol
                                  ? "bg-amber-50/70"
                                  : wknd
                                    ? "bg-slate-50"
                                    : ""
                          }`}
                        >
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            max="24"
                            data-grid-row={rIdx}
                            data-grid-col={cIdx}
                            disabled={isPeriodLocked}
                            value={val ?? ""}
                            onKeyDown={(e) => handleCellKeyDown(e, rIdx, cIdx)}
                            onChange={(e) => updateCell(row.rowId, d, e.target.value)}
                            placeholder="·"
                            className={`tabular-nums w-full rounded-md px-1 py-1.5 text-center text-xs transition focus:bg-white focus:ring-2 focus:ring-[var(--brand-primary)] focus:outline-none disabled:bg-transparent ${
                              val ? "font-semibold text-slate-900" : "text-slate-300"
                            } ${overCap ? "text-rose-700" : ""}`}
                          />
                          {/* Excel-style Drag-to-Fill Handle */}
                          {!isPeriodLocked && val && val > 0 && (
                            <span
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setDragFill({ rowId: row.rowId, value: val, startCol: cIdx, endCol: cIdx });
                              }}
                              title="Drag horizontally to auto-fill working days"
                              className="absolute right-0.5 bottom-0.5 h-2 w-2 cursor-crosshair rounded-xs bg-[var(--brand-primary)] opacity-0 transition group-hover:opacity-80 hover:opacity-100"
                            />
                          )}
                        </td>
                      );
                    })}

                    <td className="tabular-nums bg-slate-50/60 px-3 py-2 text-right font-bold text-slate-900">
                      {visibleRowSum.toFixed(1)}
                    </td>

                    {/* Clean Row Hover Actions (Zero Radio Buttons!) */}
                    <td className="px-2 py-2 text-right">
                      {!isPeriodLocked && (
                        <div className="inline-flex items-center gap-0.5 opacity-60 transition group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => handleFillRowWeek(row.rowId, 8)}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-brand-soft hover:text-brand"
                            title="Fill working days with 8h (skips holidays)"
                          >
                            <Zap className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicateRow(row)}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            title="Duplicate line"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(row.rowId)}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="Delete line"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}

              {/* Daily Total Footer Row */}
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                <td className="sticky left-0 z-10 border-r border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px] tracking-wide text-slate-500 uppercase" colSpan={2}>
                  Daily Total
                </td>
                <td className="tabular-nums sticky left-[365px] z-10 border-r border-slate-200 bg-slate-50 px-2.5 py-2.5 text-right shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)]">
                  {liveBase.toFixed(1)}
                </td>
                {visibleDays.map((d) => {
                  const sum = dailyTotals[d] ?? 0;
                  const over = sum > bootstrap.systemParameters.maxDailyHours;
                  return (
                    <td
                      key={d}
                      className={`tabular-nums border-r border-slate-100 px-1 py-2.5 text-center ${
                        over ? "bg-rose-100 text-rose-700" : sum > 0 ? "text-slate-900" : "text-slate-300"
                      }`}
                    >
                      {sum > 0 ? sum.toFixed(1) : "·"}
                    </td>
                  );
                })}
                <td className="tabular-nums bg-slate-100/80 px-3 py-2.5 text-right">
                  {round2(visibleDays.reduce((s, d) => s + (dailyTotals[d] ?? 0), 0)).toFixed(1)}
                </td>
                <td className="bg-slate-50" />
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* STICKY FLOATING ACTION BAR */}
      {detail && (
        <div className="no-print sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white/95 px-5 py-3 shadow-lg backdrop-blur-sm">
          <div className="relative flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowIssuesPopover((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                errorCount > 0
                  ? "border-rose-200 bg-rose-50 text-rose-700"
                  : combinedIssues.length > 0
                    ? "border-amber-200 bg-amber-50 text-amber-800"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700"
              }`}
            >
              {errorCount > 0 ? <ShieldAlert className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              {errorCount > 0 ? `${errorCount} Blocking Issue(s)` : combinedIssues.length > 0 ? `${combinedIssues.length} Advisory` : "Rules Clean"}
            </button>
            <span className="hidden text-xs text-slate-400 sm:inline">
              Verified {formatTimeHm(detail.verifiedAt)} · v{detail.header.version}
            </span>

            {showIssuesPopover && (
              <div className="absolute bottom-12 left-0 w-96 max-w-[90vw] rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 uppercase">Validation Check</span>
                  <button type="button" onClick={() => setShowIssuesPopover(false)} className="text-xs text-slate-400 hover:text-slate-700">
                    Close
                  </button>
                </div>
                {combinedIssues.length === 0 ? (
                  <p className="text-xs text-emerald-700">All deterministic checks pass.</p>
                ) : (
                  <ul className="max-h-56 space-y-2 overflow-y-auto text-xs">
                    {combinedIssues.map((iss, i) => (
                      <li
                        key={i}
                        className={`rounded-xl border p-2.5 ${
                          iss.severity === "ERROR" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-amber-200 bg-amber-50 text-amber-900"
                        }`}
                      >
                        <div className="flex justify-between font-semibold">
                          <span>{iss.severity === "ERROR" ? "Action required" : "Advisory"}</span>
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

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setInspectOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FileText className="h-3.5 w-3.5" /> A4 Report
            </button>

            {approverEditMode ? (
              <>
                <button
                  type="button"
                  disabled={busy || isPeriodLocked}
                  onClick={() => handleApproverSave(false)}
                  className="rounded-xl border border-purple-200 bg-purple-50 px-3.5 py-2 text-xs font-semibold text-purple-900 hover:bg-purple-100 disabled:opacity-40"
                >
                  Save Working Copy
                </button>
                <button
                  type="button"
                  disabled={busy || isPeriodLocked}
                  onClick={() => handleApproverSave(true)}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  Save &amp; Approve
                </button>
              </>
            ) : (
              <>
                {(detail.header.status === "RELEASED" || detail.header.status === "APPROVED") && (
                  <button
                    type="button"
                    onClick={() => setCorrectionOpen(true)}
                    className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    Ask Correction
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy || isPeriodLocked}
                  onClick={handleSave}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={busy || isPeriodLocked}
                  onClick={handleRelease}
                  className="btn-brand inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-xs disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" /> Release Month
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Search Booking Object Modal */}
      <CostObjectModal
        open={vhRowId !== null}
        costObjects={bootstrap.costObjects}
        orgUnits={bootstrap.orgUnits}
        userOrgUnitId={activeUser?.orgUnitId ?? ""}
        onSelect={(co: CostObject) => {
          if (!vhRowId) return;
          commitRowsChange((prev) => prev.map((r) => (r.rowId === vhRowId ? { ...r, costObjectId: co.id } : r)));
        }}
        onClose={() => setVhRowId(null)}
      />

      {/* Slide-Over Report & Audit Drawer */}
      <InspectionModal
        open={inspectOpen}
        detail={detail}
        tenant={bootstrap.tenant}
        user={activeUser}
        orgUnit={activeOrg}
        costObjects={bootstrap.costObjects}
        serviceCodes={bootstrap.serviceCodes}
        country={bootstrap.tenant.holidayCountry}
        onClose={() => setInspectOpen(false)}
      />

      {/* Ask for Correction Modal */}
      {correctionOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <h3 className="text-sm font-semibold text-slate-900">Request Post-Release Correction</h3>
            <p className="mt-1 text-xs text-slate-500">Flags a priority badge for your Team Lead without unlocking hours prematurely.</p>
            <textarea
              rows={3}
              value={correctionComment}
              onChange={(e) => setCorrectionComment(e.target.value)}
              placeholder="Describe what needs to be adjusted..."
              className="mt-3 w-full rounded-xl border border-slate-200 p-2.5 text-xs focus:border-slate-400 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setCorrectionOpen(false)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium">
                Cancel
              </button>
              <button
                type="button"
                disabled={!correctionComment.trim() || busy}
                onClick={handleAskCorrection}
                className="btn-brand rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40"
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
