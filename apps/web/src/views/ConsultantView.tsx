import {
  calcBaseHours,
  calcPoRemaining,
  calcWeightedHours,
  countWorkingDaysBetween,
  DEFAULT_TENANT_ID,
  formatCompactHours,
  getDayOfWeekUtc,
  getDaysInMonth,
  getPoHealthStatus,
  getPublicHolidays,
  getWeeksInMonth,
  getWorkingDaysInMonth,
  isWeekend,
  isWorkingDay,
  normalizeCorrectionPeriod,
  parseDayHoursInput,
  round2,
  shiftPeriodYm,
  validateTimesheet,
  ValidationFailedError,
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
  CalendarClock,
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
  Trash2,
  Undo2,
  Zap
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CostObjectModal } from "../components/CostObjectModal";
import { InspectionModal } from "../components/InspectionModal";
import {
  formatCorrectionBadge,
  formatHours,
  formatPeriodLabel,
  formatTimeHm,
  StatusBadge
} from "../components/StatusBadge";

interface GridRow {
  rowId: string;
  costObjectId: string;
  serviceCode: string;
  correctionPeriod?: string | null;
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

function linesToGridRows(
  lines: { costObjectId: string; serviceCode: string; workDate: string; hours: number; correctionPeriod?: string | null }[]
): GridRow[] {
  const map = new Map<string, GridRow>();
  for (const l of lines) {
    const cp = normalizeCorrectionPeriod(l.correctionPeriod);
    const key = `${l.costObjectId}|${l.serviceCode}|${cp ?? ""}`;
    let row = map.get(key);
    if (!row) {
      row = {
        rowId: `r-${map.size + 1}-${key}`,
        costObjectId: l.costObjectId,
        serviceCode: l.serviceCode,
        correctionPeriod: cp,
        hoursByDate: {}
      };
      map.set(key, row);
    }
    row.hoursByDate[l.workDate] = round2((row.hoursByDate[l.workDate] ?? 0) + l.hours);
  }
  return [...map.values()].sort((a, b) => {
    if (Boolean(a.correctionPeriod) !== Boolean(b.correctionPeriod)) return a.correctionPeriod ? 1 : -1;
    return (a.correctionPeriod ?? "").localeCompare(b.correctionPeriod ?? "");
  });
}

function gridRowsToLines(rows: GridRow[]): TimesheetLineInput[] {
  const out: TimesheetLineInput[] = [];
  for (const row of rows) {
    const cp = normalizeCorrectionPeriod(row.correctionPeriod);
    for (const [workDate, hours] of Object.entries(row.hoursByDate)) {
      if (hours !== 0) {
        out.push({
          workDate,
          costObjectId: row.costObjectId,
          serviceCode: row.serviceCode,
          hours: round2(hours),
          correctionPeriod: cp
        });
      }
    }
  }
  return out;
}

function pruneEmptyCorrectionRows(rows: GridRow[], fallbackCostObjectId: string): GridRow[] {
  const next = rows.filter((r) => {
    if (!normalizeCorrectionPeriod(r.correctionPeriod)) return true;
    const sum = Object.values(r.hoursByDate).reduce((s, h) => s + Math.abs(h), 0);
    return sum > 0.005;
  });
  if (next.length > 0) return next;
  return [
    {
      rowId: `r-init-${Date.now()}`,
      costObjectId: fallbackCostObjectId,
      serviceCode: "STD",
      correctionPeriod: null,
      hoursByDate: {}
    }
  ];
}

function cloneRows(rows: GridRow[]): GridRow[] {
  return rows.map((r) => ({ ...r, hoursByDate: { ...r.hoursByDate } }));
}

function normalizeLinesKey(
  lines: Pick<TimesheetLineInput, "workDate" | "costObjectId" | "serviceCode" | "hours" | "correctionPeriod">[]
): string {
  return lines
    .filter((l) => round2(l.hours) !== 0)
    .map(
      (l) =>
        `${l.workDate}|${l.costObjectId}|${l.serviceCode}|${normalizeCorrectionPeriod(l.correctionPeriod) ?? ""}|${round2(l.hours).toFixed(2)}`
    )
    .sort()
    .join(";");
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

  // Inline hh:mm / decimal draft text & cell-level validation errors (Feature 1)
  const [draftCellText, setDraftCellText] = useState<Record<string, string>>({});
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const skipBlurCellRef = useRef<string | null>(null);

  // Prior-month correction row modal (Feature 5)
  const [priorCorrOpen, setPriorCorrOpen] = useState(false);
  const [priorCorrYm, setPriorCorrYm] = useState(() => shiftPeriodYm(periodYm, -1));
  const [priorCorrCopyActive, setPriorCorrCopyActive] = useState(true);

  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [showIssuesPopover, setShowIssuesPopover] = useState(false);
  const [vhRowId, setVhRowId] = useState<string | null>(null);
  const [inspectOpen, setInspectOpen] = useState(false);
  const [releaseConfirmOpen, setReleaseConfirmOpen] = useState(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionComment, setCorrectionComment] = useState("");
  const [myMonths, setMyMonths] = useState<TimesheetDetail[]>([]);
  const [saveStatus, setSaveStatus] = useState<"IDLE" | "SAVING" | "SAVED" | "ERROR">("IDLE");

  const detailRef = useRef<TimesheetDetail | null>(null);
  const rowsRef = useRef<GridRow[]>(rows);
  const undoStackRef = useRef<GridRow[][]>(undoStack);
  const redoStackRef = useRef<GridRow[][]>(redoStack);
  const hasCellErrorsRef = useRef(false);
  const isPeriodLockedRef = useRef(true);
  const approverEditModeRef = useRef(approverEditMode);
  const activeTargetRef = useRef({ userId: activeUserId, periodYm });
  const inFlightSaveRef = useRef<Promise<TimesheetDetail | null> | null>(null);
  const pendingAutosaveRef = useRef(false);
  const explicitActionActiveRef = useRef(false);

  detailRef.current = detail;
  rowsRef.current = rows;
  undoStackRef.current = undoStack;
  redoStackRef.current = redoStack;
  approverEditModeRef.current = approverEditMode;
  activeTargetRef.current = { userId: activeUserId, periodYm };

  const runAutosave = useCallback(
    async (explicitRows?: GridRow[], ignoreCellErrorRef = false): Promise<TimesheetDetail | null> => {
      if (explicitActionActiveRef.current) return null;
      const currentDetail = detailRef.current;
      if (!currentDetail || isPeriodLockedRef.current || approverEditModeRef.current) return null;
      if (!ignoreCellErrorRef && hasCellErrorsRef.current) return null;

      const candidateRows = explicitRows ?? rowsRef.current;
      const candidateLines = gridRowsToLines(candidateRows);
      if (normalizeLinesKey(candidateLines) === normalizeLinesKey(currentDetail.activeLines)) {
        return currentDetail;
      }

      if (inFlightSaveRef.current) {
        pendingAutosaveRef.current = true;
        return inFlightSaveRef.current;
      }

      const target = { ...activeTargetRef.current };
      setSaveStatus("SAVING");

      const promise = (async (): Promise<TimesheetDetail | null> => {
        try {
          const saved = await adapter.saveDraft({
            tenantId: DEFAULT_TENANT_ID,
            userId: target.userId,
            periodYm: target.periodYm,
            expectedVersion: currentDetail.header.version,
            actorId,
            actorRole,
            lines: candidateLines
          });
          if (activeTargetRef.current.userId !== target.userId || activeTargetRef.current.periodYm !== target.periodYm) {
            return null;
          }
          detailRef.current = saved;
          setDetail(saved);
          setIssues([]);
          setSaveStatus("SAVED");
          return saved;
        } catch (e) {
          if (activeTargetRef.current.userId === target.userId && activeTargetRef.current.periodYm === target.periodYm) {
            if (e instanceof ValidationFailedError) setIssues(e.issues);
            setSaveStatus("ERROR");
            pendingAutosaveRef.current = false;
          }
          return null;
        } finally {
          inFlightSaveRef.current = null;
          if (
            !explicitActionActiveRef.current &&
            pendingAutosaveRef.current &&
            activeTargetRef.current.userId === target.userId &&
            activeTargetRef.current.periodYm === target.periodYm
          ) {
            pendingAutosaveRef.current = false;
            void runAutosave();
          }
        }
      })();

      inFlightSaveRef.current = promise;
      return promise;
    },
    [actorId, actorRole, adapter]
  );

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

  const commitRowsChange = useCallback(
    (updater: (prev: GridRow[]) => GridRow[], options?: { autosave?: boolean }) => {
      const prev = rowsRef.current;
      const next = updater(prev);
      const nextUndo = [...undoStackRef.current.slice(-29), cloneRows(prev)];
      rowsRef.current = next;
      undoStackRef.current = nextUndo;
      redoStackRef.current = [];
      setRows(next);
      setUndoStack(nextUndo);
      setRedoStack([]);
      setIssues([]);
      setSaveStatus("IDLE");
      if (options?.autosave !== false) {
        void runAutosave(next);
      }
    },
    [runAutosave]
  );

  const handleUndo = useCallback(() => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    const nextUndo = stack.slice(0, -1);
    const nextRedo = [...redoStackRef.current, cloneRows(rowsRef.current)];
    undoStackRef.current = nextUndo;
    redoStackRef.current = nextRedo;
    rowsRef.current = previous;
    hasCellErrorsRef.current = false;
    setUndoStack(nextUndo);
    setRedoStack(nextRedo);
    setRows(previous);
    setDraftCellText({});
    setCellErrors({});
    setIssues([]);
    setSaveStatus("IDLE");
    void runAutosave(previous, true);
  }, [runAutosave]);

