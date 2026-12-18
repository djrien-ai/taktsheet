import {
  DEFAULT_TENANT_ID,
  formatDisplayHours,
  generateBulkTimesheetDailyTemplateCsv,
  generateBulkTimesheetMatrixTemplateCsv,
  parseBulkTimesheetPaste,
  type BootstrapPayload,
  type BulkTimesheetTargetAction,
  type BulkTimesheetUploadResult,
  type BulkUploadPreviewGroup,
  type Role,
  type StorageAdapter
} from "@taktsheet/core";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
  XCircle
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatPeriodLabel, HoursWithPrecision } from "./StatusBadge";

interface Props {
  open: boolean;
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  actorRole: Role;
  onClose: () => void;
  onCompleted?: () => void;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

function downloadTextCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function BulkUploadWizardModal({
  open,
  adapter,
  bootstrap,
  actorId,
  actorRole,
  onClose,
  onCompleted,
  onToast
}: Props) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [fileName, setFileName] = useState("CLIPBOARD_PASTE");
  const [rawText, setRawText] = useState("");
  const [targetAction, setTargetAction] = useState<BulkTimesheetTargetAction>("SAVE_DRAFT");
  const [approveConfirmed, setApproveConfirmed] = useState(false);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [serverPreview, setServerPreview] = useState<BulkUploadPreviewGroup[]>([]);
  const [overwriteKeys, setOverwriteKeys] = useState<Set<string>>(new Set());

