import {
  DEFAULT_TENANT_ID,
  formatCompactHours,
  round3,
  shiftPeriodYm,
  type ApprovalWorklistRow,
  type BootstrapPayload,
  type Role,
  type StorageAdapter,
  type TimesheetDetail
} from "@taktsheet/core";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  GitCompareArrows,
  History,
  RotateCcw,
  Search,
  XCircle
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { InfoPopover } from "../components/InfoPopover";
import { InspectionModal } from "../components/InspectionModal";
import {
  formatCorrectionShort,
  formatPeriodLabel,
  HoursWithPrecision,
  StatusBadge
} from "../components/StatusBadge";
import { VersionHistoryModal } from "../components/VersionHistoryModal";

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

type SortKey =
  | "statusPriority"
  | "name"
  | "employee"
  | "baseHours"
  | "weightedHours"
  | "poRemaining"
  | "releasedOn";

const STATUS_PRIORITY: Record<ApprovalWorklistRow["status"], number> = {
  CORRECTION_REQ: 0,
  RELEASED: 1,
  APPROVED: 2,
  REOPENED: 3,
  DRAFT: 4
};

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
  const [unfilteredCounts, setUnfilteredCounts] = useState({ total: 0, pending: 0, approved: 0 });
  const [orgUnitId, setOrgUnitId] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "TO_VALIDATE" | "APPROVED">("ALL");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("statusPriority");
  const [sortDesc, setSortDesc] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const [inspectDetail, setInspectDetail] = useState<TimesheetDetail | null>(null);
  const [inspectInitialTab, setInspectInitialTab] = useState<"MATRIX" | "DIFF">("MATRIX");
  const [historyTarget, setHistoryTarget] = useState<{ userId: string; periodYm: string } | null>(null);
  const [approveConfirmTargets, setApproveConfirmTargets] = useState<ApprovalWorklistRow[] | null>(null);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectTargets, setRejectTargets] = useState<ApprovalWorklistRow[]>([]);
  const [rejectComment, setRejectComment] = useState("");

  const activeTariffCols = useMemo(
    () => bootstrap.serviceCodes.filter((s) => s.active).slice(0, 5),
    [bootstrap.serviceCodes]
  );

  const periodOptions = useMemo(() => {
    const set = new Set<string>(bootstrap.periodCutoffs.map((c) => c.periodYm));
    set.add(periodYm);
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [bootstrap.periodCutoffs, periodYm]);

  const activeCutoff = useMemo(
    () => bootstrap.periodCutoffs.find((c) => c.periodYm === periodYm) ?? null,
    [bootstrap.periodCutoffs, periodYm]
  );

  const todayIso = new Date().toISOString().slice(0, 10);
  const consultantDeadlinePassed = Boolean(
    activeCutoff && activeCutoff.consultantCutoff && todayIso > activeCutoff.consultantCutoff
  );
  const canUnapprove = actorRole === "ADMIN" || bootstrap.systemParameters.allowApproverUnapprove;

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
      const pend = unfiltered.filter((r) => r.status !== "APPROVED").length;
      const appr = unfiltered.filter((r) => r.status === "APPROVED").length;
      setUnfilteredCounts({ total: unfiltered.length, pending: pend, approved: appr });
      onPendingCountChange?.(pend);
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

  const sortedRows = useMemo(() => {
    const dir = sortDesc ? -1 : 1;
    return [...rows].sort((a, b) => {
      let cmp = 0;
      if (sortKey === "statusPriority") {
        cmp = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status] || a.employeeName.localeCompare(b.employeeName);
      } else if (sortKey === "name") {
        cmp = a.employeeName.localeCompare(b.employeeName);
      } else if (sortKey === "employee") {
        cmp = a.externalEmpId.localeCompare(b.externalEmpId);
      } else if (sortKey === "baseHours") {
        cmp = a.baseHours - b.baseHours;
      } else if (sortKey === "weightedHours") {
        cmp = a.weightedHours - b.weightedHours;
      } else if (sortKey === "poRemaining") {
        const av = a.poRemaining ?? Number.POSITIVE_INFINITY;
        const bv = b.poRemaining ?? Number.POSITIVE_INFINITY;
        cmp = av - bv;
      } else if (sortKey === "releasedOn") {
        cmp = (a.submittedAt ?? "").localeCompare(b.submittedAt ?? "");
      }
      return cmp * dir;
    });
  }, [rows, sortDesc, sortKey]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDesc((d) => !d);
    else {
      setSortKey(key);
      setSortDesc(key === "baseHours" || key === "weightedHours" || key === "releasedOn");
    }
  };

  const kpis = useMemo(() => {
    const openCount = rows.filter((r) => r.status !== "APPROVED").length;
    const approvedCount = rows.filter((r) => r.status === "APPROVED").length;
    const baseSum = round3(rows.reduce((s, r) => s + r.baseHours, 0));
    const weightedSum = round3(rows.reduce((s, r) => s + r.weightedHours, 0));
    const lowPoCount = rows.filter(
      (r) => r.poRemaining !== null && r.poRemaining < bootstrap.systemParameters.lowPoWarnHours
    ).length;
    const cutoff = activeCutoff?.approverCutoff ?? "-";
    return { openCount, approvedCount, baseSum, weightedSum, lowPoCount, cutoff };
  }, [activeCutoff, bootstrap.systemParameters.lowPoWarnHours, rows]);

  const selectedRows = useMemo(() => rows.filter((r) => selectedIds.has(r.headerId)), [rows, selectedIds]);
  const selectedActionableRows = useMemo(
    () => selectedRows.filter((r) => r.status === "RELEASED" || r.status === "CORRECTION_REQ"),
    [selectedRows]
  );
  const selectedApprovedRows = useMemo(
    () => selectedRows.filter((r) => r.status === "APPROVED"),
    [selectedRows]
  );
  const selectedAdvisoryCount = useMemo(
    () => selectedActionableRows.reduce((sum, r) => sum + (r.advisoryCount ?? 0), 0),
    [selectedActionableRows]
  );
  const hasApprovedSelected = selectedApprovedRows.length > 0;
  const hasActionableSelected = selectedActionableRows.length > 0;

  const sendBackDisabledByCutoff = consultantDeadlinePassed;
  const sendBackCutoffTip =
    actorRole === "ADMIN"
      ? "Consultant deadline passed - use Edit as Team Lead to correct, or extend the consultant deadline on the Period calendar tab first."
      : "Consultant deadline passed - use Edit as Team Lead to correct, then approve.";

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
    if (!canUnapprove || selectedApprovedRows.length === 0) return;
    setBusy(true);
    try {
      for (const row of selectedApprovedRows) {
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
      onToast(`Unapproved ${selectedApprovedRows.length} timesheet(s).`, "info");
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
    <div className="space-y-3.5">
      {/* TRACE-STYLE FILTER & PERIOD BAR */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-md border border-slate-300 bg-white">
            <button
              type="button"
              onClick={() => onChangePeriod(shiftPeriodYm(periodYm, -1))}
              className="p-1.5 text-slate-600 hover:bg-slate-100"
              title="Previous period"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <select
              aria-label="Approval period"
              value={periodYm}
              onChange={(e) => onChangePeriod(e.target.value)}
              className="bg-transparent px-2 py-1 text-[13px] font-semibold text-slate-900 focus:outline-none"
            >
              {periodOptions.map((ym) => (
                <option key={ym} value={ym}>
                  {formatPeriodLabel(ym)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onChangePeriod(shiftPeriodYm(periodYm, 1))}
              className="p-1.5 text-slate-600 hover:bg-slate-100"
              title="Next period"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <select
            aria-label="Filter by team"
            value={orgUnitId}
            onChange={(e) => setOrgUnitId(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
          >
            <option value="ALL">All teams</option>
            {bootstrap.orgUnits.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} · {o.name}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search consultant, ID, team or note..."
              className="w-60 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>
        </div>

        <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-xs font-semibold">
          {(
            [
              { key: "ALL" as const, label: `All (${unfilteredCounts.total})` },
              { key: "TO_VALIDATE" as const, label: `To validate (${unfilteredCounts.pending})` },
              { key: "APPROVED" as const, label: `Approved (${unfilteredCounts.approved})` }
            ] as const
          ).map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setStatusFilter(s.key)}
              className={`rounded px-3 py-1 transition ${
                statusFilter === s.key ? "btn-brand" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* TRACE-STYLE 6-CARD SINGLE-ROW KPI STRIP */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
        <div className="trc-kpi">
          <div className="trc-kpi-label">Open for validation</div>
          <div className={`tabular-nums mt-1 text-xl font-bold ${kpis.openCount > 0 ? "text-[#e9730c]" : "text-[#107e3e]"}`}>
            {kpis.openCount} <span className="text-xs font-normal text-slate-500">timesheets</span>
          </div>
        </div>
        <div className="trc-kpi">
          <div className="trc-kpi-label">Approved timesheets</div>
          <div className="tabular-nums mt-1 text-xl font-bold text-[#107e3e]">
            {kpis.approvedCount} <span className="text-xs font-normal text-slate-500">/ {rows.length}</span>
          </div>
        </div>
        <div className="trc-kpi">
          <div className="trc-kpi-label">Team worked hours</div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            <HoursWithPrecision hours={kpis.baseSum} />
          </div>
        </div>
        <div className="trc-kpi">
          <div className="trc-kpi-label">Weighted PO hours</div>
          <div className="mt-1 text-xl font-bold text-brand">
            <HoursWithPrecision hours={kpis.weightedSum} />
          </div>
        </div>
        <div className="trc-kpi">
          <div className="trc-kpi-label">Low PO balance (&lt;{bootstrap.systemParameters.lowPoWarnHours}h)</div>
          <div className={`tabular-nums mt-1 text-xl font-bold ${kpis.lowPoCount > 0 ? "text-[#bb0000]" : "text-[#107e3e]"}`}>
            {kpis.lowPoCount} <span className="text-xs font-normal text-slate-500">alerts</span>
          </div>
        </div>
        <div className="trc-kpi">
          <div className="trc-kpi-label">Team Lead deadline</div>
          <div className="mt-1.5 font-mono text-[14px] font-semibold text-slate-900">{kpis.cutoff}</div>
        </div>
      </div>

      {/* WORKLIST TABLE CARD */}
      <div className="trc-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-slate-900">
              Team Timesheet Worklist ({sortedRows.length})
            </h2>
            {selectedAdvisoryCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" />
                {selectedAdvisoryCount} {selectedAdvisoryCount === 1 ? "advisory" : "advisories"} in selection
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sort controls */}
            <div className="inline-flex items-center gap-1 border-r border-slate-200 pr-2.5 text-xs">
              <span className="text-slate-500">Sort:</span>
              <select
                aria-label="Sort approval worklist"
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
              >
                <option value="statusPriority">Action required first</option>
                <option value="name">Consultant name</option>
                <option value="employee">Employee ID</option>
                <option value="baseHours">Worked hours</option>
                <option value="weightedHours">Weighted PO hours</option>
                <option value="poRemaining">Remaining PO balance</option>
                <option value="releasedOn">Released date</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDesc((d) => !d)}
                className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-50"
                title={sortDesc ? "Descending" : "Ascending"}
              >
                {sortDesc ? <ArrowDown className="h-3.5 w-3.5" /> : <ArrowUp className="h-3.5 w-3.5" />}
              </button>
            </div>

            <button
              type="button"
              disabled={busy || !hasActionableSelected}
              onClick={() => void handleBatchApprove(selectedRows)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#107e3e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-35"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Approve ({selectedActionableRows.length})
            </button>

            <span className="inline-flex items-center gap-0.5">
              <button
                type="button"
                disabled={busy || !hasActionableSelected || sendBackDisabledByCutoff}
                title={sendBackDisabledByCutoff ? sendBackCutoffTip : "Send back selected timesheets to Draft"}
                onClick={() => {
                  setRejectTargets(selectedActionableRows);
                  setRejectModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-40"
              >
                <XCircle className="h-3.5 w-3.5" /> Send Back
              </button>
              {sendBackDisabledByCutoff && (
                <InfoPopover title="Send Back unavailable" body={sendBackCutoffTip} align="right" />
              )}
            </span>

            {/* Visible-Disabled pattern for Unapprove when disabled by admin */}
            {(!canUnapprove || hasApprovedSelected) && (
              <span className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  disabled={busy || !canUnapprove || !hasApprovedSelected}
                  onClick={() => void handleBatchUnapprove()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {canUnapprove ? "Unapprove" : "Unapprove (disabled by admin)"}
                </button>
                {!canUnapprove && (
                  <InfoPopover
                    title="Unapprove (disabled by admin)"
                    body="Unapprove is disabled by admin for Team Leads. Contact your FinOps Administrator if you need an approved timesheet unlocked."
                    align="right"
                  />
                )}
              </span>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="w-10 px-3 py-2.5 text-center">
                  <input
                    type="checkbox"
                    aria-label="Select all visible timesheets"
                    checked={rows.length > 0 && selectedIds.size === rows.length}
                    onChange={toggleAll}
                    className="rounded"
                  />
                </th>
                <th className="px-3 py-2.5">
                  <button type="button" onClick={() => toggleSort("name")} className="font-semibold hover:text-brand">
                    Consultant
                  </button>
                </th>
                <th className="px-3 py-2.5 font-semibold">Team</th>
                <th className="px-2.5 py-2.5 text-right">
                  <button type="button" onClick={() => toggleSort("baseHours")} className="font-semibold hover:text-brand">
                    Hours
                  </button>
                </th>
                <th className="px-2.5 py-2.5 text-right">
                  <button type="button" onClick={() => toggleSort("weightedHours")} className="font-semibold hover:text-brand">
                    Weighted PO
                  </button>
                </th>
                <th className="px-2.5 py-2.5 text-right">
                  <button type="button" onClick={() => toggleSort("poRemaining")} className="font-semibold hover:text-brand">
                    PO Rem.
                  </button>
                </th>
                {activeTariffCols.map((sc) => (
                  <th
                    key={sc.code}
                    className="hidden px-2 py-2.5 text-right font-mono text-[11px] xl:table-cell"
                    title={`${sc.label} (${sc.poWeight}x)`}
                  >
                    {sc.code}
                  </th>
                ))}
                <th className="px-2.5 py-2.5">
                  <button type="button" onClick={() => toggleSort("releasedOn")} className="font-semibold hover:text-brand">
                    Released
                  </button>
                </th>
                <th className="px-2.5 py-2.5">
                  <button type="button" onClick={() => toggleSort("statusPriority")} className="font-semibold hover:text-brand">
                    Status
                  </button>
                </th>
                <th className="px-3.5 py-2.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedRows.length === 0 ? (
                <tr>
                  <td colSpan={10 + activeTariffCols.length} className="px-5 py-12 text-center text-xs text-slate-500">
                    No submitted timesheets for {formatPeriodLabel(periodYm)}.
                    {isDemoMode && (
                      <>
                        {" "}Switch to <strong>November 2026</strong> to explore the Approval, Version History &amp; Audit Diff demo.
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                sortedRows.map((r) => {
                  const lowPo = r.poRemaining !== null && r.poRemaining < bootstrap.systemParameters.lowPoWarnHours;
                  const exceeded = r.poRemaining !== null && r.poRemaining < 0;
                  const rowHighlight =
                    r.status === "CORRECTION_REQ"
                      ? "border-l-4 border-l-[#bb0000]"
                      : r.status === "APPROVED"
                        ? "border-l-4 border-l-[#107e3e]"
                        : "border-l-4 border-l-[#0a6ed1]";
                  return (
                    <tr key={r.headerId} className={`group hover:bg-slate-50/80 ${rowHighlight}`}>
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select ${r.employeeName}`}
                          checked={selectedIds.has(r.headerId)}
                          onChange={() => toggleSelect(r.headerId)}
                          className="rounded"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{r.employeeName}</span>
                          {r.correctionPeriods?.map((cp) => (
                            <span
                              key={cp}
                              className="inline-flex items-center rounded border border-sky-200 bg-sky-50 px-1.5 py-0.2 text-[10px] font-semibold text-sky-900"
                              title={`Includes prior-month correction lines for ${formatPeriodLabel(cp)}`}
                            >
                              {formatCorrectionShort(cp)}
                            </span>
                          ))}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{r.externalEmpId}</div>
                        {r.lastComment && (
                          <div className="mt-0.5 max-w-[260px] truncate text-[11px] text-amber-800" title={r.lastComment}>
                            {r.lastComment}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{r.orgUnitName}</td>
                      <td className="px-2.5 py-2.5 text-right font-semibold text-slate-900">
                        <HoursWithPrecision hours={r.baseHours} />
                      </td>
                      <td className="text-brand px-2.5 py-2.5 text-right font-semibold">
                        <HoursWithPrecision hours={r.weightedHours} />
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right">
                        {r.poRemaining !== null ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                              exceeded
                                ? "bg-rose-100 text-rose-800"
                                : lowPo
                                  ? "bg-amber-100 text-amber-900"
                                  : "bg-emerald-50 text-emerald-800"
                            }`}
                          >
                            {(lowPo || exceeded) && <AlertTriangle className="h-3 w-3" />}
                            <HoursWithPrecision hours={r.poRemaining} />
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
                            className={`tabular-nums hidden px-2 py-2.5 text-right xl:table-cell ${
                              val > 0 ? "font-semibold text-slate-800" : "text-slate-300"
                            }`}
                          >
                            {val > 0 ? formatCompactHours(val) : "·"}
                          </td>
                        );
                      })}
                      <td className="font-mono whitespace-nowrap px-2.5 py-2.5 text-xs text-slate-600">
                        {r.submittedAt ? r.submittedAt.slice(0, 10) : "-"}
                      </td>
                      <td className="px-2.5 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={r.status} editedByApprover={r.editedByApprover} />
                          {(r.advisoryCount ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => void openInspect(r, "MATRIX")}
                              title={(r.advisories ?? []).map((a) => `${a.rule}: ${a.message}`).join("\n")}
                              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-900 hover:bg-amber-100"
                            >
                              <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" />
                              {r.advisoryCount}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {r.status === "APPROVED" ? (
                            !canUnapprove ? (
                              <span className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-400"
                                >
                                  <Edit3 className="h-3 w-3" /> Edit
                                </button>
                                <InfoPopover
                                  title="Edit (disabled by admin)"
                                  body="Editing an approved timesheet requires Unapprove (disabled by admin). Contact your FinOps Administrator."
                                  align="right"
                                />
                              </span>
                            ) : null
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenApproverEdit(r.userId, r.periodYm)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                              title="Edit consultant timesheet hours as Team Lead"
                            >
                              <Edit3 className="h-3 w-3 text-brand" /> Edit
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setHistoryTarget({ userId: r.userId, periodYm: r.periodYm })}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                            title="View saved versions, compare changes, or restore"
                          >
                            <History className="h-3 w-3" /> History
                          </button>
                          <button
                            type="button"
                            onClick={() => void openInspect(r, r.editedByApprover ? "DIFF" : "MATRIX")}
                            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold transition ${
                              r.editedByApprover
                                ? "border border-purple-200 bg-purple-50 text-purple-900 hover:bg-purple-100"
                                : "btn-brand"
                            }`}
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

      {/* Version History & Restore Drawer */}
      <VersionHistoryModal
        open={historyTarget !== null}
        adapter={adapter}
        bootstrap={bootstrap}
        userId={historyTarget?.userId ?? ""}
        periodYm={historyTarget?.periodYm ?? periodYm}
        actorId={actorId}
        actorRole={actorRole}
        onClose={() => setHistoryTarget(null)}
        onRestored={() => void loadWorklist()}
        onToast={onToast}
      />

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
          inspectDetail && !sendBackDisabledByCutoff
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
            className="modal-surface w-full max-w-lg rounded-lg border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const flagged = approveConfirmTargets.filter((r) => (r.advisoryCount ?? 0) > 0);
              const totalAdv = flagged.reduce((s, r) => s + (r.advisoryCount ?? 0), 0);
              return (
                <>
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-amber-100 text-amber-700">
                      <AlertTriangle className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Approve {approveConfirmTargets.length}{" "}
                        {approveConfirmTargets.length === 1 ? "timesheet" : "timesheets"} with open advisories?
                      </h3>
                      <p className="mt-1 text-xs text-slate-600">
                        {flagged.length} of {approveConfirmTargets.length} selected{" "}
                        {approveConfirmTargets.length === 1 ? "timesheet has" : "timesheets have"}{" "}
                        <strong>
                          {totalAdv} open {totalAdv === 1 ? "advisory" : "advisories"}
                        </strong>
                        . Approved timesheets feed directly into finance exports.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 max-h-56 space-y-2 overflow-y-auto rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs">
                    {flagged.map((row) => (
                      <div key={row.headerId} className="rounded border border-amber-200/80 bg-white px-3 py-2">
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                          <span>{row.employeeName}</span>
                          <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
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
                      className="rounded-md border border-slate-300 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel &amp; Review
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void executeApprove(approveConfirmTargets)}
                      className="rounded-md bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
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
            className="modal-surface w-full max-w-md rounded-lg border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-slate-900">Send Back ({rejectTargets.length} selected)</h3>
            <p className="mt-1 text-xs text-slate-600">
              Mandatory comment (Rule R7). Working hours are copied back to Draft and recorded in Version History so nothing is lost.
            </p>
            <textarea
              rows={3}
              autoFocus
              value={rejectComment}
              onChange={(e) => setRejectComment(e.target.value)}
              placeholder="Explain what needs to be corrected..."
              className="mt-3 w-full rounded-md border border-slate-300 p-2.5 text-xs focus:border-rose-400 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!rejectComment.trim() || busy}
                onClick={() => void handleConfirmReject()}
                className="rounded-md bg-[#bb0000] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-40"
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
