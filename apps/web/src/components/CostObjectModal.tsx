import type { CostObject, OrgUnit } from "@taktsheet/core";
import { Search, X } from "lucide-react";
import { useMemo, useState } from "react";

interface Props {
  open: boolean;
  costObjects: CostObject[];
  orgUnits: OrgUnit[];
  userOrgUnitId: string;
  onSelect: (co: CostObject) => void;
  onClose: () => void;
}

type FilterTab = "ALL" | "MY_TEAM" | "PROJECT_TASK" | "COST_CENTRE_ORDER" | "INTERNAL_ORDER";

const TABS: { id: FilterTab; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "MY_TEAM", label: "My Team" },
  { id: "PROJECT_TASK", label: "Project + Task" },
  { id: "COST_CENTRE_ORDER", label: "Cost Centre + Order" },
  { id: "INTERNAL_ORDER", label: "Internal Order" }
];

export function CostObjectModal({ open, costObjects, orgUnits, userOrgUnitId, onSelect, onClose }: Props) {
  const [tab, setTab] = useState<FilterTab>("ALL");
  const [query, setQuery] = useState("");
  const [includeClosed, setIncludeClosed] = useState(false);

  const orgMap = useMemo(() => new Map(orgUnits.map((o) => [o.id, o.name])), [orgUnits]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return costObjects.filter((co) => {
      if (!includeClosed && co.status !== "ACTIVE") return false;
      if (tab === "MY_TEAM" && co.orgUnitId !== userOrgUnitId) return false;
      if (tab !== "ALL" && tab !== "MY_TEAM" && co.objectType !== tab) return false;
      if (q.length >= 2) {
        const hay = `${co.code} ${co.subCode} ${co.label} ${orgMap.get(co.orgUnitId) ?? ""}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [costObjects, includeClosed, orgMap, query, tab, userOrgUnitId]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-5 py-3.5 text-white">
          <div>
            <h3 className="text-sm font-semibold">Select Booking Object</h3>
            <p className="text-xs text-slate-300">Unified Value Help across active projects, cost centres and orders</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex flex-wrap gap-1.5">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  tab === t.id
                    ? "bg-[#025DA4] text-white shadow-xs"
                    : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search code, task, description or team (2+ chars)..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm focus:border-[#025DA4] focus:ring-2 focus:ring-[#025DA4]/20 focus:outline-none"
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={includeClosed}
                onChange={(e) => setIncludeClosed(e.target.checked)}
                className="rounded border-slate-300"
              />
              Show closed (test R4)
            </label>
          </div>
        </div>

        <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-slate-500">
              No matching booking objects found.
            </div>
          ) : (
            filtered.map((co) => (
              <button
                key={co.id}
                type="button"
                onClick={() => {
                  onSelect(co);
                  onClose();
                }}
                className="flex w-full items-center justify-between px-5 py-3 text-left transition hover:bg-sky-50/70"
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
                    {co.label} - <span className="text-slate-400">{orgMap.get(co.orgUnitId)}</span>
                  </div>
                </div>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  {co.objectType.replace(/_/g, " ")}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
