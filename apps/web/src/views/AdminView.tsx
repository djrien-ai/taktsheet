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
  ShieldCheck,
  Sparkles,
  Unlock,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatPeriodLabel } from "../components/StatusBadge";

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
  R3: "Daily Hours Cap",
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
  const [cutoffPeriod, setCutoffPeriod] = useState("202612");
  const [consultantCutoff, setConsultantCutoff] = useState("2027-01-15");
  const [approverCutoff, setApproverCutoff] = useState("2027-01-20");
  const [cutoffOpen, setCutoffOpen] = useState(true);
  const [initYear, setInitYear] = useState(2027);

  const [poPeriod, setPoPeriod] = useState("202612");
  const [poRows, setPoRows] = useState<PoBudgetRow[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [singleUserId, setSingleUserId] = useState(bootstrap.users[0]?.id ?? "");
  const [singlePoNum, setSinglePoNum] = useState("PO-2026-101");
  const [singleHours, setSingleHours] = useState("176");

  const [unlockUserId, setUnlockUserId] = useState(bootstrap.users[0]?.id ?? "");
  const [unlockPeriod, setUnlockPeriod] = useState("202611");
  const [unlockReason, setUnlockReason] = useState("FinOps requested adjustment after cutoff");

  const [exportPeriod, setExportPeriod] = useState("202611");
  const [deltaPreview, setDeltaPreview] = useState<ExportBatchLine[]>([]);
  const [batches, setBatches] = useState<ExportBatch[]>([]);

  const [params, setParams] = useState<SystemParameters>(bootstrap.systemParameters);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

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
    const hours = Number(singleHours.replace(",", "."));
    if (Number.isNaN(hours) || hours < 0) return;
    setBusy(true);
    try {
      await adapter.upsertPoBudget(DEFAULT_TENANT_ID, singleUserId, poPeriod, hours, singlePoNum, "L1", actorId);
      await loadData();
      onToast("PO budget saved.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Save failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleAdminAction = async (action: "UNAPPROVE" | "UNRELEASE" | "FORCE_APPROVE" | "REPLAY_SNAPSHOT") => {
    if (!unlockReason.trim()) {
      onToast("Audit reason is required.", "error");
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
      await loadData();
      onToast(`Executed ${action} with audit record.`, "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Action failed", "error");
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
            <div className="flex items-center gap-2">
              <select
                value={poPeriod}
                onChange={(e) => setPoPeriod(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold shadow-2xs"
              >
                <option value="202612">December 2026</option>
                <option value="202611">November 2026</option>
                <option value="202610">October 2026</option>
              </select>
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
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-4">
              <h2 className="text-sm font-semibold text-slate-900">Assign / Update Single PO</h2>
              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="font-medium text-slate-600">Consultant</label>
                  <select
                    value={singleUserId}
                    onChange={(e) => setSingleUserId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                  >
                    {bootstrap.users.filter((u) => u.active).map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({u.externalEmpId})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-medium text-slate-600">PO Reference</label>
                    <input
                      value={singlePoNum}
                      onChange={(e) => setSinglePoNum(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-medium text-slate-600">Allocated Hours</label>
                    <input
                      value={singleHours}
                      onChange={(e) => setSingleHours(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-right font-mono"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveSinglePo}
                  className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Save className="h-3.5 w-3.5" /> Save PO Allocation
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs lg:col-span-8">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Consultant</th>
                    <th className="px-4 py-3 font-semibold">PO Reference</th>
                    <th className="px-4 py-3 text-right font-semibold">Allocated</th>
                    <th className="px-4 py-3 text-right font-semibold">Weighted</th>
                    <th className="px-4 py-3 text-right font-semibold">Remaining</th>
                    <th className="px-4 py-3 font-semibold">Burn</th>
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
                <option value="202611">November 2026</option>
                <option value="202612">December 2026</option>
              </select>
              <button
                type="button"
                disabled={busy || deltaPreview.length === 0}
                onClick={handleExecuteExport}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Commit &amp; Download CSV ({deltaPreview.length} {deltaPreview.length === 1 ? "line" : "lines"})
              </button>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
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
                        <td className="font-mono px-3 py-2.5 text-slate-600">{l.costObjectCode} · {l.serviceCode}</td>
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
                    className="flex-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs lg:col-span-8">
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

      {/* SECTION: UNLOCK & SNAPSHOT REPLAY */}
      {section === "UNLOCK" && (
        <div className="space-y-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">Timesheet Unlock &amp; Snapshot Replay</h1>
            <p className="text-xs text-slate-500">Audited administrative overrides with mandatory reason logging.</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
            <div className="grid gap-4 md:grid-cols-3 text-xs">
              <div>
                <label className="font-semibold text-slate-600">Target Consultant</label>
                <select value={unlockUserId} onChange={(e) => setUnlockUserId(e.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-medium">
                  {bootstrap.users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} ({u.externalEmpId})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-600">Target Period</label>
                <select value={unlockPeriod} onChange={(e) => setUnlockPeriod(e.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-medium">
                  <option value="202611">November 2026</option>
                  <option value="202612">December 2026</option>
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-600">Mandatory Audit Reason</label>
                <input value={unlockReason} onChange={(e) => setUnlockReason(e.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5" />
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-2">
              <button type="button" disabled={busy} onClick={() => handleAdminAction("UNAPPROVE")} className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100">
                <Unlock className="h-3.5 w-3.5" /> Unapprove (Approved -&gt; Released)
              </button>
              <button type="button" disabled={busy} onClick={() => handleAdminAction("UNRELEASE")} className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-100">
                <KeyRound className="h-3.5 w-3.5" /> Unrelease (Released -&gt; Draft)
              </button>
              <button type="button" disabled={busy} onClick={() => handleAdminAction("REPLAY_SNAPSHOT")} className="inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 px-4 py-2.5 text-xs font-semibold text-purple-900 hover:bg-purple-100">
                <RefreshCw className="h-3.5 w-3.5" /> Replay Working Copy from Snapshot
              </button>
              {bootstrap.systemParameters.allowAdminSuperApprove && (
                <button type="button" disabled={busy} onClick={() => handleAdminAction("FORCE_APPROVE")} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800">
                  <ShieldCheck className="h-3.5 w-3.5" /> Force Approve (Bypass PO Cap)
                </button>
              )}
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Bulk Paste PO Budgets from Excel ({formatPeriodLabel(poPeriod)})</h3>
                <p className="text-xs text-slate-500">Auto-detects TAB/CSV, EU decimals (184,50), duplicates, and unknown IDs with live dry-run diff.</p>
              </div>
              <button type="button" onClick={() => setBulkOpen(false)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500">
                  Columns: <code className="rounded bg-slate-100 px-1.5 py-0.5">EmployeeID [TAB] Hours [TAB] PONumber</code>
                </span>
                <button
                  type="button"
                  onClick={() => setBulkText(EXCEL_SAMPLE)}
                  className="inline-flex items-center gap-1 rounded-lg bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Load Realistic Excel Sample
                </button>
              </div>

              <textarea
                rows={6}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder="Paste rows straight from Microsoft Excel..."
                className="w-full rounded-xl border border-slate-200 p-3 font-mono text-xs focus:border-slate-400 focus:outline-none"
              />

              {bulkPreview.totalRows > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">Delimiter: <strong>{bulkPreview.delimiter}</strong></span>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">Matched: {bulkPreview.matchedCount}</span>
                    {bulkPreview.duplicateCount > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-800">Duplicates: {bulkPreview.duplicateCount}</span>}
                    {bulkPreview.unknownCount > 0 && <span className="rounded-full bg-rose-100 px-2.5 py-1 font-semibold text-rose-700">Unknown: {bulkPreview.unknownCount}</span>}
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
    </div>
  );
}
