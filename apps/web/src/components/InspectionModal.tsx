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
  type Tenant,
  type TimesheetDetail,
  type User
} from "@taktsheet/core";
import { GitCompareArrows, Printer, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatHours, formatPeriodLabel, StatusBadge } from "./StatusBadge";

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
  onClose: () => void;
  onEditAsLead?: () => void;
  onApprove?: () => void;
  onReject?: () => void;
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
  onClose,
  onEditAsLead,
  onApprove,
  onReject
}: Props) {
  const [viewMode, setViewMode] = useState<"MATRIX" | "DIFF">(initialTab);

  useEffect(() => {
    if (open) setViewMode(initialTab);
  }, [initialTab, open]);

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
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-xs" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-5xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Crisp Drawer Header (with uploaded tenant logo for A4 print!) */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            {tenant.branding.logoDataUrl ? (
              <img
                src={tenant.branding.logoDataUrl}
                alt={tenant.name}
                className="h-9 w-9 rounded-lg border border-slate-200 object-contain bg-white p-0.5"
              />
            ) : (
              <div className="btn-brand flex h-9 w-9 items-center justify-center rounded-lg text-xs font-black">
                TS
              </div>
            )}
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-slate-900">
                  {user?.fullName} <span className="font-normal text-slate-400">· {formatPeriodLabel(detail.header.periodYm)}</span>
                </h3>
                <StatusBadge status={detail.header.status} editedByApprover={detail.header.editedByApprover} />
              </div>
              <p className="text-xs text-slate-500">
                {tenant.name} · {orgUnit?.name ?? "-"} · {user?.externalEmpId} · Version v{detail.header.version}
              </p>
            </div>
          </div>

          <div className="no-print flex items-center gap-2">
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
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Drawer Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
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
                      : detail.poRemaining < 24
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
                  No differences between the consultant's original submission and the current working copy.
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
                        <tr key={d.key}>
                          <td className="font-mono px-3 py-2 text-slate-700">{d.workDate}</td>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            {d.costObjectCode} <span className="font-normal text-slate-500">({d.costObjectLabel})</span>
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
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-slate-50 text-slate-600">
                      <th className="sticky left-0 z-10 min-w-[175px] border-r border-b border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold">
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
                              isHol ? "bg-amber-100 text-amber-900" : isWknd ? "bg-slate-100 text-slate-400" : ""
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
                      <tr key={r.key} className="hover:bg-slate-50/70">
                        <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-3 py-2 font-medium text-slate-900">
                          {r.code}
                        </td>
                        <td className="border-r border-slate-200 px-2 py-2 text-center font-mono font-semibold text-slate-700">
                          {r.serviceCode}
                        </td>
                        {days.map((d) => {
                          const val = r.byDay[d];
                          const isHol = Boolean(holidays[d]);
                          const isWknd = isWeekend(d);
                          return (
                            <td
                              key={d}
                              className={`tabular-nums border-r border-slate-100 px-1 py-2 text-center ${
                                isHol ? "bg-amber-50/60" : isWknd ? "bg-slate-50" : ""
                              } ${val ? "font-semibold text-slate-900" : "text-slate-300"}`}
                            >
                              {val ? val : "-"}
                            </td>
                          );
                        })}
                        <td className="tabular-nums bg-slate-50 px-2.5 py-2 text-right font-bold text-slate-900">
                          {r.total.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50 font-bold text-slate-900">
                      <td className="sticky left-0 z-10 border-r border-t border-slate-200 bg-slate-50 px-3 py-2" colSpan={2}>
                        Daily Total
                      </td>
                      {days.map((d) => (
                        <td key={d} className="tabular-nums border-r border-t border-slate-200 px-1 py-2 text-center">
                          {dailyTotals[d] ? dailyTotals[d] : ""}
                        </td>
                      ))}
                      <td className="tabular-nums border-t border-slate-200 px-2.5 py-2 text-right">
                        {detail.baseTotal.toFixed(1)}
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
                              {round2(base * sc.poWeight).toFixed(2)} h
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-700">
                  <div className="font-semibold text-slate-900">Digital Submission & Audit Stamp</div>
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
                    <span className="font-mono">v{detail.header.version}</span>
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

        {/* Drawer Footer */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Printer className="h-3.5 w-3.5" /> Print / Save A4 PDF
          </button>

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
  );
}
