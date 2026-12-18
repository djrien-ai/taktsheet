import { formatDisplayHours, type Role, type TimesheetStatus } from "@taktsheet/core";

const STATUS_STYLES: Record<TimesheetStatus, { label: string; cls: string; invertedCls: string }> = {
  DRAFT: {
    label: "Draft",
    cls: "bg-amber-50 text-amber-800 border-amber-200",
    invertedCls: "bg-amber-600 text-white border-amber-600"
  },
  RELEASED: {
    label: "Released",
    cls: "bg-sky-50 text-sky-800 border-sky-200",
    invertedCls: "bg-[#0a6ed1] text-white border-[#0a6ed1]"
  },
  APPROVED: {
    label: "Approved",
    cls: "bg-emerald-50 text-emerald-800 border-emerald-200",
    invertedCls: "bg-[#107e3e] text-white border-[#107e3e]"
  },
  REOPENED: {
    label: "Reopened",
    cls: "bg-orange-50 text-orange-800 border-orange-200",
    invertedCls: "bg-[#e9730c] text-white border-[#e9730c]"
  },
  CORRECTION_REQ: {
    label: "Correction Req.",
    cls: "bg-rose-50 text-rose-800 border-rose-200",
    invertedCls: "bg-[#bb0000] text-white border-[#bb0000]"
  }
};

export function StatusBadge({
  status,
  editedByApprover,
  inverted = false
}: {
  status: TimesheetStatus;
  editedByApprover?: boolean;
  inverted?: boolean;
}) {
  const cfg = STATUS_STYLES[status] ?? STATUS_STYLES.DRAFT;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold border ${
          inverted ? cfg.invertedCls : cfg.cls
        }`}
      >
        {cfg.label}
      </span>
      {editedByApprover && (
        <span className="inline-flex items-center rounded border border-purple-200 bg-purple-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-purple-800">
          Lead Edited
        </span>
      )}
    </span>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  const cfg =
    role === "ADMIN"
      ? { label: "Administrator", cls: "bg-rose-50 text-rose-800 border-rose-200" }
      : role === "APPROVER"
        ? { label: "Team Lead", cls: "bg-sky-50 text-sky-800 border-sky-200" }
        : { label: "Consultant", cls: "bg-slate-100 text-slate-700 border-slate-200" };
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-semibold ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

export function HoursWithPrecision({
  hours,
  unit = "h",
  className = ""
}: {
  hours: number;
  unit?: string;
  className?: string;
}) {
  const disp = formatDisplayHours(hours);
  return (
    <span
      title={disp.has3rd ? `Exact value: ${disp.exact} ${unit}` : undefined}
      className={`tabular-nums ${disp.has3rd ? "trc-third-dec cursor-help" : ""} ${className}`}
    >
      {disp.text}
      {unit ? ` ${unit}` : ""}
    </span>
  );
}

export function formatPeriodLabel(periodYm: string): string {
  const y = Number(periodYm.slice(0, 4));
  const m = Number(periodYm.slice(4, 6));
  const d = new Date(Date.UTC(y, m - 1, 1));
  return d.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function formatShortPeriod(periodYm: string): string {
  const y = Number(periodYm.slice(0, 4));
  const m = Number(periodYm.slice(4, 6));
  const d = new Date(Date.UTC(y, m - 1, 1));
  return d.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

export function formatCorrectionBadge(periodYm: string): string {
  return `Corr. ${formatShortPeriod(periodYm)}`;
}

export function formatCorrectionShort(periodYm: string): string {
  const y = Number(periodYm.slice(0, 4));
  const m = Number(periodYm.slice(4, 6));
  const d = new Date(Date.UTC(y, m - 1, 1));
  const mon = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  return `Corr. ${mon}`;
}

export function formatHours(h: number): string {
  const disp = formatDisplayHours(h);
  return Number.isInteger(h) && !disp.has3rd ? `${h} h` : `${disp.text} h`;
}

export function formatTimeHm(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatLocalDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}
