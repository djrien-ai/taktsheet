import {
  DEFAULT_TENANT_ID,
  exportLinesToCsv,
  generateBulkTimesheetDailyTemplateCsv,
  generateBulkTimesheetMatrixTemplateCsv,
  parseBulkPoPaste,
  parseBulkTimesheetPaste,
  proposeWorkingDayCutoffs,
  type AdminUnlockCommand,
  type ApprovalWorklistRow,
  type AuditEvent,
  type BootstrapPayload,
  type BulkTimesheetUploadResult,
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
  Eye,
  FileSpreadsheet,
  History,
  KeyRound,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Unlock,
  Upload,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { InspectionModal } from "../components/InspectionModal";
import {
  formatCorrectionBadge,
  formatCorrectionShort,
  formatPeriodLabel,
  StatusBadge
} from "../components/StatusBadge";

export type AdminSection = "PO_BUDGETS" | "EXPORTS" | "CUTOFFS" | "UNLOCK" | "PARAMS";

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  section: AdminSection;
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

export function AdminView({ adapter, bootstrap, actorId, section, onRefreshBootstrap, onToast }: Props) {
  const [busy, setBusy] = useState(false);

  const [cutoffs, setCutoffs] = useState<PeriodCutoff[]>(bootstrap.periodCutoffs);

  const availablePeriods = useMemo(() => {
    const sorted = [...cutoffs].sort((a, b) => b.periodYm.localeCompare(a.periodYm));
    return sorted.length > 0 ? sorted : [];
  }, [cutoffs]);

  const defaultOpenPeriod = useMemo(() => {
    const latestOpen = availablePeriods.find((c) => c.isOpen);
    return latestOpen?.periodYm ?? availablePeriods[0]?.periodYm ?? "202612";
  }, [availablePeriods]);

  const [cutoffPeriod, setCutoffPeriod] = useState("202612");
  const [consultantCutoff, setConsultantCutoff] = useState("2027-01-15");
  const [approverCutoff, setApproverCutoff] = useState("2027-01-20");
  const [cutoffOpen, setCutoffOpen] = useState(true);
  const [initYear, setInitYear] = useState(2027);

  const [poPeriod, setPoPeriod] = useState(defaultOpenPeriod);
  const [poRows, setPoRows] = useState<PoBudgetRow[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [singleUserId, setSingleUserId] = useState(
    () => bootstrap.users.find((u) => u.active)?.id ?? bootstrap.users[0]?.id ?? ""
  );
  const [singlePoNum, setSinglePoNum] = useState("PO-2026-101");
  const [singlePoItem, setSinglePoItem] = useState("L1");
  const [singleHours, setSingleHours] = useState("176");
  const [singlePoError, setSinglePoError] = useState<string | null>(null);
  const poHoursInputRef = useRef<HTMLInputElement>(null);

  // Feature 7: Live Consultant Timesheets Table in UNLOCK section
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

  // Feature 6: Bulk Timesheet CSV / Excel Upload Modal
  const [tsBulkOpen, setTsBulkOpen] = useState(false);
  const [tsBulkText, setTsBulkText] = useState("");
  const [tsBulkAction, setTsBulkAction] = useState<"SAVE_DRAFT" | "SAVE_AND_RELEASE">("SAVE_DRAFT");
  const [tsBulkSkipLocked, setTsBulkSkipLocked] = useState(true);
  const [tsBulkResult, setTsBulkResult] = useState<BulkTimesheetUploadResult | null>(null);

  const [exportPeriod, setExportPeriod] = useState(() => {
    const nov = bootstrap.periodCutoffs.find((c) => c.periodYm === "202611");
    return nov ? "202611" : defaultOpenPeriod;
  });
  const [deltaPreview, setDeltaPreview] = useState<ExportBatchLine[]>([]);
  const [batches, setBatches] = useState<ExportBatch[]>([]);

  const [params, setParams] = useState<SystemParameters>(bootstrap.systemParameters);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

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
    if (!bulkOpen && !pendingAction && !tsBulkOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (pendingAction) setPendingAction(null);
        else if (tsBulkOpen) setTsBulkOpen(false);
        else if (bulkOpen) setBulkOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bulkOpen, pendingAction, tsBulkOpen]);

  const bulkPreview = useMemo(() => {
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
    return parseBulkPoPaste(bulkText, bootstrap.users, existingAsBudgets);
  }, [actorId, bootstrap.users, bulkText, poRows]);

  const handleSaveCutoff = async () => {
    setBusy(true);
    try {
      await adapter.upsertPeriodCutoff(
        { id: `cut-${cutoffPeriod}`, tenantId: DEFAULT_TENANT_ID, periodYm: cutoffPeriod, consultantCutoff, approverCutoff, isOpen: cutoffOpen },
        actorId
      );
      await Promise.all([loadData(), onRefreshBootstrap()]);
      onToast(`Saved cutoff for ${formatPeriodLabel(cutoffPeriod)}.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to save cutoff", "error");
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

  const handleCommitBulkPo = async () => {
    const validRows = bulkPreview.rows.filter((r) => r.status === "NEW" || r.status === "UPDATE");
    if (validRows.length === 0) return;
    setBusy(true);
    try {
      const res = await adapter.bulkUpsertPoBudgets(DEFAULT_TENANT_ID, poPeriod, validRows, actorId);
      setBulkOpen(false);
      setBulkText("");
      await loadData();
      onToast(`Bulk PO import committed: ${res.inserted} new, ${res.updated} updated.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Bulk import failed", "error");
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
    if (poHoursInputRef.current?.validity.badInput) {
      setSinglePoError("Allocated hours must be a valid number.");
      return;
    }
    if (!rawHours) {
      setSinglePoError("Allocated hours is required.");
      return;
    }
    const hours = Number(rawHours.replace(",", "."));
    if (!Number.isFinite(hours)) {
      setSinglePoError("Allocated hours must be a valid number.");
      return;
    }
    if (hours < 0) {
      setSinglePoError("Allocated hours cannot be negative. Enter 0 or greater.");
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
      await loadData();
      setSinglePoError(null);
      onToast("PO budget saved.", "success");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to save PO allocation.";
      setSinglePoError(msg);
      onToast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  const tsBulkPreview = useMemo(
    () => parseBulkTimesheetPaste(tsBulkText, bootstrap.users, bootstrap.costObjects, bootstrap.serviceCodes),
    [bootstrap.costObjects, bootstrap.serviceCodes, bootstrap.users, tsBulkText]
  );

  const downloadCsvFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBulkTsFileUpload = (file: File | undefined) => {
    if (!file) return;
    if (/\.(xlsx|xls|ods)$/i.test(file.name)) {
      onToast("Binary Excel files (.xlsx/.xls) cannot be read directly. Save as CSV (UTF-8) in Excel or copy-paste cells below.", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setTsBulkText(String(reader.result ?? ""));
      setTsBulkResult(null);
    };
    reader.readAsText(file, "utf-8");
  };

  const handleCommitBulkTimesheets = async () => {
    const validGroups = tsBulkPreview.groups.filter((g) => g.valid);
    if (validGroups.length === 0) return;
    setBusy(true);
    try {
      const res = await adapter.bulkUploadTimesheets({
        tenantId: DEFAULT_TENANT_ID,
        actorId,
        targetAction: tsBulkAction,
        skipLockedMonths: tsBulkSkipLocked,
        items: validGroups.map((g) => ({
          userId: g.userId,
          periodYm: g.periodYm,
          lines: g.lines
        }))
      });
      setTsBulkResult(res);
      await Promise.all([loadData(), loadUnlockRows()]);
      onToast(
        `Bulk upload committed: ${res.importedCount} imported${res.skippedCount > 0 ? `, ${res.skippedCount} skipped (locked)` : ""}.`,
        "success"
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Bulk timesheet upload failed", "error");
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
      onToast(`Executed ${pendingAction.action} for ${pendingAction.row.employeeName} with audit record.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Action failed", "error");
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

  const handleExecuteExport = async () => {
    if (deltaPreview.length === 0) return;
    setBusy(true);
    try {
      const batch = await adapter.executeAccountingExport(DEFAULT_TENANT_ID, exportPeriod, actorId);
      const csv = exportLinesToCsv(batch.lines);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${batch.id}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      await loadData();
      onToast(`Committed ${batch.id} (${batch.lineCount} ${batch.lineCount === 1 ? "line" : "lines"}) & downloaded CSV.`, "success");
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
      onToast("Runtime governance parameters saved live.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Save failed", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* SECTION: PO BUDGETS */}
      {section === "PO_BUDGETS" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Purchase Order Budgets</h1>
              <p className="text-xs text-slate-500">
                Maintain monthly weighted PO allocations per consultant or paste hundreds of rows directly from Excel.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <label htmlFor="po-period-select" className="text-xs font-medium text-slate-600">
                  Period
                </label>
                <select
                  id="po-period-select"
                  value={poPeriod}
                  onChange={(e) => {
                    setPoPeriod(e.target.value);
                    setSinglePoError(null);
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold shadow-2xs"
                >
                  {availablePeriods.length > 0 ? (
                    availablePeriods.map((c) => (
                      <option key={c.periodYm} value={c.periodYm}>
                        {formatPeriodLabel(c.periodYm)} ({c.periodYm})
                      </option>
                    ))
                  ) : (
                    <option value={poPeriod}>{formatPeriodLabel(poPeriod)}</option>
                  )}
                </select>
              </div>
              <button
                type="button"
                onClick={() => setBulkOpen(true)}
                className="btn-brand inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-xs"
              >
                <ClipboardPaste className="h-3.5 w-3.5" /> Bulk Paste from Excel
              </button>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveSinglePo();
              }}
              className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-4"
            >
              <h2 className="text-sm font-semibold text-slate-900">Assign / Update Single PO</h2>
              <div className="space-y-2.5 text-xs">
                <div>
                  <label htmlFor="po-single-consultant" className="block font-medium text-slate-700">
                    Consultant
                  </label>
                  <select
                    id="po-single-consultant"
                    value={singleUserId}
                    onChange={(e) => {
                      setSingleUserId(e.target.value);
                      setSinglePoError(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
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
                    <label htmlFor="po-single-ref" className="block font-medium text-slate-700">
                      PO Reference
                    </label>
                    <input
                      id="po-single-ref"
                      type="text"
                      value={singlePoNum}
                      onChange={(e) => {
                        setSinglePoNum(e.target.value);
                        setSinglePoError(null);
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="po-single-line" className="block font-medium text-slate-700">
                      PO Line
                    </label>
                    <input
                      id="po-single-line"
                      type="text"
                      value={singlePoItem}
                      onChange={(e) => {
                        setSinglePoItem(e.target.value);
                        setSinglePoError(null);
                      }}
                      placeholder="L1"
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="po-single-hours" className="block font-medium text-slate-700">
                    Allocated Hours
                  </label>
                  <input
                    ref={poHoursInputRef}
                    id="po-single-hours"
                    type="number"
                    min={0}
                    step="any"
                    value={singleHours}
                    aria-invalid={Boolean(singlePoError)}
                    aria-describedby={singlePoError ? "po-single-error" : undefined}
                    onChange={(e) => {
                      setSingleHours(e.target.value);
                      setSinglePoError(null);
                    }}
                    className={`mt-1 w-full rounded-lg border px-3 py-2 text-right font-mono ${
                      singlePoError
                        ? "border-rose-400 bg-rose-50/40 text-rose-900 focus:border-rose-500 focus:outline-none"
                        : "border-slate-200"
                    }`}
                  />
                </div>
                {singlePoError && (
                  <div
                    id="po-single-error"
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    <span>{singlePoError}</span>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-brand mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold"
                >
                  <Save className="h-3.5 w-3.5" /> Save PO Allocation
                </button>
              </div>
            </form>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs lg:col-span-8">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Consultant</th>
                    <th className="px-4 py-3 font-semibold">PO Reference</th>
                    <th className="px-4 py-3 text-right font-semibold">Allocated</th>
                    <th className="px-4 py-3 text-right font-semibold">Weighted</th>
                    <th className="px-4 py-3 text-right font-semibold">Remaining</th>
                    <th className="px-4 py-3 font-semibold">Burn</th>
                    <th className="px-3 py-3 text-right font-semibold">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {poRows.map((r) => (
                    <tr key={`${r.userId}-${r.periodYm}`} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{r.employeeName}</div>
                        <div className="font-mono text-[11px] text-slate-400">{r.externalEmpId} · {r.orgUnitName}</div>
                      </td>
                      <td className="font-mono px-4 py-2.5 text-slate-700">{r.poNumber} · {r.poItem}</td>
                      <td className="tabular-nums px-4 py-2.5 text-right font-semibold">{r.allocatedHours.toFixed(1)} h</td>
                      <td className="text-brand tabular-nums px-4 py-2.5 text-right font-semibold">{r.consumedWeighted.toFixed(1)} h</td>
                      <td
                        className={`tabular-nums px-4 py-2.5 text-right font-bold ${
                          r.remainingHours < 0
                            ? "text-rose-600"
                            : r.remainingHours < bootstrap.systemParameters.lowPoWarnHours
                              ? "text-amber-600"
                              : "text-emerald-700"
                        }`}
                      >
                        {r.remainingHours.toFixed(1)} h
                      </td>
                      <td className="w-32 px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${
                                r.utilizationPct > 100 ? "bg-rose-500" : r.utilizationPct >= 85 ? "bg-amber-500" : "bg-[var(--brand-primary)]"
                              }`}
                              style={{ width: `${Math.min(100, r.utilizationPct)}%` }}
                            />
                          </div>
                          <span className="tabular-nums w-9 text-right text-[11px] font-semibold text-slate-600">{r.utilizationPct.toFixed(0)}%</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSingleUserId(r.userId);
                            setSinglePoNum(r.poNumber);
                            setSinglePoItem(r.poItem);
                            setSingleHours(String(r.allocatedHours));
                            setSinglePoError(null);
                          }}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* SECTION: ACCOUNTING NET-DELTA EXPORT */}
      {section === "EXPORTS" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Accounting Net-Delta Export</h1>
              <p className="text-xs text-slate-500">
                Commits immutable batches and computes exact net deltas (<code>new_approved - previously_exported</code>) to prevent double billing.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={exportPeriod}
                onChange={(e) => setExportPeriod(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold shadow-2xs"
              >
                {availablePeriods.length > 0 ? (
                  availablePeriods.map((c) => (
                    <option key={c.periodYm} value={c.periodYm}>
                      {formatPeriodLabel(c.periodYm)} ({c.periodYm})
                    </option>
                  ))
                ) : (
                  <option value={exportPeriod}>{formatPeriodLabel(exportPeriod)}</option>
                )}
              </select>
              <button
                type="button"
                disabled={busy || deltaPreview.length === 0}
                onClick={handleExecuteExport}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Commit &amp; Download CSV ({deltaPreview.length} {deltaPreview.length === 1 ? "line" : "lines"})
              </button>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
              <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-3 text-xs font-semibold text-slate-800">
                Pending Net-Delta Posting Lines ({formatPeriodLabel(exportPeriod)})
              </div>
              {deltaPreview.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  Fully reconciled. Approve additional timesheets or unlock &amp; edit an exported month to see adjustment/reversal lines appear here.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Consultant</th>
                      <th className="px-3 py-2.5">Object / Tariff</th>
                      <th className="px-3 py-2.5">Posting</th>
                      <th className="px-4 py-2.5 text-right">Delta h</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {deltaPreview.map((l, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {l.employeeName} <span className="font-mono text-slate-400">({l.externalEmpId})</span>
                        </td>
                        <td className="font-mono px-3 py-2.5 text-slate-600">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{l.costObjectCode} · {l.serviceCode}</span>
                            {l.correctionPeriod && (
                              <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-sky-800">
                                {formatCorrectionBadge(l.correctionPeriod)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              l.lineType === "REVERSAL" ? "bg-rose-100 text-rose-700" : l.lineType === "ADJUSTMENT" ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {l.lineType}
                          </span>
                        </td>
                        <td className="tabular-nums px-4 py-2.5 text-right font-bold">{l.hours > 0 ? `+${l.hours.toFixed(2)}` : l.hours.toFixed(2)} h</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
              <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-3 text-xs font-semibold text-slate-800">
                Committed Immutable Batches
              </div>
              <div className="divide-y divide-slate-100">
                {batches.map((b) => (
                  <div key={b.id} className="flex items-center justify-between px-4 py-3 text-xs">
                    <div>
                      <div className="font-mono font-bold text-slate-900">{b.id}</div>
                      <div className="text-slate-500">
                        {b.exportedAt.slice(0, 16).replace("T", " ")} · {b.exportedBy}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="tabular-nums font-bold text-slate-900">{b.totalHoursDelta.toFixed(2)} h</div>
                      <div className="text-[11px] text-slate-500">{b.lineCount} {b.lineCount === 1 ? "line" : "lines"}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {/* SECTION: PERIOD DEADLINES */}
      {section === "CUTOFFS" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Period Deadlines &amp; Working-Day Cutoffs</h1>
              <p className="text-xs text-slate-500">
                Generate full 12-month calendars automatically using the {bootstrap.tenant.holidayCountry} public holiday schedule.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={initYear}
                onChange={(e) => setInitYear(Number(e.target.value))}
                className="w-20 rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs shadow-2xs"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleInitYear}
                className="btn-brand inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-xs"
              >
                <CalendarPlus className="h-3.5 w-3.5" /> Initialize 12 Months
              </button>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-4">
              <h2 className="text-sm font-semibold text-slate-900">Edit Single Period</h2>
              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="font-medium text-slate-600">Period (YYYYMM)</label>
                  <input value={cutoffPeriod} onChange={(e) => setCutoffPeriod(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="font-medium text-slate-600">Consultant Cutoff</label>
                  <input type="date" value={consultantCutoff} onChange={(e) => setConsultantCutoff(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2" />
                </div>
                <div>
                  <label className="font-medium text-slate-600">Approver Cutoff</label>
                  <input type="date" value={approverCutoff} onChange={(e) => setApproverCutoff(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2" />
                </div>
                <label className="flex items-center gap-2 pt-1 font-medium text-slate-700">
                  <input type="checkbox" checked={cutoffOpen} onChange={(e) => setCutoffOpen(e.target.checked)} />
                  Period Open for Submissions
                </label>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const p = proposeWorkingDayCutoffs(cutoffPeriod, bootstrap.tenant.holidayCountry);
                      setConsultantCutoff(p.consultantCutoff);
                      setApproverCutoff(p.approverCutoff);
                    }}
                    className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50"
                  >
                    Auto-Propose
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveCutoff}
                    className="btn-brand flex-1 rounded-xl px-3 py-2 text-xs font-semibold"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs lg:col-span-8">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Period</th>
                    <th className="px-4 py-3 font-semibold">Consultant Cutoff</th>
                    <th className="px-4 py-3 font-semibold">Approver Cutoff</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 text-right font-semibold">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cutoffs.map((c) => (
                    <tr key={c.periodYm} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-semibold text-slate-900">
                        {formatPeriodLabel(c.periodYm)} <span className="font-mono text-slate-400">({c.periodYm})</span>
                      </td>
                      <td className="font-mono px-4 py-2.5 text-slate-700">{c.consultantCutoff}</td>
                      <td className="font-mono px-4 py-2.5 text-slate-700">{c.approverCutoff}</td>
                      <td className="px-4 py-2.5">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${c.isOpen ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                          {c.isOpen ? "Open" : "Closed"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setCutoffPeriod(c.periodYm);
                            setConsultantCutoff(c.consultantCutoff);
                            setApproverCutoff(c.approverCutoff);
                            setCutoffOpen(c.isOpen);
                          }}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* SECTION: UNLOCK, SNAPSHOT REPLAY & BULK TIMESHEET OPERATIONS (Features 6 & 7) */}
      {section === "UNLOCK" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Timesheet Operations, Reopen &amp; Bulk Upload</h1>
              <p className="text-xs text-slate-500">
                Inspect consultant timesheets, execute audited reopen/replay overrides, or bulk upload CSV/Excel hours across periods.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => downloadCsvFile("taktsheet-daily-template.csv", generateBulkTimesheetDailyTemplateCsv())}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                title="Download Excel-friendly UTF-8 CSV Daily Template"
              >
                <Download className="h-3.5 w-3.5" /> Daily CSV Template
              </button>
              <button
                type="button"
                onClick={() => downloadCsvFile("taktsheet-matrix-template.csv", generateBulkTimesheetMatrixTemplateCsv())}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                title="Download Excel-friendly UTF-8 CSV Monthly Matrix Template (D01..D31)"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Matrix CSV Template
              </button>
              <button
                type="button"
                onClick={() => {
                  setTsBulkResult(null);
                  setTsBulkOpen(true);
                }}
                className="btn-brand inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-semibold shadow-xs"
              >
                <Upload className="h-3.5 w-3.5" /> Bulk Upload Timesheets (CSV / Excel)
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={unlockPeriod}
                  onChange={(e) => setUnlockPeriod(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
                >
                  {availablePeriods.length > 0 ? (
                    availablePeriods.map((c) => (
                      <option key={c.periodYm} value={c.periodYm}>
                        {formatPeriodLabel(c.periodYm)} ({c.periodYm}){c.isOpen ? " - Open" : " - Closed"}
                      </option>
                    ))
                  ) : (
                    <option value={unlockPeriod}>{formatPeriodLabel(unlockPeriod)}</option>
                  )}
                </select>

                <div className="flex flex-wrap rounded-xl bg-slate-100 p-0.5 text-xs font-semibold">
                  {(["ALL", "APPROVED", "RELEASED", "CORRECTION_REQ", "REOPENED", "DRAFT"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setUnlockStatusFilter(st)}
                      className={`rounded-lg px-2.5 py-1 transition ${
                        unlockStatusFilter === st ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
                      }`}
                    >
                      {st === "ALL"
                        ? "All"
                        : st === "CORRECTION_REQ"
                          ? "Corr. Req"
                          : st.charAt(0) + st.slice(1).toLowerCase()}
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
                  placeholder="Search consultant, ID or team..."
                  className="w-56 rounded-xl border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-slate-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Consultant</th>
                    <th className="px-3 py-2.5 font-semibold">Team</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Base h</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Weighted h</th>
                    <th className="px-3 py-2.5 text-right font-semibold">PO Remaining</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Audited Actions</th>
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
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{r.employeeName}</span>
                              {r.correctionPeriods?.map((cp) => (
                                <span
                                  key={cp}
                                  className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800"
                                >
                                  {formatCorrectionShort(cp)}
                                </span>
                              ))}
                            </div>
                            <div className="font-mono text-[11px] text-slate-400">{r.externalEmpId}</div>
                          </td>
                          <td className="px-3 py-3 text-slate-600">{r.orgUnitName}</td>
                          <td className="px-3 py-3">
                            <StatusBadge status={r.status} editedByApprover={r.editedByApprover} />
                          </td>
                          <td className="tabular-nums px-3 py-3 text-right font-semibold text-slate-800">{r.baseHours.toFixed(2)}</td>
                          <td className="text-brand tabular-nums px-3 py-3 text-right font-semibold">{r.weightedHours.toFixed(2)}</td>
                          <td className="tabular-nums px-3 py-3 text-right">
                            {r.poRemaining !== null ? (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                  exceeded ? "bg-rose-100 text-rose-700" : lowPo ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                {(exceeded || lowPo) && <AlertTriangle className="h-3 w-3" />}
                                {r.poRemaining.toFixed(1)} h
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => openAdminInspect(r)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                title="Inspect 31-day matrix & print External-Safe / Internal PDF"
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
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                                >
                                  <Unlock className="h-3 w-3" /> Unapprove
                                </button>
                              )}
                              {(r.status === "RELEASED" || r.status === "CORRECTION_REQ") && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setActionReason("");
                                    setPendingAction({ row: r, action: "UNRELEASE" });
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                                >
                                  <KeyRound className="h-3 w-3" /> Unrelease
                                </button>
                              )}
                              {r.editedByApprover && (r.status === "RELEASED" || r.status === "CORRECTION_REQ") && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setActionReason("");
                                    setPendingAction({ row: r, action: "REPLAY_SNAPSHOT" });
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-purple-200 bg-purple-50 px-2 py-1 text-[11px] font-semibold text-purple-900 hover:bg-purple-100"
                                >
                                  <RefreshCw className="h-3 w-3" /> Replay Snapshot
                                </button>
                              )}
                              {bootstrap.systemParameters.allowAdminSuperApprove && r.status !== "APPROVED" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setActionReason("");
                                    setPendingAction({ row: r, action: "FORCE_APPROVE" });
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                                >
                                  <ShieldCheck className="h-3 w-3" /> Force Approve
                                </button>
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

      {/* SECTION: GOVERNANCE RULES & AUDIT LOG */}
      {section === "PARAMS" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Governance Rules (R1..R9) &amp; Audit Trail</h1>
              <p className="text-xs text-slate-500">Live runtime validation configuration and immutable compliance event ledger.</p>
            </div>
            <button type="button" disabled={busy} onClick={handleSaveParams} className="btn-brand inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-xs">
              <Save className="h-3.5 w-3.5" /> Save Governance Policy
            </button>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="grid gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3.5 text-xs sm:grid-cols-2">
                <label className="flex items-center justify-between gap-2 font-medium text-slate-700">
                  <span>Approver Unapprove</span>
                  <input type="checkbox" checked={params.allowApproverUnapprove} onChange={(e) => setParams({ ...params, allowApproverUnapprove: e.target.checked })} />
                </label>
                <label className="flex items-center justify-between gap-2 font-medium text-slate-700">
                  <span>Admin Force Approve</span>
                  <input type="checkbox" checked={params.allowAdminSuperApprove} onChange={(e) => setParams({ ...params, allowAdminSuperApprove: e.target.checked })} />
                </label>
                <label className="flex items-center justify-between gap-2 font-medium text-slate-700">
                  <span>Low PO Warn (h)</span>
                  <input type="number" value={params.lowPoWarnHours} onChange={(e) => setParams({ ...params, lowPoWarnHours: Number(e.target.value) })} className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right font-mono" />
                </label>
                <label className="flex items-center justify-between gap-2 font-medium text-slate-700">
                  <span>Max Daily Hours</span>
                  <input type="number" value={params.maxDailyHours} onChange={(e) => setParams({ ...params, maxDailyHours: Number(e.target.value) })} className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right font-mono" />
                </label>
              </div>

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {(Object.keys(RULE_LABELS) as RuleCode[]).map((code) => (
                  <div key={code} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                    <div>
                      <span className="font-mono font-bold text-slate-800">{code}</span>
                      <span className="ml-2 text-slate-600">{RULE_LABELS[code]}</span>
                    </div>
                    <select
                      value={params.ruleModes[code]}
                      onChange={(e) => setParams({ ...params, ruleModes: { ...params.ruleModes, [code]: e.target.value as RuleMode } })}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold"
                    >
                      <option value="ERROR">ERROR</option>
                      <option value="WARNING">WARNING</option>
                      <option value="OFF">OFF</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
              <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-3 text-xs font-semibold text-slate-800">
                <History className="h-4 w-4 text-brand" /> Immutable Audit Events
              </div>
              <div className="max-h-[480px] divide-y divide-slate-100 overflow-y-auto">
                {auditEvents.map((ev) => (
                  <div key={ev.id} className="px-4 py-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-800">{ev.action}</span>
                      <span className="font-mono text-[10px] text-slate-400">{ev.createdAt.slice(0, 19).replace("T", " ")}</span>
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
        </>
      )}

      {/* BULK EXCEL PO PASTE MODAL */}
      {bulkOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setBulkOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Bulk Paste PO Budgets"
        >
          <div
            className="modal-surface flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Bulk Paste PO Budgets from Excel ({formatPeriodLabel(poPeriod)})</h3>
                <p className="text-xs text-slate-500">Auto-detects TAB/CSV, EU decimals (184,50), duplicates, and unknown IDs with live dry-run diff.</p>
              </div>
              <button
                type="button"
                aria-label="Close bulk PO modal"
                onClick={() => setBulkOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="po-bulk-textarea" className="text-xs text-slate-600">
                  Pasted PO Rows - Columns: <code className="rounded bg-slate-100 px-1.5 py-0.5">EmployeeID [TAB] Hours [TAB] PONumber</code>
                </label>
                <button
                  type="button"
                  onClick={() => setBulkText(EXCEL_SAMPLE)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Load Realistic Excel Sample
                </button>
              </div>

              <textarea
                id="po-bulk-textarea"
                rows={6}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder="Paste rows straight from Microsoft Excel…"
                className="w-full rounded-xl border border-slate-200 p-3 font-mono text-xs focus:border-slate-400 focus:outline-none"
              />

              {bulkPreview.totalRows > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">Delimiter: <strong>{bulkPreview.delimiter}</strong></span>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">Matched: {bulkPreview.matchedCount}</span>
                    {bulkPreview.duplicateCount > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-800">Duplicates: {bulkPreview.duplicateCount}</span>}
                    {bulkPreview.unknownCount > 0 && <span className="rounded-full bg-rose-100 px-2.5 py-1 font-semibold text-rose-700">Unknown: {bulkPreview.unknownCount}</span>}
                    {bulkPreview.invalidCount > 0 && <span className="rounded-full bg-rose-100 px-2.5 py-1 font-semibold text-rose-700">Invalid: {bulkPreview.invalidCount}</span>}
                  </div>
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Emp ID</th>
                          <th className="px-3 py-2">Consultant</th>
                          <th className="px-3 py-2 text-right">Old -&gt; New</th>
                          <th className="px-3 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bulkPreview.rows.map((r) => (
                          <tr key={`${r.lineNumber}-${r.externalEmpId}`}>
                            <td className="font-mono px-3 py-1.5 font-semibold">{r.externalEmpId}</td>
                            <td className="px-3 py-1.5 text-slate-700">{r.employeeName ?? r.error}</td>
                            <td className="tabular-nums px-3 py-1.5 text-right font-mono">
                              {r.previousHours !== null && r.previousHours !== undefined ? `${r.previousHours} -> ${r.allocatedHours} h` : `${r.allocatedHours} h`}
                            </td>
                            <td className="px-3 py-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  r.status === "NEW" || r.status === "UPDATE" ? "bg-emerald-50 text-emerald-700" : r.status === "DUPLICATE" ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-700"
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

            <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">
              <button type="button" onClick={() => setBulkOpen(false)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || bulkPreview.matchedCount === 0}
                onClick={handleCommitBulkPo}
                className="btn-brand rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-40"
              >
                Confirm Import ({bulkPreview.matchedCount} rows)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MANDATORY AUDIT REASON MODAL FOR 1-CLICK ADMIN OVERRIDES (Feature 7) */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setPendingAction(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Audited Override"
        >
          <div
            className="modal-surface w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-bold text-slate-900">
              Confirm Audited Override: {pendingAction.action.replace(/_/g, " ")}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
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
                placeholder="Explain why this administrative override is required…"
                className="mt-1.5 w-full rounded-xl border border-slate-200 p-2.5 text-xs focus:border-slate-400 focus:outline-none"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !actionReason.trim()}
                onClick={handleConfirmAdminAction}
                className="btn-brand rounded-lg px-4 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                Execute Override
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADMIN BULK TIMESHEET CSV / EXCEL UPLOAD MODAL (Feature 6) */}
      {tsBulkOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setTsBulkOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Bulk Upload Timesheets"
        >
          <div
            className="modal-surface flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Bulk Upload Timesheets (CSV / Excel Paste)</h3>
                <p className="text-xs text-slate-500">
                  Auto-detects Daily or Monthly Matrix (D01..D31) templates, TAB/semicolon/comma delimiters, EU decimals (7,50), hh:mm (7:30), and prior-month corrections.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close bulk upload modal"
                onClick={() => setTsBulkOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {/* Upload Controls & Options */}
              <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs md:grid-cols-3">
                <div>
                  <label className="font-semibold text-slate-700">Upload CSV / TXT File</label>
                  <input
                    type="file"
                    accept=".csv,.txt,.tsv"
                    onChange={(e) => {
                      handleBulkTsFileUpload(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                    className="mt-1.5 block w-full text-[11px] text-slate-600 file:mr-2 file:rounded-lg file:border file:border-slate-200 file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Target Action</label>
                  <select
                    value={tsBulkAction}
                    onChange={(e) => setTsBulkAction(e.target.value as "SAVE_DRAFT" | "SAVE_AND_RELEASE")}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-800"
                  >
                    <option value="SAVE_DRAFT">Save as Draft</option>
                    <option value="SAVE_AND_RELEASE">Save &amp; Release (Freeze Snapshot)</option>
                  </select>
                </div>
                <div className="flex flex-col justify-between">
                  <label className="flex cursor-pointer items-center gap-2 pt-1 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={tsBulkSkipLocked}
                      onChange={(e) => setTsBulkSkipLocked(e.target.checked)}
                      className="rounded"
                    />
                    Skip Locked Months (Approved / Released)
                  </label>
                  <div className="mt-1.5 flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setTsBulkText(generateBulkTimesheetDailyTemplateCsv().replace(/^\uFEFF/, ""));
                        setTsBulkResult(null);
                      }}
                      className="rounded-lg bg-brand-soft px-2.5 py-1 text-[11px] font-semibold text-brand"
                    >
                      Load Daily Sample
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTsBulkText(generateBulkTimesheetMatrixTemplateCsv().replace(/^\uFEFF/, ""));
                        setTsBulkResult(null);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Load Matrix Sample
                    </button>
                  </div>
                </div>
              </div>

              <textarea
                rows={6}
                value={tsBulkText}
                onChange={(e) => {
                  setTsBulkText(e.target.value);
                  setTsBulkResult(null);
                }}
                placeholder="Paste Daily or Monthly Matrix CSV/Excel rows here, or upload a .csv file above..."
                className="w-full rounded-xl border border-slate-200 p-3 font-mono text-xs focus:border-slate-400 focus:outline-none"
              />

              {/* Dry-Run Summary & Preview */}
              {(tsBulkPreview.groups.length > 0 || tsBulkPreview.globalErrors.length > 0) && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                      Template: <strong>{tsBulkPreview.templateType}</strong>
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                      Delimiter: <strong>{tsBulkPreview.delimiter}</strong>
                    </span>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">
                      Valid Consultant-Months: {tsBulkPreview.validGroupCount}
                    </span>
                    {tsBulkPreview.errorGroupCount > 0 && (
                      <span className="rounded-full bg-rose-100 px-2.5 py-1 font-semibold text-rose-700">
                        Groups with Errors: {tsBulkPreview.errorGroupCount}
                      </span>
                    )}
                    {tsBulkPreview.globalErrors.length > 0 && (
                      <span className="rounded-full bg-rose-100 px-2.5 py-1 font-semibold text-rose-700">
                        Line Errors: {tsBulkPreview.globalErrors.length}
                      </span>
                    )}
                  </div>

                  {tsBulkPreview.globalErrors.length > 0 && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                      <div className="font-semibold">Unmatched / Invalid Rows (excluded from import):</div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {tsBulkPreview.globalErrors.slice(0, 10).map((e, i) => (
                          <li key={i}>{e.message}</li>
                        ))}
                      </ul>
                      {tsBulkPreview.globalErrors.length > 10 && (
                        <div className="mt-1.5 font-semibold text-rose-800">
                          + {tsBulkPreview.globalErrors.length - 10} more line error(s) not shown.
                        </div>
                      )}
                    </div>
                  )}

                  {tsBulkPreview.groups.length > 0 && (
                    <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Consultant</th>
                            <th className="px-3 py-2 font-semibold">Period</th>
                            <th className="px-3 py-2 text-right font-semibold">Lines</th>
                            <th className="px-3 py-2 text-right font-semibold">Total h</th>
                            <th className="px-3 py-2 font-semibold">Dry-Run Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {tsBulkPreview.groups.map((g) => (
                            <tr key={g.key} className={g.valid ? "" : "bg-rose-50/40"}>
                              <td className="px-3 py-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-slate-900">{g.employeeName}</span>
                                  <span className="font-mono text-[11px] text-slate-400">({g.externalEmpId})</span>
                                  {g.correctionPeriods.map((cp) => (
                                    <span
                                      key={cp}
                                      className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800"
                                    >
                                      {formatCorrectionBadge(cp)}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="font-mono px-3 py-2 font-semibold text-slate-700">{g.periodYm}</td>
                              <td className="tabular-nums px-3 py-2 text-right">{g.lineCount}</td>
                              <td className="tabular-nums px-3 py-2 text-right font-semibold">{g.totalHours.toFixed(2)} h</td>
                              <td className="px-3 py-2">
                                {g.valid ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                    <CheckCircle2 className="h-3 w-3" /> Ready
                                  </span>
                                ) : (
                                  <div className="space-y-0.5 text-[11px] text-rose-700">
                                    {g.errors.map((err, idx) => (
                                      <div key={idx}>{err}</div>
                                    ))}
                                  </div>
                                )}
                                {g.warnings.length > 0 && (
                                  <div className="mt-0.5 text-[11px] text-amber-700">{g.warnings.join(" ")}</div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Commit Result Summary */}
              {tsBulkResult && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs">
                  <div className="font-bold text-emerald-900">
                    Commit Complete: {tsBulkResult.importedCount} imported, {tsBulkResult.skippedCount} skipped (locked)
                  </div>
                  <div className="mt-2 space-y-1">
                    {tsBulkResult.results.map((r) => (
                      <div key={`${r.userId}-${r.periodYm}`} className="flex items-center justify-between rounded-lg bg-white px-3 py-1.5">
                        <span>
                          <strong>{r.employeeName}</strong> ({r.externalEmpId}) · <span className="font-mono">{r.periodYm}</span>
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            r.status === "IMPORTED" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {r.message} ({r.baseHours.toFixed(2)} h)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">
              <div className="text-[11px] text-slate-500">
                {(tsBulkPreview.globalErrors.length > 0 || tsBulkPreview.errorGroupCount > 0) && (
                  <span className="font-medium text-amber-800">
                    Errored rows/groups are excluded; only the {tsBulkPreview.validGroupCount} valid group(s) will be committed.
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTsBulkOpen(false)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium"
                >
                  Close
                </button>
                {tsBulkResult ? (
                  <button
                    type="button"
                    onClick={() => {
                      setTsBulkText("");
                      setTsBulkResult(null);
                    }}
                    className="btn-brand rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    Upload Another Batch
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy || tsBulkPreview.validGroupCount === 0}
                    onClick={handleCommitBulkTimesheets}
                    className="btn-brand whitespace-nowrap rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-40"
                  >
                    Commit {tsBulkPreview.validGroupCount} Consultant-Month(s)
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Slide-Over Inspection & Dual PDF Print Drawer */}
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
