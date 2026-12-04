import {
  DEFAULT_TENANT_ID,
  exportLinesToCsv,
  parseBulkPoPaste,
  proposeWorkingDayCutoffs,
  type AuditEvent,
  type BootstrapPayload,
  type ExportBatch,
  type ExportBatchLine,
  type PeriodCutoff,
  type PoBudgetRow,
  type RuleCode,
  type RuleMode,
  type StorageAdapter,
  type SystemParameters
} from "@taktsheet/core";
import {
  CalendarPlus,
  ClipboardPaste,
  Download,
  History,
  KeyRound,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  Unlock,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatPeriodLabel } from "../components/StatusBadge";

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  onRefreshBootstrap: () => Promise<void>;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

type AdminTab = "CUTOFFS" | "PO_BUDGETS" | "UNLOCK" | "EXPORTS" | "PARAMS";

const RULE_LABELS: Record<RuleCode, string> = {
  R1: "Period & Cutoff Lock",
  R2: "Cost Object Pattern",
  R3: "Daily Hours Cap",
  R4: "Active Cost Object Check",
  R5: "Holiday / Weekend Tariff Advisory",
  R6: "Weighted PO Budget Cap",
  R7: "Mandatory Rejection Comment",
  R8: "Optimistic Concurrency Guard (HTTP 409)",
  R9: "Approver Unapprove Governance Gate"
};

const EXCEL_SAMPLE = `EmployeeID\tHours\tPONumber\tPOItem
EXT-1001\t184,50\tPO-45001928\t00010
EXT-1002\t172.00\tPO-45001929\t00010
EXT-1003\t168,00\tPO-45001930\t00020
EXT-1004\t156,50\tPO-45001931\t00010
EXT-1005\t190.00\tPO-45001932\t00010
EXT-1006\t144,00\tPO-45001933\t00010
EXT-1001\t199,00\tPO-45001928\t00010
EXT-9999\t120,00\tPO-UNKNOWN\t00010`;

