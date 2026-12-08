import type { TimesheetStatus } from "@taktsheet/core";

const STATUS_STYLES: Record<TimesheetStatus, { label: string; cls: string }> = {
  DRAFT: { label: "Draft", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  RELEASED: { label: "Released", cls: "bg-sky-50 text-sky-800 border-sky-200" },
  APPROVED: { label: "Approved", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  REOPENED: { label: "Reopened", cls: "bg-orange-50 text-orange-800 border-orange-200" },
  CORRECTION_REQ: { label: "Correction Req.", cls: "bg-rose-50 text-rose-800 border-rose-200" }
};

export function StatusBadge({
  status,
  editedByApprover
}: {
  status: TimesheetStatus;
  editedByApprover?: boolean;
}) {
  const cfg = STATUS_STYLES[status] ?? STATUS_STYLES.DRAFT;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${cfg.cls}`}>
        {cfg.label}
      </span>
      {editedByApprover && (
        <span className="inline-flex items-center rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-[11px] font-medium text-purple-800">
          Lead Edited
        </span>
      )}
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
  return Number.isInteger(h) ? `${h} h` : `${h.toFixed(2)} h`;
}

export function formatTimeHm(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
