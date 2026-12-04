import {
  DEFAULT_TENANT_ID,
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
import { formatHours, formatPeriodLabel, formatShortPeriod, StatusBadge } from "../components/StatusBadge";

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  actorRole: Role;
  periodYm: string;
  onChangePeriod: (ym: string) => void;
  onOpenApproverEdit: (userId: string, periodYm: string) => void;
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
  onToast
}: Props) {
  const [rows, setRows] = useState<ApprovalWorklistRow[]>([]);
  const [orgUnitId, setOrgUnitId] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "TO_VALIDATE" | "APPROVED">("ALL");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const [inspectDetail, setInspectDetail] = useState<TimesheetDetail | null>(null);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectTargets, setRejectTargets] = useState<ApprovalWorklistRow[]>([]);
  const [rejectComment, setRejectComment] = useState("");

  const loadWorklist = useCallback(async () => {
    setBusy(true);
    try {
      const data = await adapter.listApprovals({
        tenantId: DEFAULT_TENANT_ID,
        periodYm,
        orgUnitId,
        status: statusFilter,
        search
      });
      setRows(data);
      setSelectedIds(new Set());
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to load approval worklist", "error");
    } finally {
      setBusy(false);
    }
  }, [adapter, onToast, orgUnitId, periodYm, search, statusFilter]);

  useEffect(() => {
    void loadWorklist();
  }, [loadWorklist]);

  const kpis = useMemo(() => {
    const openCount = rows.filter((r) => r.status !== "APPROVED").length;
    const approvedCount = rows.filter((r) => r.status === "APPROVED").length;
    const baseSum = round2(rows.reduce((s, r) => s + r.baseHours, 0));
    const weightedSum = round2(rows.reduce((s, r) => s + r.weightedHours, 0));
    const lowPoCount = rows.filter(
      (r) => r.poRemaining !== null && r.poRemaining < bootstrap.systemParameters.lowPoWarnHours
    ).length;
    const cutoff = bootstrap.periodCutoffs.find((c) => c.periodYm === periodYm)?.approverCutoff ?? "-";
    return { openCount, approvedCount, baseSum, weightedSum, lowPoCount, cutoff };
  }, [bootstrap.periodCutoffs, bootstrap.systemParameters.lowPoWarnHours, periodYm, rows]);

  const selectedRows = useMemo(() => rows.filter((r) => selectedIds.has(r.headerId)), [rows, selectedIds]);
  const hasApprovedSelected = selectedRows.some((r) => r.status === "APPROVED");
  const hasActionableSelected = selectedRows.some((r) => r.status === "RELEASED" || r.status === "CORRECTION_REQ");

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

  const openInspect = async (row: ApprovalWorklistRow) => {
    const d = await adapter.getTimesheet(DEFAULT_TENANT_ID, row.userId, row.periodYm);
    setInspectDetail(d);
  };

  const handleBatchApprove = async (targets: ApprovalWorklistRow[]) => {
    const actionable = targets.filter((r) => r.status === "RELEASED" || r.status === "CORRECTION_REQ");
    if (actionable.length === 0) return;
    setBusy(true);
    let ok = 0;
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
        ok++;
      }
      onToast(`Approved ${ok} timesheet(s).`, "success");
      setInspectDetail(null);
      await loadWorklist();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Approval failed", "error");
    } finally {
      setBusy(false);
    }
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
      {/* 6 Team KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">To Validate</div>
          <div className={`tabular-nums mt-1 text-2xl font-bold ${kpis.openCount > 0 ? "text-amber-600" : "text-emerald-700"}`}>
            {kpis.openCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Approved</div>
          <div className="tabular-nums mt-1 text-2xl font-bold text-emerald-700">
            {kpis.approvedCount} / {rows.length}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Team Base Hours</div>
          <div className="tabular-nums mt-1 text-2xl font-bold text-slate-900">{formatHours(kpis.baseSum)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Weighted PO</div>
          <div className="tabular-nums mt-1 text-2xl font-bold text-[#025DA4]">{formatHours(kpis.weightedSum)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Low PO Alerts</div>
          <div className={`tabular-nums mt-1 text-2xl font-bold ${kpis.lowPoCount > 0 ? "text-rose-600" : "text-slate-800"}`}>
            {kpis.lowPoCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Approver Cutoff</div>
          <div className="tabular-nums mt-1.5 text-base font-bold text-slate-900">{kpis.cutoff}</div>
        </div>
      </div>

      {/* Filter & Batch Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50">
            <button
              type="button"
              onClick={() => onChangePeriod(shiftPeriodYm(periodYm, -1))}
              className="p-1.5 text-slate-600 hover:bg-slate-200/70"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[120px] px-2 text-center text-xs font-semibold text-slate-800">
              {formatPeriodLabel(periodYm)}
            </span>
            <button
              type="button"
              onClick={() => onChangePeriod(shiftPeriodYm(periodYm, 1))}
              className="p-1.5 text-slate-600 hover:bg-slate-200/70"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <select
            value={orgUnitId}
            onChange={(e) => setOrgUnitId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">All Teams</option>
            {bootstrap.orgUnits.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>

          <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
            {(["ALL", "TO_VALIDATE", "APPROVED"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`rounded-md px-2.5 py-1 transition ${
                  statusFilter === s ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                }`}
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
              placeholder="Search consultant or note..."
              className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 pr-2.5 pl-8 text-xs focus:border-[#025DA4] focus:outline-none"
            />
          </div>
        </div>

        {/* Batch Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || !hasActionableSelected}
            onClick={() => handleBatchApprove(selectedRows)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
          >
            <CheckCircle2 className="h-3.5 w-3.5" /> Approve Selected
          </button>
          <button
            type="button"
            disabled={busy || !hasActionableSelected}
            onClick={() => {
              setRejectTargets(selectedRows.filter((r) => r.status !== "APPROVED"));
              setRejectModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
          >
            <XCircle className="h-3.5 w-3.5" /> Send Back
          </button>
          {bootstrap.systemParameters.allowApproverUnapprove && hasApprovedSelected && (
            <button
              type="button"
              disabled={busy}
              onClick={handleBatchUnapprove}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Unapprove
            </button>
          )}
        </div>
      </div>

      {/* Worklist Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="w-9 px-3 py-2.5 text-center">
                  <input
                    type="checkbox"
                    checked={rows.length > 0 && selectedIds.size === rows.length}
                    onChange={toggleAll}
                    className="rounded border-slate-300 accent-[#025DA4]"
                  />
                </th>
                <th className="px-3 py-2.5 font-semibold">Consultant</th>
                <th className="px-3 py-2.5 font-semibold">Team</th>
                <th className="px-3 py-2.5 font-semibold">Period</th>
                <th className="px-2.5 py-2.5 text-right font-semibold">Total</th>
                <th className="px-2.5 py-2.5 text-right font-semibold">Weighted</th>
                <th className="px-2.5 py-2.5 text-right font-semibold">PO Rem.</th>
                <th className="px-2 py-2.5 text-right font-mono text-[11px]">STD</th>
                <th className="px-2 py-2.5 text-right font-mono text-[11px]">SAT</th>
                <th className="px-2 py-2.5 text-right font-mono text-[11px]">SUN</th>
                <th className="px-2 py-2.5 text-right font-mono text-[11px]">NGT</th>
                <th className="px-2 py-2.5 text-right font-mono text-[11px]">ONC</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-4 py-10 text-center text-sm text-slate-500">
                    No submitted timesheets for {formatPeriodLabel(periodYm)}. Try switching to <strong>November 2026</strong> to see the full Approval & Dual-Snapshot demo!
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const lowPo =
                    r.poRemaining !== null && r.poRemaining < bootstrap.systemParameters.lowPoWarnHours;
                  const exceeded = r.poRemaining !== null && r.poRemaining < 0;

                  return (
                    <tr key={r.headerId} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(r.headerId)}
                          onChange={() => toggleSelect(r.headerId)}
                          className="rounded border-slate-300 accent-[#025DA4]"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900">{r.employeeName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{r.externalEmpId}</div>
                        {r.lastComment && (
                          <div className="mt-0.5 max-w-[240px] truncate text-[11px] text-amber-700" title={r.lastComment}>
                            Note: {r.lastComment}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{r.orgUnitName}</td>
                      <td className="px-3 py-2.5 text-slate-600">{formatShortPeriod(r.periodYm)}</td>
                      <td className="tabular-nums px-2.5 py-2.5 text-right font-semibold text-slate-900">
                        {r.baseHours.toFixed(1)}
                      </td>
                      <td className="tabular-nums px-2.5 py-2.5 text-right font-semibold text-[#025DA4]">
                        {r.weightedHours.toFixed(1)}
                      </td>
                      <td className="tabular-nums px-2.5 py-2.5 text-right">
                        {r.poRemaining !== null ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                              exceeded
                                ? "bg-rose-100 text-rose-700"
                                : lowPo
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {(lowPo || exceeded) && <AlertTriangle className="h-3 w-3" />}
                            {r.poRemaining.toFixed(1)} h
                          </span>
                        ) : (
                          "-"
                        )}
                      </td>
                      {(["STD", "SAT", "SUN", "NGT", "ONC"] as const).map((code) => (
                        <td
                          key={code}
                          className={`tabular-nums px-2 py-2.5 text-right ${
                            (r.serviceTotals[code] ?? 0) > 0 ? "font-semibold text-slate-800" : "text-slate-300"
                          }`}
                        >
                          {(r.serviceTotals[code] ?? 0) > 0 ? r.serviceTotals[code].toFixed(0) : "-"}
                        </td>
                      ))}
                      <td className="px-3 py-2.5">
                        <StatusBadge status={r.status} editedByApprover={r.editedByApprover} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {(r.status === "RELEASED" || r.status === "CORRECTION_REQ") && (
                            <button
                              type="button"
                              onClick={() => onOpenApproverEdit(r.userId, r.periodYm)}
                              className="inline-flex items-center gap-1 rounded-md border border-purple-200 bg-purple-50 px-2 py-1 text-[11px] font-semibold text-purple-800 hover:bg-purple-100"
                              title="Edit in Approver Edit Mode (preserves immutable consultant snapshot)"
                            >
                              <Edit3 className="h-3 w-3" /> Edit
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openInspect(r)}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold ${
                              r.editedByApprover
                                ? "border-purple-300 bg-white text-purple-800 hover:bg-purple-50"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                            }`}
                            title="Inspect 31-day matrix & Audit Diff"
                          >
                            {r.editedByApprover ? (
                              <>
                                <GitCompareArrows className="h-3 w-3" /> Diff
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

      {/* Inspection Modal */}
      <InspectionModal
        open={inspectDetail !== null}
        detail={inspectDetail}
        user={inspectUser}
        orgUnit={inspectOrg}
        costObjects={bootstrap.costObjects}
        serviceCodes={bootstrap.serviceCodes}
        country={bootstrap.tenant.holidayCountry}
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

      {/* Mandatory Comment Reject Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl">
            <h3 className="text-sm font-semibold text-slate-900">
              Send Back to Consultant ({rejectTargets.length} selected)
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              A clear rejection reason is mandatory (Rule R7). The working copy will be copied back to the consultant's Draft so they never lose their entered hours.
            </p>
            <textarea
              rows={3}
              autoFocus
              value={rejectComment}
              onChange={(e) => setRejectComment(e.target.value)}
              placeholder="Explain what needs to be adjusted..."
              className="mt-3 w-full rounded-lg border border-slate-300 p-2.5 text-xs focus:border-rose-500 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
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