export function AdminView({ adapter, bootstrap, actorId, onRefreshBootstrap, onToast }: Props) {
  const [tab, setTab] = useState<AdminTab>("PO_BUDGETS");
  const [busy, setBusy] = useState(false);

  // Tab 1: Period Cutoffs
  const [cutoffs, setCutoffs] = useState<PeriodCutoff[]>(bootstrap.periodCutoffs);
  const [cutoffPeriod, setCutoffPeriod] = useState("202612");
  const [consultantCutoff, setConsultantCutoff] = useState("2027-01-15");
  const [approverCutoff, setApproverCutoff] = useState("2027-01-20");
  const [cutoffOpen, setCutoffOpen] = useState(true);
  const [initYear, setInitYear] = useState(2027);

  // Tab 2: PO Budgets & Bulk Paste
  const [poPeriod, setPoPeriod] = useState("202612");
  const [poRows, setPoRows] = useState<PoBudgetRow[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [singleUserId, setSingleUserId] = useState("u-cons-1");
  const [singlePoNum, setSinglePoNum] = useState("PO-45001928");
  const [singleHours, setSingleHours] = useState("176");

  // Tab 3: Unlock & Override
  const [unlockUserId, setUnlockUserId] = useState("u-cons-1");
  const [unlockPeriod, setUnlockPeriod] = useState("202611");
  const [unlockReason, setUnlockReason] = useState("FinOps requested adjustment after cutoff");

  // Tab 4: Accounting Net-Delta Export
  const [exportPeriod, setExportPeriod] = useState("202611");
  const [deltaPreview, setDeltaPreview] = useState<ExportBatchLine[]>([]);
  const [batches, setBatches] = useState<ExportBatch[]>([]);

  // Tab 5: System Parameters & Audit Trail
  const [params, setParams] = useState<SystemParameters>(bootstrap.systemParameters);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  const loadTabData = useCallback(async () => {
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
      onToast(e instanceof Error ? e.message : "Failed to refresh admin data", "error");
    }
  }, [adapter, exportPeriod, onToast, poPeriod]);

  useEffect(() => {
    void loadTabData();
  }, [loadTabData]);

  useEffect(() => {
    setParams(bootstrap.systemParameters);
  }, [bootstrap.systemParameters]);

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

  const openPeriodsCount = cutoffs.filter((c) => c.isOpen).length;
  const lowPoAlertsCount = poRows.filter((r) => r.remainingHours < bootstrap.systemParameters.lowPoWarnHours).length;

  const handleSaveCutoff = async () => {
    setBusy(true);
    try {
      await adapter.upsertPeriodCutoff(
        {
          id: `cut-${cutoffPeriod}`,
          tenantId: DEFAULT_TENANT_ID,
          periodYm: cutoffPeriod,
          consultantCutoff,
          approverCutoff,
          isOpen: cutoffOpen
        },
        actorId
      );
      await Promise.all([loadTabData(), onRefreshBootstrap()]);
      onToast(`Saved cutoff settings for ${formatPeriodLabel(cutoffPeriod)}.`, "success");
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
      await Promise.all([loadTabData(), onRefreshBootstrap()]);
      onToast(`Initialized 12 working-day periods for ${initYear} (${bootstrap.tenant.holidayCountry} holiday calendar).`, "success");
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
      await loadTabData();
      onToast(`Bulk PO import committed: ${res.inserted} new, ${res.updated} updated.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Bulk import failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSinglePo = async () => {
    const hours = Number(singleHours.replace(",", "."));
    if (Number.isNaN(hours) || hours < 0) return;
    setBusy(true);
    try {
      await adapter.upsertPoBudget(DEFAULT_TENANT_ID, singleUserId, poPeriod, hours, singlePoNum, "00010", actorId);
      await loadTabData();
      onToast("PO budget updated.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to update PO budget", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleAdminAction = async (action: "UNAPPROVE" | "UNRELEASE" | "FORCE_APPROVE" | "REPLAY_SNAPSHOT") => {
    if (!unlockReason.trim()) {
      onToast("Please enter an audit reason before running an Admin override.", "error");
      return;
    }
    setBusy(true);
    try {
      await adapter.adminUnlock({
        tenantId: DEFAULT_TENANT_ID,
        userId: unlockUserId,
        periodYm: unlockPeriod,
        action,
        actorId,
        actorRole: "ADMIN",
        reason: unlockReason
      });
      await loadTabData();
      onToast(`Executed ${action} with full audit trail.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Admin action failed", "error");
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
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${batch.id}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      await loadTabData();
      onToast(`Committed ${batch.id} (${batch.lineCount} net-delta lines) & downloaded CSV.`, "success");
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
      await Promise.all([loadTabData(), onRefreshBootstrap()]);
      onToast("Runtime governance parameters & validation rule modes saved live.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to save parameters", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top 5 Admin KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Open Periods</div>
          <div className="tabular-nums mt-1 text-2xl font-bold text-slate-900">
            {openPeriodsCount} / {cutoffs.length}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">PO Budgets ({poPeriod})</div>
          <div className="tabular-nums mt-1 text-2xl font-bold text-[#025DA4]">{poRows.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Low PO Alerts</div>
          <div className={`tabular-nums mt-1 text-2xl font-bold ${lowPoAlertsCount > 0 ? "text-amber-600" : "text-emerald-700"}`}>
            {lowPoAlertsCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Pending Net-Delta</div>
          <div className="tabular-nums mt-1 text-2xl font-bold text-slate-900">{deltaPreview.length} lines</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Audit Trail</div>
          <div className="tabular-nums mt-1 text-2xl font-bold text-emerald-700">{auditEvents.length} events</div>
        </div>
      </div>

      {/* 5 Cockpit Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-2xs">
        {(
          [
            { id: "PO_BUDGETS", label: "PO Budgets & Bulk Excel", icon: ClipboardPaste },
            { id: "EXPORTS", label: "Accounting Net-Delta Export", icon: Download },
            { id: "CUTOFFS", label: "Period Deadlines", icon: CalendarPlus },
            { id: "UNLOCK", label: "Unlock & Replay Snapshot", icon: Unlock },
            { id: "PARAMS", label: "Rules (R1..R9) & Audit Log", icon: Settings2 }
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                tab === t.id
                  ? "bg-slate-900 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 2: PO BUDGETS & BULK EXCEL PASTE */}
      {tab === "PO_BUDGETS" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 uppercase">Period</label>
                <select
                  value={poPeriod}
                  onChange={(e) => setPoPeriod(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="202612">December 2026 (202612)</option>
                  <option value="202611">November 2026 (202611)</option>
                  <option value="202610">October 2026 (202610)</option>
                </select>
              </div>
              <div className="h-8 w-px bg-slate-200" />
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 uppercase">Quick Edit Consultant</label>
                <div className="mt-1 flex items-center gap-2">
                  <select
                    value={singleUserId}
                    onChange={(e) => setSingleUserId(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {bootstrap.users
                      .filter((u) => u.roles.includes("CONSULTANT") && !u.roles.includes("ADMIN"))
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.fullName} ({u.externalEmpId})
                        </option>
                      ))}
                  </select>
                  <input
                    type="text"
                    value={singlePoNum}
                    onChange={(e) => setSinglePoNum(e.target.value)}
                    placeholder="PO Number"
                    className="w-32 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={singleHours}
                    onChange={(e) => setSingleHours(e.target.value)}
                    placeholder="Hours"
                    className="w-20 rounded-lg border border-slate-200 px-2.5 py-1.5 text-right font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveSinglePo}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setBulkOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#025DA4] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#024b85]"
            >
              <ClipboardPaste className="h-4 w-4" />
              Bulk Paste from Excel / CSV
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Consultant</th>
                  <th className="px-4 py-2.5 font-semibold">Team</th>
                  <th className="px-4 py-2.5 font-semibold">PO Number / Item</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Allocated PO</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Consumed (Weighted)</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Remaining</th>
                  <th className="px-4 py-2.5 font-semibold">Utilization</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {poRows.map((r) => (
                  <tr key={`${r.userId}-${r.periodYm}`} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{r.employeeName}</div>
                      <div className="font-mono text-[11px] text-slate-500">{r.externalEmpId}</div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{r.orgUnitName}</td>
                    <td className="font-mono px-4 py-2.5 text-slate-700">
                      {r.poNumber} / {r.poItem}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right font-semibold">{r.allocatedHours.toFixed(1)} h</td>
                    <td className="tabular-nums px-4 py-2.5 text-right text-[#025DA4]">{r.consumedWeighted.toFixed(1)} h</td>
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
                    <td className="w-40 px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${
                              r.utilizationPct > 100
                                ? "bg-rose-500"
                                : r.utilizationPct >= 85
                                  ? "bg-amber-500"
                                  : "bg-[#025DA4]"
                            }`}
                            style={{ width: `${Math.min(100, r.utilizationPct)}%` }}
                          />
                        </div>
                        <span className="tabular-nums w-10 text-right font-semibold text-slate-700">
                          {r.utilizationPct.toFixed(0)}%
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: ACCOUNTING NET-DELTA EXPORT */}
      {tab === "EXPORTS" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Accounting Net-Delta Export (Zero Double-Billing)</h3>
              <p className="text-xs text-slate-500">
                Automatically computes exact net deltas (<code>new_approved - previously_exported</code>). Unlocking & editing an already-exported month posts clean reversal/adjustment lines only.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={exportPeriod}
                onChange={(e) => setExportPeriod(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold"
              >
                <option value="202611">November 2026 (202611)</option>
                <option value="202612">December 2026 (202612)</option>
              </select>
              <button
                type="button"
                disabled={busy || deltaPreview.length === 0}
                onClick={handleExecuteExport}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                <Download className="h-4 w-4" />
                Commit Batch & Download CSV ({deltaPreview.length})
              </button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Live Unexported Delta Preview */}
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-800">
                Unexported Net-Delta Preview ({formatPeriodLabel(exportPeriod)})
              </div>
              {deltaPreview.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  All approved hours for {formatPeriodLabel(exportPeriod)} are fully reconciled and exported. Try approving another consultant in Team Lead view or unlocking Elena Vermeulen in Tab 4!
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Consultant</th>
                      <th className="px-3 py-2">Object / Code</th>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2 text-right">Delta h</th>
                      <th className="px-3 py-2 text-right">Weighted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {deltaPreview.map((l, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {l.employeeName} <span className="font-mono text-slate-400">({l.externalEmpId})</span>
                        </td>
                        <td className="font-mono px-3 py-2 text-slate-700">
                          {l.costObjectCode} · {l.serviceCode}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              l.lineType === "REVERSAL"
                                ? "bg-rose-100 text-rose-700"
                                : l.lineType === "ADJUSTMENT"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {l.lineType}
                          </span>
                        </td>
                        <td className="tabular-nums px-3 py-2 text-right font-bold">
                          {l.hours > 0 ? `+${l.hours.toFixed(2)}` : l.hours.toFixed(2)}
                        </td>
                        <td className="tabular-nums px-3 py-2 text-right text-[#025DA4]">
                          {l.weightedHours.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Committed Batches */}
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-800">
                Committed Immutable Export Batches
              </div>
              <div className="divide-y divide-slate-100">
                {batches.map((b) => (
                  <div key={b.id} className="flex items-center justify-between px-4 py-3 text-xs">
                    <div>
                      <div className="font-mono font-bold text-slate-900">{b.id}</div>
                      <div className="text-slate-500">
                        Exported {b.exportedAt.slice(0, 16).replace("T", " ")} by {b.exportedBy}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="tabular-nums font-bold text-slate-900">{b.totalHoursDelta.toFixed(2)} h</div>
                      <div className="text-[11px] text-slate-500">{b.lineCount} posting line(s)</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: PERIOD DEADLINES */}
      {tab === "CUTOFFS" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 uppercase">Period (YYYYMM)</label>
                <input
                  type="text"
                  value={cutoffPeriod}
                  onChange={(e) => setCutoffPeriod(e.target.value)}
                  className="mt-1 w-28 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 uppercase">Consultant Cutoff</label>
                <input
                  type="date"
                  value={consultantCutoff}
                  onChange={(e) => setConsultantCutoff(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 uppercase">Approver Cutoff</label>
                <input
                  type="date"
                  value={approverCutoff}
                  onChange={(e) => setApproverCutoff(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
              <label className="flex items-center gap-1.5 pb-1.5 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={cutoffOpen}
                  onChange={(e) => setCutoffOpen(e.target.checked)}
                  className="rounded accent-[#025DA4]"
                />
                Period Open
              </label>
              <button
                type="button"
                onClick={() => {
                  const p = proposeWorkingDayCutoffs(cutoffPeriod, bootstrap.tenant.holidayCountry);
                  setConsultantCutoff(p.consultantCutoff);
                  setApproverCutoff(p.approverCutoff);
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Propose Working Days
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveCutoff}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Save Cutoff
              </button>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="number"
                value={initYear}
                onChange={(e) => setInitYear(Number(e.target.value))}
                className="w-20 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleInitYear}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#025DA4] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#024b85]"
              >
                <CalendarPlus className="h-3.5 w-3.5" /> Initialize 12 Months
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Period</th>
                  <th className="px-4 py-2.5 font-semibold">Consultant Cutoff</th>
                  <th className="px-4 py-2.5 font-semibold">Approver Cutoff</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cutoffs.map((c) => (
                  <tr key={c.periodYm} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-semibold text-slate-900">
                      {formatPeriodLabel(c.periodYm)} <span className="font-mono text-slate-400">({c.periodYm})</span>
                    </td>
                    <td className="font-mono px-4 py-2 text-slate-700">{c.consultantCutoff}</td>
                    <td className="font-mono px-4 py-2 text-slate-700">{c.approverCutoff}</td>
                    <td className="px-4 py-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          c.isOpen ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {c.isOpen ? "Open" : "Closed"}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setCutoffPeriod(c.periodYm);
                          setConsultantCutoff(c.consultantCutoff);
                          setApproverCutoff(c.approverCutoff);
                          setCutoffOpen(c.isOpen);
                        }}
                        className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100"
                      >
                        Load in editor
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: UNLOCK & SNAPSHOT RECOVERY */}
      {tab === "UNLOCK" && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Audited Timesheet Unlock, Direct Override & Snapshot Replay</h3>
            <p className="text-xs text-slate-500">
              Every override records actor, timestamp, and mandatory reason in the immutable audit log.
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 uppercase">Target Consultant</label>
              <select
                value={unlockUserId}
                onChange={(e) => setUnlockUserId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium"
              >
                {bootstrap.users
                  .filter((u) => u.roles.includes("CONSULTANT") && !u.roles.includes("ADMIN"))
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} ({u.externalEmpId})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 uppercase">Target Period</label>
              <select
                value={unlockPeriod}
                onChange={(e) => setUnlockPeriod(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium"
              >
                <option value="202611">November 2026 (202611)</option>
                <option value="202612">December 2026 (202612)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 uppercase">Audit Reason (Mandatory)</label>
              <input
                type="text"
                value={unlockReason}
                onChange={(e) => setUnlockReason(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleAdminAction("UNAPPROVE")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              <Unlock className="h-3.5 w-3.5" /> Unapprove (Approved -&gt; Released)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleAdminAction("UNRELEASE")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100"
            >
              <KeyRound className="h-3.5 w-3.5" /> Unrelease / Reopen (Released -&gt; Draft)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleAdminAction("REPLAY_SNAPSHOT")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 px-3.5 py-2 text-xs font-semibold text-purple-900 hover:bg-purple-100"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Replay Working Copy from Immutable Snapshot
            </button>
            {bootstrap.systemParameters.allowAdminSuperApprove && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAdminAction("FORCE_APPROVE")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <ShieldCheck className="h-3.5 w-3.5" /> Force Approve (Bypass PO Cap)
              </button>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: SYSTEM PARAMETERS, VALIDATION RULES & AUDIT LOG */}
      {tab === "PARAMS" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Runtime Governance & Rule Engine (R1..R9)</h3>
                <p className="text-xs text-slate-500">Zero redeployment required. Persisted with audit trail.</p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveParams}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#025DA4] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#024b85]"
              >
                <Save className="h-3.5 w-3.5" /> Save Parameters
              </button>
            </div>

            <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-2">
              <label className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-700">Allow Approver Unapprove</span>
                <input
                  type="checkbox"
                  checked={params.allowApproverUnapprove}
                  onChange={(e) => setParams({ ...params, allowApproverUnapprove: e.target.checked })}
                  className="accent-[#025DA4]"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-700">Allow Admin Force Approve</span>
                <input
                  type="checkbox"
                  checked={params.allowAdminSuperApprove}
                  onChange={(e) => setParams({ ...params, allowAdminSuperApprove: e.target.checked })}
                  className="accent-[#025DA4]"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-700">Low PO Warning (hours)</span>
                <input
                  type="number"
                  value={params.lowPoWarnHours}
                  onChange={(e) => setParams({ ...params, lowPoWarnHours: Number(e.target.value) })}
                  className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-700">Max Daily Hours Cap</span>
                <input
                  type="number"
                  value={params.maxDailyHours}
                  onChange={(e) => setParams({ ...params, maxDailyHours: Number(e.target.value) })}
                  className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono"
                />
              </label>
            </div>

            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {(Object.keys(RULE_LABELS) as RuleCode[]).map((code) => (
                <div key={code} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div>
                    <span className="font-mono font-bold text-slate-800">{code}</span>
                    <span className="ml-2 text-slate-600">{RULE_LABELS[code]}</span>
                  </div>
                  <select
                    value={params.ruleModes[code]}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        ruleModes: { ...params.ruleModes, [code]: e.target.value as RuleMode }
                      })
                    }
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold"
                  >
                    <option value="ERROR">ERROR (Block)</option>
                    <option value="WARNING">WARNING</option>
                    <option value="OFF">OFF</option>
                  </select>
                </div>
              ))}
            </div>
          </div>

          {/* Immutable Audit Log */}
          <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
            <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-800">
              <History className="h-4 w-4 text-[#025DA4]" />
              Immutable Audit Trail (Newest First)
            </div>
            <div className="max-h-[460px] divide-y divide-slate-100 overflow-y-auto">
              {auditEvents.map((ev) => (
                <div key={ev.id} className="px-4 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-800">
                      {ev.action}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {ev.createdAt.slice(0, 19).replace("T", " ")}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-700">
                    <strong>{ev.actorName}</strong> on <span className="font-mono text-slate-500">{ev.entityId}</span>
                  </div>
                  {ev.reason && <div className="mt-0.5 text-[11px] text-slate-500">{ev.reason}</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* BULK EXCEL PO PASTE MODAL */}
      {bulkOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between bg-slate-900 px-5 py-3.5 text-white">
              <div>
                <h3 className="text-sm font-semibold">Bulk Paste PO Budgets from Excel / CSV ({formatPeriodLabel(poPeriod)})</h3>
                <p className="text-xs text-slate-300">
                  Auto-detects TAB/CSV, European decimals (378,50), duplicates & unknown employee IDs with dry-run diff.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">
                  Paste columns: <code className="rounded bg-slate-100 px-1.5 py-0.5">EmployeeID [TAB] Hours [TAB] PONumber</code>
                </span>
                <button
                  type="button"
                  onClick={() => setBulkText(EXCEL_SAMPLE)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#025DA4]/30 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-[#025DA4] hover:bg-sky-100"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Load Realistic Excel Sample
                </button>
              </div>

              <textarea
                rows={6}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder="Paste rows straight from Microsoft Excel..."
                className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs focus:border-[#025DA4] focus:outline-none"
              />

              {bulkPreview.totalRows > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                      Delimiter: <strong>{bulkPreview.delimiter}</strong>
                    </span>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">
                      Matched: {bulkPreview.matchedCount} ({bulkPreview.newCount} new, {bulkPreview.updateCount} update)
                    </span>
                    {bulkPreview.duplicateCount > 0 && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-800">
                        Duplicates flagged: {bulkPreview.duplicateCount}
                      </span>
                    )}
                    {bulkPreview.unknownCount > 0 && (
                      <span className="rounded-full bg-rose-100 px-2.5 py-1 font-semibold text-rose-700">
                        Unknown IDs: {bulkPreview.unknownCount}
                      </span>
                    )}
                  </div>

                  <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Emp ID</th>
                          <th className="px-3 py-2">Consultant</th>
                          <th className="px-3 py-2 text-right">Diff (Old -&gt; New)</th>
                          <th className="px-3 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bulkPreview.rows.map((r) => (
                          <tr key={`${r.lineNumber}-${r.externalEmpId}`}>
                            <td className="font-mono px-3 py-1.5 font-semibold">{r.externalEmpId}</td>
                            <td className="px-3 py-1.5 text-slate-700">{r.employeeName ?? r.error}</td>
                            <td className="tabular-nums px-3 py-1.5 text-right font-mono">
                              {r.previousHours !== null && r.previousHours !== undefined
                                ? `${r.previousHours} -> ${r.allocatedHours} h`
                                : `${r.allocatedHours} h`}
                            </td>
                            <td className="px-3 py-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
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

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || bulkPreview.matchedCount === 0}
                onClick={handleCommitBulkPo}
                className="rounded-lg bg-[#025DA4] px-4 py-2 text-xs font-semibold text-white hover:bg-[#024b85] disabled:opacity-40"
              >
                Confirm Import ({bulkPreview.matchedCount} valid rows)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
