import {
  DEFAULT_TENANT_ID,
  generateBulkTimesheetDailyTemplateCsv,
  generateBulkTimesheetMatrixTemplateCsv,
  type BootstrapPayload,
  type BulkUploadRun,
  type Role,
  type StorageAdapter
} from "@taktsheet/core";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Undo2,
  Upload
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { BulkUploadWizardModal } from "../components/BulkUploadWizardModal";
import { InfoPopover } from "../components/InfoPopover";
import { formatLocalDateTime, RoleBadge } from "../components/StatusBadge";

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  actorRole: Role;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

const ACTION_LABELS: Record<BulkUploadRun["targetAction"], string> = {
  SAVE_DRAFT: "1. Save as Draft",
  SAVE_AND_RELEASE: "2. Save & Release",
  SAVE_RELEASE_APPROVE: "3. Save, Release & Approve"
};

function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function BulkUploadView({ adapter, bootstrap, actorId, actorRole, onToast }: Props) {
  const [runs, setRuns] = useState<BulkUploadRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [undoTarget, setUndoTarget] = useState<BulkUploadRun | null>(null);
  const [busyUndo, setBusyUndo] = useState(false);

  const isDisabledForRole = actorRole === "APPROVER" && !bootstrap.systemParameters.allowApproverBulkUpload;

  const loadRuns = useCallback(async () => {
    setLoading(true);
    try {
      const list = await adapter.listBulkUploadRuns(DEFAULT_TENANT_ID, 50);
      setRuns(list);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to load bulk upload runs.", "error");
    } finally {
      setLoading(false);
    }
  }, [adapter, onToast]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const handleConfirmUndo = async () => {
    if (!undoTarget) return;
    setBusyUndo(true);
    try {
      await adapter.undoBulkUploadRun(DEFAULT_TENANT_ID, undoTarget.id, actorId, actorRole);
      onToast(`Undid bulk upload run ${undoTarget.id}. Previous drafts restored.`, "success");
      setUndoTarget(null);
      await loadRuns();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Undo failed.", "error");
    } finally {
      setBusyUndo(false);
    }
  };

  return (
    <div className="space-y-4">
      {isDisabledForRole ? (
        <div className="flex items-start gap-2.5 rounded-md border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <div className="font-semibold">Bulk upload for Team Leads is currently disabled by admin</div>
            <p className="mt-1 text-amber-900">
              Contact your FinOps Administrator if you need permission to bulk upload consultant timesheets or restore drafts on behalf of consultants.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Launch Card */}
          <div className="trc-form-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-slate-900">Import Timesheets (4-Step Wizard)</h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Upload a CSV file or paste rows from Excel in 4 guided steps: choose file, preview validation per consultant-month, pick target action (Draft, Release, or Release &amp; Approve), and execute with full history and run tracking.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadCsv("taktsheet-daily-template.csv", generateBulkTimesheetDailyTemplateCsv())}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" /> Daily CSV Template
                </button>
                <button
                  type="button"
                  onClick={() => downloadCsv("taktsheet-matrix-template.csv", generateBulkTimesheetMatrixTemplateCsv())}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Matrix CSV Template
                </button>
                <button
                  type="button"
                  onClick={() => setWizardOpen(true)}
                  className="btn-brand inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold"
                >
                  <Upload className="h-3.5 w-3.5" /> Import timesheets
                </button>
              </div>
            </div>
          </div>

          {/* Recent Runs Table */}
          <div className="trc-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-[14px] font-semibold text-slate-900">Recent Bulk Upload Runs ({runs.length})</h3>
                <p className="text-xs text-slate-500">
                  Track completed and partial uploads. Only Draft upload runs can be undone in one click; released or approved months must be unlocked or sent back first.
                </p>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadRuns()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh runs
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Run ID / File</th>
                    <th className="px-3.5 py-2.5 font-semibold">Started (local)</th>
                    <th className="px-3.5 py-2.5 font-semibold">Author</th>
                    <th className="px-3.5 py-2.5 font-semibold">Target Action</th>
                    <th className="px-3.5 py-2.5 font-semibold">Status</th>
                    <th className="px-3.5 py-2.5 font-semibold">Months</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Undo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {runs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-500">
                        No bulk upload runs recorded yet. Click <strong>Import timesheets</strong> above to start the 4-step wizard.
                      </td>
                    </tr>
                  ) : (
                    runs.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5">
                          <div className="font-mono font-semibold text-slate-900">{r.id}</div>
                          <div className="text-xs text-slate-500">{r.fileName}</div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-600">
                          {formatLocalDateTime(r.createdAt)}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="font-medium text-slate-900">{r.actorName}</div>
                          <div className="mt-0.5">
                            <RoleBadge role={r.actorRole} />
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-700">{ACTION_LABELS[r.targetAction]}</td>
                        <td className="px-3.5 py-2.5">
                          <span
                            className={`inline-flex rounded px-2 py-0.5 text-[11px] font-semibold text-white ${
                              r.status === "COMPLETED"
                                ? "bg-[#107e3e]"
                                : r.status === "PARTIAL"
                                  ? "bg-[#e9730c]"
                                  : "bg-slate-500"
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-700">
                          {r.importedCount} imported
                          {r.skippedCount > 0 ? `, ${r.skippedCount} skipped` : ""}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          {r.canUndo ? (
                            <button
                              type="button"
                              onClick={() => setUndoTarget(r)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              <Undo2 className="h-3.5 w-3.5" /> Undo run
                            </button>
                          ) : (
                            <span className="inline-flex items-center justify-end gap-1 text-xs text-slate-500">
                              <span>{r.status === "UNDONE" ? "Undone" : "Not undoable"}</span>
                              {r.noUndoReason && (
                                <InfoPopover
                                  title="Why 1-click Undo is unavailable"
                                  body={r.noUndoReason}
                                  align="right"
                                />
                              )}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <BulkUploadWizardModal
        open={wizardOpen}
        adapter={adapter}
        bootstrap={bootstrap}
        actorId={actorId}
        actorRole={actorRole}
        onClose={() => setWizardOpen(false)}
        onCompleted={() => void loadRuns()}
        onToast={onToast}
      />

      {undoTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => !busyUndo && setUndoTarget(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Undo Bulk Upload Run"
        >
          <div
            className="modal-surface w-full max-w-md rounded-lg border border-slate-200 bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[14px] font-semibold text-slate-900">Undo Bulk Upload Run {undoTarget.id}?</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              This will restore all <strong>{undoTarget.importedCount}</strong> imported Draft month(s) back to their exact state prior to this upload and record a <code>BULK_UNDO</code> entry in Version History.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={busyUndo}
                onClick={() => setUndoTarget(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyUndo}
                onClick={() => void handleConfirmUndo()}
                className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" />
                {busyUndo ? "Undoing..." : "Confirm 1-Click Undo"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
