import {
  calcServiceTotals,
  computeSnapshotDiff,
  formatCompactHours,
  getDayOfWeekUtc,
  getDaysInMonth,
  getPublicHolidays,
  isWeekend,
  normalizeCorrectionPeriod,
  round3,
  type CostObject,
  type HolidayCountry,
  type OrgUnit,
  type ServiceCode,
  type Tenant,
  type TimesheetDetail,
  type User,
  type ValidationIssue
} from "@taktsheet/core";
import { AlertTriangle, FileCheck2, GitCompareArrows, Printer, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  formatCorrectionBadge,
  formatHours,
  formatPeriodLabel,
  StatusBadge
} from "./StatusBadge";

interface Props {
  open: boolean;
  initialTab?: "MATRIX" | "DIFF";
  detail: TimesheetDetail | null;
  tenant: Tenant;
  user: User | undefined;
  orgUnit: OrgUnit | undefined;
  costObjects: CostObject[];
  serviceCodes: ServiceCode[];
  country: HolidayCountry;
  lowPoWarnHours?: number;
  hasWhiteLabel?: boolean;
  hasUnsavedChanges?: boolean;
  advisories?: ValidationIssue[];
  escapeDisabled?: boolean;
  onClose: () => void;
  onEditAsLead?: () => void;
  onApprove?: () => void;
  onReject?: () => void;
}

type PrintMode = "EXTERNAL" | "INTERNAL";

interface MatrixRow {
  key: string;
  code: string;
  label: string;
  serviceCode: string;
  correctionPeriod: string | null;
  byDay: Record<string, number>;
  total: number;
}

const WEEKDAY_LETTER = ["S", "M", "T", "W", "T", "F", "S"];