  const [executing, setExecuting] = useState(false);
  const [execResult, setExecResult] = useState<BulkTimesheetUploadResult | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setFileName("CLIPBOARD_PASTE");
    setRawText("");
    setTargetAction("SAVE_DRAFT");
    setApproveConfirmed(false);
    setServerPreview([]);
    setOverwriteKeys(new Set());
    setExecResult(null);
    setExecError(null);
  }, [open]);

  useEffect(() => {
    if (!open || executing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [executing, onClose, open]);

  const parsed = useMemo(
    () => parseBulkTimesheetPaste(rawText, bootstrap.users, bootstrap.costObjects, bootstrap.serviceCodes),
    [bootstrap.costObjects, bootstrap.serviceCodes, bootstrap.users, rawText]
  );

  const validClientGroups = useMemo(() => parsed.groups.filter((g) => g.valid), [parsed.groups]);

  const runServerPreview = async (action: BulkTimesheetTargetAction) => {
    if (validClientGroups.length === 0) return;
    setPreviewLoading(true);
    try {
      const items = validClientGroups.map((g) => ({
        userId: g.userId,
        periodYm: g.periodYm,
        lines: g.lines
      }));
      const groups = await adapter.previewBulkUpload(DEFAULT_TENANT_ID, actorId, actorRole, action, items);
      setServerPreview(groups);
      // Keep any previously chosen overwrite keys that are still ORANGE
      setOverwriteKeys((prev) => {
        const next = new Set<string>();
        for (const g of groups) {
          if (g.color === "ORANGE" && prev.has(g.key)) next.add(g.key);
        }
        return next;
      });
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Server preview failed.", "error");
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    if (/\.(xlsx|xls|ods)$/i.test(file.name)) {
      onToast("Binary Excel files (.xlsx/.xls) cannot be read directly. Save as CSV (UTF-8) or copy-paste cells below.", "error");
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setRawText(String(reader.result ?? ""));
    };
    reader.readAsText(file, "utf-8");
  };

  const handleGoStep2 = async () => {
    if (validClientGroups.length === 0) return;
    await runServerPreview(targetAction);
    setStep(2);
  };

  const handleTargetActionChange = async (nextAction: BulkTimesheetTargetAction) => {
    setTargetAction(nextAction);
    setApproveConfirmed(false);
    if (step === 3 && validClientGroups.length > 0) {
      await runServerPreview(nextAction);
    }
  };

  const selectionSummary = useMemo(() => {
    let green = 0;
    let orangeSelected = 0;
    let orangeSkipped = 0;
    let red = 0;
    const distinctUsers = new Set<string>();
    for (const g of serverPreview) {
      if (g.color === "GREEN") {
        green++;
        distinctUsers.add(g.userId);
      } else if (g.color === "ORANGE") {
        if (overwriteKeys.has(g.key)) {
          orangeSelected++;
          distinctUsers.add(g.userId);
        } else {
          orangeSkipped++;
        }
      } else {
        red++;
      }
    }
    return {
      green,
      orangeSelected,
      orangeSkipped,
      red,
      totalSelected: green + orangeSelected,
      distinctConsultants: distinctUsers.size
    };
  }, [overwriteKeys, serverPreview]);

  const handleExecute = async () => {
    const selectedKeys = new Set(
      serverPreview
        .filter((g) => g.color === "GREEN" || (g.color === "ORANGE" && overwriteKeys.has(g.key)))
        .map((g) => g.key)
    );
    const itemsToSend = validClientGroups
      .filter((g) => selectedKeys.has(g.key))
      .map((g) => ({
        userId: g.userId,
        periodYm: g.periodYm,
        lines: g.lines
      }));

    if (itemsToSend.length === 0) return;

    setExecuting(true);
    setExecError(null);
    setStep(4);
    try {
      const res = await adapter.bulkUploadTimesheets({
        tenantId: DEFAULT_TENANT_ID,
        actorId,
        actorRole,
        fileName,
        targetAction,
        skipLockedMonths: true,
        overwriteUserPeriods: [...overwriteKeys],
        items: itemsToSend
      });
      setExecResult(res);
      onCompleted?.();
      onToast(
        `Bulk upload complete (${res.runId ?? "run"}): ${res.importedCount} imported${res.skippedCount > 0 ? `, ${res.skippedCount} skipped` : ""}.`,
        "success"
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Bulk upload execution failed.";
      setExecError(msg);
      onToast(msg, "error");
    } finally {
      setExecuting(false);
    }
  };

  const handleExportResultCsv = () => {
    if (!execResult) return;
    const rows = ["RunId;EmployeeID;ConsultantName;Period;Result;Hours;WeightedPOHours;Message"];
    for (const r of execResult.results) {
      rows.push(
        [
          execResult.runId ?? "",
          r.externalEmpId,
          `"${r.employeeName.replace(/"/g, '""')}"`,
          r.periodYm,
          r.status,
          r.baseHours.toFixed(3),
          r.weightedHours.toFixed(3),
          `"${r.message.replace(/"/g, '""')}"`
        ].join(";")
      );
    }
    downloadTextCsv(`Bulk_Upload_Result_${execResult.runId ?? "run"}.csv`, `\uFEFF${rows.join("\r\n")}\r\n`);
  };

  if (!open) return null;

  const stepMeta = [
    { num: 1 as const, label: "1. File / Paste" },
    { num: 2 as const, label: "2. Validate & Preview" },
    { num: 3 as const, label: "3. Target Action" },
    { num: 4 as const, label: "4. Results" }
  ];

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      onClick={() => !executing && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label="Import Timesheets 4-Step Wizard"
    >
      <div
        className="modal-surface flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900">Import Timesheets (4-Step Wizard)</h2>
            <p className="text-xs text-slate-500">
              Same validation rules as manual entry. Up to 3 decimals preserved; Released, Approved, and Closed months are never overwritten.
            </p>
          </div>
          <button
            type="button"
            disabled={executing}
            onClick={onClose}
            aria-label="Close bulk upload wizard"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Stepper Bar */}
        <div className="grid grid-cols-4 border-b border-slate-200 bg-white px-5 py-2.5 text-xs">
          {stepMeta.map((s) => {
            const active = step === s.num;
            const done = step > s.num;
            return (
              <div
                key={s.num}
                className={`flex items-center gap-2 border-b-2 pb-1.5 font-semibold ${
                  active
                    ? "border-[var(--brand-primary)] text-brand"
                    : done
                      ? "border-emerald-500 text-emerald-700"
                      : "border-transparent text-slate-400"
                }`}
              >
                {done ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : null}
                <span>{s.label}</span>
              </div>
            );
          })}
        </div>

        {/* Step Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* STEP 1: FILE / PASTE & CLIENT PARSE */}
          {step === 1 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="font-semibold text-slate-800">Upload CSV / TSV / TXT:</label>
                  <input
                    type="file"
                    accept=".csv,.txt,.tsv"
                    onChange={(e) => {
                      handleFileUpload(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                    className="text-xs text-slate-600 file:mr-2 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-100"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => downloadTextCsv("taktsheet-daily-template.csv", generateBulkTimesheetDailyTemplateCsv())}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" /> Daily CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadTextCsv("taktsheet-matrix-template.csv", generateBulkTimesheetMatrixTemplateCsv())}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> Matrix CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFileName("sample-daily.csv");
                      setRawText(generateBulkTimesheetDailyTemplateCsv().replace(/^\uFEFF/, ""));
                    }}
                    className="rounded-md bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand hover:opacity-90"
                  >
                    Load Sample
                  </button>
                </div>
              </div>

              <textarea
                rows={8}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  if (!e.target.value.trim()) setFileName("CLIPBOARD_PASTE");
                }}
                placeholder={
                  "Paste rows from Excel (Ctrl+V) or upload a CSV file above.\n\nDaily template: EmployeeID;Date;CostObjectCode;Tariff;Hours;CorrectionPeriod\nMonthly matrix: EmployeeID;Period;CostObjectCode;Tariff;CorrectionPeriod;D01;D02;...;D31\n\nBelgian comma decimals (6,705), hh:mm (7:30) and semicolon/tab/comma delimiters are supported. Up to 3 decimals preserved; 4th decimal rejected."
                }
                className="w-full rounded-md border border-slate-300 p-3 font-mono text-xs focus:border-[var(--brand-primary)] focus:outline-none"
              />

              {(parsed.groups.length > 0 || parsed.globalErrors.length > 0) && (
                <div className="space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-100 px-2 py-1 font-medium text-slate-700">
                      Source: <strong>{fileName}</strong>
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-1 font-medium text-slate-700">
                      Template: <strong>{parsed.templateType}</strong> ({parsed.delimiter})
                    </span>
                    <span className="rounded bg-emerald-50 px-2 py-1 font-semibold text-emerald-700">
                      Valid groups: {parsed.validGroupCount}
                    </span>
                    {parsed.errorGroupCount > 0 && (
                      <span className="rounded bg-rose-50 px-2 py-1 font-semibold text-rose-700">
                        Groups with errors: {parsed.errorGroupCount}
                      </span>
                    )}
                    {parsed.globalErrors.length > 0 && (
                      <span className="rounded bg-rose-50 px-2 py-1 font-semibold text-rose-700">
                        Unmatched lines: {parsed.globalErrors.length}
                      </span>
                    )}
                  </div>

                  {(parsed.globalErrors.length > 0 || parsed.errorGroupCount > 0) && (
                    <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-rose-900">
                      <div className="font-semibold">Parsing issues (excluded from import):</div>
                      <ul className="mt-1 max-h-36 list-disc space-y-0.5 overflow-y-auto pl-4 text-[11.5px]">
                        {parsed.globalErrors.slice(0, 15).map((e, idx) => (
                          <li key={`g-${idx}`}>{e.message}</li>
                        ))}
                        {parsed.groups
                          .filter((g) => !g.valid)
                          .flatMap((g) => g.errors.map((err) => `[${g.externalEmpId} / ${g.periodYm}] ${err}`))
                          .slice(0, 15)
                          .map((msg, idx) => (
                            <li key={`e-${idx}`}>{msg}</li>
                          ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* STEP 2: SERVER TRAFFIC-LIGHT PREVIEW (GREEN / ORANGE / RED) */}
          {step === 2 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#d4e4f4] bg-[#f0f6fc] px-3.5 py-2.5 text-xs text-slate-800">
                <span>
                  Server preview checked <strong>{serverPreview.length}</strong> consultant-month(s):{" "}
                  <strong className="text-emerald-700">{selectionSummary.green} green (new)</strong>,{" "}
                  <strong className="text-amber-700">
                    {selectionSummary.orangeSelected + selectionSummary.orangeSkipped} orange (existing draft)
                  </strong>
                  , <strong className="text-rose-700">{selectionSummary.red} red (blocked)</strong>.
                </span>
                {selectionSummary.orangeSelected + selectionSummary.orangeSkipped > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const allOrange = serverPreview.filter((g) => g.color === "ORANGE").map((g) => g.key);
                      const allChecked = allOrange.every((k) => overwriteKeys.has(k));
                      setOverwriteKeys(allChecked ? new Set() : new Set(allOrange));
                    }}
                    className="font-semibold text-brand hover:underline"
                  >
                    {serverPreview.filter((g) => g.color === "ORANGE").every((g) => overwriteKeys.has(g.key))
                      ? "Uncheck all draft overwrites"
                      : "Check all draft overwrites"}
                  </button>
                )}
              </div>

              <div className="trc-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2.5 font-semibold">Consultant</th>
                        <th className="px-3 py-2.5 font-semibold">Period</th>
                        <th className="px-3 py-2.5 font-semibold">Preview</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Existing -&gt; New (h)</th>
                        <th className="px-3 py-2.5 font-semibold">Validation / Reason</th>
                        <th className="px-3.5 py-2.5 text-right font-semibold">Include / Overwrite</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {serverPreview.map((g) => {
                        const checked = overwriteKeys.has(g.key);
                        const reasonsAndWarnings = [...g.reasons, ...g.warnings];
                        return (
                          <tr key={g.key} className={g.color === "RED" ? "bg-rose-50/40" : ""}>
                            <td className="px-3.5 py-2.5">
                              <div className="font-semibold text-slate-900">{g.employeeName}</div>
                              <div className="font-mono text-[11px] text-slate-400">{g.externalEmpId}</div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-700">
                              {formatPeriodLabel(g.periodYm)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5">
                              <span
                                className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold text-white ${
                                  g.color === "GREEN"
                                    ? "bg-[#107e3e]"
                                    : g.color === "ORANGE"
                                      ? "bg-[#e9730c]"
                                      : "bg-[#bb0000]"
                                }`}
                              >
                                {g.color === "GREEN" ? "Green (New)" : g.color === "ORANGE" ? "Orange (Draft)" : "Red (Blocked)"}
                              </span>
                            </td>
                            <td
                              className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-medium text-slate-800"
                              title={`Existing: ${formatDisplayHours(g.existingHours).exact} h -> New: ${formatDisplayHours(g.newHours).exact} h (Weighted PO: ${formatDisplayHours(g.newWeightedHours).exact} h)`}
                            >
                              <HoursWithPrecision hours={g.existingHours} unit="" /> -&gt;{" "}
                              <HoursWithPrecision hours={g.newHours} />
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">
                              {reasonsAndWarnings.length > 0 ? (
                                <ul className="space-y-0.5">
                                  {g.reasons.map((r, i) => (
                                    <li key={`r-${i}`} className="text-rose-700 font-medium">
                                      {r}
                                    </li>
                                  ))}
                                  {g.warnings.map((w, i) => (
                                    <li key={`w-${i}`} className="text-amber-700">
                                      {w}
                                    </li>
                                  ))}
                                </ul>
                              ) : g.color === "GREEN" ? (
                                <span className="text-emerald-700">Empty month, all checks pass</span>
                              ) : (
                                <span className="text-amber-800">Existing draft found (confirm overwrite to replace)</span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3.5 py-2.5 text-right">
                              {g.color === "GREEN" ? (
                                <span className="font-semibold text-emerald-700">Included (new)</span>
                              ) : g.color === "ORANGE" ? (
                                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-800">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setOverwriteKeys((prev) => {
                                        const next = new Set(prev);
                                        if (e.target.checked) next.add(g.key);
                                        else next.delete(g.key);
                                        return next;
                                      });
                                    }}
                                    className="rounded"
                                  />
                                  Overwrite draft
                                </label>
                              ) : (
                                <span className="font-semibold text-rose-700">Blocked (skipped)</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* STEP 3: 3-CHOICE TARGET ACTION */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <div className="mb-2 text-[13px] font-semibold text-slate-900">
                  Choose what should happen to the selected consultant-months:
                </div>
                <div className="space-y-2.5 text-xs">
                  {(
                    [
                      {
                        key: "SAVE_DRAFT" as const,
                        title: "1. Save as Draft (editable by consultant, 1-click Undo available)",
                        desc: "Imports hours into Draft. Consultants can still review and release. You can undo the entire run in 1 click from Upload Runs."
                      },
                      {
                        key: "SAVE_AND_RELEASE" as const,
                        title: "2. Save and Release (ready for approval, no 1-click Undo)",
                        desc: "Freezes the submitted snapshot and sets status to Released. Re-validates PO budgets and cutoffs."
                      },
                      {
                        key: "SAVE_RELEASE_APPROVE" as const,
                        title: "3. Save, Release and Approve (final and locked, extra confirmation required)",
                        desc: "Imports, freezes snapshot, and immediately approves for finance export. Cannot be undone in 1 click."
                      }
                    ] as const
                  ).map((opt) => (
                    <label
                      key={opt.key}
                      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition ${
                        targetAction === opt.key
                          ? "border-[var(--brand-primary)] bg-brand-soft"
                          : "border-slate-200 bg-white hover:bg-slate-50"
                      }`}
                    >
                      <input
                        type="radio"
                        name="bulkTargetAction"
                        checked={targetAction === opt.key}
                        onChange={() => void handleTargetActionChange(opt.key)}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-semibold text-slate-900">{opt.title}</div>
                        <div className="mt-0.5 text-slate-600">{opt.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {previewLoading ? (
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                  Re-validating PO balances and deadlines for the selected action...
                </div>
              ) : (
                <div
                  className={`rounded-md border p-3.5 text-xs ${
                    selectionSummary.totalSelected > 0
                      ? "border-[#b8d8f8] bg-[#eaf4fe] text-slate-900"
                      : "border-amber-200 bg-amber-50 text-amber-900"
                  }`}
                >
                  Ready to import <strong>{selectionSummary.totalSelected}</strong> timesheet(s) for{" "}
                  <strong>{selectionSummary.distinctConsultants}</strong> consultant(s) ({selectionSummary.green} green new,{" "}
                  {selectionSummary.orangeSelected} orange confirmed overwrite, {selectionSummary.orangeSkipped} orange skipped,{" "}
                  {selectionSummary.red} red blocked).
                </div>
              )}

              {targetAction === "SAVE_RELEASE_APPROVE" && selectionSummary.totalSelected > 0 && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <input
                    type="checkbox"
                    checked={approveConfirmed}
                    onChange={(e) => setApproveConfirmed(e.target.checked)}
                    className="mt-0.5 rounded"
                  />
                  <span>
                    <strong>Extra confirmation:</strong> I understand that{" "}
                    <strong>{selectionSummary.totalSelected}</strong> timesheet(s) will be immediately{" "}
                    <strong>Approved and locked</strong> for finance export, and cannot be undone with 1-click Undo.
                  </span>
                </label>
              )}
            </div>
          )}

          {/* STEP 4: EXECUTION RESULTS */}
          {step === 4 && (
            <div className="space-y-3">
              {executing ? (
                <div className="rounded-md border border-slate-200 bg-slate-50 p-5 text-center text-xs text-slate-600">
                  Importing timesheets and recording Version History snapshots...
                </div>
              ) : execError ? (
                <div className="flex items-start gap-2.5 rounded-md border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div>
                    <div className="font-semibold">Import aborted (atomic rollback - zero months changed)</div>
                    <p className="mt-1">{execError}</p>
                  </div>
                </div>
              ) : execResult ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                    <div>
                      <strong>Run {execResult.runId} completed:</strong> {execResult.importedCount} imported,{" "}
                      {execResult.skippedCount} skipped.
                      {targetAction === "SAVE_DRAFT" && execResult.importedCount > 0 && (
                        <span className="ml-1.5 text-emerald-800">(1-click Undo available in Upload Runs.)</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleExportResultCsv}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                    >
                      <Download className="h-3.5 w-3.5" /> Export result (CSV)
                    </button>
                  </div>

                  <div className="trc-card overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3.5 py-2 font-semibold">Consultant</th>
                          <th className="px-3 py-2 font-semibold">Period</th>
                          <th className="px-3 py-2 font-semibold">Result</th>
                          <th className="px-3 py-2 text-right font-semibold">Hours</th>
                          <th className="px-3.5 py-2 font-semibold">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {execResult.results.map((r) => (
                          <tr key={`${r.userId}-${r.periodYm}`}>
                            <td className="px-3.5 py-2 font-medium text-slate-900">
                              {r.employeeName} <span className="font-mono text-slate-400">({r.externalEmpId})</span>
                            </td>
                            <td className="font-mono px-3 py-2 text-slate-700">{r.periodYm}</td>
                            <td className="px-3 py-2">
                              <span
                                className={`rounded px-2 py-0.5 text-[10.5px] font-semibold ${
                                  r.status === "IMPORTED"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                {r.status === "IMPORTED" ? "Imported" : "Skipped"}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right font-semibold text-slate-900">
                              <HoursWithPrecision hours={r.baseHours} />
                            </td>
                            <td className="px-3.5 py-2 text-slate-600">{r.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <div>
            {(step === 2 || step === 3) && !executing && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={executing}
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              {step === 4 ? "Close" : "Cancel"}
            </button>
            {step === 1 && (
              <button
                type="button"
                disabled={validClientGroups.length === 0 || previewLoading}
                onClick={() => void handleGoStep2()}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                {previewLoading ? "Validating..." : "Next: Validate & Preview"}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                disabled={selectionSummary.totalSelected === 0}
                onClick={() => setStep(3)}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                Next: Choose Action ({selectionSummary.totalSelected})
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                disabled={
                  previewLoading ||
                  executing ||
                  selectionSummary.totalSelected === 0 ||
                  (targetAction === "SAVE_RELEASE_APPROVE" && !approveConfirmed)
                }
                onClick={() => void handleExecute()}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                Execute Import ({selectionSummary.totalSelected})
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