  const handleRedo = useCallback(() => {
    const stack = redoStackRef.current;
    if (stack.length === 0) return;
    const next = stack[stack.length - 1];
    const nextRedo = stack.slice(0, -1);
    const nextUndo = [...undoStackRef.current, cloneRows(rowsRef.current)];
    redoStackRef.current = nextRedo;
    undoStackRef.current = nextUndo;
    rowsRef.current = next;
    hasCellErrorsRef.current = false;
    setRedoStack(nextRedo);
    setUndoStack(nextUndo);
    setRows(next);
    setDraftCellText({});
    setCellErrors({});
    setIssues([]);
    setSaveStatus("IDLE");
    void runAutosave(next, true);
  }, [runAutosave]);

  const resolveEffectiveRowDate = (isoDate: string, cp: string | null): string => {
    if (!cp) return isoDate;
    return `${cp.slice(0, 4)}-${cp.slice(4, 6)}-${isoDate.slice(8, 10)}`;
  };

  // Escape dismiss for Prior-Month Correction, Release Confirm & Ask Correction modals
  useEffect(() => {
    if (!priorCorrOpen && !correctionOpen && !releaseConfirmOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (releaseConfirmOpen) setReleaseConfirmOpen(false);
        else if (priorCorrOpen) setPriorCorrOpen(false);
        else if (correctionOpen) setCorrectionOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [correctionOpen, priorCorrOpen, releaseConfirmOpen]);

  const loadTimesheet = useCallback(async () => {
    setBusy(true);
    setIssues([]);
    setShowIssuesPopover(false);
    setReleaseConfirmOpen(false);
    setSaveStatus("IDLE");
    pendingAutosaveRef.current = false;
    undoStackRef.current = [];
    redoStackRef.current = [];
    hasCellErrorsRef.current = false;
    setUndoStack([]);
    setRedoStack([]);
    setDraftCellText({});
    setCellErrors({});
    setPriorCorrYm(shiftPeriodYm(periodYm, -1));
    try {
      const data = await adapter.getTimesheet(DEFAULT_TENANT_ID, activeUserId, periodYm);
      if (activeTargetRef.current.userId !== activeUserId || activeTargetRef.current.periodYm !== periodYm) {
        return;
      }
      detailRef.current = data;
      setDetail(data);
      const mapped = linesToGridRows(data.activeLines);
      if (mapped.length === 0) {
        const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
        const initRow: GridRow = { rowId: `r-init-${Date.now()}`, costObjectId: defaultCo, serviceCode: "STD", correctionPeriod: null, hoursByDate: {} };
        rowsRef.current = [initRow];
        setRows([initRow]);
        setActiveRowId(initRow.rowId);
      } else {
        rowsRef.current = mapped;
        setRows(mapped);
        setActiveRowId(mapped[0].rowId);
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

  const cellErrorEntries = useMemo(() => Object.entries(cellErrors), [cellErrors]);
  const hasCellErrors = cellErrorEntries.length > 0;
  hasCellErrorsRef.current = hasCellErrors;

  const combinedIssues = useMemo(() => {
    const base = issues.length > 0 ? issues : liveIssues;
    if (cellErrorEntries.length === 0) return base;
    const inlineIssues: ValidationIssue[] = cellErrorEntries.map(([cellKey, message]) => {
      const [, date] = cellKey.split("|");
      return {
        rule: "R3",
        severity: "ERROR",
        date,
        message: `${date}: ${message}`
      };
    });
    return [...inlineIssues, ...base];
  }, [cellErrorEntries, issues, liveIssues]);
  const errorCount = combinedIssues.filter((i) => i.severity === "ERROR").length;

  const priorMonthOptions = useMemo(
    () => Array.from({ length: 11 }, (_, idx) => shiftPeriodYm(periodYm, -(idx + 1))),
    [periodYm]
  );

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

  // Bucketed daily totals per (workDate, correctionPeriod ?? "") matching R3 validation buckets
  const bucketedDailyTotals = useMemo(() => {
    const sums: Record<string, number> = {};
    for (const r of rows) {
      const cp = normalizeCorrectionPeriod(r.correctionPeriod) ?? "";
      for (const [d, h] of Object.entries(r.hoursByDate)) {
        const key = `${d}|${cp}`;
        sums[key] = round2((sums[key] ?? 0) + h);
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
  isPeriodLockedRef.current = isPeriodLocked;

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y shortcut (scoped to unlocked grid when no modal is open)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isPeriodLocked || vhRowId !== null || inspectOpen || priorCorrOpen || correctionOpen || releaseConfirmOpen) return;
      const activeEl = document.activeElement;
      if (activeEl?.tagName === "TEXTAREA") return;
      if (activeEl?.tagName === "INPUT" && !activeEl.hasAttribute("data-grid-row")) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && key === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [correctionOpen, handleRedo, handleUndo, inspectOpen, isPeriodLocked, priorCorrOpen, releaseConfirmOpen, vhRowId]);

  const clearCellsDraftState = useCallback((keysToClear: string[]) => {
    if (keysToClear.length === 0) return;
    const keySet = new Set(keysToClear);
    setDraftCellText((prev) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (keySet.has(k)) changed = true;
        else next[k] = v;
      }
      return changed ? next : prev;
    });
    setCellErrors((prev) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (keySet.has(k)) changed = true;
        else next[k] = v;
      }
      return changed ? next : prev;
    });
  }, []);

  // Finish drag-to-fill on mouseup
  useEffect(() => {
    if (!dragFill) return;
    const onUp = () => {
      const minC = Math.min(dragFill.startCol, dragFill.endCol);
      const maxC = Math.max(dragFill.startCol, dragFill.endCol);
      if (maxC > minC) {
        const targetDays = visibleDays.slice(minC, maxC + 1);
        const targetRow = rows.find((r) => r.rowId === dragFill.rowId);
        const cp = normalizeCorrectionPeriod(targetRow?.correctionPeriod);
        const maxDayInCorr = cp ? getDaysInMonth(cp).length : 31;
        const filledKeys: string[] = [];
        commitRowsChange((prev) =>
          prev.map((r) => {
            if (r.rowId !== dragFill.rowId) return r;
            const nextH = { ...r.hoursByDate };
            for (const d of targetDays) {
              const dayNum = Number(d.slice(8, 10));
              if (dayNum > maxDayInCorr) continue;
              const effDate = resolveEffectiveRowDate(d, cp);
              if (isWorkingDay(effDate, bootstrap.tenant.holidayCountry) || d === visibleDays[dragFill.startCol]) {
                nextH[d] = dragFill.value;
                filledKeys.push(`${r.rowId}|${d}`);
              }
            }
            return { ...r, hoursByDate: nextH };
          })
        );
        clearCellsDraftState(filledKeys);
      }
      setDragFill(null);
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, [bootstrap.tenant.holidayCountry, clearCellsDraftState, commitRowsChange, dragFill, rows, visibleDays]);

  const handleCellChange = (rowId: string, isoDate: string, rawVal: string) => {
    const cellKey = `${rowId}|${isoDate}`;
    setDraftCellText((prev) => ({ ...prev, [cellKey]: rawVal }));
    if (cellErrors[cellKey]) {
      const check = parseDayHoursInput(rawVal);
      if (check.ok) {
        setCellErrors((prev) => {
          const next = { ...prev };
          delete next[cellKey];
          return next;
        });
      }
    }
  };

  const commitCellValue = useCallback(
    (rowId: string, isoDate: string, explicitRaw?: string): boolean => {
      const cellKey = `${rowId}|${isoDate}`;
      const raw = explicitRaw !== undefined ? explicitRaw : draftCellText[cellKey];
      if (raw === undefined) return true;

      const parsed = parseDayHoursInput(raw);
      if (!parsed.ok) {
        setCellErrors((prev) => ({ ...prev, [cellKey]: parsed.error }));
        return false;
      }

      setDraftCellText((prev) => {
        if (!(cellKey in prev)) return prev;
        const next = { ...prev };
        delete next[cellKey];
        return next;
      });
      setCellErrors((prev) => {
        if (!(cellKey in prev)) return prev;
        const next = { ...prev };
        delete next[cellKey];
        return next;
      });

      const currentRows = rowsRef.current;
      const currentRow = currentRows.find((r) => r.rowId === rowId);
      const currentVal = currentRow?.hoursByDate[isoDate] ?? 0;

      if (Math.abs(parsed.value - currentVal) > 0.001) {
        const nextRows = currentRows.map((r) => {
          if (r.rowId !== rowId) return r;
          const nextHours = { ...r.hoursByDate };
          if (parsed.empty || parsed.value === 0) delete nextHours[isoDate];
          else nextHours[isoDate] = parsed.value;
          return { ...r, hoursByDate: nextHours };
        });
        commitRowsChange(() => nextRows, { autosave: false });
        const remainingCellErrors = Object.keys(cellErrors).filter((k) => k !== cellKey).length;
        if (remainingCellErrors === 0) {
          void runAutosave(nextRows, true);
        }
      }

      if (parsed.convertedFromHm) {
        onToast(`${raw.trim()} -> ${parsed.value.toFixed(2)} h`, "info");
      }
      return true;
    },
    [cellErrors, commitRowsChange, draftCellText, onToast, runAutosave]
  );

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowId: string,
    isoDate: string,
    rIdx: number,
    cIdx: number
  ) => {
    const input = e.currentTarget;
    const cellKey = `${rowId}|${isoDate}`;

    if (e.key === "Escape") {
      e.preventDefault();
      setDraftCellText((prev) => {
        if (!(cellKey in prev)) return prev;
        const next = { ...prev };
        delete next[cellKey];
        return next;
      });
      setCellErrors((prev) => {
        if (!(cellKey in prev)) return prev;
        const next = { ...prev };
        delete next[cellKey];
        return next;
      });
      return;
    }

    let nextR = rIdx;
    let nextC = cIdx;

    if (e.key === "ArrowRight") {
      const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
      const allSelected = input.selectionStart === 0 && input.selectionEnd === input.value.length;
      if (!atEnd && !allSelected) return;
      nextC = Math.min(visibleDays.length - 1, cIdx + 1);
    } else if (e.key === "ArrowLeft") {
      const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
      const allSelected = input.selectionStart === 0 && input.selectionEnd === input.value.length;
      if (!atStart && !allSelected) return;
      nextC = Math.max(0, cIdx - 1);
    } else if (e.key === "ArrowDown" || e.key === "Enter") {
      nextR = Math.min(rows.length - 1, rIdx + 1);
    } else if (e.key === "ArrowUp") {
      nextR = Math.max(0, rIdx - 1);
    } else {
      return;
    }

    const ok = commitCellValue(rowId, isoDate, input.value);
    if (!ok) {
      e.preventDefault();
      return;
    }

    const willBlur = nextR !== rIdx || nextC !== cIdx || e.key === "Enter";
    if (willBlur) {
      skipBlurCellRef.current = cellKey;
    }

    if (nextR !== rIdx || nextC !== cIdx) {
      e.preventDefault();
      const el = gridContainerRef.current?.querySelector<HTMLInputElement>(
        `input[data-grid-row="${nextR}"][data-grid-col="${nextC}"]`
      );
      if (el && !el.disabled) {
        el.focus();
        el.select();
      } else {
        skipBlurCellRef.current = null;
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      input.blur();
    }
  };

  const handleAddLine = () => {
    const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
    const newRowId = `r-${Date.now()}`;
    commitRowsChange((prev) => [
      ...prev,
      { rowId: newRowId, costObjectId: defaultCo, serviceCode: "STD", correctionPeriod: null, hoursByDate: {} }
    ]);
    setActiveRowId(newRowId);
  };

  const handleAddCorrectionLine = () => {
    const sourceRow = rows.find((r) => r.rowId === activeRowId) ?? rows[0];
    const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
    const costObjectId = priorCorrCopyActive && sourceRow?.costObjectId ? sourceRow.costObjectId : defaultCo;
    const serviceCode = priorCorrCopyActive && sourceRow?.serviceCode ? sourceRow.serviceCode : "STD";
    const newRowId = `r-corr-${Date.now()}`;
    commitRowsChange((prev) => [
      ...prev,
      {
        rowId: newRowId,
        costObjectId,
        serviceCode,
        correctionPeriod: priorCorrYm,
        hoursByDate: {}
      }
    ]);
    setActiveRowId(newRowId);
    setPriorCorrOpen(false);
    onToast(`Added prior-month correction line for ${formatPeriodLabel(priorCorrYm)}.`, "info");
  };

  const handleDuplicateRow = (row: GridRow) => {
    const newRowId = `r-cp-${Date.now()}`;
    commitRowsChange((prev) => [
      ...prev,
      {
        rowId: newRowId,
        costObjectId: row.costObjectId,
        serviceCode: row.serviceCode,
        correctionPeriod: row.correctionPeriod ?? null,
        hoursByDate: {}
      }
    ]);
    setActiveRowId(newRowId);
  };

  const handleDeleteRow = (rowId: string) => {
    const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
    commitRowsChange((prev) => {
      const remaining = prev.filter((r) => r.rowId !== rowId);
      if (remaining.length === 0) {
        return [{ rowId: `r-empty-${Date.now()}`, costObjectId: defaultCo, serviceCode: "STD", correctionPeriod: null, hoursByDate: {} }];
      }
      return remaining;
    });
    setDraftCellText((prev) => {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.startsWith(`${rowId}|`)) next[k] = v;
      }
      return next;
    });
    setCellErrors((prev) => {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.startsWith(`${rowId}|`)) next[k] = v;
      }
      return next;
    });
  };

  const handleFillRowWeek = (rowId: string, hours = 8) => {
    const activeWeekDays = (gridMode === "WEEK" ? weeks[weekIdx]?.days : allDays) ?? [];
    const targetRow = rows.find((r) => r.rowId === rowId);
    const cp = normalizeCorrectionPeriod(targetRow?.correctionPeriod);
    const maxDayInCorr = cp ? getDaysInMonth(cp).length : 31;
    const fillable = activeWeekDays.filter(
      (d) =>
        Number(d.slice(8, 10)) <= maxDayInCorr &&
        isWorkingDay(resolveEffectiveRowDate(d, cp), bootstrap.tenant.holidayCountry)
    );
    commitRowsChange((prev) =>
      prev.map((r) => {
        if (r.rowId !== rowId) return r;
        const nextHours = { ...r.hoursByDate };
        for (const d of fillable) nextHours[d] = hours;
        return { ...r, hoursByDate: nextHours };
      })
    );
    clearCellsDraftState(fillable.map((d) => `${rowId}|${d}`));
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

    const clearedKeys: string[] = [];
    commitRowsChange((prev) =>
      prev.map((r) => {
        const cp = normalizeCorrectionPeriod(r.correctionPeriod);
        const maxDayInCorr = cp ? getDaysInMonth(cp).length : 31;
        const nextHours = { ...r.hoursByDate };
        for (const d of currWeek) {
          if (Number(d.slice(8, 10)) > maxDayInCorr) continue;
          if (!isWorkingDay(resolveEffectiveRowDate(d, cp), bootstrap.tenant.holidayCountry)) continue;
          const prevDay = prevByDow.get(getDayOfWeekUtc(d));
          if (prevDay && r.hoursByDate[prevDay]) {
            nextHours[d] = r.hoursByDate[prevDay];
            clearedKeys.push(`${r.rowId}|${d}`);
          }
        }
        return { ...r, hoursByDate: nextHours };
      })
    );
    clearCellsDraftState(clearedKeys);
    onToast("Repeated previous week pattern (public holidays skipped).", "info");
  };

  const handleCopyPrevMonth = async () => {
    try {
      const templates = await adapter.copyPreviousMonthLines(DEFAULT_TENANT_ID, activeUserId, periodYm);
      if (templates.length === 0) {
        onToast("No booking lines found in previous month.", "info");
        return;
      }
      const existingKeys = new Set(rows.map((r) => `${r.costObjectId}|${r.serviceCode}|${normalizeCorrectionPeriod(r.correctionPeriod) ?? ""}`));
      const toAdd: GridRow[] = [];
      for (const t of templates) {
        if (!existingKeys.has(`${t.costObjectId}|${t.serviceCode}|`)) {
          toAdd.push({
            rowId: `r-prev-${Date.now()}-${toAdd.length}`,
            costObjectId: t.costObjectId,
            serviceCode: t.serviceCode,
            correctionPeriod: null,
            hoursByDate: {}
          });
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
    if (!detailRef.current) return;
    if (hasCellErrors) {
      onToast("Fix invalid hour entries (red cells) before saving.", "error");
      setShowIssuesPopover(true);
      return;
    }
    setBusy(true);
    explicitActionActiveRef.current = true;
    pendingAutosaveRef.current = false;
    try {
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }
      const latestDetail = detailRef.current;
      if (!latestDetail) return;
      const latestLines = gridRowsToLines(rowsRef.current);
      const saved = await adapter.saveDraft({
        tenantId: DEFAULT_TENANT_ID,
        userId: activeUserId,
        periodYm,
        expectedVersion: latestDetail.header.version,
        actorId,
        actorRole,
        lines: latestLines
      });
      detailRef.current = saved;
      setDetail(saved);
      const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
      setRows((prev) => {
        const pruned = pruneEmptyCorrectionRows(prev, defaultCo);
        rowsRef.current = pruned;
        return pruned;
      });
      setIssues([]);
      setSaveStatus("SAVED");
      onToast("Draft saved & verified.", "success");
    } catch (e) {
      if (e instanceof ValidationFailedError) setIssues(e.issues);
      setSaveStatus("ERROR");
      onToast(e instanceof Error ? e.message : "Save failed", "error");
      setShowIssuesPopover(true);
    } finally {
      explicitActionActiveRef.current = false;
      setBusy(false);
    }
  };

  const handleOpenReleaseConfirm = () => {
    if (!detailRef.current) return;
    if (hasCellErrors) {
      onToast("Fix invalid hour entries (red cells) before releasing.", "error");
      setShowIssuesPopover(true);
      return;
    }
    setReleaseConfirmOpen(true);
  };

  const handleConfirmRelease = async () => {
    if (!detailRef.current) return;
    if (hasCellErrors) {
      onToast("Fix invalid hour entries (red cells) before releasing.", "error");
      setReleaseConfirmOpen(false);
      setShowIssuesPopover(true);
      return;
    }
    setBusy(true);
    explicitActionActiveRef.current = true;
    pendingAutosaveRef.current = false;
    try {
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }
      const latestDetail = detailRef.current;
      if (!latestDetail) return;
      const latestLines = gridRowsToLines(rowsRef.current);
      const released = await adapter.releaseMonth({
        tenantId: DEFAULT_TENANT_ID,
        userId: activeUserId,
        periodYm,
        expectedVersion: latestDetail.header.version,
        actorId,
        actorRole,
        lines: latestLines
      });
      detailRef.current = released;
      setDetail(released);
      const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
      setRows((prev) => {
        const pruned = pruneEmptyCorrectionRows(prev, defaultCo);
        rowsRef.current = pruned;
        return pruned;
      });
      setIssues([]);
      setSaveStatus("SAVED");
      setReleaseConfirmOpen(false);
      onToast("Month released! Immutable consultant snapshot frozen for audit.", "success");
    } catch (e) {
      if (e instanceof ValidationFailedError) setIssues(e.issues);
      setReleaseConfirmOpen(false);
      onToast(e instanceof Error ? e.message : "Release blocked by validation rules", "error");
      setShowIssuesPopover(true);
    } finally {
      explicitActionActiveRef.current = false;
      setBusy(false);
    }
  };

  const handleApproverSave = async (approveAfterSave: boolean) => {
    if (!detail) return;
    if (hasCellErrors) {
      onToast("Fix invalid hour entries (red cells) before saving.", "error");
      setShowIssuesPopover(true);
      return;
    }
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
      const defaultCo = bootstrap.costObjects.find((c) => c.status === "ACTIVE")?.id ?? "";
      setRows((prev) => pruneEmptyCorrectionRows(prev, defaultCo));
      onToast(
        approveAfterSave
          ? "Team Lead edits saved & month approved (consultant snapshot preserved)."
          : "Working copy updated (consultant snapshot preserved).",
        "success"
      );
      if (approveAfterSave && onExitApproverEdit) onExitApproverEdit();
    } catch (e) {
      if (e instanceof ValidationFailedError) setIssues(e.issues);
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

  const flatLinesSig = useMemo(() => normalizeLinesKey(flatLines), [flatLines]);
  const savedLinesSig = useMemo(() => (detail ? normalizeLinesKey(detail.activeLines) : ""), [detail]);

  const isDirty = useMemo(() => {
    if (!detail) return false;
    if (Object.keys(draftCellText).length > 0) return true;
    return flatLinesSig !== savedLinesSig;
  }, [detail, draftCellText, flatLinesSig, savedLinesSig]);

  // Autosave non-blur structural/bulk edits (fill 8h, drag-fill, tariff change, delete row, undo/redo)
  useEffect(() => {
    if (!detail || isPeriodLocked || approverEditMode || hasCellErrors) return;
    if (Object.keys(draftCellText).length > 0) return;
    if (flatLinesSig === savedLinesSig) return;
    if (saveStatus === "ERROR") return;
    const timer = window.setTimeout(() => {
      void runAutosave();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [approverEditMode, detail, draftCellText, flatLinesSig, hasCellErrors, isPeriodLocked, runAutosave, saveStatus, savedLinesSig]);

  // Warn before reloading or closing tab when unsaved edits exist or autosave is still in flight
  useEffect(() => {
    if ((!isDirty && saveStatus !== "SAVING") || isPeriodLocked) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty, isPeriodLocked, saveStatus]);

  const workingDaysLeft = detail?.periodCutoff
    ? countWorkingDaysBetween(new Date().toISOString().slice(0, 10), detail.periodCutoff.consultantCutoff, bootstrap.tenant.holidayCountry)
    : 0;
  const poPctRaw = livePoAllocated && livePoAllocated > 0 ? Math.round((liveWeighted / livePoAllocated) * 100) : 0;
  const poPctArc = Math.min(100, poPctRaw);

  // MY MONTHS VIEW
  if (viewTab === "MONTHS") {
    const activeYear = Number(periodYm.slice(0, 4));
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">My Months ({activeYear})</h1>
            <p className="text-xs text-slate-500">Annual submission history, PO utilization, and audit status for {activeUser?.fullName}.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-0.5 shadow-2xs">
              <button
                type="button"
                aria-label="Previous year"
                onClick={() => onChangePeriod(`${activeYear - 1}${periodYm.slice(4, 6)}`)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="px-2.5 text-xs font-semibold tabular-nums text-slate-800">{activeYear}</span>
              <button
                type="button"
                aria-label="Next year"
                onClick={() => onChangePeriod(`${activeYear + 1}${periodYm.slice(4, 6)}`)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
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
        </div>

        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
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
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-sidebar-dark px-5 py-3.5 text-white shadow-sm">
          <div className="flex items-center gap-3">
            <FileText className="h-5 w-5 text-sky-300" />
            <div>
              <div className="text-sm font-semibold">
                Approver Edit Mode · {activeUser?.fullName} ({formatPeriodLabel(periodYm)})
              </div>
              <div className="text-xs text-slate-300">
                Changes update only the working copy. The consultant’s original submitted snapshot remains immutable.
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
              className={`rounded-lg px-2.5 py-1 transition ${gridMode === "WEEK" ? "btn-brand" : "text-slate-600 hover:text-slate-900"}`}
            >
              Week
            </button>
            <button
              type="button"
              onClick={() => setGridMode("MONTH")}
              className={`rounded-lg px-2.5 py-1 transition ${gridMode === "MONTH" ? "btn-brand" : "text-slate-600 hover:text-slate-900"}`}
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
                <svg className="h-14 w-14 -rotate-90" viewBox="0 0 36 36" aria-hidden="true">
                  <circle cx="18" cy="18" r="15.9155" fill="none" stroke="var(--color-surface-raised)" strokeWidth="3.2" />
                  <circle
                    cx="18"
                    cy="18"
                    r="15.9155"
                    fill="none"
                    stroke={poHealth === "EXCEEDED" ? "#e11d48" : poHealth === "LOW" ? "#d97706" : "var(--brand-primary)"}
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    strokeDasharray={`${poPctArc}, 100`}
                  />
                </svg>
                <span className={`tabular-nums absolute text-[11px] font-bold ${poHealth === "EXCEEDED" ? "text-rose-600" : "text-slate-800"}`}>
                  {poPctRaw}%
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">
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
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Daily pace ({workingDaysFilled}/{workingDays.length} days)</span>
                  <button
                    type="button"
                    onClick={() => setShowAllKpis((v) => !v)}
                    className="inline-flex items-center gap-0.5 font-semibold text-slate-600 hover:text-slate-900"
                  >
                    {showAllKpis ? "Less" : "7 KPIs"}
                    {showAllKpis ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                </div>

                {/* Crisp SVG Mini Bar Chart (full month daily pace) */}
                <div className="mt-2 flex h-10 items-end gap-[2px]">
                  {allDays.map((d) => {
                    const h = dailyTotals[d] ?? 0;
                    const cap = bootstrap.systemParameters.maxDailyHours || 12;
                    const heightPct = Math.min(100, Math.round((h / Math.max(8, cap)) * 100));
                    const isHol = Boolean(holidays[d]);
                    return (
                      <div key={d} className="group relative flex h-full flex-1 flex-col justify-end" title={`${d}: ${formatCompactHours(h)}h${isHol ? ` (${holidays[d]})` : ""}`}>
                        <div
                          className={`w-full rounded-t-xs transition-colors duration-150 ${
                            h > 24.005
                              ? "bg-rose-500"
                              : h > cap + 0.005
                                ? "bg-amber-500"
                                : h > 0
                                  ? "bg-[var(--brand-primary)]"
                                  : isHol
                                    ? "bg-amber-200"
                                    : "bg-slate-100"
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
                  <div className="text-[11px] font-medium text-slate-500">{k.label}</div>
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
              {detail.header.status === "APPROVED"
                ? "Month approved and locked. Inspect/print A4 PDF or contact an Admin to unlock."
                : detail.header.status === "RELEASED"
                  ? "Month released for approval. Inspect/print A4 PDF or click Ask Correction in the footer."
                  : `Month locked (${detail.header.status}). Inspect/print A4 PDF or contact FinOps Admin.`}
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
          <div className="flex flex-wrap items-center gap-2">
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
              onClick={() => {
                setPriorCorrYm(shiftPeriodYm(periodYm, -1));
                setPriorCorrOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-40"
              title="Book forgotten hours from a previously closed month inside this open accounting period"
            >
              <CalendarClock className="h-3.5 w-3.5" /> Correction (prev. month)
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
            <span className="hidden md:inline">Supports decimals (7,5) &amp; hh:mm (7:30, 7u52) · Arrow keys ·</span>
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

        {hasCellErrors && (
          <div role="alert" className="flex items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
              <span>
                {Object.values(cellErrors)[0]} (Press <kbd className="rounded bg-white px-1 font-mono text-[10px]">Esc</kbd> inside a cell to revert.)
              </span>
            </div>
            <span className="shrink-0 font-mono text-[11px] font-semibold">{Object.keys(cellErrors).length} invalid cell(s)</span>
          </div>
        )}

        <div className="overflow-x-auto select-none">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-500">
                <th
                  className={`md:sticky md:left-0 md:z-20 border-r border-slate-200/80 bg-slate-50 py-2.5 text-left font-semibold ${
                    gridMode === "MONTH"
                      ? "w-[205px] min-w-[205px] max-w-[205px] px-3"
                      : "w-[220px] min-w-[220px] max-w-[220px] px-3"
                  }`}
                >
                  {objectColTitle}
                </th>
                <th
                  className={`md:sticky md:z-20 border-r border-slate-200/80 bg-slate-50 py-2.5 text-left font-semibold ${
                    gridMode === "MONTH"
                      ? "md:left-[205px] w-[106px] min-w-[106px] max-w-[106px] px-2"
                      : "md:left-[220px] w-[112px] min-w-[112px] max-w-[112px] px-2"
                  }`}
                >
                  Tariff
                </th>
                <th
                  className={`md:sticky md:z-20 border-r border-slate-200/80 bg-slate-50 py-2.5 text-right font-semibold md:sticky-col-shadow ${
                    gridMode === "MONTH"
                      ? "md:left-[311px] w-[54px] min-w-[54px] max-w-[54px] px-2"
                      : "md:left-[332px] w-[58px] min-w-[58px] max-w-[58px] px-2"
                  }`}
                >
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
                      className={`border-r border-slate-100 py-2 text-center font-medium ${
                        gridMode === "MONTH" ? "min-w-[46px] px-0.5" : "min-w-[50px] px-1"
                      } ${
                        holidayName ? "bg-amber-50 text-amber-800" : wknd ? "bg-slate-100/70 text-slate-400" : "text-slate-600"
                      }`}
                    >
                      <div className="text-[11px] font-medium opacity-75">{WEEKDAY_SHORT[dow]}</div>
                      <div className="tabular-nums text-xs font-bold">{Number(d.slice(8, 10))}</div>
                    </th>
                  );
                })}
                <th className="min-w-[56px] bg-slate-50 px-2 py-2.5 text-right font-semibold text-slate-700">
                  {gridMode === "WEEK" ? "Week" : "Total"}
                </th>
                <th className="w-[84px] bg-slate-50 px-1.5 py-2.5 text-right font-semibold text-slate-400" />
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {rows.map((row, rIdx) => {
                const co = coMap.get(row.costObjectId);
                const cp = normalizeCorrectionPeriod(row.correctionPeriod);
                const isCorr = Boolean(cp);
                const monthRowSum = round2(Object.values(row.hoursByDate).reduce((s, h) => s + h, 0));
                const visibleRowSum = round2(visibleDays.reduce((s, d) => s + (row.hoursByDate[d] ?? 0), 0));

                return (
                  <tr
                    key={row.rowId}
                    onClick={() => setActiveRowId(row.rowId)}
                    className={`group transition ${
                      isCorr ? "bg-sky-50/60 hover:bg-sky-100/60" : "bg-white hover:bg-slate-50/70"
                    }`}
                  >
                    <td
                      className={`md:sticky md:left-0 md:z-10 overflow-hidden border-r border-slate-200/70 py-2 ${
                        gridMode === "MONTH"
                          ? "w-[205px] min-w-[205px] max-w-[205px] px-2"
                          : "w-[220px] min-w-[220px] max-w-[220px] px-2.5"
                      } ${isCorr ? "bg-sky-50" : "bg-white group-hover:bg-slate-50"}`}
                    >
                      <button
                        type="button"
                        disabled={isPeriodLocked}
                        onClick={() => {
                          setActiveRowId(row.rowId);
                          setVhRowId(row.rowId);
                        }}
                        className="flex w-full items-center justify-between gap-2 overflow-hidden rounded-lg px-2 py-1 text-left transition hover:bg-white hover:ring-1 hover:ring-slate-200 disabled:pointer-events-none"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-mono text-xs font-semibold text-slate-900">
                              {co ? (co.subCode ? `${co.code} / ${co.subCode}` : co.code) : "Select booking object..."}
                            </span>
                            {cp && (
                              <span
                                className="inline-flex shrink-0 items-center rounded-full border border-sky-200 bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800"
                                title={`Prior-month correction for ${formatPeriodLabel(cp)}`}
                              >
                                {formatCorrectionBadge(cp)}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-slate-500">{co?.label ?? "Click to search"}</div>
                        </div>
                        {!isPeriodLocked && <Search className="h-3.5 w-3.5 shrink-0 text-slate-300 group-hover:text-slate-500" />}
                      </button>
                    </td>

                    <td
                      className={`md:sticky md:z-10 border-r border-slate-200/70 py-2 ${
                        gridMode === "MONTH"
                          ? "md:left-[205px] w-[106px] min-w-[106px] max-w-[106px] px-1.5"
                          : "md:left-[220px] w-[112px] min-w-[112px] max-w-[112px] px-1.5"
                      } ${isCorr ? "bg-sky-50" : "bg-white group-hover:bg-slate-50"}`}
                    >
                      <select
                        disabled={isPeriodLocked}
                        aria-label="Tariff code"
                        value={row.serviceCode}
                        onFocus={() => setActiveRowId(row.rowId)}
                        onChange={(e) => {
                          const val = e.target.value;
                          commitRowsChange((prev) => prev.map((r) => (r.rowId === row.rowId ? { ...r, serviceCode: val } : r)));
                        }}
                        className={`w-full rounded-lg border border-slate-200 bg-white py-1.5 font-semibold text-slate-700 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 ${
                          gridMode === "MONTH" ? "px-1.5 text-[11px]" : "px-1.5 text-[11px]"
                        }`}
                      >
                        {bootstrap.serviceCodes.filter((sc) => sc.active || sc.code === row.serviceCode).map((sc) => (
                          <option key={sc.code} value={sc.code}>
                            {sc.code} ({sc.poWeight.toFixed(1)}x)
                          </option>
                        ))}
                      </select>
                    </td>

                    <td
                      className={`tabular-nums md:sticky md:z-10 border-r border-slate-200/70 py-2 text-right font-semibold text-slate-600 md:sticky-col-shadow ${
                        gridMode === "MONTH"
                          ? "md:left-[311px] w-[54px] min-w-[54px] max-w-[54px] px-2 text-[11px]"
                          : "md:left-[332px] w-[58px] min-w-[58px] max-w-[58px] px-2"
                      } ${isCorr ? "bg-sky-50" : "bg-white group-hover:bg-slate-50"}`}
                    >
                      {monthRowSum > 0 ? formatCompactHours(monthRowSum) : "0"}
                    </td>

                    {visibleDays.map((d, cIdx) => {
                      const val = row.hoursByDate[d];
                      const cellKey = `${row.rowId}|${d}`;
                      const cellErr = cellErrors[cellKey];
                      const dayNum = Number(d.slice(8, 10));
                      const invalidCorrDay = Boolean(cp && dayNum > getDaysInMonth(cp).length);
                      const cellDisabled = isPeriodLocked || invalidCorrDay;
                      const displayValue =
                        cellKey in draftCellText ? draftCellText[cellKey] : val !== undefined ? formatCompactHours(val) : "";
                      const effDate = !invalidCorrDay ? resolveEffectiveRowDate(d, cp) : d;
                      const corrDayHint =
                        cp && !invalidCorrDay
                          ? `${formatPeriodLabel(cp)} day ${dayNum} (${WEEKDAY_SHORT[getDayOfWeekUtc(effDate)]}, ${effDate})`
                          : undefined;
                      const isHol = Boolean(holidays[d]);
                      const wknd = isWeekend(d);
                      const bucketSum = bucketedDailyTotals[`${d}|${cp ?? ""}`] ?? 0;
                      const overHardCap = bucketSum > 24.005;
                      const overSoftCap =
                        !overHardCap &&
                        bootstrap.systemParameters.ruleModes.R3 !== "OFF" &&
                        bucketSum > bootstrap.systemParameters.maxDailyHours + 0.005;
                      const inDragRange =
                        !invalidCorrDay &&
                        dragFill &&
                        dragFill.rowId === row.rowId &&
                        cIdx >= Math.min(dragFill.startCol, dragFill.endCol) &&
                        cIdx <= Math.max(dragFill.startCol, dragFill.endCol);
                      const cellTooltip = invalidCorrDay
                        ? `Day ${dayNum} does not exist in ${formatPeriodLabel(cp as string)}`
                        : cellErr
                          ? cellErr
                          : overHardCap
                            ? `Hard physical 24h/day limit exceeded (${bucketSum.toFixed(2)} h)`
                            : overSoftCap
                              ? `Exceeds ${bootstrap.systemParameters.maxDailyHours}h daily cap (${bucketSum.toFixed(2)} h)`
                              : corrDayHint;

                      return (
                        <td
                          key={d}
                          title={cellTooltip}
                          onMouseEnter={() => {
                            if (dragFill && dragFill.rowId === row.rowId) {
                              setDragFill({ ...dragFill, endCol: cIdx });
                            }
                          }}
                          className={`relative border-r border-slate-100 ${gridMode === "MONTH" ? "p-0.5" : "p-1"} ${
                            invalidCorrDay
                              ? "bg-slate-100/80"
                              : inDragRange
                                ? "bg-brand-soft ring-1 ring-inset ring-[var(--brand-primary)]"
                                : cellErr || overHardCap
                                  ? "bg-rose-50"
                                  : overSoftCap
                                    ? bootstrap.systemParameters.ruleModes.R3 === "ERROR"
                                      ? "bg-rose-50/80"
                                      : "bg-amber-50/80"
                                    : isCorr
                                      ? ""
                                      : isHol
                                        ? "bg-amber-50/70"
                                        : wknd
                                          ? "bg-slate-50"
                                          : ""
                          }`}
                        >
                          <input
                            type="text"
                            inputMode="text"
                            aria-label={`${co?.code ?? "Row"} ${row.serviceCode} ${corrDayHint ?? d}`}
                            aria-invalid={Boolean(cellErr || overHardCap)}
                            data-grid-row={rIdx}
                            data-grid-col={cIdx}
                            disabled={cellDisabled}
                            value={invalidCorrDay ? "" : displayValue}
                            title={cellTooltip}
                            onFocus={(e) => {
                              if (skipBlurCellRef.current === cellKey) {
                                skipBlurCellRef.current = null;
                              }
                              setActiveRowId(row.rowId);
                              e.currentTarget.select();
                            }}
                            onBlur={(e) => {
                              if (skipBlurCellRef.current === cellKey) {
                                skipBlurCellRef.current = null;
                                return;
                              }
                              commitCellValue(row.rowId, d, e.currentTarget.value);
                            }}
                            onKeyDown={(e) => handleCellKeyDown(e, row.rowId, d, rIdx, cIdx)}
                            onChange={(e) => handleCellChange(row.rowId, d, e.target.value)}
                            placeholder={invalidCorrDay ? "" : "·"}
                            className={`tabular-nums w-full rounded-md text-center transition focus:bg-white focus:ring-2 focus:outline-none disabled:bg-transparent ${
                              gridMode === "MONTH"
                                ? "px-0.5 py-1 text-[11px] tracking-tight"
                                : "px-1 py-1.5 text-xs"
                            } ${
                              cellErr
                                ? "bg-rose-50 font-semibold text-rose-800 ring-2 ring-rose-500 focus:ring-rose-500"
                                : "focus:ring-[var(--brand-primary)]"
                            } ${
                              !cellErr && displayValue ? "font-semibold text-slate-900" : !cellErr ? "text-slate-300" : ""
                            } ${!cellErr && (overHardCap || (overSoftCap && bootstrap.systemParameters.ruleModes.R3 === "ERROR")) ? "text-rose-700" : ""}`}
                          />
                          {/* Excel-style Drag-to-Fill Handle */}
                          {!cellDisabled && !cellErr && val && val > 0 && (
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

                    <td className="tabular-nums whitespace-nowrap bg-slate-50/60 px-2.5 py-2 text-right font-bold text-slate-900">
                      {formatCompactHours(visibleRowSum)}
                    </td>

                    {/* Clean Row Hover Actions (Zero Radio Buttons!) */}
                    <td className="px-2 py-2 text-right">
                      {!isPeriodLocked && (
                        <div className="inline-flex items-center gap-0.5 opacity-60 transition group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => handleFillRowWeek(row.rowId, 8)}
                            aria-label="Fill working days with 8h"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-brand-soft hover:text-brand"
                            title="Fill working days with 8h (skips holidays)"
                          >
                            <Zap className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicateRow(row)}
                            aria-label="Duplicate line"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            title="Duplicate line"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(row.rowId)}
                            aria-label="Delete line"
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
                <td
                  className={`md:sticky md:left-0 md:z-10 border-r border-slate-200 bg-slate-50 py-2.5 text-xs font-semibold text-slate-600 ${
                    gridMode === "MONTH" ? "px-3" : "px-4"
                  }`}
                  colSpan={2}
                >
                  Daily total
                </td>
                <td
                  className={`tabular-nums md:sticky md:z-10 border-r border-slate-200 bg-slate-50 py-2.5 text-right md:sticky-col-shadow ${
                    gridMode === "MONTH"
                      ? "md:left-[311px] w-[54px] min-w-[54px] max-w-[54px] px-2 text-[11px]"
                      : "md:left-[332px] w-[58px] min-w-[58px] max-w-[58px] px-2"
                  }`}
                >
                  {formatCompactHours(liveBase)}
                </td>
                {visibleDays.map((d) => {
                  const sum = dailyTotals[d] ?? 0;
                  const anyHard = Object.entries(bucketedDailyTotals).some(([k, v]) => k.startsWith(`${d}|`) && v > 24.005);
                  const overSoft =
                    !anyHard &&
                    bootstrap.systemParameters.ruleModes.R3 !== "OFF" &&
                    Object.entries(bucketedDailyTotals).some(
                      ([k, v]) => k.startsWith(`${d}|`) && v > bootstrap.systemParameters.maxDailyHours + 0.005
                    );
                  return (
                    <td
                      key={d}
                      className={`tabular-nums whitespace-nowrap border-r border-slate-100 py-2.5 text-center ${
                        gridMode === "MONTH" ? "px-0.5 text-[11px] tracking-tight" : "px-1"
                      } ${
                        anyHard || (overSoft && bootstrap.systemParameters.ruleModes.R3 === "ERROR")
                          ? "bg-rose-100 text-rose-700"
                          : overSoft
                            ? "bg-amber-100 text-amber-800"
                            : sum > 0
                              ? "text-slate-900"
                              : "text-slate-300"
                      }`}
                    >
                      {sum > 0 ? formatCompactHours(sum) : "·"}
                    </td>
                  );
                })}
                <td className="tabular-nums whitespace-nowrap bg-slate-100/80 px-2.5 py-2.5 text-right">
                  {formatCompactHours(round2(visibleDays.reduce((s, d) => s + (dailyTotals[d] ?? 0), 0)))}
                </td>
                <td className="bg-slate-50" />
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* STICKY FLOATING ACTION BAR */}
      {detail && (
        <div className="no-print sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-md sm:px-5 sm:py-3">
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
              <div className="modal-surface absolute bottom-12 left-0 w-96 max-w-[90vw] rounded-2xl border border-slate-200 bg-white p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">Validation check</span>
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
            {saveStatus === "SAVING" && !isPeriodLocked ? (
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                Saving...
              </span>
            ) : isDirty && !isPeriodLocked ? (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                {saveStatus === "ERROR" ? "Autosave blocked" : "Unsaved edits"}
              </span>
            ) : saveStatus === "SAVED" && !isPeriodLocked && !approverEditMode ? (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                Draft saved
              </span>
            ) : null}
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
                  disabled={busy || isPeriodLocked || hasCellErrors}
                  onClick={() => handleApproverSave(false)}
                  className="rounded-xl border border-purple-200 bg-purple-50 px-3.5 py-2 text-xs font-semibold text-purple-900 hover:bg-purple-100 disabled:opacity-40"
                >
                  Save Working Copy
                </button>
                <button
                  type="button"
                  disabled={busy || isPeriodLocked || hasCellErrors}
                  onClick={() => handleApproverSave(true)}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  Save &amp; Approve
                </button>
              </>
            ) : (
              <>
                {detail.header.status === "RELEASED" && (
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
                  disabled={busy || isPeriodLocked || hasCellErrors}
                  onClick={handleSave}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={busy || isPeriodLocked || hasCellErrors}
                  onClick={handleOpenReleaseConfirm}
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
        lowPoWarnHours={bootstrap.systemParameters.lowPoWarnHours}
        hasWhiteLabel={bootstrap.licenseStatus.unlockedFeatures.includes("WHITE_LABEL")}
        hasUnsavedChanges={isDirty}
        onClose={() => setInspectOpen(false)}
      />

      {/* Confirm Release Month Modal */}
      {releaseConfirmOpen && detail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setReleaseConfirmOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Release Month"
        >
          <div
            className="modal-surface w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const blockingErrors = combinedIssues.filter((i) => i.severity === "ERROR");
              const openAdvisories = combinedIssues.filter((i) => i.severity === "WARNING");
              return (
                <>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Release {formatPeriodLabel(periodYm)}?
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Releasing freezes your submitted snapshot and sends this timesheet to your Team Lead for approval.
                  </p>

                  <div className="mt-3.5 grid grid-cols-2 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs sm:grid-cols-3">
                    <div>
                      <div className="text-[11px] font-medium text-slate-500">Total Hours</div>
                      <div className="tabular-nums mt-0.5 text-base font-bold text-slate-900">{liveBase.toFixed(2)} h</div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-slate-500">Weighted PO</div>
                      <div className="text-brand tabular-nums mt-0.5 text-base font-bold">{liveWeighted.toFixed(2)} h</div>
                    </div>
                    {livePoRemaining !== null && (
                      <div className="col-span-2 sm:col-span-1">
                        <div className="text-[11px] font-medium text-slate-500">PO Remaining</div>
                        <div
                          className={`tabular-nums mt-0.5 text-base font-bold ${
                            livePoRemaining < 0 ? "text-rose-600" : "text-emerald-700"
                          }`}
                        >
                          {livePoRemaining.toFixed(2)} h
                        </div>
                      </div>
                    )}
                  </div>

                  {blockingErrors.length > 0 && (
                    <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                      <div className="flex items-center gap-1.5 font-semibold text-rose-800">
                        <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600" />
                        <span>
                          {blockingErrors.length} blocking {blockingErrors.length === 1 ? "issue" : "issues"} must be fixed before releasing
                        </span>
                      </div>
                      <ul className="mt-1.5 max-h-40 list-disc space-y-1 overflow-y-auto pl-4 text-[11px]">
                        {blockingErrors.map((iss, idx) => (
                          <li key={idx}>
                            <span className="font-mono font-semibold">{iss.rule}:</span> {iss.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {openAdvisories.length > 0 ? (
                    <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                      <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                        <span>
                          {openAdvisories.length} open {openAdvisories.length === 1 ? "advisory" : "advisories"}
                        </span>
                      </div>
                      <ul className="mt-1.5 max-h-40 list-disc space-y-1 overflow-y-auto pl-4 text-[11px] text-amber-900">
                        {openAdvisories.map((iss, idx) => (
                          <li key={idx}>
                            <span className="font-mono font-semibold">{iss.rule}:</span> {iss.message}
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 text-[11px] text-amber-800">
                        You can go back to adjust tariffs now, or release anyway (advisories will also be flagged for your Team Lead).
                      </p>
                    </div>
                  ) : blockingErrors.length === 0 ? (
                    <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-800">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      <span>All validation rules pass. No open advisories.</span>
                    </div>
                  ) : null}

                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReleaseConfirmOpen(false)}
                      className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {openAdvisories.length > 0 || blockingErrors.length > 0 ? "Go Back & Fix" : "Cancel"}
                    </button>
                    <button
                      type="button"
                      disabled={busy || blockingErrors.length > 0 || hasCellErrors}
                      onClick={() => void handleConfirmRelease()}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40 ${
                        openAdvisories.length > 0
                          ? "bg-amber-600 hover:bg-amber-700"
                          : "btn-brand"
                      }`}
                    >
                      <Send className="h-3.5 w-3.5" />
                      {openAdvisories.length > 0 ? "Release Anyway" : "Confirm Release"}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Add Prior-Month Correction Line Modal (Feature 5) */}
      {priorCorrOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setPriorCorrOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Add Prior-Month Correction Row"
        >
          <div
            className="modal-surface w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-slate-900">Add Prior-Month Correction Row</h3>
            <p className="mt-1 text-xs text-slate-500">
              Book forgotten hours from a previously closed month inside <strong>{formatPeriodLabel(periodYm)}</strong> without reopening closed books.
              Daily hours caps are evaluated separately for each correction month.
            </p>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700">Prior Accounting Period</label>
                <select
                  value={priorCorrYm}
                  onChange={(e) => setPriorCorrYm(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-medium text-slate-800 focus:border-slate-400 focus:outline-none"
                >
                  {priorMonthOptions.map((ym) => (
                    <option key={ym} value={ym}>
                      {formatPeriodLabel(ym)} ({ym})
                    </option>
                  ))}
                </select>
              </div>
              {(() => {
                const src = rows.find((r) => r.rowId === activeRowId) ?? rows[0];
                const srcCo = src ? coMap.get(src.costObjectId) : undefined;
                return (
                  <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-slate-700">
                    <input
                      type="checkbox"
                      checked={priorCorrCopyActive}
                      onChange={(e) => setPriorCorrCopyActive(e.target.checked)}
                      className="mt-0.5 rounded"
                    />
                    <span>
                      <span className="font-semibold">Copy booking object &amp; tariff from active row</span>
                      {srcCo && (
                        <span className="mt-0.5 block font-mono text-[11px] text-slate-500">
                          {srcCo.code}{srcCo.subCode ? ` / ${srcCo.subCode}` : ""} · {src?.serviceCode}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })()}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPriorCorrOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleAddCorrectionLine}
                className="btn-brand rounded-lg px-3.5 py-1.5 text-xs font-semibold"
              >
                Add Correction Line
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ask for Correction Modal */}
      {correctionOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setCorrectionOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Request Post-Release Correction"
        >
          <div
            className="modal-surface w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-slate-900">Request Post-Release Correction</h3>
            <p className="mt-1 text-xs text-slate-500">Flags a priority badge for your Team Lead without reopening hours prematurely.</p>
            <textarea
              rows={3}
              value={correctionComment}
              onChange={(e) => setCorrectionComment(e.target.value)}
              placeholder="Describe what needs to be adjusted…"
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
