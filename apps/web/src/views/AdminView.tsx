import {
  DEFAULT_TENANT_ID,
  exportLinesToCsv,
  generateBulkTimesheetDailyTemplateCsv,
  generateBulkTimesheetMatrixTemplateCsv,
  parseBulkPoPaste,
  proposeWorkingDayCutoffs,
  type AdminUnlockCommand,
  type ApprovalWorklistRow,
  type AuditEvent,
  type BootstrapPayload,
  type ExportBatch,
  type ExportBatchLine,
  type PeriodCutoff,
  type PoBudgetRow,
  type RuleCode,
  type RuleMode,
  type StorageAdapter,
  type SystemParameters,
  type TimesheetDetail
} from "@taktsheet/core";
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  ClipboardPaste,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  History,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Unlock,
  Upload,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BulkUploadWizardModal } from "../components/BulkUploadWizardModal";
import { InfoPopover } from "../components/InfoPopover";
import { InspectionModal } from "../components/InspectionModal";
import {
  formatCorrectionBadge,
  formatCorrectionShort,
  formatLocalDateTime,
  formatPeriodLabel,
  formatShortPeriod,
  HoursWithPrecision,
  StatusBadge
} from "../components/StatusBadge";
import { VersionHistoryModal } from "../components/VersionHistoryModal";
import type { NavRoute } from "../App";

export type AdminSection = "UNLOCK" | "PO_BUDGETS" | "EXPORTS" | "CUTOFFS" | "PARAMS" | "SAFETY_NET";

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  section: AdminSection;
  onNavigateSection?: (sec: NavRoute) => void;
  onRefreshBootstrap: () => Promise<void>;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

const RULE_LABELS: Record<RuleCode, string> = {
  R1: "Period & Cutoff Lock",
  R2: "Booking Object Pattern",
  R3: "Daily Hours Cap (Hard 24h Ceiling + Configurable Cap)",
  R4: "Active Booking Object Check",
  R5: "Holiday / Weekend Tariff Advisory",
  R6: "Weighted PO Budget Cap",
  R7: "Mandatory Rejection Comment",
  R8: "Optimistic Concurrency Guard (HTTP 409)",
  R9: "Approver Unapprove Governance Gate"
};

const EXCEL_SAMPLE = `EmployeeID\tHours\tPONumber\tLine
EXT-1001\t184,50\tPO-2026-101\tL1
EXT-1002\t172.00\tPO-2026-102\tL1
EXT-1003\t168,00\tPO-2026-103\tL2
EXT-1004\t156,50\tPO-2026-104\tL1
EXT-1005\t190.00\tPO-2026-105\tL1
EXT-1006\t144,00\tPO-2026-106\tL1
EXT-1001\t199,00\tPO-2026-101\tL1
EXT-9999\t120,00\tPO-UNKNOWN\tL1`;

function downloadCsvFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminView({
  adapter,
  bootstrap,
  actorId,
  section,
  onNavigateSection,
  onRefreshBootstrap,
  onToast
}: Props) {
  const [busy, setBusy] = useState(false);

  const [cutoffs, setCutoffs] = useState<PeriodCutoff[]>(bootstrap.periodCutoffs);
  const availablePeriods = useMemo(
    () => [...cutoffs].sort((a, b) => b.periodYm.localeCompare(a.periodYm)),
    [cutoffs]
  );
  const defaultOpenPeriod = useMemo(() => {
    const latestOpen = availablePeriods.find((c) => c.isOpen);
    return latestOpen?.periodYm ?? availablePeriods[0]?.periodYm ?? "202612";
  }, [availablePeriods]);

  // PO Budgets state (full-width table + Add/Edit Modal + Bulk Paste Modal)
  const [poPeriod, setPoPeriod] = useState(defaultOpenPeriod);
  const [poRows, setPoRows] = useState<PoBudgetRow[]>([]);
  const [poSearch, setPoSearch] = useState("");
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [bulkPoOpen, setBulkPoOpen] = useState(false);
  const [bulkPoText, setBulkPoText] = useState("");
  const [singleUserId, setSingleUserId] = useState(
    () => bootstrap.users.find((u) => u.active)?.id ?? bootstrap.users[0]?.id ?? ""
  );
  const [singlePoNum, setSinglePoNum] = useState("PO-2026-101");
  const [singlePoItem, setSinglePoItem] = useState("L1");
  const [singleHours, setSingleHours] = useState("176");
  const [singlePoError, setSinglePoError] = useState<string | null>(null);
  const poHoursInputRef = useRef<HTMLInputElement>(null);

  // Period Cutoffs state (full-width table + year filter + Add/Edit Modal)
  const [cutoffYearFilter, setCutoffYearFilter] = useState<string>("ALL");
  const [cutoffSearch, setCutoffSearch] = useState("");
  const [cutoffModalOpen, setCutoffModalOpen] = useState(false);
  const [cutoffPeriod, setCutoffPeriod] = useState("202612");
  const [consultantCutoff, setConsultantCutoff] = useState("2027-01-15");
  const [approverCutoff, setApproverCutoff] = useState("2027-01-20");
  const [cutoffOpen, setCutoffOpen] = useState(true);
  const [initYear, setInitYear] = useState(2027);

  // Timesheets Status Administration (UNLOCK)
  const [unlockPeriod, setUnlockPeriod] = useState(() => {
    const nov = bootstrap.periodCutoffs.find((c) => c.periodYm === "202611");
    return nov ? "202611" : defaultOpenPeriod;
  });
  const [unlockStatusFilter, setUnlockStatusFilter] = useState<
    "ALL" | "APPROVED" | "RELEASED" | "CORRECTION_REQ" | "REOPENED" | "DRAFT"
  >("ALL");
  const [unlockSearch, setUnlockSearch] = useState("");
  const [unlockRows, setUnlockRows] = useState<ApprovalWorklistRow[]>([]);
  const [pendingAction, setPendingAction] = useState<{
    row: ApprovalWorklistRow;
    action: AdminUnlockCommand["action"];
  } | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [inspectDetail, setInspectDetail] = useState<TimesheetDetail | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ userId: string; periodYm: string } | null>(null);
  const [bulkWizardOpen, setBulkWizardOpen] = useState(false);

  // Exports
  const [exportPeriod, setExportPeriod] = useState(() => {
    const nov = bootstrap.periodCutoffs.find((c) => c.periodYm === "202611");
    return nov ? "202611" : defaultOpenPeriod;
  });
  const [deltaPreview, setDeltaPreview] = useState<ExportBatchLine[]>([]);
  const [batches, setBatches] = useState<ExportBatch[]>([]);

  // Settings & Governance Rules (dirty tracking!)
  const [params, setParams] = useState<SystemParameters>(bootstrap.systemParameters);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  // Safety Net state
  const [replayUserId, setReplayUserId] = useState("u-cons-2");
  const [replayPeriod, setReplayPeriod] = useState("202611");
  const [replayReason, setReplayReason] = useState("");
  const [replayPreview, setReplayPreview] = useState<TimesheetDetail | null>(null);

  const todayIso = new Date().toISOString().slice(0, 10);

  const loadUnlockRows = useCallback(async () => {
    try {
      const unlockList = await adapter.listApprovals({
        tenantId: DEFAULT_TENANT_ID,
        periodYm: unlockPeriod,
        status: unlockStatusFilter,
        search: unlockSearch,
        includeDrafts: true
      });
      setUnlockRows(unlockList);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to load consultant timesheets", "error");
    }
  }, [adapter, onToast, unlockPeriod, unlockSearch, unlockStatusFilter]);

  const loadData = useCallback(async () => {
    try {
      const [c, po, delta, b, aud] = await Promise.all([
        adapter.listPeriodCutoffs(DEFAULT_TENANT_ID),
        adapter.listPoBudgets(DEFAULT_TENANT_ID, poPeriod),
        adapter.previewAccountingExport(DEFAULT_TENANT_ID, exportPeriod),
        adapter.listExportBatches(DEFAULT_TENANT_ID),
        adapter.listAuditEvents(DEFAULT_TENANT_ID, 60)
      ]);
      setCutoffs(c);
      setPoRows(po);
      setDeltaPreview(delta);
      setBatches(b);
      setAuditEvents(aud);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to load admin data", "error");
    }
  }, [adapter, exportPeriod, onToast, poPeriod]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    void loadUnlockRows();
  }, [loadUnlockRows]);

  useEffect(() => {
    setParams(bootstrap.systemParameters);
  }, [bootstrap.systemParameters]);

  useEffect(() => {
    if (section !== "SAFETY_NET" || !replayUserId || !replayPeriod) return;
    adapter
      .getTimesheet(DEFAULT_TENANT_ID, replayUserId, replayPeriod)
      .then(setReplayPreview)
      .catch(() => setReplayPreview(null));
  }, [adapter, replayPeriod, replayUserId, section]);

  const paramsDirty = useMemo(
    () =>
      JSON.stringify({ ...params, updatedAt: "", updatedBy: "" }) !==
      JSON.stringify({ ...bootstrap.systemParameters, updatedAt: "", updatedBy: "" }),
    [bootstrap.systemParameters, params]
  );

  // Admin top KPI summary
  const adminKpis = useMemo(() => {
    const lowPoCount = poRows.filter((r) => r.remainingHours < bootstrap.systemParameters.lowPoWarnHours).length;
    const openPeriodsCount = cutoffs.filter((c) => c.isOpen).length;
    const activeCut = cutoffs.find((c) => c.periodYm === defaultOpenPeriod) ?? cutoffs[0];
    return {
      poBudgetCount: poRows.length,
      lowPoCount,
      pendingExportCount: deltaPreview.length,
      openPeriodsCount,
      totalPeriodsCount: cutoffs.length,
      activeDeadline: activeCut?.consultantCutoff ?? "-"
    };
  }, [bootstrap.systemParameters.lowPoWarnHours, cutoffs, defaultOpenPeriod, deltaPreview.length, poRows]);

  const filteredPoRows = useMemo(() => {
    if (!poSearch.trim()) return poRows;
    const q = poSearch.trim().toLowerCase();
    return poRows.filter((r) =>
      `${r.employeeName} ${r.externalEmpId} ${r.orgUnitName} ${r.poNumber} ${r.poItem}`.toLowerCase().includes(q)
    );
  }, [poRows, poSearch]);

  const cutoffYears = useMemo(() => {
    const ys = [...new Set(cutoffs.map((c) => c.periodYm.slice(0, 4)))].sort((a, b) => b.localeCompare(a));
    return ["ALL", ...ys];
  }, [cutoffs]);

  const filteredCutoffs = useMemo(() => {
    return cutoffs.filter((c) => {
      if (cutoffYearFilter !== "ALL" && !c.periodYm.startsWith(cutoffYearFilter)) return false;
      if (cutoffSearch.trim()) {
        const q = cutoffSearch.trim().toLowerCase();
        if (!`${c.periodYm} ${formatPeriodLabel(c.periodYm)} ${c.consultantCutoff}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [cutoffSearch, cutoffYearFilter, cutoffs]);

  const bulkPoPreview = useMemo(() => {
    const existingAsBudgets = poRows.map((r) => ({
      id: `po-${r.userId}-${r.periodYm}`,
      tenantId: DEFAULT_TENANT_ID,
      userId: r.userId,
      periodYm: r.periodYm,
      poNumber: r.poNumber,
      poItem: r.poItem,
      allocatedHours: r.allocatedHours,
      updatedBy: actorId,
      updatedAt: ""
    }));
    return parseBulkPoPaste(bulkPoText, bootstrap.users, existingAsBudgets);
  }, [actorId, bootstrap.users, bulkPoText, poRows]);

  const handleSaveCutoff = async () => {
    setBusy(true);
    try {
      await adapter.upsertPeriodCutoff(
        { id: `cut-${cutoffPeriod}`, tenantId: DEFAULT_TENANT_ID, periodYm: cutoffPeriod, consultantCutoff, approverCutoff, isOpen: cutoffOpen },
        actorId
      );
      setCutoffModalOpen(false);
      await Promise.all([loadData(), onRefreshBootstrap()]);
      onToast(`Saved deadline settings for ${formatPeriodLabel(cutoffPeriod)}.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to save cutoff", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleQuickToggleCutoff = async (c: PeriodCutoff) => {
    setBusy(true);
    try {
      await adapter.upsertPeriodCutoff({ ...c, isOpen: !c.isOpen }, actorId);
      await Promise.all([loadData(), onRefreshBootstrap()]);
      onToast(`${formatPeriodLabel(c.periodYm)} is now ${!c.isOpen ? "Open" : "Closed"}.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to toggle period lock", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleInitYear = async () => {
    setBusy(true);
    try {
      await adapter.initializeYearCutoffs(DEFAULT_TENANT_ID, initYear, false, actorId);
      await Promise.all([loadData(), onRefreshBootstrap()]);
      onToast(`Initialized 12 working-day cutoffs for ${initYear} (${bootstrap.tenant.holidayCountry}).`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to initialize year", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSinglePo = async () => {
    setSinglePoError(null);
    if (!singleUserId) {
      setSinglePoError("Please select a consultant.");
      return;
    }
    if (!singlePoNum.trim()) {
      setSinglePoError("PO Reference is required.");
      return;
    }
    const rawHours = singleHours.trim();
    if (poHoursInputRef.current?.validity.badInput || !rawHours) {
      setSinglePoError("Allocated hours must be a valid number.");
      return;
    }
    const hours = Number(rawHours.replace(",", "."));
    if (!Number.isFinite(hours) || hours < 0) {
      setSinglePoError("Allocated hours must be 0 or greater.");
      return;
    }
    setBusy(true);
    try {
      await adapter.upsertPoBudget(
        DEFAULT_TENANT_ID,
        singleUserId,
        poPeriod,
        hours,
        singlePoNum.trim(),
        singlePoItem.trim() || "L1",
        actorId
      );
      setPoModalOpen(false);
      await loadData();
      onToast("PO budget saved.", "success");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to save PO allocation.";
      setSinglePoError(msg);
      onToast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCommitBulkPo = async () => {
    const validRows = bulkPoPreview.rows.filter((r) => r.status === "NEW" || r.status === "UPDATE");
    if (validRows.length === 0) return;
    setBusy(true);
    try {
      const res = await adapter.bulkUpsertPoBudgets(DEFAULT_TENANT_ID, poPeriod, validRows, actorId);
      setBulkPoOpen(false);
      setBulkPoText("");
      await loadData();
      onToast(`Bulk PO import committed: ${res.inserted} new, ${res.updated} updated.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Bulk PO import failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmAdminAction = async () => {
    if (!pendingAction) return;
    if (!actionReason.trim()) {
      onToast("Mandatory audit reason is required.", "error");
      return;
    }
    setBusy(true);
    try {
      await adapter.adminUnlock({
        tenantId: DEFAULT_TENANT_ID,
        userId: pendingAction.row.userId,
        periodYm: pendingAction.row.periodYm,
        action: pendingAction.action,
        actorId,
        actorRole: "ADMIN",
        reason: actionReason.trim()
      });
      setPendingAction(null);
      await Promise.all([loadData(), loadUnlockRows()]);
      onToast(`Executed ${pendingAction.action} for ${pendingAction.row.employeeName}.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Action failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteSafetyNetReplay = async () => {
    if (!replayUserId || !replayPeriod || !replayReason.trim()) {
      onToast("Select consultant, period, and provide a mandatory reason.", "error");
      return;
    }
    setBusy(true);
    try {
      const updated = await adapter.adminUnlock({
        tenantId: DEFAULT_TENANT_ID,
        userId: replayUserId,
        periodYm: replayPeriod,
        action: "REPLAY_SNAPSHOT",
        actorId,
        actorRole: "ADMIN",
        reason: replayReason.trim()
      });
      setReplayPreview(updated);
      setReplayReason("");
      await Promise.all([loadData(), loadUnlockRows()]);
      onToast("Rebuilt working hours from the original submitted snapshot (previous version backed up in History).", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Safety net rebuild failed.", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteExport = async () => {
    if (deltaPreview.length === 0) return;
    setBusy(true);
    try {
      const batch = await adapter.executeAccountingExport(DEFAULT_TENANT_ID, exportPeriod, actorId);
      const csv = exportLinesToCsv(batch.lines);
      downloadCsvFile(`${batch.id}.csv`, csv);
      await loadData();
      onToast(`Committed ${batch.id} (${batch.lineCount} lines) & downloaded CSV.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Export failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveParams = async () => {
    setBusy(true);
    try {
      await adapter.saveSystemParameters(DEFAULT_TENANT_ID, params, actorId);
      await Promise.all([loadData(), onRefreshBootstrap()]);
      onToast("Application settings saved. Changes apply immediately.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Save failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const openAdminInspect = async (row: ApprovalWorklistRow) => {
    try {
      const d = await adapter.getTimesheet(DEFAULT_TENANT_ID, row.userId, row.periodYm);
      setInspectDetail(d);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to load timesheet", "error");
    }
  };

  return (
    <div className="space-y-4 pb-16">
      {/* TRACE-STYLE CLICKABLE 5-CARD ADMIN KPI STRIP */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <button
          type="button"
          onClick={() => onNavigateSection?.("PO_BUDGETS")}
          className="trc-kpi trc-kpi-clickable text-left"
          title="Go to PO budgets"
        >
          <div className="trc-kpi-label">PO budgets ({formatShortPeriod(poPeriod)})</div>
          <div className="tabular-nums mt-1 text-xl font-bold text-brand">
            {adminKpis.poBudgetCount} <span className="text-xs font-normal text-slate-500">POs</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateSection?.("PO_BUDGETS")}
          className="trc-kpi trc-kpi-clickable text-left"
          title="Go to PO budgets"
        >
          <div className="trc-kpi-label">Low PO balance (&lt;{bootstrap.systemParameters.lowPoWarnHours}h)</div>
          <div className={`tabular-nums mt-1 text-xl font-bold ${adminKpis.lowPoCount > 0 ? "text-[#e9730c]" : "text-[#107e3e]"}`}>
            {adminKpis.lowPoCount} <span className="text-xs font-normal text-slate-500">alerts</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateSection?.("EXPORTS")}
          className="trc-kpi trc-kpi-clickable text-left"
          title="Go to Month-end close"
        >
          <div className="trc-kpi-label">Pending export ({formatShortPeriod(exportPeriod)})</div>
          <div className="mt-1.5">
            <span
              className={`inline-flex rounded px-2 py-0.5 text-xs font-bold text-white ${
                adminKpis.pendingExportCount > 0 ? "bg-[#0a6ed1]" : "bg-[#107e3e]"
              }`}
            >
              {adminKpis.pendingExportCount > 0
                ? `${adminKpis.pendingExportCount} pending line(s)`
                : "Fully reconciled"}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateSection?.("CUTOFFS")}
          className="trc-kpi trc-kpi-clickable text-left"
          title="Go to Period calendar"
        >
          <div className="trc-kpi-label">Open periods today</div>
          <div className="tabular-nums mt-1 text-xl font-bold text-[#107e3e]">
            {adminKpis.openPeriodsCount}{" "}
            <span className="text-xs font-normal text-slate-500">/ {adminKpis.totalPeriodsCount}</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateSection?.("CUTOFFS")}
          className="trc-kpi trc-kpi-clickable text-left"
          title="Go to Period calendar"
        >
          <div className="trc-kpi-label">Consultant deadline ({formatShortPeriod(defaultOpenPeriod)})</div>
          <div className="mt-1.5 font-mono text-[14px] font-semibold text-slate-900">{adminKpis.activeDeadline}</div>
        </button>
      </div>

      {/* SECTION 1: TIMESHEETS STATUS ADMINISTRATION (UNLOCK) */}
      {section === "UNLOCK" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600">
              Unapprove or reopen a timesheet on its row, inspect Version History, or launch the 4-step Bulk Upload wizard.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => downloadCsvFile("taktsheet-daily-template.csv", generateBulkTimesheetDailyTemplateCsv())}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" /> Daily CSV
              </button>
              <button
                type="button"
                onClick={() => downloadCsvFile("taktsheet-matrix-template.csv", generateBulkTimesheetMatrixTemplateCsv())}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Matrix CSV
              </button>
              <button
                type="button"
                onClick={() => onNavigateSection?.("BULK_UPLOAD")}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <History className="h-3.5 w-3.5" /> Upload runs &amp; Undo
              </button>
              <button
                type="button"
                onClick={() => setBulkWizardOpen(true)}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold"
              >
                <Upload className="h-3.5 w-3.5" /> Bulk Upload Timesheets (CSV)
              </button>
            </div>
          </div>

          <div className="trc-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[14px] font-semibold text-slate-900">
                  Consultant timesheets ({formatShortPeriod(unlockPeriod)})
                </span>
                <select
                  aria-label="Timesheet administration period"
                  value={unlockPeriod}
                  onChange={(e) => setUnlockPeriod(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800"
                >
                  {availablePeriods.map((c) => (
                    <option key={c.periodYm} value={c.periodYm}>
                      {formatPeriodLabel(c.periodYm)} ({c.periodYm}){c.isOpen ? "" : " - Closed"}
                    </option>
                  ))}
                </select>
                <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-xs font-semibold">
                  {(["ALL", "APPROVED", "RELEASED", "CORRECTION_REQ", "DRAFT"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setUnlockStatusFilter(st)}
                      className={`rounded px-2.5 py-0.5 transition ${
                        unlockStatusFilter === st ? "btn-brand" : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {st === "ALL" ? "All" : st === "CORRECTION_REQ" ? "Corr. Req" : st.charAt(0) + st.slice(1).toLowerCase()}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={unlockSearch}
                  onChange={(e) => setUnlockSearch(e.target.value)}
                  placeholder="Search name, ID or team..."
                  className="w-56 rounded-md border border-slate-300 bg-white py-1 pr-3 pl-8 text-xs focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Consultant</th>
                    <th className="px-3 py-2.5 font-semibold">Team</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Hours</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Weighted PO</th>
                    <th className="px-3 py-2.5 text-right font-semibold">PO Remaining</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Admin Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {unlockRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-10 text-center text-xs text-slate-500">
                        No consultant timesheets match the current period and filter.
                      </td>
                    </tr>
                  ) : (
                    unlockRows.map((r) => {
                      const exceeded = r.poRemaining !== null && r.poRemaining < 0;
                      const lowPo = r.poRemaining !== null && r.poRemaining < bootstrap.systemParameters.lowPoWarnHours;
                      return (
                        <tr key={r.headerId} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{r.employeeName}</span>
                              {r.correctionPeriods?.map((cp) => (
                                <span
                                  key={cp}
                                  className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.2 text-[10px] font-semibold text-sky-900"
                                >
                                  {formatCorrectionShort(cp)}
                                </span>
                              ))}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">{r.externalEmpId}</div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">{r.orgUnitName}</td>
                          <td className="px-3 py-2.5">
                            <StatusBadge status={r.status} editedByApprover={r.editedByApprover} inverted />
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                            <HoursWithPrecision hours={r.baseHours} />
                          </td>
                          <td className="text-brand px-3 py-2.5 text-right font-semibold">
                            <HoursWithPrecision hours={r.weightedHours} />
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right">
                            {r.poRemaining !== null ? (
                              <span
                                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                                  exceeded ? "bg-rose-100 text-rose-800" : lowPo ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-800"
                                }`}
                              >
                                <HoursWithPrecision hours={r.poRemaining} />
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setHistoryTarget({ userId: r.userId, periodYm: r.periodYm })}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <History className="h-3 w-3" /> History
                              </button>
                              <button
                                type="button"
                                onClick={() => void openAdminInspect(r)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Eye className="h-3 w-3" /> Inspect
                              </button>
                              {r.status === "APPROVED" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setActionReason("");
                                    setPendingAction({ row: r, action: "UNAPPROVE" });
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100"
                                >
                                  <Unlock className="h-3 w-3" /> Unapprove
                                </button>
                              )}
                              {(r.status === "RELEASED" || r.status === "CORRECTION_REQ") && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setActionReason("");
                                      setPendingAction({ row: r, action: "UNRELEASE" });
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                                  >
                                    <KeyRound className="h-3 w-3" /> Reopen to Draft
                                  </button>
                                  <span className="inline-flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      disabled={busy || !bootstrap.systemParameters.allowAdminSuperApprove}
                                      onClick={() => {
                                        setActionReason("");
                                        setPendingAction({ row: r, action: "FORCE_APPROVE" });
                                      }}
                                      className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500"
                                    >
                                      <ShieldCheck className="h-3 w-3" />
                                      {bootstrap.systemParameters.allowAdminSuperApprove
                                        ? "Force Approve"
                                        : "Force Approve (disabled in Settings)"}
                                    </button>
                                    {!bootstrap.systemParameters.allowAdminSuperApprove && (
                                      <InfoPopover
                                        title="Force Approve (disabled in Settings)"
                                        body="Force Approve is disabled. Administrators can enable it on the Settings tab to allow approving a timesheet that exceeds the consultant's PO budget."
                                        align="right"
                                      />
                                    )}
                                  </span>
                                </>
                              )}
                              {(r.status === "DRAFT" || r.status === "REOPENED") && (
                                <span className="px-1 text-[11px] text-slate-400">Already in Draft</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: FULL-WIDTH PO BUDGETS (NO STATIC SIDE FORM) */}
      {section === "PO_BUDGETS" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600">Click Edit on any row to adjust a PO balance, or paste rows from Excel.</span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSingleUserId(bootstrap.users.find((u) => u.active)?.id ?? "");
                  setSinglePoNum(`PO-${poPeriod.slice(0, 4)}-101`);
                  setSinglePoItem("L1");
                  setSingleHours("176");
                  setSinglePoError(null);
                  setPoModalOpen(true);
                }}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Add Consultant PO
              </button>
              <button
                type="button"
                onClick={() => setBulkPoOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ClipboardPaste className="h-3.5 w-3.5" /> Bulk Paste from Excel
              </button>
            </div>
          </div>

          <div className="trc-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
              <div className="flex items-center gap-2.5">
                <h2 className="text-[14px] font-semibold text-slate-900">
                  PO budgets and consumption ({formatShortPeriod(poPeriod)})
                </h2>
                <select
                  aria-label="PO budgets period"
                  value={poPeriod}
                  onChange={(e) => setPoPeriod(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800"
                >
                  {availablePeriods.map((c) => (
                    <option key={c.periodYm} value={c.periodYm}>
                      {formatPeriodLabel(c.periodYm)} ({c.periodYm})
                    </option>
                  ))}
                </select>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={poSearch}
                  onChange={(e) => setPoSearch(e.target.value)}
                  placeholder="Search employee, name or PO..."
                  className="w-56 rounded-md border border-slate-300 bg-white py-1 pr-3 pl-8 text-xs focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Consultant</th>
                    <th className="px-3 py-2.5 font-semibold">Team</th>
                    <th className="px-3 py-2.5 font-semibold">PO Number / Item</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Budget (h)</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Consumed (h)</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Remaining</th>
                    <th className="px-3 py-2.5 font-semibold">Utilization</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPoRows.map((r) => (
                    <tr key={`${r.userId}-${r.periodYm}`} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{r.employeeName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{r.externalEmpId}</div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{r.orgUnitName}</td>
                      <td className="font-mono px-3 py-2.5 text-slate-800">
                        {r.poNumber} <span className="text-slate-400">/ {r.poItem}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                        <HoursWithPrecision hours={r.allocatedHours} />
                      </td>
                      <td className="text-brand px-3 py-2.5 text-right font-semibold">
                        <HoursWithPrecision hours={r.consumedWeighted} />
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-bold ${
                          r.remainingHours < 0
                            ? "text-[#bb0000]"
                            : r.remainingHours < bootstrap.systemParameters.lowPoWarnHours
                              ? "text-[#e9730c]"
                              : "text-[#107e3e]"
                        }`}
                      >
                        <HoursWithPrecision hours={r.remainingHours} />
                      </td>
                      <td className="w-36 px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${
                                r.utilizationPct > 100
                                  ? "bg-[#bb0000]"
                                  : r.utilizationPct >= 85
                                    ? "bg-[#e9730c]"
                                    : "bg-[var(--brand-primary)]"
                              }`}
                              style={{ width: `${Math.min(100, r.utilizationPct)}%` }}
                            />
                          </div>
                          <span className="tabular-nums w-9 text-right text-xs font-semibold text-slate-700">
                            {r.utilizationPct.toFixed(0)}%
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSingleUserId(r.userId);
                            setSinglePoNum(r.poNumber);
                            setSinglePoItem(r.poItem);
                            setSingleHours(String(r.allocatedHours));
                            setSinglePoError(null);
                            setPoModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3 w-3" /> Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: MONTH-END CLOSE (NET-DELTA ACCOUNTING EXPORT) */}
      {section === "EXPORTS" && (
        <div className="space-y-4">
          <div className="trc-form-card flex flex-wrap items-center justify-between gap-4 p-4">
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900">
                Make approved hours available for the finance export
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Commits an immutable net-delta batch (<code>new_approved - previously_exported</code>) so unlocked &amp; re-approved months never double-bill.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Export accounting period"
                value={exportPeriod}
                onChange={(e) => setExportPeriod(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
              >
                {availablePeriods.map((c) => (
                  <option key={c.periodYm} value={c.periodYm}>
                    {formatPeriodLabel(c.periodYm)} ({c.periodYm})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || deltaPreview.length === 0}
                onClick={() => void handleExecuteExport()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#107e3e] px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Commit &amp; Download CSV ({deltaPreview.length})
              </button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="trc-card overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-[13px] font-semibold text-slate-900">
                Pending Net-Delta Posting Lines ({formatPeriodLabel(exportPeriod)})
              </div>
              {deltaPreview.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Fully reconciled. Approve additional timesheets or unlock &amp; edit an exported month to generate adjustment/reversal lines.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-2 font-semibold">Consultant</th>
                      <th className="px-3 py-2 font-semibold">Object / Tariff</th>
                      <th className="px-3 py-2 font-semibold">Posting</th>
                      <th className="px-4 py-2 text-right font-semibold">Delta h</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {deltaPreview.map((l, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-2 font-medium text-slate-900">
                          {l.employeeName} <span className="font-mono text-slate-400">({l.externalEmpId})</span>
                        </td>
                        <td className="font-mono px-3 py-2 text-slate-700">
                          {l.costObjectCode} · {l.serviceCode}
                          {l.correctionPeriod && (
                            <span className="ml-1.5 rounded bg-sky-100 px-1.5 py-0.2 font-sans text-[10px] font-semibold text-sky-900">
                              {formatCorrectionBadge(l.correctionPeriod)}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                              l.lineType === "REVERSAL"
                                ? "bg-rose-100 text-rose-800"
                                : l.lineType === "ADJUSTMENT"
                                  ? "bg-amber-100 text-amber-900"
                                  : "bg-emerald-50 text-emerald-800"
                            }`}
                          >
                            {l.lineType}
                          </span>
                        </td>
                        <td className="tabular-nums px-4 py-2 text-right font-bold">
                          {l.hours > 0 ? `+${l.hours.toFixed(2)}` : l.hours.toFixed(2)} h
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="trc-card overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-[13px] font-semibold text-slate-900">
                Committed Immutable Batches ({batches.length})
              </div>
              <div className="divide-y divide-slate-100">
                {batches.map((b) => (
                  <div key={b.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                    <div>
                      <div className="font-mono font-bold text-slate-900">{b.id}</div>
                      <div className="text-slate-500">
                        {formatLocalDateTime(b.exportedAt)} · {b.exportedBy}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="tabular-nums font-bold text-slate-900">
                        <HoursWithPrecision hours={b.totalHoursDelta} />
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {b.lineCount} {b.lineCount === 1 ? "line" : "lines"}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 4: FULL-WIDTH PERIOD CALENDAR & DEADLINES */}
      {section === "CUTOFFS" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600">
              Click Edit to adjust deadlines, or close/reopen a period in 1 click ({bootstrap.tenant.holidayCountry} holiday calendar).
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const nextYm = `${initYear}01`;
                  const proposed = proposeWorkingDayCutoffs(nextYm, bootstrap.tenant.holidayCountry);
                  setCutoffPeriod(nextYm);
                  setConsultantCutoff(proposed.consultantCutoff);
                  setApproverCutoff(proposed.approverCutoff);
                  setCutoffOpen(true);
                  setCutoffModalOpen(true);
                }}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Add Period
              </button>
              <div className="inline-flex items-center gap-1.5">
                <input
                  type="number"
                  aria-label="Year to initialize"
                  value={initYear}
                  onChange={(e) => setInitYear(Number(e.target.value))}
                  className="w-20 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleInitYear()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <CalendarPlus className="h-3.5 w-3.5" /> Initialize Year (12 Months)
                </button>
              </div>
            </div>
          </div>

          <div className="trc-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-[14px] font-semibold text-slate-900">Period deadlines ({filteredCutoffs.length})</h2>
                <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-xs font-semibold">
                  {cutoffYears.map((y) => (
                    <button
                      key={y}
                      type="button"
                      onClick={() => setCutoffYearFilter(y)}
                      className={`rounded px-2.5 py-0.5 transition ${
                        cutoffYearFilter === y ? "btn-brand" : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {y === "ALL" ? "All years" : y}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={cutoffSearch}
                  onChange={(e) => setCutoffSearch(e.target.value)}
                  placeholder="Filter period..."
                  className="w-48 rounded-md border border-slate-300 bg-white py-1 pr-3 pl-8 text-xs focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Period</th>
                    <th className="px-4 py-2.5 font-semibold">Consultant deadline</th>
                    <th className="px-4 py-2.5 font-semibold">Team Lead deadline</th>
                    <th className="px-4 py-2.5 font-semibold">Effective Status</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCutoffs.map((c) => {
                    const effectiveStatus = !c.isOpen
                      ? { label: "Closed (manual)", cls: "bg-slate-600 text-white" }
                      : todayIso > c.approverCutoff
                        ? { label: "Deadlines passed", cls: "bg-[#bb0000] text-white" }
                        : todayIso > c.consultantCutoff
                          ? { label: "Consultant deadline passed", cls: "bg-[#e9730c] text-white" }
                          : { label: "Open", cls: "bg-[#107e3e] text-white" };
                    return (
                      <tr key={c.periodYm} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">
                          {formatPeriodLabel(c.periodYm)}{" "}
                          <span className="font-mono text-xs font-normal text-slate-400">({c.periodYm})</span>
                        </td>
                        <td className="font-mono px-4 py-2.5 font-semibold text-slate-800">{c.consultantCutoff}</td>
                        <td className="font-mono px-4 py-2.5 text-slate-700">{c.approverCutoff}</td>
                        <td className="px-4 py-2.5">
                          <span className={`inline-flex rounded px-2 py-0.5 text-[11px] font-semibold ${effectiveStatus.cls}`}>
                            {effectiveStatus.label}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setCutoffPeriod(c.periodYm);
                                setConsultantCutoff(c.consultantCutoff);
                                setApproverCutoff(c.approverCutoff);
                                setCutoffOpen(c.isOpen);
                                setCutoffModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Edit3 className="h-3 w-3" /> Edit
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleQuickToggleCutoff(c)}
                              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-semibold ${
                                c.isOpen
                                  ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                                  : "bg-[#107e3e] text-white hover:bg-emerald-800"
                              }`}
                            >
                              {c.isOpen ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                              {c.isOpen ? "Close" : "Reopen"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 5: SETTINGS & GOVERNANCE RULES WITH INFO POPOVERS + STICKY SAVE BAR */}
      {section === "PARAMS" && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="trc-form-card space-y-3 p-4">
                <div>
                  <h2 className="text-[14px] font-semibold text-slate-900">Approval &amp; Bulk Upload Permissions</h2>
                  <p className="text-xs text-slate-500">Changes apply immediately after clicking Save Settings below.</p>
                </div>

                {/* Toggle 1: ALLOW_TL_UNAPPROVE */}
                <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <span>Allow Team Leads to Unapprove</span>
                      <InfoPopover
                        title="Allow Team Leads to Unapprove"
                        techKey="allowApproverUnapprove"
                        body="Controls whether Team Leads can unapprove an approved timesheet back to Released until the Team Lead deadline. When switched off, only administrators can unapprove approved timesheets, and Team Leads see the button greyed out as disabled by admin."
                      />
                    </div>
                    <p className="mt-0.5 text-slate-500">
                      Lets Team Leads unapprove an approved timesheet back to Released. When off, only admins can unlock.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={params.allowApproverUnapprove}
                    onChange={(e) => setParams({ ...params, allowApproverUnapprove: e.target.checked })}
                    className="h-4 w-4 shrink-0 rounded accent-[var(--brand-primary)]"
                  />
                </div>

                {/* Toggle 2: ALLOW_TL_BULK_UPLOAD */}
                <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <span>Allow Team Leads to Bulk Upload Timesheets</span>
                      <InfoPopover
                        title="Allow Team Leads to Bulk Upload Timesheets"
                        techKey="allowApproverBulkUpload"
                        body="Controls whether Team Leads can upload spreadsheets into empty or Draft months for consultants, or restore a Draft for another consultant. When switched off, the Bulk upload tab stays visible in the header as disabled by admin and uploads are blocked on the server."
                      />
                    </div>
                    <p className="mt-0.5 text-slate-500">
                      Lets Team Leads bulk import CSV/Excel timesheets and restore Drafts for consultants. On by default.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={params.allowApproverBulkUpload}
                    onChange={(e) => setParams({ ...params, allowApproverBulkUpload: e.target.checked })}
                    className="h-4 w-4 shrink-0 rounded accent-[var(--brand-primary)]"
                  />
                </div>

                {/* Toggle 3: ALLOW_ADMIN_SUPER_APPROVE */}
                <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <span>Allow Force Approve (above PO budget)</span>
                      <InfoPopover
                        title="Allow Force Approve (above PO budget)"
                        techKey="allowAdminSuperApprove"
                        body="Allows administrators to approve a timesheet on the Timesheets tab even when it exceeds the consultant's purchase order budget. When switched off, the button remains visible but disabled. Never available to Team Leads or consultants."
                      />
                    </div>
                    <p className="mt-0.5 text-slate-500">
                      Admin-only override bypassing PO balance cap when approved exceptions occur.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={params.allowAdminSuperApprove}
                    onChange={(e) => setParams({ ...params, allowAdminSuperApprove: e.target.checked })}
                    className="h-4 w-4 shrink-0 rounded accent-[var(--brand-primary)]"
                  />
                </div>

                {/* Numeric thresholds */}
                <div className="grid gap-3 pt-1 sm:grid-cols-3 text-xs">
                  <div>
                    <div className="flex items-center gap-1 font-semibold text-slate-800">
                      <span>Low PO warn (h)</span>
                      <InfoPopover
                        title="Low PO balance warning"
                        techKey="lowPoWarnHours"
                        body="Remaining PO hours threshold below which the orange Low PO balance warning appears for consultants, Team Leads, and administrators."
                      />
                    </div>
                    <input
                      type="number"
                      min={0}
                      value={params.lowPoWarnHours}
                      onChange={(e) => setParams({ ...params, lowPoWarnHours: Number(e.target.value) })}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-right font-mono"
                    />
                  </div>
                  <div>
                    <div className="flex items-center gap-1 font-semibold text-slate-800">
                      <span>Daily cap (h)</span>
                      <InfoPopover
                        title="Soft / Configurable Daily Cap"
                        techKey="maxDailyHours"
                        body="Configurable daily hours ceiling evaluated by Rule R3 (in addition to the hard physical 24.00 h/day ceiling which can never be bypassed)."
                      />
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={24}
                      value={params.maxDailyHours}
                      onChange={(e) => setParams({ ...params, maxDailyHours: Number(e.target.value) })}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-right font-mono"
                    />
                  </div>
                  <div>
                    <div className="flex items-center gap-1 font-semibold text-slate-800">
                      <span>No-PO Policy</span>
                      <InfoPopover
                        title="Missing PO Budget Policy"
                        techKey="noPoPolicy"
                        body="Choose whether releasing or approving a month with no PO budget assigned emits a warning (WARN_NO_PO) or blocks submission (BLOCK_NO_PO)."
                      />
                    </div>
                    <select
                      value={params.noPoPolicy}
                      onChange={(e) =>
                        setParams({ ...params, noPoPolicy: e.target.value as SystemParameters["noPoPolicy"] })
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-medium"
                    >
                      <option value="WARN_NO_PO">Warn only</option>
                      <option value="BLOCK_NO_PO">Block release/approve</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="trc-card overflow-hidden">
                <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-[13px] font-semibold text-slate-900">
                  Validation Rules Matrix (R1..R9)
                </div>
                <div className="divide-y divide-slate-100">
                  {(Object.keys(RULE_LABELS) as RuleCode[]).map((code) => (
                    <div key={code} className="flex items-center justify-between px-4 py-2 text-xs">
                      <div>
                        <span className="font-mono font-bold text-slate-900">{code}</span>
                        <span className="ml-2 text-slate-700">{RULE_LABELS[code]}</span>
                      </div>
                      <select
                        value={params.ruleModes[code]}
                        onChange={(e) =>
                          setParams({ ...params, ruleModes: { ...params.ruleModes, [code]: e.target.value as RuleMode } })
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold"
                      >
                        <option value="ERROR">ERROR</option>
                        <option value="WARNING">WARNING</option>
                        <option value="OFF">OFF</option>
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="trc-card flex flex-col overflow-hidden lg:col-span-5">
              <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-[13px] font-semibold text-slate-900">
                <History className="h-4 w-4 text-brand" /> Immutable Audit Events ({auditEvents.length})
              </div>
              <div className="max-h-[560px] divide-y divide-slate-100 overflow-y-auto">
                {auditEvents.map((ev) => (
                  <div key={ev.id} className="px-4 py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-800">
                        {ev.action}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">{formatLocalDateTime(ev.createdAt)}</span>
                    </div>
                    <div className="mt-1 text-slate-700">
                      <strong>{ev.actorName}</strong> · <span className="font-mono text-slate-500">{ev.entityId}</span>
                    </div>
                    {ev.reason && <div className="mt-0.5 text-[11px] text-slate-500">{ev.reason}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* TRACE-STYLE STICKY SETTINGS SAVE/DISCARD FOOTER */}
          <div className="no-print sticky bottom-3 z-30 flex items-center justify-between gap-3 rounded-lg border border-slate-300 bg-white px-4 py-2.5 shadow-md">
            <div className="flex items-center gap-2 text-xs font-semibold">
              {paramsDirty ? (
                <span className="inline-flex items-center gap-1.5 text-amber-800">
                  <AlertTriangle className="h-4 w-4 text-amber-600" /> Unsaved changes
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[#107e3e]">
                  <CheckCircle2 className="h-4 w-4" /> All settings saved
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!paramsDirty || busy}
                onClick={() => setParams(bootstrap.systemParameters)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Discard Changes
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveParams()}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" /> Save Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 6: SAFETY NET (ISOLATED EMERGENCY REPAIR) */}
      {section === "SAFETY_NET" && (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-md border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Emergency action, not part of the monthly routine. Use only to rebuild one consultant month from their original submitted snapshot after a coding incident.
            </span>
          </div>

          <div className="trc-form-card trc-form-card-danger space-y-4 p-5">
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900">Rebuild one consultant month</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Rebuilds the Team Lead working copy and weighted PO totals of a Released or Correction Requested month directly from the consultant&apos;s immutable submitted snapshot. Current working hours are backed up automatically into Version History.
              </p>
            </div>

            <div className="grid gap-3 md:grid-cols-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700">Consultant</label>
                <select
                  value={replayUserId}
                  onChange={(e) => setReplayUserId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium"
                >
                  {bootstrap.users
                    .filter((u) => u.active)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({u.externalEmpId})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700">Accounting Period</label>
                <select
                  value={replayPeriod}
                  onChange={(e) => setReplayPeriod(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-medium"
                >
                  {availablePeriods.map((c) => (
                    <option key={c.periodYm} value={c.periodYm}>
                      {formatPeriodLabel(c.periodYm)} ({c.periodYm})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700">Mandatory Audit Reason</label>
                <input
                  type="text"
                  value={replayReason}
                  onChange={(e) => setReplayReason(e.target.value)}
                  placeholder="Why is a Safety Net rebuild needed?"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            {replayPreview && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    Current status: <StatusBadge status={replayPreview.header.status} editedByApprover={replayPreview.header.editedByApprover} />
                  </span>
                  <span>
                    Submitted snapshot lines: <strong>{replayPreview.submittedSnapshot.length}</strong>
                  </span>
                  <span>
                    Current active hours: <strong><HoursWithPrecision hours={replayPreview.baseTotal} /></strong>
                  </span>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                disabled={
                  busy ||
                  !replayReason.trim() ||
                  !replayPreview ||
                  (replayPreview.header.status !== "RELEASED" && replayPreview.header.status !== "CORRECTION_REQ") ||
                  replayPreview.submittedSnapshot.length === 0
                }
                onClick={() => void handleExecuteSafetyNetReplay()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#bb0000] px-4 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-40"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Rebuild from released hours
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT SINGLE PO MODAL */}
      {poModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setPoModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Edit Consultant PO Budget"
        >
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveSinglePo();
            }}
            onClick={(e) => e.stopPropagation()}
            className="modal-surface w-full max-w-md space-y-3 rounded-lg border border-slate-200 bg-white p-5 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-slate-900">
                Consultant PO Budget ({formatPeriodLabel(poPeriod)})
              </h3>
              <button type="button" onClick={() => setPoModalOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label htmlFor="po-modal-cons" className="font-semibold text-slate-700">Consultant</label>
              <select
                id="po-modal-cons"
                value={singleUserId}
                onChange={(e) => setSingleUserId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2"
              >
                {bootstrap.users.filter((u) => u.active).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.externalEmpId})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label htmlFor="po-modal-ref" className="font-semibold text-slate-700">PO Reference</label>
                <input
                  id="po-modal-ref"
                  type="text"
                  value={singlePoNum}
                  onChange={(e) => setSinglePoNum(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label htmlFor="po-modal-line" className="font-semibold text-slate-700">PO Line</label>
                <input
                  id="po-modal-line"
                  type="text"
                  value={singlePoItem}
                  onChange={(e) => setSinglePoItem(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono"
                />
              </div>
            </div>
            <div>
              <label htmlFor="po-modal-hours" className="font-semibold text-slate-700">Allocated Hours</label>
              <input
                ref={poHoursInputRef}
                id="po-modal-hours"
                type="number"
                min={0}
                step="any"
                value={singleHours}
                onChange={(e) => setSingleHours(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-right font-mono"
              />
            </div>
            {singlePoError && (
              <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 font-medium">
                {singlePoError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPoModalOpen(false)}
                className="rounded-md border border-slate-300 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn-brand rounded-md px-4 py-1.5 font-semibold">
                Save PO Allocation
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADD / EDIT PERIOD DEADLINE MODAL */}
      {cutoffModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setCutoffModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Edit Period Deadlines"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-surface w-full max-w-md space-y-3 rounded-lg border border-slate-200 bg-white p-5 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-slate-900">Edit Period Deadlines</h3>
              <button type="button" onClick={() => setCutoffModalOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="font-semibold text-slate-700">Period (YYYYMM)</label>
              <input
                value={cutoffPeriod}
                onChange={(e) => setCutoffPeriod(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Consultant Deadline</label>
              <input
                type="date"
                value={consultantCutoff}
                onChange={(e) => setConsultantCutoff(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Team Lead Deadline</label>
              <input
                type="date"
                value={approverCutoff}
                onChange={(e) => setApproverCutoff(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"
              />
            </div>
            <label className="flex items-center gap-2 pt-1 font-medium text-slate-800">
              <input type="checkbox" checked={cutoffOpen} onChange={(e) => setCutoffOpen(e.target.checked)} />
              Period Open for Submissions
            </label>
            <div className="flex justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const p = proposeWorkingDayCutoffs(cutoffPeriod, bootstrap.tenant.holidayCountry);
                  setConsultantCutoff(p.consultantCutoff);
                  setApproverCutoff(p.approverCutoff);
                }}
                className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                Auto-Propose ({bootstrap.tenant.holidayCountry})
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setCutoffModalOpen(false)}
                  className="rounded-md border border-slate-300 px-3.5 py-1.5 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveCutoff()}
                  className="btn-brand rounded-md px-4 py-1.5 font-semibold"
                >
                  Save Period
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BULK PO EXCEL PASTE MODAL */}
      {bulkPoOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setBulkPoOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Bulk Paste PO Budgets"
        >
          <div
            className="modal-surface flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Bulk Paste PO Budgets ({formatPeriodLabel(poPeriod)})</h3>
                <p className="text-xs text-slate-500">Auto-detects TAB/CSV, EU decimals (184,50), duplicates, and unknown IDs.</p>
              </div>
              <button type="button" onClick={() => setBulkPoOpen(false)} className="rounded p-1.5 text-slate-400 hover:bg-slate-200/70">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">
                  Columns: <code className="rounded bg-slate-100 px-1.5 py-0.5">EmployeeID [TAB] Hours [TAB] PONumber</code>
                </span>
                <button
                  type="button"
                  onClick={() => setBulkPoText(EXCEL_SAMPLE)}
                  className="inline-flex items-center gap-1 rounded bg-brand-soft px-2.5 py-1 font-semibold text-brand"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Load Sample
                </button>
              </div>
              <textarea
                rows={6}
                value={bulkPoText}
                onChange={(e) => setBulkPoText(e.target.value)}
                placeholder="Paste rows straight from Microsoft Excel..."
                className="w-full rounded-md border border-slate-300 p-3 font-mono text-xs focus:border-[var(--brand-primary)] focus:outline-none"
              />
              {bulkPoPreview.totalRows > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5">Delimiter: <strong>{bulkPoPreview.delimiter}</strong></span>
                    <span className="rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">Matched: {bulkPoPreview.matchedCount}</span>
                    {bulkPoPreview.duplicateCount > 0 && <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">Duplicates: {bulkPoPreview.duplicateCount}</span>}
                    {bulkPoPreview.unknownCount > 0 && <span className="rounded bg-rose-100 px-2 py-0.5 font-semibold text-rose-700">Unknown: {bulkPoPreview.unknownCount}</span>}
                  </div>
                  <div className="max-h-52 overflow-y-auto rounded-md border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Emp ID</th>
                          <th className="px-3 py-2">Consultant</th>
                          <th className="px-3 py-2 text-right">Old -&gt; New</th>
                          <th className="px-3 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bulkPoPreview.rows.map((r) => (
                          <tr key={`${r.lineNumber}-${r.externalEmpId}`}>
                            <td className="font-mono px-3 py-1.5 font-semibold">{r.externalEmpId}</td>
                            <td className="px-3 py-1.5 text-slate-700">{r.employeeName ?? r.error}</td>
                            <td className="tabular-nums px-3 py-1.5 text-right font-mono">
                              {r.previousHours !== null && r.previousHours !== undefined ? `${r.previousHours} -> ${r.allocatedHours} h` : `${r.allocatedHours} h`}
                            </td>
                            <td className="px-3 py-1.5">
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                  r.status === "NEW" || r.status === "UPDATE"
                                    ? "bg-emerald-50 text-emerald-700"
                                    : r.status === "DUPLICATE"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-rose-100 text-rose-700"
                                }`}
                              >
                                {r.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button type="button" onClick={() => setBulkPoOpen(false)} className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || bulkPoPreview.matchedCount === 0}
                onClick={() => void handleCommitBulkPo()}
                className="btn-brand rounded-md px-4 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                Confirm Import ({bulkPoPreview.matchedCount} rows)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MANDATORY AUDIT REASON MODAL FOR ADMIN OVERRIDES */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setPendingAction(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Audited Override"
        >
          <div
            className="modal-surface w-full max-w-md rounded-lg border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-slate-900">
              Confirm Admin Action: {pendingAction.action.replace(/_/g, " ")}
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Target: <strong>{pendingAction.row.employeeName}</strong> ({pendingAction.row.externalEmpId}) ·{" "}
              <strong>{formatPeriodLabel(pendingAction.row.periodYm)}</strong>
            </p>
            <div className="mt-3">
              <label className="text-xs font-semibold text-slate-700">Mandatory Audit Reason</label>
              <textarea
                rows={3}
                autoFocus
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="Explain why this administrative action is required..."
                className="mt-1.5 w-full rounded-md border border-slate-300 p-2.5 text-xs focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !actionReason.trim()}
                onClick={() => void handleConfirmAdminAction()}
                className="btn-brand rounded-md px-4 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                Execute Override
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4-STEP BULK UPLOAD WIZARD */}
      <BulkUploadWizardModal
        open={bulkWizardOpen}
        adapter={adapter}
        bootstrap={bootstrap}
        actorId={actorId}
        actorRole="ADMIN"
        onClose={() => setBulkWizardOpen(false)}
        onCompleted={() => void Promise.all([loadData(), loadUnlockRows()])}
        onToast={onToast}
      />

      {/* VERSION HISTORY DRAWER */}
      <VersionHistoryModal
        open={historyTarget !== null}
        adapter={adapter}
        bootstrap={bootstrap}
        userId={historyTarget?.userId ?? ""}
        periodYm={historyTarget?.periodYm ?? unlockPeriod}
        actorId={actorId}
        actorRole="ADMIN"
        onClose={() => setHistoryTarget(null)}
        onRestored={() => void Promise.all([loadData(), loadUnlockRows()])}
        onToast={onToast}
      />

      {/* INSPECTION & A4 PRINT DRAWER */}
      <InspectionModal
        open={inspectDetail !== null}
        detail={inspectDetail}
        tenant={bootstrap.tenant}
        lowPoWarnHours={bootstrap.systemParameters.lowPoWarnHours}
        hasWhiteLabel={bootstrap.licenseStatus.unlockedFeatures.includes("WHITE_LABEL")}
        user={inspectDetail ? bootstrap.users.find((u) => u.id === inspectDetail.header.userId) : undefined}
        orgUnit={
          inspectDetail
            ? bootstrap.orgUnits.find(
                (o) => o.id === bootstrap.users.find((u) => u.id === inspectDetail.header.userId)?.orgUnitId
              )
            : undefined
        }
        costObjects={bootstrap.costObjects}
        serviceCodes={bootstrap.serviceCodes}
        country={bootstrap.tenant.holidayCountry}
        onClose={() => setInspectDetail(null)}
      />
    </div>
  );
}
