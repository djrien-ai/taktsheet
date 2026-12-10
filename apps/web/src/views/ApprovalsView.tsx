import {
  DEFAULT_TENANT_ID,
  formatCompactHours,
  round2,
  shiftPeriodYm,
  type ApprovalWorklistRow,
  type BootstrapPayload,
  type Role,
  type StorageAdapter,
  type TimesheetDetail
} from "@taktsheet/core";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  GitCompareArrows,
  RotateCcw,
  Search,
  XCircle
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { InspectionModal } from "../components/InspectionModal";
import { formatCorrectionShort, formatHours, formatPeriodLabel, StatusBadge } from "../components/StatusBadge";

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  actorRole: Role;
  periodYm: string;
  onChangePeriod: (ym: string) => void;
  onOpenApproverEdit: (userId: string, periodYm: string) => void;
  onPendingCountChange?: (count: number) => void;
  isDemoMode?: boolean;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export function ApprovalsView({
  adapter,
  bootstrap,
  actorId,
  actorRole,
  periodYm,
  onChangePeriod,
  onOpenApproverEdit,
  onPendingCountChange,
  isDemoMode = false,
  onToast
}: Props) {
  const [rows, setRows] = useState<ApprovalWorklistRow[]>([]);
  const [orgUnitId, setOrgUnitId] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "TO_VALIDATE" | "APPROVED">("ALL");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const [inspectDetail, setInspectDetail] = useState<TimesheetDetail | null>(null);
  const [inspectInitialTab, setInspectInitialTab] = useState<"MATRIX" | "DIFF">("MATRIX");
  const [approveConfirmTargets, setApproveConfirmTargets] = useState<ApprovalWorklistRow[] | null>(null);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectTargets, setRejectTargets] = useState<ApprovalWorklistRow[]>([]);
  const [rejectComment, setRejectComment] = useState("");

  const activeTariffCols = useMemo(
    () => bootstrap.serviceCodes.filter((s) => s.active).slice(0, 5),
    [bootstrap.serviceCodes]
  );

  const loadWorklist = useCallback(async () => {
    setBusy(true);
    try {
      const [data, unfiltered] = await Promise.all([
        adapter.listApprovals({
          tenantId: DEFAULT_TENANT_ID,
          periodYm,
          orgUnitId,
          status: statusFilter,
          search
        }),
        adapter.listApprovals({
          tenantId: DEFAULT_TENANT_ID,
          periodYm
        })
      ]);
      setRows(data);
      setSelectedIds(new Set());
      onPendingCountChange?.(unfiltered.filter((r) => r.status !== "APPROVED").length);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to load approval worklist", "error");
    } finally {
      setBusy(false);
    }
  }, [adapter, onPendingCountChange, onToast, orgUnitId, periodYm, search, statusFilter]);

  useEffect(() => {
    void loadWorklist();
  }, [loadWorklist]);

  useEffect(() => {
    if (!rejectModalOpen && !approveConfirmTargets) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (approveConfirmTargets) setApproveConfirmTargets(null);
        else if (rejectModalOpen) setRejectModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [approveConfirmTargets, rejectModalOpen]);

  const kpis = useMemo(() => {
    const openCount = rows.filter((r) => r.status !== "APPROVED").length;
    const approvedCount = rows.filter((r) => r.status === "APPROVED").length;
    const baseSum = round2(rows.reduce((s, r) => s + r.baseHours, 0));
    const weightedSum = round2(rows.reduce((s, r) => s + r.weightedHours, 0));
    const lowPoCount = rows.filter((r) => r.poRemaining !== null && r.poRemaining < bootstrap.systemParameters.lowPoWarnHours).length;
    const cutoff = bootstrap.periodCutoffs.find((c) => c.periodYm === periodYm)?.approverCutoff ?? "-";
    return { openCount, approvedCount, baseSum, weightedSum, lowPoCount, cutoff };
  }, [bootstrap.periodCutoffs, bootstrap.systemParameters.lowPoWarnHours, periodYm, rows]);

  const selectedRows = useMemo(() => rows.filter((r) => selectedIds.has(r.headerId)), [rows, selectedIds]);
  const selectedActionableRows = useMemo(
    () => selectedRows.filter((r) => r.status === "RELEASED" || r.status === "CORRECTION_REQ"),
    [selectedRows]
  );
  const selectedAdvisoryCount = useMemo(
    () => selectedActionableRows.reduce((sum, r) => sum + (r.advisoryCount ?? 0), 0),
    [selectedActionableRows]
  );
  const hasApprovedSelected = selectedRows.some((r) => r.status === "APPROVED");
  const hasActionableSelected = selectedActionableRows.length > 0;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedIds.size === rows.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(rows.map((r) => r.headerId)));
  };

  const openInspect = async (row: ApprovalWorklistRow, tab: "MATRIX" | "DIFF" = "MATRIX") => {
    try {
      const d = await adapter.getTimesheet(DEFAULT_TENANT_ID, row.userId, row.periodYm);
      setInspectInitialTab(tab);
      setInspectDetail(d);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to load timesheet details", "error");
    }
  };

  const executeApprove = async (actionable: ApprovalWorklistRow[]) => {
    if (actionable.length === 0) return;
    setBusy(true);
    try {
      for (const row of actionable) {
        await adapter.approveMonth({
          tenantId: DEFAULT_TENANT_ID,
          userId: row.userId,
          periodYm: row.periodYm,
          expectedVersion: row.version,
          actorId,
          actorRole
        });
      }
      onToast(`Approved ${actionable.length} timesheet(s).`, "success");
      setApproveConfirmTargets(null);
      setInspectDetail(null);
      await loadWorklist();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Approval failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleBatchApprove = async (targets: ApprovalWorklistRow[]) => {
    const actionable = targets.filter((r) => r.status === "RELEASED" || r.status === "CORRECTION_REQ");
    if (actionable.length === 0) return;
    const hasAdvisories = actionable.some((r) => (r.advisoryCount ?? 0) > 0);
    if (hasAdvisories) {
      setApproveConfirmTargets(actionable);
      return;
    }
    await executeApprove(actionable);
  };

  const handleConfirmReject = async () => {
    if (!rejectComment.trim() || rejectTargets.length === 0) return;
    setBusy(true);
    try {
      for (const row of rejectTargets) {
        await adapter.rejectMonth({
          tenantId: DEFAULT_TENANT_ID,
          userId: row.userId,
          periodYm: row.periodYm,
          expectedVersion: row.version,
          actorId,
          actorRole,
          comment: rejectComment
        });
      }
      onToast(`Sent back ${rejectTargets.length} timesheet(s) to consultant Draft.`, "info");
      setRejectModalOpen(false);
      setRejectComment("");
      setInspectDetail(null);
      await loadWorklist();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Rejection failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleBatchUnapprove = async () => {
    const targets = selectedRows.filter((r) => r.status === "APPROVED");
    if (targets.length === 0) return;
    setBusy(true);
    try {
      for (const row of targets) {
        await adapter.unapproveMonth({
          tenantId: DEFAULT_TENANT_ID,
          userId: row.userId,
          periodYm: row.periodYm,
          expectedVersion: row.version,
          actorId,
          actorRole,
          reason: "Returned to Released by Team Lead"
        });
      }
      onToast(`Unapproved ${targets.length} timesheet(s).`, "info");
      await loadWorklist();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Unapprove blocked", "error");
    } finally {
      setBusy(false);
    }
  };

  const inspectUser = inspectDetail ? bootstrap.users.find((u) => u.id === inspectDetail.header.userId) : undefined;
  const inspectOrg = inspectUser ? bootstrap.orgUnits.find((o) => o.id === inspectUser.orgUnitId) : undefined;

  return (
    <div className="space-y-4">
      {/* Unified Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Team Approvals</h1>
          <p className="text-xs text-slate-500">
            Review weighted PO consumption, inspect Dual-Snapshot Audit Diffs, and approve {formatPeriodLabel(periodYm)}.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-xl border border-slate-200 bg-white px-1 py-0.5 shadow-2xs">
            <button type="button" onClick={() => onChangePeriod(shiftPeriodYm(periodYm, -1))} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[120px] px-2 text-center text-xs font-semibold text-slate-800">{formatPeriodLabel(periodYm)}</span>
            <button type="button" onClick={() => onChangePeriod(shiftPeriodYm(periodYm, 1))} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Compact Metric Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "To Validate", val: String(kpis.openCount), cls: kpis.openCount > 0 ? "text-amber-600" : "text-emerald-700" },
          { label: "Approved", val: `${kpis.approvedCount} / ${rows.length}`, cls: "text-emerald-700" },
          { label: "Team Base Hours", val: formatHours(kpis.baseSum), cls: "text-slate-900" },
          { label: "Weighted PO", val: formatHours(kpis.weightedSum), cls: "text-brand" },
          { label: "Low PO Alerts", val: String(kpis.lowPoCount), cls: kpis.lowPoCount > 0 ? "text-rose-600" : "text-emerald-700" },
          { label: "Approver Cutoff", val: kpis.cutoff, cls: "text-slate-800 font-mono text-base" }
        ].map((m) => (
          <div key={m.label} className="rounded-2xl border border-slate-200/90 bg-white px-4 py-3 shadow-2xs">
            <div className="text-[11px] font-medium text-slate-500">{m.label}</div>
            <div className={`tabular-nums mt-1 text-xl font-bold ${m.cls}`}>{m.val}</div>
          </div>
        ))}
      </div>

      {/* Table Workspace with Integrated Filter & Batch Header */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={orgUnitId}
              onChange={(e) => setOrgUnitId(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">All Teams</option>
              {bootstrap.orgUnits.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>

            <div className="flex rounded-xl bg-slate-100 p-0.5 text-xs font-semibold">
              {(["ALL", "TO_VALIDATE", "APPROVED"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`rounded-lg px-2.5 py-1 transition ${statusFilter === s ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"}`}
                >
                  {s === "ALL" ? "All" : s === "TO_VALIDATE" ? "To Validate" : "Approved"}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter consultant or note..."
                className="w-48 rounded-xl border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-slate-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedAdvisoryCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" />
                {selectedAdvisoryCount} {selectedAdvisoryCount === 1 ? "advisory" : "advisories"} in selection
              </span>
            )}
            <button
              type="button"
              disabled={busy || !hasActionableSelected}
              onClick={() => handleBatchApprove(selectedRows)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-35"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Approve ({selectedActionableRows.length})
            </button>
            <button
              type="button"
              disabled={busy || !hasActionableSelected}
              onClick={() => {
                setRejectTargets(selectedRows.filter((r) => r.status !== "APPROVED"));
                setRejectModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-35"
            >
              <XCircle className="h-3.5 w-3.5" /> Send Back
            </button>
            {bootstrap.systemParameters.allowApproverUnapprove && hasApprovedSelected && (
              <button
                type="button"
                disabled={busy}
                onClick={handleBatchUnapprove}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Unapprove
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
              <tr>
                <th className="w-10 px-4 py-2.5 text-center">
                  <input
                    type="checkbox"
                    aria-label="Select all visible timesheets"
                    checked={rows.length > 0 && selectedIds.size === rows.length}
                    onChange={toggleAll}
                    className="rounded"
                  />
                </th>
                <th className="px-3 py-2.5 font-semibold">Consultant</th>
                <th className="px-3 py-2.5 font-semibold">Team</th>
                <th className="px-2.5 py-2.5 text-right font-semibold">Raw</th>
                <th className="px-2.5 py-2.5 text-right font-semibold">Weighted</th>
                <th className="px-2.5 py-2.5 text-right font-semibold">PO Left</th>
                {activeTariffCols.map((sc) => (
                  <th key={sc.code} className="px-2 py-2.5 text-right font-mono text-[10px]" title={`${sc.label} (${sc.poWeight}x)`}>
                    {sc.code}
                  </th>
                ))}
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 text-right font-semibold">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8 + activeTariffCols.length} className="px-5 py-12 text-center text-sm text-slate-500">
                    No submitted timesheets for {formatPeriodLabel(periodYm)}.
                    {isDemoMode && (
                      <>
                        {" "}Switch to <strong>November 2026</strong> to explore the Approval &amp; Dual-Snapshot Audit Diff demo.
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const lowPo = r.poRemaining !== null && r.poRemaining < bootstrap.systemParameters.lowPoWarnHours;
                  const exceeded = r.poRemaining !== null && r.poRemaining < 0;
                  return (
                    <tr key={r.headerId} className="group hover:bg-slate-50/80">
                      <td className="px-4 py-3 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select ${r.employeeName}`}
                          checked={selectedIds.has(r.headerId)}
                          onChange={() => toggleSelect(r.headerId)}
                          className="rounded"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{r.employeeName}</span>
                          {r.correctionPeriods?.map((cp) => (
                            <span
                              key={cp}
                              className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800"
                              title={`Includes prior-month correction lines for ${formatPeriodLabel(cp)}`}
                            >
                              {formatCorrectionShort(cp)}
                            </span>
                          ))}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400">{r.externalEmpId}</div>
                        {r.lastComment && (
                          <div className="mt-0.5 max-w-[260px] truncate text-[11px] text-amber-700" title={r.lastComment}>
                            {r.lastComment}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-600">{r.orgUnitName}</td>
                      <td className="tabular-nums px-2.5 py-3 text-right font-semibold text-slate-800">{r.baseHours.toFixed(1)}</td>
                      <td className="text-brand tabular-nums px-2.5 py-3 text-right font-semibold">{r.weightedHours.toFixed(1)}</td>
                      <td className="tabular-nums px-2.5 py-3 text-right">
                        {r.poRemaining !== null ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              exceeded ? "bg-rose-100 text-rose-700" : lowPo ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {(lowPo || exceeded) && <AlertTriangle className="h-3 w-3" />}
                            {r.poRemaining.toFixed(1)} h
                          </span>
                        ) : (
                          "-"
                        )}
                      </td>
                      {activeTariffCols.map((sc) => {
                        const val = r.serviceTotals[sc.code] ?? 0;
                        return (
                          <td
                            key={sc.code}
                            className={`tabular-nums px-2 py-3 text-right ${
                              val > 0 ? "font-semibold text-slate-700" : "text-slate-300"
                            }`}
                          >
                            {val > 0 ? formatCompactHours(val) : "·"}
                          </td>
                        );
                      })}
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={r.status} editedByApprover={r.editedByApprover} />
                          {(r.advisoryCount ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => openInspect(r, "MATRIX")}
                              title={(r.advisories ?? []).map((a) => `${a.rule}: ${a.message}`).join("\n")}
                              className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                            >
                              <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" />
                              {r.advisoryCount} {r.advisoryCount === 1 ? "advisory" : "advisories"}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {(r.status === "RELEASED" || r.status === "CORRECTION_REQ") && (
                            <button
                              type="button"
                              onClick={() => onOpenApproverEdit(r.userId, r.periodYm)}
                              aria-label={`Edit ${r.employeeName} in Approver Edit Mode`}
                              className="rounded-lg p-1.5 text-purple-700 hover:bg-purple-50"
                              title="Edit in Approver Edit Mode"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openInspect(r, r.editedByApprover ? "DIFF" : "MATRIX")}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                              r.editedByApprover
                                ? "bg-purple-50 text-purple-800 hover:bg-purple-100"
                                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                            }`}
                          >
                            {r.editedByApprover ? (
                              <>
                                <GitCompareArrows className="h-3 w-3" /> Audit Diff
                              </>
                            ) : (
                              <>
                                <Eye className="h-3 w-3" /> Inspect
                              </>
                            )}
                          </button>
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

      {/* Slide-Over Inspection & Dual-Snapshot Drawer */}
      <InspectionModal
        open={inspectDetail !== null}
        initialTab={inspectInitialTab}
        detail={inspectDetail}
        tenant={bootstrap.tenant}
        user={inspectUser}
        orgUnit={inspectOrg}
        costObjects={bootstrap.costObjects}
        serviceCodes={bootstrap.serviceCodes}
        country={bootstrap.tenant.holidayCountry}
        lowPoWarnHours={bootstrap.systemParameters.lowPoWarnHours}
        hasWhiteLabel={bootstrap.licenseStatus.unlockedFeatures.includes("WHITE_LABEL")}
        advisories={
          inspectDetail
            ? (rows.find((r) => r.headerId === inspectDetail.header.id)?.advisories ?? [])
            : []
        }
        escapeDisabled={Boolean(approveConfirmTargets || rejectModalOpen)}
        onClose={() => setInspectDetail(null)}
        onEditAsLead={
          inspectDetail
            ? () => {
                const { userId, periodYm: p } = inspectDetail.header;
                setInspectDetail(null);
                onOpenApproverEdit(userId, p);
              }
            : undefined
        }
        onApprove={
          inspectDetail
            ? () => {
                const matched = rows.find((r) => r.headerId === inspectDetail.header.id);
                if (matched) void handleBatchApprove([matched]);
              }
            : undefined
        }
        onReject={
          inspectDetail
            ? () => {
                const matched = rows.find((r) => r.headerId === inspectDetail.header.id);
                if (matched) {
                  setRejectTargets([matched]);
                  setRejectModalOpen(true);
                }
              }
            : undefined
        }
      />

      {/* Approve with Advisories Confirmation Modal */}
      {approveConfirmTargets && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setApproveConfirmTargets(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Confirm approval with open advisories"
        >
          <div
            className="modal-surface w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const flagged = approveConfirmTargets.filter((r) => (r.advisoryCount ?? 0) > 0);
              const totalAdv = flagged.reduce((s, r) => s + (r.advisoryCount ?? 0), 0);
              return (
                <>
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                      <AlertTriangle className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Approve {approveConfirmTargets.length} {approveConfirmTargets.length === 1 ? "timesheet" : "timesheets"} with open advisories?
                      </h3>
                      <p className="mt-1 text-xs text-slate-600">
                        {flagged.length} of {approveConfirmTargets.length} selected {approveConfirmTargets.length === 1 ? "timesheet has" : "timesheets have"}{" "}
                        <strong>{totalAdv} open {totalAdv === 1 ? "advisory" : "advisories"}</strong>. Approved timesheets feed directly into finance exports.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 max-h-56 space-y-2 overflow-y-auto rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
                    {flagged.map((row) => (
                      <div key={row.headerId} className="rounded-lg border border-amber-200/80 bg-white px-3 py-2">
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                          <span>{row.employeeName}</span>
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            {row.advisoryCount} {row.advisoryCount === 1 ? "advisory" : "advisories"}
                          </span>
                        </div>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-amber-900">
                          {(row.advisories ?? []).map((adv, idx) => (
                            <li key={idx}>
                              <span className="font-mono font-semibold">{adv.rule}:</span> {adv.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>

                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setApproveConfirmTargets(null)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel &amp; Review
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void executeApprove(approveConfirmTargets)}
                      className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
                    >
                      Approve Anyway
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setRejectModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Send back timesheets"
        >
          <div
            className="modal-surface w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-slate-900">Send Back ({rejectTargets.length} selected)</h3>
            <p className="mt-1 text-xs text-slate-500">Mandatory comment (Rule R7). Working hours are copied back to Draft so nothing is lost.</p>
            <textarea
              rows={3}
              autoFocus
              value={rejectComment}
              onChange={(e) => setRejectComment(e.target.value)}
              placeholder="Explain what needs to be corrected…"
              className="mt-3 w-full rounded-xl border border-slate-200 p-2.5 text-xs focus:border-rose-400 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setRejectModalOpen(false)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium">
                Cancel
              </button>
              <button
                type="button"
                disabled={!rejectComment.trim() || busy}
                onClick={handleConfirmReject}
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
              >
                Confirm Send Back
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
