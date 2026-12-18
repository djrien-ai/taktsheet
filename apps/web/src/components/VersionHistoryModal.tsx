import {
  computeSnapshotDiff,
  DEFAULT_TENANT_ID,
  formatDisplayHours,
  type BootstrapPayload,
  type Role,
  type StorageAdapter,
  type TimesheetDetail,
  type TimesheetVersion
} from "@taktsheet/core";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Eye,
  GitCompareArrows,
  History,
  RotateCcw,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { InfoPopover } from "./InfoPopover";
import { ScreenIntroStrip } from "./ScreenIntroStrip";
import {
  formatCorrectionBadge,
  formatLocalDateTime,
  formatPeriodLabel,
  HoursWithPrecision,
  RoleBadge,
  StatusBadge
} from "./StatusBadge";

interface Props {
  open: boolean;
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  userId: string;
  periodYm: string;
  actorId: string;
  actorRole: Role;
  onClose: () => void;
  onRestored?: (detail: TimesheetDetail) => void;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

const ACTION_LABELS: Record<string, string> = {
  SAVE_DRAFT: "Draft saved",
  RELEASE: "Released by consultant",
  APPROVER_EDIT: "Edited by Team Lead",
  APPROVER_EDIT_AND_APPROVE: "Edited & approved by Team Lead",
  APPROVE: "Approved",
  FORCE_APPROVE: "Force approved (PO bypass)",
  REJECT: "Sent back to Draft",
  UNAPPROVE: "Unapproved back to Released",
  CORRECTION_REQ: "Correction requested",
  ADMIN_UNAPPROVE: "Unapproved by Administrator",
  ADMIN_UNRELEASE: "Reopened to Draft by Administrator",
  ADMIN_REPLAY_SNAPSHOT: "Rebuilt from released hours",
  PRE_REPLAY_BACKUP: "Backup before Safety Net rebuild",
  PRE_BULK_BACKUP: "Backup before Bulk Upload",
  PRE_RESTORE_SNAPSHOT: "Backup before Version Restore",
  BULK_UPLOAD_DRAFT: "Bulk upload (Draft)",
  BULK_UPLOAD_RELEASED: "Bulk upload (Released)",
  BULK_UPLOAD_APPROVED: "Bulk upload (Approved)",
  BULK_UNDO: "Bulk upload run undone",
  RESTORE: "Restored earlier version"
};

export function VersionHistoryModal({
  open,
  adapter,
  bootstrap,
  userId,
  periodYm,
  actorId,
  actorRole,
  onClose,
  onRestored,
  onToast
}: Props) {
  const [loading, setLoading] = useState(false);
  const [busyRestore, setBusyRestore] = useState(false);
  const [liveDetail, setLiveDetail] = useState<TimesheetDetail | null>(null);
  const [versions, setVersions] = useState<TimesheetVersion[]>([]);
  const [activityExpanded, setActivityExpanded] = useState(false);

  const [viewVersion, setViewVersion] = useState<TimesheetVersion | null>(null);
  const [compareVersion, setCompareVersion] = useState<TimesheetVersion | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<TimesheetVersion | null>(null);
  const [restoreNote, setRestoreNote] = useState("");

  const user = useMemo(() => bootstrap.users.find((u) => u.id === userId), [bootstrap.users, userId]);
  const coMap = useMemo(() => new Map(bootstrap.costObjects.map((c) => [c.id, c])), [bootstrap.costObjects]);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const [detail, list] = await Promise.all([
        adapter.getTimesheet(DEFAULT_TENANT_ID, userId, periodYm),
        adapter.listTimesheetVersions(DEFAULT_TENANT_ID, userId, periodYm)
      ]);
      setLiveDetail(detail);
      setVersions(list);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to load version history.", "error");
    } finally {
      setLoading(false);
    }
  }, [adapter, onToast, periodYm, userId]);

  useEffect(() => {
    if (!open) return;
    setViewVersion(null);
    setCompareVersion(null);
    setRestoreTarget(null);
    setRestoreNote("");
    void loadHistory();
  }, [open, loadHistory]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (restoreTarget) setRestoreTarget(null);
        else if (compareVersion) setCompareVersion(null);
        else if (viewVersion) setViewVersion(null);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [compareVersion, onClose, open, restoreTarget, viewVersion]);

  const snapshots = useMemo(() => versions.filter((v) => v.hasLines), [versions]);
  const activity = useMemo(() => versions.filter((v) => !v.hasLines), [versions]);
  const newestVersion = versions[0] ?? null;

  const hasDrift = Boolean(
    liveDetail &&
      newestVersion &&
      newestVersion.source !== "INIT" &&
      newestVersion.fingerprint !== liveDetail.fingerprint
  );

  const restorePerm = useMemo(() => {
    if (!liveDetail) return { allowed: false, reason: "Loading..." };
    const st = liveDetail.header.status;
    if (st === "APPROVED") {
      return {
        allowed: false,
        reason: "Approved timesheets are locked. Unapprove first before restoring an earlier version."
      };
    }
    if ((st === "RELEASED" || st === "CORRECTION_REQ") && actorRole === "CONSULTANT") {
      return {
        allowed: false,
        reason: "Released timesheets cannot be restored by a consultant. Use 'Ask for correction' or contact your Team Lead."
      };
    }
    if (
      (st === "DRAFT" || st === "REOPENED") &&
      actorId !== userId &&
      actorRole === "APPROVER" &&
      !bootstrap.systemParameters.allowApproverBulkUpload
    ) {
      return {
        allowed: false,
        reason: "Restoring a Draft for another consultant is disabled by admin."
      };
    }
    return { allowed: true, reason: "" };
  }, [actorId, actorRole, bootstrap.systemParameters.allowApproverBulkUpload, liveDetail, userId]);

  const compareDiffs = useMemo(() => {
    if (!compareVersion || !liveDetail) return [];
    return computeSnapshotDiff(compareVersion.lines, liveDetail.activeLines, bootstrap.costObjects);
  }, [bootstrap.costObjects, compareVersion, liveDetail]);

  const executeRestore = async () => {
    if (!restoreTarget || !liveDetail) return;
    setBusyRestore(true);
    try {
      const updated = await adapter.restoreTimesheetVersion({
        tenantId: DEFAULT_TENANT_ID,
        userId,
        periodYm,
        versionId: restoreTarget.id,
        expectedVersion: liveDetail.header.version,
        actorId,
        actorRole,
        note: restoreNote.trim() || undefined
      });
      onToast(`Restored version v${restoreTarget.versionNo}. A new entry was saved in Version History.`, "success");
      setRestoreTarget(null);
      setRestoreNote("");
      setLiveDetail(updated);
      await loadHistory();
      onRestored?.(updated);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Version restore failed.", "error");
    } finally {
      setBusyRestore(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex justify-end bg-slate-950/45"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Version History for ${user?.fullName ?? userId}`}
    >
      <div
        className="modal-surface flex h-full w-full max-w-5xl flex-col bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
              <History className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-semibold text-slate-900">
                Version History: {user?.fullName ?? userId} ({user?.externalEmpId ?? userId}) - {formatPeriodLabel(periodYm)}
              </h2>
              <p className="text-xs text-slate-500">
                View saved versions, compare changes with 3-decimal accuracy, or restore an earlier snapshot.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close version history"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <ScreenIntroStrip
            inline
            screenKey="history"
            title="Version History and Restore"
            description="See how this timesheet changed over time, compare any saved version with the current hours, and restore an earlier version when needed. A saved copy is created automatically whenever changes are saved or submitted so previous work is never lost. Restoring creates a new entry in the history, so it can be undone as long as the timesheet is still open."
          />

          {/* Pinned Current Version (Live) Card */}
          <div className="trc-form-card p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13.5px] font-semibold text-slate-900">Current version (live)</div>
              {liveDetail && (
                <StatusBadge
                  status={liveDetail.header.status}
                  editedByApprover={liveDetail.header.editedByApprover}
                  inverted
                />
              )}
            </div>
            {loading && !liveDetail ? (
              <p className="mt-1.5 text-xs text-slate-500">Loading current hours...</p>
            ) : liveDetail ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span>
                  Live hours:{" "}
                  <strong className="text-slate-900">
                    <HoursWithPrecision hours={liveDetail.baseTotal} />
                  </strong>{" "}
                  ({liveDetail.activeLines.length} {liveDetail.activeLines.length === 1 ? "line" : "lines"})
                </span>
                <span>
                  Weighted PO:{" "}
                  <strong className="text-brand">
                    <HoursWithPrecision hours={liveDetail.weightedTotal} />
                  </strong>
                </span>
                {newestVersion ? (
                  <span>
                    Last recorded action: <strong>{ACTION_LABELS[newestVersion.action] ?? newestVersion.action}</strong> by{" "}
                    {newestVersion.actorName} on {formatLocalDateTime(newestVersion.createdAt)}
                  </span>
                ) : (
                  <span>No version history recorded for this month yet.</span>
                )}
              </div>
            ) : null}
          </div>

          {hasDrift && (
            <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              Current hours differ from the last recorded version snapshot.
            </div>
          )}

          {/* Inline Detail View (View or Compare) */}
          {viewVersion && (
            <div className="rounded-lg border border-sky-200 bg-sky-50/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-slate-900">
                    Snapshot v{viewVersion.versionNo} - {ACTION_LABELS[viewVersion.action] ?? viewVersion.action}
                  </h3>
                  <p className="text-xs text-slate-600">
                    Saved by {viewVersion.actorName} on {formatLocalDateTime(viewVersion.createdAt)} · Total:{" "}
                    <strong>{formatDisplayHours(viewVersion.totalHours).exact} h</strong> ({viewVersion.lines.length} lines)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewVersion(null)}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Close preview
                </button>
              </div>
              <div className="mt-3 max-h-60 overflow-y-auto rounded-md border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Date</th>
                      <th className="px-3 py-2 font-semibold">Booking Object</th>
                      <th className="px-3 py-2 font-semibold">Tariff</th>
                      <th className="px-3 py-2 text-right font-semibold">Hours (3-dec)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {viewVersion.lines.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                          Empty snapshot (0 hours).
                        </td>
                      </tr>
                    ) : (
                      viewVersion.lines.map((l, idx) => {
                        const co = coMap.get(l.costObjectId);
                        return (
                          <tr key={idx}>
                            <td className="font-mono px-3 py-1.5 text-slate-700">{l.workDate}</td>
                            <td className="px-3 py-1.5">
                              <span className="font-mono font-semibold text-slate-900">
                                {co ? (co.subCode ? `${co.code} / ${co.subCode}` : co.code) : l.costObjectId}
                              </span>
                              {l.correctionPeriod && (
                                <span className="ml-1.5 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                                  {formatCorrectionBadge(l.correctionPeriod)}
                                </span>
                              )}
                            </td>
                            <td className="font-mono px-3 py-1.5 text-slate-700">{l.serviceCode}</td>
                            <td className="tabular-nums px-3 py-1.5 text-right font-semibold text-slate-900">
                              {formatDisplayHours(l.hours).exact} h
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {compareVersion && liveDetail && (
            <div className="rounded-lg border border-purple-200 bg-purple-50/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-purple-950">
                    Compare v{compareVersion.versionNo} vs. Current Live Version (3-decimal precision)
                  </h3>
                  <p className="text-xs text-purple-800">
                    Saved v{compareVersion.versionNo}: {formatDisplayHours(compareVersion.totalHours).exact} h · Live:{" "}
                    {formatDisplayHours(liveDetail.baseTotal).exact} h · {compareDiffs.length}{" "}
                    {compareDiffs.length === 1 ? "changed entry" : "changed entries"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCompareVersion(null)}
                  className="rounded-md border border-purple-200 bg-white px-2.5 py-1 text-xs font-medium text-purple-900 hover:bg-purple-50"
                >
                  Close compare
                </button>
              </div>
              {compareDiffs.length === 0 ? (
                <div className="mt-3 rounded-md border border-purple-100 bg-white p-4 text-center text-xs text-slate-600">
                  Exact match: v{compareVersion.versionNo} has identical hours to the current live version.
                </div>
              ) : (
                <div className="mt-3 max-h-60 overflow-y-auto rounded-md border border-purple-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-purple-100 bg-purple-50 text-purple-950">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Date</th>
                        <th className="px-3 py-2 font-semibold">Booking Object</th>
                        <th className="px-3 py-2 font-semibold">Tariff</th>
                        <th className="px-3 py-2 text-right font-semibold">v{compareVersion.versionNo} (h)</th>
                        <th className="px-3 py-2 text-right font-semibold">Live (h)</th>
                        <th className="px-3 py-2 text-right font-semibold">Delta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {compareDiffs.map((d) => (
                        <tr key={d.key}>
                          <td className="font-mono px-3 py-1.5 text-slate-700">{d.workDate}</td>
                          <td className="px-3 py-1.5">
                            <span className="font-mono font-semibold text-slate-900">{d.costObjectCode}</span>
                            {d.correctionPeriod && (
                              <span className="ml-1.5 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                                {formatCorrectionBadge(d.correctionPeriod)}
                              </span>
                            )}
                          </td>
                          <td className="font-mono px-3 py-1.5 text-slate-700">{d.serviceCode}</td>
                          <td className="tabular-nums px-3 py-1.5 text-right text-slate-600">
                            {d.submittedHours.toFixed(3)}
                          </td>
                          <td className="tabular-nums px-3 py-1.5 text-right font-semibold text-slate-900">
                            {d.workingHours.toFixed(3)}
                          </td>
                          <td
                            className={`tabular-nums px-3 py-1.5 text-right font-bold ${
                              d.deltaHours > 0 ? "text-emerald-700" : "text-rose-700"
                            }`}
                          >
                            {d.deltaHours > 0 ? `+${d.deltaHours.toFixed(3)}` : d.deltaHours.toFixed(3)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Saved Versions Table */}
          <div>
            <h3 className="mb-2 text-[13.5px] font-semibold text-slate-900">
              Saved versions ({snapshots.length})
            </h3>
            <div className="trc-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="w-16 px-3.5 py-2.5 font-semibold">Version</th>
                      <th className="px-3.5 py-2.5 font-semibold">Author &amp; role</th>
                      <th className="px-3.5 py-2.5 font-semibold">Saved (local time)</th>
                      <th className="px-3.5 py-2.5 text-right font-semibold">Hours</th>
                      <th className="px-3.5 py-2.5 font-semibold">Source / note</th>
                      <th className="px-3.5 py-2.5 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {snapshots.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                          No saved version snapshots recorded yet. Whenever you save, release, or another person updates this timesheet, a copy is preserved here automatically.
                        </td>
                      </tr>
                    ) : (
                      snapshots.map((v) => {
                        const isLiveMatch = liveDetail?.fingerprint === v.fingerprint;
                        return (
                          <tr key={v.id} className="hover:bg-slate-50/70">
                            <td className="font-mono px-3.5 py-2.5 font-semibold text-slate-900">
                              v{v.versionNo}
                              {isLiveMatch && (
                                <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-emerald-700">
                                  Live
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <div className="font-medium text-slate-900">{v.actorName}</div>
                              <div className="mt-0.5">
                                <RoleBadge role={v.actorRole} />
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-600">
                              {formatLocalDateTime(v.createdAt)}
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-semibold text-slate-900">
                              <HoursWithPrecision hours={v.totalHours} />
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-700">
                              <div className="font-medium">{ACTION_LABELS[v.action] ?? v.action}</div>
                              {v.note && <div className="text-xs text-slate-500">{v.note}</div>}
                              {v.runId && (
                                <div className="font-mono text-[10.5px] text-slate-400">Run {v.runId}</div>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3.5 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCompareVersion(null);
                                    setViewVersion(v);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Eye className="h-3 w-3" /> View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setViewVersion(null);
                                    setCompareVersion(v);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <GitCompareArrows className="h-3 w-3" /> Compare
                                </button>
                                {restorePerm.allowed ? (
                                  <button
                                    type="button"
                                    disabled={isLiveMatch}
                                    onClick={() => {
                                      setRestoreNote("");
                                      setRestoreTarget(v);
                                    }}
                                    title={isLiveMatch ? "Already matches current live version" : `Restore version v${v.versionNo}`}
                                    className="btn-brand inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
                                  >
                                    <RotateCcw className="h-3 w-3" /> Restore
                                  </button>
                                ) : (
                                  <span className="inline-flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      disabled
                                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-400 cursor-not-allowed"
                                    >
                                      <RotateCcw className="h-3 w-3" /> Restore
                                    </button>
                                    <InfoPopover
                                      title="Restore unavailable"
                                      body={restorePerm.reason}
                                      align="right"
                                    />
                                  </span>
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

          {/* Expandable Activity Log */}
          <div className="trc-card overflow-hidden">
            <button
              type="button"
              onClick={() => setActivityExpanded((e) => !e)}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[13px] font-semibold text-slate-800 hover:bg-slate-50"
            >
              <span className="inline-flex items-center gap-2">
                {activityExpanded ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />}
                Activity log ({activity.length})
              </span>
              <span className="text-xs font-normal text-slate-500">Status changes &amp; approvals</span>
            </button>
            {activityExpanded && (
              <div className="border-t border-slate-200 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3.5 py-2 font-semibold">Entry</th>
                      <th className="px-3.5 py-2 font-semibold">Local time</th>
                      <th className="px-3.5 py-2 font-semibold">Action</th>
                      <th className="px-3.5 py-2 font-semibold">Author &amp; role</th>
                      <th className="px-3.5 py-2 text-right font-semibold">Hours</th>
                      <th className="px-3.5 py-2 font-semibold">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activity.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-5 text-center text-slate-400">
                          No status-only activity entries recorded yet.
                        </td>
                      </tr>
                    ) : (
                      activity.map((a) => (
                        <tr key={a.id}>
                          <td className="font-mono px-3.5 py-2 font-semibold text-slate-700">v{a.versionNo}</td>
                          <td className="whitespace-nowrap px-3.5 py-2 text-slate-600">{formatLocalDateTime(a.createdAt)}</td>
                          <td className="px-3.5 py-2 font-medium text-slate-900">{ACTION_LABELS[a.action] ?? a.action}</td>
                          <td className="px-3.5 py-2">
                            <span className="mr-1.5 font-medium text-slate-800">{a.actorName}</span>
                            <RoleBadge role={a.actorRole} />
                          </td>
                          <td className="px-3.5 py-2 text-right font-medium text-slate-800">
                            <HoursWithPrecision hours={a.totalHours} />
                          </td>
                          <td className="px-3.5 py-2 text-slate-600">{a.note || "-"}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>

      {/* Confirm Version Restore Dialog */}
      {restoreTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setRestoreTarget(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Version Restore"
        >
          <div
            className="modal-surface w-full max-w-md rounded-lg border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[14px] font-semibold text-slate-900">
              Confirm Version Restore (v{restoreTarget.versionNo})
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              This replaces the current live hours ({formatDisplayHours(liveDetail?.baseTotal ?? 0).exact} h) with saved version{" "}
              <strong>v{restoreTarget.versionNo}</strong> ({formatDisplayHours(restoreTarget.totalHours).exact} h, saved by{" "}
              {restoreTarget.actorName}). Your current hours are backed up automatically so this restore can always be undone.
            </p>
            <div className="mt-3">
              <label className="text-xs font-semibold text-slate-700">Optional note</label>
              <input
                type="text"
                value={restoreNote}
                onChange={(e) => setRestoreNote(e.target.value)}
                placeholder={`Restored from version v${restoreTarget.versionNo}`}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRestoreTarget(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyRestore}
                onClick={() => void executeRestore()}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {busyRestore ? "Restoring..." : `Restore v${restoreTarget.versionNo}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