export function InspectionModal({
  open,
  initialTab = "MATRIX",
  detail,
  tenant,
  user,
  orgUnit,
  costObjects,
  serviceCodes,
  country,
  lowPoWarnHours = 24,
  hasWhiteLabel = false,
  hasUnsavedChanges = false,
  advisories = [],
  escapeDisabled = false,
  onClose,
  onEditAsLead,
  onApprove,
  onReject
}: Props) {
  const [viewMode, setViewMode] = useState<"MATRIX" | "DIFF">(initialTab);
  const [printMode, setPrintMode] = useState<PrintMode>("INTERNAL");
  const [printRequest, setPrintRequest] = useState(0);

  useEffect(() => {
    if (open) setViewMode(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (!open || escapeDisabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [escapeDisabled, open, onClose]);

  // Execute window.print() only after React has committed the selected printMode DOM
  useEffect(() => {
    if (printRequest === 0 || !open || !detail) return;
    let frame2 = 0;
    const frame1 = requestAnimationFrame(() => {
      frame2 = requestAnimationFrame(() => {
        window.print();
      });
    });
    return () => {
      cancelAnimationFrame(frame1);
      if (frame2) cancelAnimationFrame(frame2);
    };
  }, [detail, open, printMode, printRequest]);

  // Isolate print root whenever Inspection drawer is open so Ctrl+P and print buttons never clip modal chrome
  useEffect(() => {
    if (!open || !detail) {
      document.body.classList.remove("printing-taktsheet");
      return;
    }
    document.body.classList.add("printing-taktsheet");
    return () => {
      document.body.classList.remove("printing-taktsheet");
    };
  }, [detail, open]);

  const coMap = useMemo(() => new Map(costObjects.map((c) => [c.id, c])), [costObjects]);

  const {
    days,
    holidays,
    rows,
    externalServiceRows,
    dailyTotals,
    serviceTotals,
    diffs
  } = useMemo(() => {
    if (!detail) {
      return {
        days: [] as string[],
        holidays: {} as Record<string, string>,
        rows: [] as MatrixRow[],
        externalServiceRows: [] as {
          key: string;
          serviceCode: string;
          serviceLabel: string;
          correctionPeriod: string | null;
          byDay: Record<string, number>;
          total: number;
        }[],
        dailyTotals: {} as Record<string, number>,
        serviceTotals: {} as Record<string, number>,
        diffs: [] as ReturnType<typeof computeSnapshotDiff>
      };
    }

    const dList = getDaysInMonth(detail.header.periodYm);
    const year = Number(detail.header.periodYm.slice(0, 4));
    const hols = getPublicHolidays(year, country);
    const scLabelMap = new Map(serviceCodes.map((sc) => [sc.code, sc.label]));
    const scOrderMap = new Map(serviceCodes.map((sc) => [sc.code, sc.sortOrder]));

    const rowMap = new Map<string, MatrixRow>();
    const extMap = new Map<
      string,
      {
        key: string;
        serviceCode: string;
        serviceLabel: string;
        correctionPeriod: string | null;
        byDay: Record<string, number>;
        total: number;
      }
    >();
    const daySums: Record<string, number> = {};

    for (const line of detail.activeLines) {
      if (line.hours === 0) continue;
      const cp = normalizeCorrectionPeriod(line.correctionPeriod);
      const key = `${line.costObjectId}|${line.serviceCode}|${cp ?? ""}`;
      let entry = rowMap.get(key);
      if (!entry) {
        const co = coMap.get(line.costObjectId);
        entry = {
          key,
          code: co ? (co.subCode ? `${co.code} / ${co.subCode}` : co.code) : line.costObjectId,
          label: co?.label ?? "",
          serviceCode: line.serviceCode,
          correctionPeriod: cp,
          byDay: {},
          total: 0
        };
        rowMap.set(key, entry);
      }
      entry.byDay[line.workDate] = round3((entry.byDay[line.workDate] ?? 0) + line.hours);
      entry.total = round3(entry.total + line.hours);
      daySums[line.workDate] = round3((daySums[line.workDate] ?? 0) + line.hours);

      // v49 External-Safe Print grouping: Service Code (+ optional prior-month correction), zero internal cost object leakage
      const extKey = `${line.serviceCode}|${cp ?? ""}`;
      let extEntry = extMap.get(extKey);
      if (!extEntry) {
        extEntry = {
          key: extKey,
          serviceCode: line.serviceCode,
          serviceLabel: scLabelMap.get(line.serviceCode) ?? line.serviceCode,
          correctionPeriod: cp,
          byDay: {},
          total: 0
        };
        extMap.set(extKey, extEntry);
      }
      extEntry.byDay[line.workDate] = round3((extEntry.byDay[line.workDate] ?? 0) + line.hours);
      extEntry.total = round3(extEntry.total + line.hours);
    }

    const sortedRows = [...rowMap.values()].sort((a, b) => {
      if (Boolean(a.correctionPeriod) !== Boolean(b.correctionPeriod)) {
        return a.correctionPeriod ? 1 : -1;
      }
      return (a.correctionPeriod ?? "").localeCompare(b.correctionPeriod ?? "") || a.code.localeCompare(b.code);
    });

    const sortedExtRows = [...extMap.values()].sort((a, b) => {
      if (Boolean(a.correctionPeriod) !== Boolean(b.correctionPeriod)) {
        return a.correctionPeriod ? 1 : -1;
      }
      const orderDiff = (scOrderMap.get(a.serviceCode) ?? 99) - (scOrderMap.get(b.serviceCode) ?? 99);
      return orderDiff || (a.correctionPeriod ?? "").localeCompare(b.correctionPeriod ?? "");
    });

    const diffList = computeSnapshotDiff(detail.submittedSnapshot, detail.workingLines, costObjects);
    return {
      days: dList,
      holidays: hols,
      rows: sortedRows,
      externalServiceRows: sortedExtRows,
      dailyTotals: daySums,
      serviceTotals: calcServiceTotals(detail.activeLines, serviceCodes),
      diffs: diffList
    };
  }, [coMap, costObjects, country, detail, serviceCodes]);

  const triggerPrint = (mode: PrintMode) => {
    setPrintMode(mode);
    setPrintRequest((n) => n + 1);
  };

  if (!open || !detail) return null;

  const daysBookedCount = Object.values(dailyTotals).filter((v) => v > 0).length;

  const printPortal = createPortal(
    <div className="taktsheet-print-portal">
      <div className="w-full space-y-4 text-slate-900">
        {/* Shared Print Document Header */}
        <div className="flex items-start justify-between border-b-2 border-slate-900 pb-3">
          <div className="flex items-center gap-3">
            {tenant.branding.logoDataUrl ? (
              <img
                src={tenant.branding.logoDataUrl}
                alt={tenant.name}
                className="h-10 w-10 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
              />
            ) : (
              <div className="btn-brand flex h-10 w-10 items-center justify-center rounded-lg text-sm font-semibold">
                TS
              </div>
            )}
            <div>
              <div className="text-[11px] font-medium text-slate-500">
                {tenant.name} · {printMode === "EXTERNAL" ? "External-Safe Timesheet Summary" : "Internal Timesheet Breakdown"}
              </div>
              <div className="mt-0.5 flex items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900">
                  {user?.fullName ?? "-"} ({user?.externalEmpId ?? "-"})
                </h1>
                <StatusBadge status={detail.header.status} editedByApprover={printMode === "INTERNAL" && detail.header.editedByApprover} />
              </div>
              <div className="text-xs text-slate-600">
                Org Unit: <strong>{orgUnit?.name ?? "-"}</strong> · Accounting Period:{" "}
                <strong>{formatPeriodLabel(detail.header.periodYm)} ({detail.header.periodYm})</strong>
              </div>
            </div>
          </div>

          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-500">
              Total worked hours
            </div>
            <div className="tabular-nums text-2xl font-bold text-slate-900">
              {detail.baseTotal.toFixed(2)} h
            </div>
            <div className="text-[11px] text-slate-500">
              {daysBookedCount} days booked
              {printMode === "INTERNAL" && (
                <>
                  {" · "}Weighted PO: <strong>{detail.weightedTotal.toFixed(2)} h</strong>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Print Mode 1: EXTERNAL-SAFE (v49: GROUPED BY SERVICE CODE + PO REFERENCE, ZERO INTERNAL CODES) */}
        {printMode === "EXTERNAL" ? (
          <>
            {detail.poBudget && (
              <div className="flex items-baseline gap-3 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-[11px]">
                <span className="font-bold uppercase tracking-wider text-slate-500">Purchase Order Reference:</span>
                <span className="font-mono font-semibold text-slate-900">
                  {detail.poBudget.poNumber} / {detail.poBudget.poItem}
                </span>
                {detail.header.submittedAt && (
                  <span className="ml-auto text-slate-600">
                    Released: <strong className="font-mono">{detail.header.submittedAt.slice(0, 10)}</strong>
                  </span>
                )}
              </div>
            )}
            <div className="rounded-lg border border-slate-300">
              <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[10.5px] font-medium text-slate-600">
                Daily worked hours by Service Code (internal project codes, cost centers &amp; internal orders redacted)
              </div>
              <table className="w-full table-fixed border-collapse text-[8.5px]">
                <thead>
                  <tr className="bg-slate-50 text-slate-700">
                    <th className="w-[138px] border-r border-b border-slate-300 px-2 py-1.5 text-left font-semibold">
                      Service Code
                    </th>
                    {days.map((d) => {
                      const dow = getDayOfWeekUtc(d);
                      const isHol = Boolean(holidays[d]);
                      const isWknd = isWeekend(d);
                      return (
                        <th
                          key={d}
                          className={`border-r border-b border-slate-300 px-[1px] py-1 text-center font-semibold ${
                            isHol ? "bg-amber-100 text-amber-900" : isWknd ? "bg-slate-100 text-slate-400" : ""
                          }`}
                        >
                          <div>{Number(d.slice(8, 10))}</div>
                          <div className="text-[7.5px] font-normal">{WEEKDAY_LETTER[dow]}</div>
                        </th>
                      );
                    })}
                    <th className="w-[48px] border-b border-slate-300 bg-slate-100 px-1 py-1.5 text-right font-bold">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {externalServiceRows.length === 0 ? (
                    <tr>
                      <td colSpan={days.length + 2} className="px-3 py-4 text-center italic text-slate-400">
                        No hours recorded for this period.
                      </td>
                    </tr>
                  ) : (
                    externalServiceRows.map((ext) => (
                      <tr
                        key={ext.key}
                        className={`border-b border-slate-200 ${ext.correctionPeriod ? "bg-sky-50/60" : ""}`}
                      >
                        <td className="border-r border-slate-300 px-2 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block rounded border border-sky-200 bg-sky-50 px-1 py-0.2 font-mono text-[8px] font-bold text-brand">
                              {ext.serviceCode}
                            </span>
                            <span className="truncate font-semibold text-slate-900">{ext.serviceLabel}</span>
                          </div>
                          {ext.correctionPeriod && (
                            <span className="mt-0.5 inline-block rounded bg-sky-100 px-1 py-0.2 text-[7.5px] font-semibold text-sky-900">
                              {formatCorrectionBadge(ext.correctionPeriod)}
                            </span>
                          )}
                        </td>
                        {days.map((d) => {
                          const val = ext.byDay[d];
                          const isHol = Boolean(holidays[d]);
                          const isWknd = isWeekend(d);
                          return (
                            <td
                              key={d}
                              className={`tabular-nums whitespace-nowrap border-r border-slate-200 px-[1px] py-1.5 text-center tracking-tight ${
                                ext.correctionPeriod ? "" : isHol ? "bg-amber-50/70" : isWknd ? "bg-slate-50" : ""
                              } ${val ? "font-semibold text-slate-900" : "text-slate-300"}`}
                            >
                              {val ? formatCompactHours(val) : "-"}
                            </td>
                          );
                        })}
                        <td className="tabular-nums whitespace-nowrap bg-slate-50 px-1 py-1.5 text-right font-semibold text-slate-900">
                          {ext.total.toFixed(2)}
                        </td>
                      </tr>
                    ))
                  )}
                  <tr className="bg-slate-100 font-bold text-slate-900">
                    <td className="border-r border-t border-slate-300 px-2 py-2">
                      Daily Total
                    </td>
                    {days.map((d) => {
                      const val = dailyTotals[d];
                      return (
                        <td
                          key={d}
                          className="tabular-nums whitespace-nowrap border-r border-t border-slate-300 px-[1px] py-2 text-center tracking-tight"
                        >
                          {val ? formatCompactHours(val) : ""}
                        </td>
                      );
                    })}
                    <td className="tabular-nums whitespace-nowrap border-t border-slate-300 px-1 py-2 text-right">
                      {detail.baseTotal.toFixed(2)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* External Validation Stamp */}
            <div className="print-avoid-break grid grid-cols-2 gap-4 pt-2 text-xs">
              <div className="space-y-1 rounded-lg border border-slate-300 bg-slate-50/60 p-3">
                <div className="text-[11px] font-semibold text-slate-800">
                  Digital submission &amp; approval validation stamp
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Status:</span>
                  <span className="font-semibold text-slate-900">{detail.header.status}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Submitted At (UTC):</span>
                  <span className="font-mono">{detail.header.submittedAt?.slice(0, 19).replace("T", " ") ?? "Not submitted"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Approved At (UTC):</span>
                  <span className="font-mono">{detail.header.approvedAt?.slice(0, 19).replace("T", " ") ?? "Pending approval"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Document Version:</span>
                  <span className="tabular-nums font-medium">v{detail.header.version}</span>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-lg border border-slate-300 p-3 text-[11px] text-slate-600">
                <div>
                  <div className="font-semibold text-slate-800">External distribution notice</div>
                  <p className="mt-1">
                    This certificate confirms total daily hours recorded in{" "}
                    {hasWhiteLabel ? tenant.name : "TaktSheet"} for{" "}
                    <strong>{user?.fullName}</strong> during <strong>{formatPeriodLabel(detail.header.periodYm)}</strong>.
                    Internal cost center allocations, project codes, and tariff weightings have been omitted for external sharing.
                  </p>
                </div>
                <div className="mt-3 flex justify-between border-t border-slate-200 pt-2 text-[10px] text-slate-400">
                  <span>Generated by {tenant.name}</span>
                  <span>Printed {new Date().toISOString().slice(0, 16).replace("T", " ")} UTC</span>
                </div>
              </div>
            </div>
          </>
        ) : (
          /* Print Mode 2: INTERNAL DETAILED MATRIX */
          <>
            <div className="rounded-lg border border-slate-300">
              <table className="w-full table-fixed border-collapse text-[8px]">
                <thead>
                  <tr className="bg-slate-50 text-slate-700">
                    <th className="w-[110px] border-r border-b border-slate-300 px-1.5 py-1.5 text-left font-semibold">
                      Booking Object
                    </th>
                    <th className="w-[28px] border-r border-b border-slate-300 px-[1px] py-1.5 text-center font-semibold">
                      Code
                    </th>
                    {days.map((d) => {
                      const dow = getDayOfWeekUtc(d);
                      const isHol = Boolean(holidays[d]);
                      const isWknd = isWeekend(d);
                      return (
                        <th
                          key={d}
                          className={`border-r border-b border-slate-300 px-[1px] py-1 text-center font-semibold ${
                            isHol ? "bg-amber-100 text-amber-900" : isWknd ? "bg-slate-100 text-slate-400" : ""
                          }`}
                        >
                          <div>{Number(d.slice(8, 10))}</div>
                          <div className="text-[7px] font-normal">{WEEKDAY_LETTER[dow]}</div>
                        </th>
                      );
                    })}
                    <th className="w-[44px] border-b border-slate-300 bg-slate-100 px-1 py-1.5 text-right font-bold">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rows.map((r) => (
                    <tr key={r.key} className={r.correctionPeriod ? "bg-sky-50/70" : ""}>
                      <td className="border-r border-slate-300 px-1.5 py-1.5 font-medium text-slate-900">
                        <div className="truncate font-mono font-semibold">{r.code}</div>
                        <div className="truncate text-[7px] font-normal text-slate-500">{r.label}</div>
                        {r.correctionPeriod && (
                          <span className="mt-0.5 inline-block rounded bg-sky-100 px-1 py-0.5 text-[7px] font-semibold text-sky-900">
                            {formatCorrectionBadge(r.correctionPeriod)}
                          </span>
                        )}
                      </td>
                      <td className="border-r border-slate-300 px-[1px] py-1.5 text-center font-mono font-semibold text-slate-700">
                        {r.serviceCode}
                      </td>
                      {days.map((d) => {
                        const val = r.byDay[d];
                        const isHol = Boolean(holidays[d]);
                        const isWknd = isWeekend(d);
                        return (
                          <td
                            key={d}
                            className={`tabular-nums whitespace-nowrap border-r border-slate-200 px-[1px] py-1.5 text-center tracking-tighter ${
                              r.correctionPeriod ? "" : isHol ? "bg-amber-50/60" : isWknd ? "bg-slate-50" : ""
                            } ${val ? "font-semibold text-slate-900" : "text-slate-300"}`}
                          >
                            {val ? formatCompactHours(val) : "-"}
                          </td>
                        );
                      })}
                      <td className="tabular-nums whitespace-nowrap bg-slate-50 px-1 py-1.5 text-right font-bold text-slate-900">
                        {r.total.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-bold text-slate-900">
                    <td className="border-r border-t border-slate-300 px-1.5 py-2" colSpan={2}>
                      Daily Total
                    </td>
                    {days.map((d) => (
                      <td
                        key={d}
                        className="tabular-nums whitespace-nowrap border-r border-t border-slate-300 px-[1px] py-2 text-center tracking-tighter"
                      >
                        {dailyTotals[d] ? formatCompactHours(dailyTotals[d]) : ""}
                      </td>
                    ))}
                    <td className="tabular-nums whitespace-nowrap border-t border-slate-300 px-1 py-2 text-right">
                      {detail.baseTotal.toFixed(2)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="print-avoid-break grid grid-cols-2 gap-4 text-[10px]">
              <div className="overflow-hidden rounded-lg border border-slate-300">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2.5 py-1.5 font-semibold">Tariff Code</th>
                      <th className="px-2.5 py-1.5 text-right font-semibold">Base</th>
                      <th className="px-2.5 py-1.5 text-right font-semibold">Weight</th>
                      <th className="px-2.5 py-1.5 text-right font-semibold">Weighted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {serviceCodes.map((sc) => {
                      const base = serviceTotals[sc.code] ?? 0;
                      return (
                        <tr key={sc.code}>
                          <td className="px-2.5 py-1 text-slate-800">
                            <span className="font-mono font-semibold">{sc.code}</span> · {sc.label}
                          </td>
                          <td className="tabular-nums px-2.5 py-1 text-right">{base.toFixed(2)} h</td>
                          <td className="tabular-nums px-2.5 py-1 text-right text-slate-500">{sc.poWeight.toFixed(1)}x</td>
                          <td className="tabular-nums px-2.5 py-1 text-right font-semibold">
                            {round3(base * sc.poWeight).toFixed(2)} h
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="space-y-1.5 rounded-lg border border-slate-300 bg-slate-50/70 p-3">
                <div className="font-semibold text-slate-900">Internal audit &amp; PO ledger stamp</div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Purchase Order:</span>
                  <span className="font-mono">
                    {detail.poBudget
                      ? `${detail.poBudget.poNumber} / ${detail.poBudget.poItem} (${detail.poBudget.allocatedHours.toFixed(2)} h)`
                      : "No PO assigned"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">PO Remaining:</span>
                  <span className="tabular-nums font-mono font-semibold">
                    {detail.poRemaining !== null ? `${detail.poRemaining.toFixed(2)} h` : "-"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Submitted Snapshot (UTC):</span>
                  <span className="font-mono">{detail.header.submittedAt?.slice(0, 19).replace("T", " ") ?? "Not submitted"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Approved At (UTC):</span>
                  <span className="font-mono">{detail.header.approvedAt?.slice(0, 19).replace("T", " ") ?? "Pending"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Dual-Snapshot Diffs:</span>
                  <span className="tabular-nums font-medium">{diffs.length === 0 ? "Exact match" : `${diffs.length} Lead diff(s)`} · v{detail.header.version}</span>
                </div>
                {detail.header.lastComment && (
                  <div className="rounded border border-amber-200 bg-amber-50 p-1.5 text-amber-900">
                    <strong>Note:</strong> {detail.header.lastComment}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex justify-end bg-slate-950/45"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-label={`Timesheet inspection for ${user?.fullName ?? "consultant"}`}
      >
        <div
          className="modal-surface flex h-full w-full max-w-6xl flex-col bg-white"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Crisp Drawer Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-6 sm:py-4">
            <div className="flex min-w-0 items-center gap-3">
              {tenant.branding.logoDataUrl ? (
                <img
                  src={tenant.branding.logoDataUrl}
                  alt={tenant.name}
                  className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
                />
              ) : (
                <div className="btn-brand flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold">
                  TS
                </div>
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="truncate text-base font-semibold text-slate-900">
                    {user?.fullName} <span className="font-normal text-slate-400">· {formatPeriodLabel(detail.header.periodYm)}</span>
                  </h3>
                  <StatusBadge status={detail.header.status} editedByApprover={detail.header.editedByApprover} />
                </div>
                <p className="truncate text-xs text-slate-500">
                  {tenant.name} · {orgUnit?.name ?? "-"} · {user?.externalEmpId} · Version v{detail.header.version}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setViewMode("MATRIX")}
                  className={`rounded-md px-3 py-1.5 transition ${
                    viewMode === "MATRIX" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                  }`}
                >
                  31-Day Matrix
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("DIFF")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                    viewMode === "DIFF" ? "bg-purple-600 text-white shadow-2xs" : "text-slate-600"
                  }`}
                >
                  <GitCompareArrows className="h-3.5 w-3.5" />
                  Audit Diff ({diffs.length})
                </button>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close inspection drawer"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Drawer Content */}
          <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
            {hasUnsavedChanges && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
                Showing the last saved snapshot. Close this drawer and click <strong>Save Draft</strong> first if you want your latest unsaved edits included in the A4 PDF report.
              </div>
            )}
            {advisories.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    {advisories.length} open {advisories.length === 1 ? "advisory" : "advisories"}
                  </span>
                </div>
                <ul className="mt-1.5 space-y-1 pl-5 list-disc text-amber-900">
                  {advisories.map((iss, idx) => (
                    <li key={idx}>
                      <span className="font-mono font-semibold">{iss.rule}:</span> {iss.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                <div className="text-[11px] font-medium text-slate-500">Base Hours</div>
                <div className="tabular-nums mt-1 text-xl font-bold text-slate-900">{formatHours(detail.baseTotal)}</div>
                <div className="text-[11px] text-slate-500">{daysBookedCount} days booked</div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                <div className="text-[11px] font-medium text-slate-500">Weighted PO Hours</div>
                <div className="text-brand tabular-nums mt-1 text-xl font-bold">{formatHours(detail.weightedTotal)}</div>
                <div className="text-[11px] text-slate-500">
                  {detail.poBudget ? `${detail.poBudget.poNumber} (${detail.poBudget.allocatedHours} h)` : "No PO"}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                <div className="text-[11px] font-medium text-slate-500">PO Remaining</div>
                <div
                  className={`tabular-nums mt-1 text-xl font-bold ${
                    detail.poRemaining === null
                      ? "text-slate-600"
                      : detail.poRemaining < 0
                        ? "text-rose-600"
                        : detail.poRemaining < lowPoWarnHours
                          ? "text-amber-600"
                          : "text-emerald-700"
                  }`}
                >
                  {detail.poRemaining !== null ? formatHours(detail.poRemaining) : "-"}
                </div>
                <div className="text-[11px] text-slate-500">Live weighted ledger</div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                <div className="text-[11px] font-medium text-slate-500">Dual-Snapshot Integrity</div>
                <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  {diffs.length === 0 ? "Exact Match" : `${diffs.length} Lead Diff(s)`}
                </div>
                <div className="text-[11px] text-slate-500">
                  {detail.header.submittedAt ? `Frozen ${detail.header.submittedAt.slice(0, 10)}` : "Draft"}
                </div>
              </div>
            </div>

            {viewMode === "DIFF" ? (
              <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-4">
                <h4 className="text-sm font-semibold text-purple-950">
                  Dual-Snapshot Audit Diff (Immutable Consultant Submission vs. Team Lead Working Copy)
                </h4>
                <p className="mt-0.5 text-xs text-purple-800">
                  TaktSheet freezes the consultant submission at Release time and isolates any Team Lead corrections into a separate working layer.
                </p>

                {diffs.length === 0 ? (
                  <div className="mt-3 rounded-lg border border-purple-100 bg-white p-6 text-center text-xs text-slate-500">
                    No differences between the consultant’s original submission and the current working copy.
                  </div>
                ) : (
                  <div className="mt-3 overflow-x-auto rounded-lg border border-purple-200 bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-purple-50 text-purple-950">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Date</th>
                          <th className="px-3 py-2 font-semibold">Booking Object</th>
                          <th className="px-3 py-2 font-semibold">Tariff</th>
                          <th className="px-3 py-2 text-right font-semibold">Consultant Snapshot</th>
                          <th className="px-3 py-2 text-right font-semibold">Team Lead Working</th>
                          <th className="px-3 py-2 text-right font-semibold">Net Delta</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {diffs.map((d) => (
                          <tr key={d.key} className={d.correctionPeriod ? "bg-sky-50/50" : ""}>
                            <td className="font-mono px-3 py-2 text-slate-700">{d.workDate}</td>
                            <td className="px-3 py-2 font-medium text-slate-900">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span>
                                  {d.costObjectCode} <span className="font-normal text-slate-500">({d.costObjectLabel})</span>
                                </span>
                                {d.correctionPeriod && (
                                  <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                                    {formatCorrectionBadge(d.correctionPeriod)}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold">{d.serviceCode}</td>
                            <td className="tabular-nums px-3 py-2 text-right text-slate-600">{d.submittedHours.toFixed(2)} h</td>
                            <td className="tabular-nums px-3 py-2 text-right font-semibold text-purple-900">{d.workingHours.toFixed(2)} h</td>
                            <td className={`tabular-nums px-3 py-2 text-right font-bold ${d.deltaHours > 0 ? "text-emerald-700" : "text-rose-600"}`}>
                              {d.deltaHours > 0 ? `+${d.deltaHours.toFixed(2)} h` : `${d.deltaHours.toFixed(2)} h`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-[10.5px]">
                    <thead>
                      <tr className="bg-slate-50 text-slate-600">
                        <th className="md:sticky md:left-0 md:z-10 min-w-[165px] border-r border-b border-slate-200 bg-slate-50 px-2.5 py-2 text-left font-semibold">
                          Booking Object
                        </th>
                        <th className="border-r border-b border-slate-200 px-1.5 py-2 text-center font-semibold">Code</th>
                        {days.map((d) => {
                          const dow = getDayOfWeekUtc(d);
                          const isHol = Boolean(holidays[d]);
                          const isWknd = isWeekend(d);
                          return (
                            <th
                              key={d}
                              title={holidays[d] ?? d}
                              className={`min-w-[38px] border-r border-b border-slate-200 px-0.5 py-1.5 text-center font-medium ${
                                isHol ? "bg-amber-100 text-amber-900" : isWknd ? "bg-slate-100 text-slate-400" : ""
                              }`}
                            >
                              <div className="tabular-nums">{Number(d.slice(8, 10))}</div>
                              <div className="text-[9px] opacity-75">{WEEKDAY_LETTER[dow]}</div>
                            </th>
                          );
                        })}
                        <th className="min-w-[54px] border-b border-slate-200 bg-slate-100 px-2 py-2 text-right font-semibold">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map((r) => (
                        <tr
                          key={r.key}
                          className={r.correctionPeriod ? "bg-sky-50/60 hover:bg-sky-100/60" : "hover:bg-slate-50/70"}
                        >
                          <td
                            title={r.label}
                            className={`md:sticky md:left-0 md:z-10 max-w-[200px] border-r border-slate-200 px-2.5 py-2 font-medium text-slate-900 ${
                              r.correctionPeriod ? "bg-sky-50" : "bg-white"
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] font-semibold">{r.code}</span>
                              {r.correctionPeriod && (
                                <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-100 px-1.5 py-0.5 text-[9.5px] font-semibold text-sky-800">
                                  {formatCorrectionBadge(r.correctionPeriod)}
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[10px] font-normal text-slate-500">{r.label}</div>
                          </td>
                          <td className="border-r border-slate-200 px-1.5 py-2 text-center font-mono font-semibold text-slate-700">
                            {r.serviceCode}
                          </td>
                          {days.map((d) => {
                            const val = r.byDay[d];
                            const isHol = Boolean(holidays[d]);
                            const isWknd = isWeekend(d);
                            return (
                              <td
                                key={d}
                                className={`tabular-nums whitespace-nowrap border-r border-slate-100 px-0.5 py-2 text-center text-[10.5px] ${
                                  r.correctionPeriod ? "" : isHol ? "bg-amber-50/60" : isWknd ? "bg-slate-50" : ""
                                } ${val ? "font-semibold text-slate-900" : "text-slate-300"}`}
                              >
                                {val ? formatCompactHours(val) : "-"}
                              </td>
                            );
                          })}
                          <td className="tabular-nums whitespace-nowrap bg-slate-50 px-2 py-2 text-right font-bold text-slate-900">
                            {r.total.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-bold text-slate-900">
                        <td className="md:sticky md:left-0 md:z-10 border-r border-t border-slate-200 bg-slate-50 px-2.5 py-2" colSpan={2}>
                          Daily Total
                        </td>
                        {days.map((d) => (
                          <td
                            key={d}
                            className="tabular-nums whitespace-nowrap border-r border-t border-slate-200 px-0.5 py-2 text-center text-[10.5px]"
                          >
                            {dailyTotals[d] ? formatCompactHours(dailyTotals[d]) : ""}
                          </td>
                        ))}
                        <td className="tabular-nums whitespace-nowrap border-t border-slate-200 px-2 py-2 text-right">
                          {detail.baseTotal.toFixed(2)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="overflow-hidden rounded-xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Tariff Code</th>
                          <th className="px-3 py-2 text-right font-semibold">Base</th>
                          <th className="px-3 py-2 text-right font-semibold">Weight</th>
                          <th className="px-3 py-2 text-right font-semibold">Weighted</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {serviceCodes.map((sc) => {
                          const base = serviceTotals[sc.code] ?? 0;
                          return (
                            <tr key={sc.code}>
                              <td className="px-3 py-1.5 text-slate-700">
                                <span className="font-mono font-semibold text-slate-900">{sc.code}</span> · {sc.label}
                              </td>
                              <td className="tabular-nums px-3 py-1.5 text-right">{base.toFixed(2)} h</td>
                              <td className="tabular-nums px-3 py-1.5 text-right text-slate-400">{sc.poWeight.toFixed(1)}x</td>
                              <td className="tabular-nums px-3 py-1.5 text-right font-semibold text-slate-900">
                                {round3(base * sc.poWeight).toFixed(2)} h
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-700">
                    <div className="font-semibold text-slate-900">Digital Submission &amp; Audit Stamp</div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Submitted Snapshot:</span>
                      <span className="font-mono">{detail.header.submittedAt?.slice(0, 19).replace("T", " ") ?? "Not submitted"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Approved At:</span>
                      <span className="font-mono">{detail.header.approvedAt?.slice(0, 19).replace("T", " ") ?? "Pending"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Concurrency Lock:</span>
                      <span className="tabular-nums font-medium">v{detail.header.version}</span>
                    </div>
                    {detail.header.lastComment && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
                        <strong>Note:</strong> {detail.header.lastComment}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Drawer Footer with Dual Print Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => triggerPrint("EXTERNAL")}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                title="A4 Landscape PDF with daily totals only (hides internal project codes, cost centers, and tariffs)"
              >
                <FileCheck2 className="h-3.5 w-3.5" /> External-Safe PDF (Daily Totals)
              </button>
              <button
                type="button"
                onClick={() => triggerPrint("INTERNAL")}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                title="A4 Landscape PDF with full booking object matrix, tariff breakdown, and audit stamp"
              >
                <Printer className="h-3.5 w-3.5" /> Internal Detailed PDF (Full Matrix)
              </button>
            </div>

            <div className="flex items-center gap-2">
              {onEditAsLead && (detail.header.status === "RELEASED" || detail.header.status === "CORRECTION_REQ") && (
                <button
                  type="button"
                  onClick={onEditAsLead}
                  className="rounded-lg border border-purple-200 bg-purple-50 px-3.5 py-2 text-xs font-semibold text-purple-800 hover:bg-purple-100"
                >
                  Edit as Team Lead
                </button>
              )}
              {onReject && (detail.header.status === "RELEASED" || detail.header.status === "CORRECTION_REQ") && (
                <button
                  type="button"
                  onClick={onReject}
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  Send Back
                </button>
              )}
              {onApprove && (detail.header.status === "RELEASED" || detail.header.status === "CORRECTION_REQ") && (
                <button
                  type="button"
                  onClick={onApprove}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Approve Month
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      {printPortal}
    </>
  );
}
