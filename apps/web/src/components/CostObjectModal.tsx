import type { CostObject, OrgUnit } from "@taktsheet/core";
import { Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

interface Props {
  open: boolean;
  costObjects: CostObject[];
  orgUnits: OrgUnit[];
  userOrgUnitId: string;
  onSelect: (co: CostObject) => void;
  onClose: () => void;
}

type FilterTab = "ALL" | "MY_TEAM" | "PROJECT_TASK" | "CLIENT_ENGAGEMENT" | "COST_CENTRE_ORDER" | "INTERNAL_ORDER";

const TABS: { id: FilterTab; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "MY_TEAM", label: "My Team" },
  { id: "PROJECT_TASK", label: "Project & Task" },
  { id: "CLIENT_ENGAGEMENT", label: "Client Engagement" },
  { id: "COST_CENTRE_ORDER", label: "Cost Centre" },
  { id: "INTERNAL_ORDER", label: "Internal Order" }
];

export function CostObjectModal({ open, costObjects, orgUnits, userOrgUnitId, onSelect, onClose }: Props) {
  const [tab, setTab] = useState<FilterTab>("ALL");
  const [query, setQuery] = useState("");
  const [includeClosed, setIncludeClosed] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  const orgMap = useMemo(() => new Map(orgUnits.map((o) => [o.id, o.name])), [orgUnits]);

  const filtered = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return costObjects.filter((co) => {
      if (!includeClosed && co.status !== "ACTIVE") return false;
      if (tab === "MY_TEAM" && co.orgUnitId !== userOrgUnitId) return false;
      if (tab !== "ALL" && tab !== "MY_TEAM" && co.objectType !== tab) return false;
      if (tokens.length > 0) {
        const hay = [
          co.code,
          co.subCode,
          co.label,
          co.objectType,
          co.objectType.replace(/_/g, " "),
          orgMap.get(co.orgUnitId) ?? ""
        ]
          .join(" ")
          .toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      }
      return true;
    });
  }, [costObjects, includeClosed, orgMap, query, tab, userOrgUnitId]);

  useEffect(() => {
    if (open) {
      setTab("ALL");
      setQuery("");
      setIncludeClosed(false);
      setActiveIdx(0);
    }
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, tab, includeClosed]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => (filtered.length === 0 ? 0 : Math.min(i + 1, filtered.length - 1)));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => Math.max(i - 1, 0));
      } else if (e.key === "Enter" && filtered[activeIdx]) {
        e.preventDefault();
        onSelect(filtered[activeIdx]);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, filtered, activeIdx, onSelect, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-20 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Select Booking Object"
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Multi-token search by code, sub-code, project, type or team (e.g. PRJ api)..."
            aria-label="Search booking objects"
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            <input
              type="checkbox"
              checked={includeClosed}
              onChange={(e) => setIncludeClosed(e.target.checked)}
              className="rounded border-slate-300"
            />
            Closed
          </label>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close booking object picker"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1 border-b border-slate-100 bg-slate-50/80 px-4 py-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                tab === t.id
                  ? "btn-brand shadow-2xs"
                  : "text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-slate-500">
              No matching booking objects found.
            </div>
          ) : (
            filtered.map((co, idx) => (
              <button
                key={co.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onSelect(co);
                  onClose();
                }}
                className={`flex w-full items-center justify-between px-5 py-3 text-left transition ${
                  idx === activeIdx ? "bg-brand-soft" : "hover:bg-slate-50"
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900">
                      {co.code}
                      {co.subCode ? ` / ${co.subCode}` : ""}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        co.status === "ACTIVE"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {co.status}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-600">
                    {co.label} <span className="text-slate-400">· {orgMap.get(co.orgUnitId)}</span>
                  </div>
                </div>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  {co.objectType.replace(/_/g, " ")}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[10px] text-slate-500">
          <span>Use Up / Down arrows and Enter to select</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
}
