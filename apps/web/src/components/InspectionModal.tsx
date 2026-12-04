import {
  calcServiceTotals,
  computeSnapshotDiff,
  getDayOfWeekUtc,
  getDaysInMonth,
  getPublicHolidays,
  isWeekend,
  round2,
  type CostObject,
  type HolidayCountry,
  type OrgUnit,
  type ServiceCode,
  type TimesheetDetail,
  type User
} from "@taktsheet/core";
import { GitCompareArrows, Printer, ShieldCheck, X } from "lucide-react";
import { useMemo, useState } from "react";
import { formatHours, formatPeriodLabel, StatusBadge } from "./StatusBadge";

interface Props {
  open: boolean;
  detail: TimesheetDetail | null;
  user: User | undefined;
  orgUnit: OrgUnit | undefined;
  costObjects: CostObject[];
  serviceCodes: ServiceCode[];
  country: HolidayCountry;
  onClose: () => void;
  onEditAsLead?: () => void;
  onApprove?: () => void;
  onReject?: () => void;
}

const WEEKDAY_LETTER = ["S", "M", "T", "W", "T", "F", "S"];

export function InspectionModal({
  open,
  detail,
  user,
  orgUnit,
  costObjects,
  serviceCodes,
  country,
  onClose,
  onEditAsLead,
  onApprove,
  onReject
}: Props) {
  const [viewMode, setViewMode] = useState<"MATRIX" | "DIFF">("MATRIX");

  const coMap = useMemo(() => new Map(costObjects.map((c) => [c.id, c])), [costObjects]);

  const { days, holidays, rows, dailyTotals, serviceTotals, diffs } = useMemo(() => {
    if (!detail) {
      return {
        days: [] as string[],
        holidays: {} as Record<string, string>,
        rows: [] as { key: string; code: string; label: string; serviceCode: string; byDay: Record<string, number>; total: number }[],
        dailyTotals: {} as Record<string, number>,
        serviceTotals: {} as Record<string, number>,
        diffs: [] as ReturnType<typeof computeSnapshotDiff>
      };
    }

    const dList = getDaysInMonth(detail.header.periodYm);
    const year = Number(detail.header.periodYm.slice(0, 4));
    const hols = getPublicHolidays(year, country);

    const rowMap = new Map<
      string,
      { key: string; code: string; label: string; serviceCode: string; byDay: Record<string, number>; total: number }
    >();
    const daySums: Record<string, number> = {};

    for (const line of detail.activeLines) {
      if (line.hours === 0) continue;
      const key = `${line.costObjectId}|${line.serviceCode}`;
      let entry = rowMap.get(key);
      if (!entry) {
        const co = coMap.get(line.costObjectId);
        entry = {
          key,
          code: co ? (co.subCode ? `${co.code} / ${co.subCode}` : co.code) : line.costObjectId,
          label: co?.label ?? "",
          serviceCode: line.serviceCode,
          byDay: {},
          total: 0
        };
        rowMap.set(key, entry);
      }
      entry.byDay[line.workDate] = round2((entry.byDay[line.workDate] ?? 0) + line.hours);
      entry.total = round2(entry.total + line.hours);
      daySums[line.workDate] = round2((daySums[line.workDate] ?? 0) + line.hours);
    }

    const diffList = computeSnapshotDiff(detail.submittedSnapshot, detail.workingLines, costObjects);

    return {
      days: dList,
      holidays: hols,
      rows: [...rowMap.values()],
      dailyTotals: daySums,
      serviceTotals: calcServiceTotals(detail.activeLines, serviceCodes),
      diffs: diffList
    };
  }, [coMap, costObjects, country, detail, serviceCodes]);

  if (!open || !detail) return null;

  const daysBookedCount = Object.values(dailyTotals).filter((v) => v > 0).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Report Header */}
        <div className="flex items-center justify-between bg-slate-900 px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#025DA4] font-bold text-white">
              TS
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h3 className="text-base font-semibold tracking-tight">Monthly Timesheet & Audit Report</h3>
                <span className="rounded bg-white/10 px-2 py-0.5 text-xs font-medium">
                  {formatPeriodLabel(detail.header.periodYm)}
                </span>
                <StatusBadge status={detail.header.status} editedByApprover={detail.header.editedByApprover} />
              </div>
              <p className="text-xs text-slate-300">
                {user?.fullName} ({user?.externalEmpId}) - {orgUnit?.name ?? "-"} - Version v{detail.header.version}
              </p>
            </div>
          </div>

          <div className="no-print flex items-center gap-2">
            {diffs.length > 0 && (
              <div className="flex rounded-lg bg-slate-800 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode("MATRIX")}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    viewMode === "MATRIX" ? "bg-[#025DA4] text-white" : "text-slate-300 hover:text-white"
                  }`}
                >
                  31-Day Matrix
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("DIFF")}
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    viewMode === "DIFF" ? "bg-purple-600 text-white" : "text-purple-200 hover:text-white"
                  }`}
                >
                  <GitCompareArrows className="h-3.5 w-3.5" />
                  Audit Diff ({diffs.length})
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* 5 Summary Cards */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-500 uppercase">Consultant</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{user?.fullName}</div>
              <div className="font-mono text-xs text-slate-500">{user?.externalEmpId}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-500 uppercase">Base Hours</div>
              <div className="tabular-nums mt-1 text-lg font-bold text-slate-900">{formatHours(detail.baseTotal)}</div>
              <div className="text-xs text-slate-500">{daysBookedCount} days booked</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-500 uppercase">Weighted PO Hours</div>
              <div className="tabular-nums mt-1 text-lg font-bold text-[#025DA4]">
                {formatHours(detail.weightedTotal)}
              </div>
              <div className="text-xs text-slate-500">
                PO: {detail.poBudget ? `${detail.poBudget.poNumber} (${detail.poBudget.allocatedHours} h)` : "None"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-500 uppercase">PO Remaining</div>
              <div
                className={`tabular-nums mt-1 text-lg font-bold ${
                  detail.poRemaining === null
                    ? "text-slate-600"
                    : detail.poRemaining < 0
                      ? "text-rose-600"
                      : detail.poRemaining < 24
                        ? "text-amber-600"
                        : "text-emerald-700"
                }`}
              >
                {detail.poRemaining !== null ? formatHours(detail.poRemaining) : "-"}
              </div>
              <div className="text-xs text-slate-500">Live weighted ledger</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-500 uppercase">Dual-Snapshot Audit</div>
              <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                {diffs.length === 0 ? "Exact match" : `${diffs.length} lead diff(s)`}
              </div>
              <div className="text-xs text-slate-500">
                {detail.header.submittedAt ? `Submitted ${detail.header.submittedAt.slice(0, 10)}` : "Not yet submitted"}
              </div>
            </div>
          </div>

          {viewMode === "DIFF" && diffs.length > 0 ? (
            <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-purple-950">
                    Dual-Snapshot Audit Diff (Immutable Consultant Submission vs. Team Lead Working Copy)
                  </h4>
                  <p className="text-xs text-purple-800">
                    TaktSheet never overwrites what the consultant originally submitted. Every Team Lead correction is isolated in the working layer for full CFO audit compliance.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-purple-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="bg-purple-50 text-purple-950">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Date</th>
                      <th className="px-3 py-2 font-semibold">Booking Object</th>
                      <th className="px-3 py-2 font-semibold">Service Code</th>
                      <th className="px-3 py-2 text-right font-semibold">Consultant Snapshot (Immutable)</th>
                      <th className="px-3 py-2 text-right font-semibold">Team Lead Working Copy</th>
                      <th className="px-3 py-2 text-right font-semibold">Net Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {diffs.map((d) => (
                      <tr key={d.key}>
                        <td className="font-mono px-3 py-2 text-slate-700">{d.workDate}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {d.costObjectCode} <span className="font-normal text-slate-500">({d.costObjectLabel})</span>
                        </td>
                        <td className="px-3 py-2">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-semibold">{d.serviceCode}</span>
                        </td>
                        <td className="tabular-nums px-3 py-2 text-right text-slate-600">{d.submittedHours.toFixed(2)} h</td>
                        <td className="tabular-nums px-3 py-2 text-right font-semibold text-purple-900">
                          {d.workingHours.toFixed(2)} h
                        </td>
                        <td
                          className={`tabular-nums px-3 py-2 text-right font-bold ${
                            d.deltaHours > 0 ? "text-emerald-700" : "text-rose-600"
                          }`}
                        >
                          {d.deltaHours > 0 ? `+${d.deltaHours.toFixed(2)} h` : `${d.deltaHours.toFixed(2)} h`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <>
              {/* Section 1: 31-Day Horizontal Matrix */}
              <div>
                <h4 className="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                  1. Full-Month Calendar Matrix
                </h4>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700">
                        <th className="sticky left-0 z-10 min-w-[180px] border-r border-b border-slate-200 bg-slate-100 px-2.5 py-2 text-left font-semibold">
                          Booking Object
                        </th>
                        <th className="border-r border-b border-slate-200 px-2 py-2 text-center font-semibold">Code</th>
                        {days.map((d) => {
                          const dow = getDayOfWeekUtc(d);
                          const isHol = Boolean(holidays[d]);
                          const isWknd = isWeekend(d);
                          return (
                            <th
                              key={d}
                              title={holidays[d] ?? d}
                              className={`min-w-[26px] border-r border-b border-slate-200 px-1 py-1.5 text-center font-medium ${
                                isHol ? "bg-amber-100 text-amber-900" : isWknd ? "bg-slate-200/70 text-slate-500" : ""
                              }`}
                            >
                              <div>{Number(d.slice(8, 10))}</div>
                              <div className="text-[9px] opacity-75">{WEEKDAY_LETTER[dow]}</div>
                            </th>
                          );
                        })}
                        <th className="border-b border-slate-200 bg-slate-100 px-2.5 py-2 text-right font-semibold">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map((r) => (
                        <tr key={r.key} className="hover:bg-slate-50">
                          <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-900">
                            {r.code}
                          </td>
                          <td className="border-r border-slate-200 px-2 py-1.5 text-center font-mono font-semibold text-slate-700">
                            {r.serviceCode}
                          </td>
                          {days.map((d) => {
                            const val = r.byDay[d];
                            const isHol = Boolean(holidays[d]);
                            const isWknd = isWeekend(d);
                            return (
                              <td
                                key={d}
                                className={`tabular-nums border-r border-slate-100 px-1 py-1.5 text-center ${
                                  isHol ? "bg-amber-50/70" : isWknd ? "bg-slate-100/70" : ""
                                } ${val ? "font-semibold text-slate-900" : "text-slate-300"}`}
                              >
                                {val ? val : "-"}
                              </td>
                            );
                          })}
                          <td className="tabular-nums bg-slate-50 px-2.5 py-1.5 text-right font-bold text-slate-900">
                            {r.total.toFixed(1)}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-100/90 font-bold text-slate-900">
                        <td className="sticky left-0 z-10 border-r border-t border-slate-300 bg-slate-100 px-2.5 py-2" colSpan={2}>
                          Daily Total
                        </td>
                        {days.map((d) => (
                          <td key={d} className="tabular-nums border-r border-t border-slate-300 px-1 py-2 text-center">
                            {dailyTotals[d] ? dailyTotals[d] : ""}
                          </td>
                        ))}
                        <td className="tabular-nums border-t border-slate-300 px-2.5 py-2 text-right">
                          {detail.baseTotal.toFixed(1)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Section 2: Service Code Tariff Breakdown */}
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <h4 className="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                    2. Tariff Weight Breakdown
                  </h4>
                  <div className="overflow-hidden rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-100 text-slate-700">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Service Code</th>
                          <th className="px-3 py-2 text-right font-semibold">Base Hours</th>
                          <th className="px-3 py-2 text-right font-semibold">PO Weight</th>
                          <th className="px-3 py-2 text-right font-semibold">Weighted PO Hours</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {serviceCodes.map((sc) => {
                          const base = serviceTotals[sc.code] ?? 0;
                          const weighted = round2(base * sc.poWeight);
                          return (
                            <tr key={sc.code}>
                              <td className="px-3 py-1.5 font-medium text-slate-800">
                                <span className="font-mono font-semibold">{sc.code}</span> - {sc.label}
                              </td>
                              <td className="tabular-nums px-3 py-1.5 text-right">{base.toFixed(2)} h</td>
                              <td className="tabular-nums px-3 py-1.5 text-right text-slate-500">{sc.poWeight.toFixed(1)}x</td>
                              <td className="tabular-nums px-3 py-1.5 text-right font-semibold text-slate-900">
                                {weighted.toFixed(2)} h
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Section 3: Digital Approval Stamp */}
                <div>
                  <h4 className="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                    3. Digital Submission & Audit Stamp
                  </h4>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700 space-y-2">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Submitted Snapshot Frozen:</span>
                      <span className="font-mono font-medium">{detail.header.submittedAt?.slice(0, 19).replace("T", " ") ?? "Not submitted"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Approved Timestamp:</span>
                      <span className="font-mono font-medium">{detail.header.approvedAt?.slice(0, 19).replace("T", " ") ?? "Pending approval"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Optimistic Lock Version:</span>
                      <span className="font-mono font-medium">v{detail.header.version}</span>
                    </div>
                    {detail.header.lastComment && (
                      <div className="mt-2 rounded border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
                        <strong>Note:</strong> {detail.header.lastComment}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / Save as A4 PDF
          </button>

          <div className="flex items-center gap-2">
            {onEditAsLead && (detail.header.status === "RELEASED" || detail.header.status === "CORRECTION_REQ") && (
              <button
                type="button"
                onClick={onEditAsLead}
                className="rounded-lg border border-purple-300 bg-purple-50 px-3.5 py-2 text-xs font-semibold text-purple-800 hover:bg-purple-100"
              >
                Edit Hours as Team Lead
              </button>
            )}
            {onReject && (detail.header.status === "RELEASED" || detail.header.status === "CORRECTION_REQ") && (
              <button
                type="button"
                onClick={onReject}
                className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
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
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
