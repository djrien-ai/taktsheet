import {
  DEFAULT_TENANT_ID,
  type BootstrapPayload,
  type CostObject,
  type CostObjectType,
  type OrgUnit,
  type Role,
  type ServiceCode,
  type StorageAdapter,
  type User
} from "@taktsheet/core";
import { Building2, FolderKanban, Plus, Save, Tag, Trash2, Users } from "lucide-react";
import { useState } from "react";

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  onRefreshBootstrap: () => Promise<void>;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

type MasterTab = "USERS" | "TEAMS" | "OBJECTS" | "TARIFFS";

export function MasterDataView({ adapter, bootstrap, actorId, onRefreshBootstrap, onToast }: Props) {
  const [tab, setTab] = useState<MasterTab>("USERS");
  const [busy, setBusy] = useState(false);

  // User form state
  const [editUserId, setEditUserId] = useState("");
  const [uEmpId, setUEmpId] = useState("");
  const [uName, setUName] = useState("");
  const [uEmail, setUEmail] = useState("");
  const [uOrgId, setUOrgId] = useState(bootstrap.orgUnits[0]?.id ?? "");
  const [uRoles, setURoles] = useState<Role[]>(["CONSULTANT"]);
  const [uActive, setUActive] = useState(true);
  const [uPassword, setUPassword] = useState("");

  // Team form state
  const [editOrgId, setEditOrgId] = useState("");
  const [oCode, setOCode] = useState("");
  const [oName, setOName] = useState("");
  const [oMgrId, setOMgrId] = useState(bootstrap.users[0]?.id ?? "");

  // Cost Object form state
  const [editCoId, setEditCoId] = useState("");
  const [coType, setCoType] = useState<CostObjectType>("PROJECT_TASK");
  const [coCode, setCoCode] = useState("");
  const [coSub, setCoSub] = useState("");
  const [coLabel, setCoLabel] = useState("");
  const [coOrgId, setCoOrgId] = useState(bootstrap.orgUnits[0]?.id ?? "");
  const [coStatus, setCoStatus] = useState<"ACTIVE" | "CLOSED">("ACTIVE");

  // Service Code form state
  const [editScId, setEditScId] = useState("");
  const [scCode, setScCode] = useState("");
  const [scLabel, setScLabel] = useState("");
  const [scWeight, setScWeight] = useState("1.0");
  const [scActive, setScActive] = useState(true);

  const orgMap = new Map(bootstrap.orgUnits.map((o) => [o.id, o.name]));
  const userMap = new Map(bootstrap.users.map((u) => [u.id, u.fullName]));

  const toggleRole = (role: Role) => {
    setURoles((prev) =>
      prev.includes(role) ? (prev.length > 1 ? prev.filter((r) => r !== role) : prev) : [...prev, role]
    );
  };

  const handleSaveUser = async () => {
    if (!uName.trim() || !uEmpId.trim() || !uEmail.trim()) {
      onToast("Employee ID, full name, and email are required.", "error");
      return;
    }
    setBusy(true);
    try {
      const payload: User = {
        id: editUserId,
        tenantId: DEFAULT_TENANT_ID,
        externalEmpId: uEmpId.trim(),
        fullName: uName.trim(),
        email: uEmail.trim(),
        orgUnitId: uOrgId || bootstrap.orgUnits[0]?.id || "org-main",
        roles: uRoles,
        active: uActive
      };
      await adapter.upsertUser(payload, actorId, uPassword || undefined);
      await onRefreshBootstrap();
      setEditUserId("");
      setUEmpId("");
      setUName("");
      setUEmail("");
      setUPassword("");
      setURoles(["CONSULTANT"]);
      setUActive(true);
      onToast("User master record saved.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to save user", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOrg = async () => {
    if (!oCode.trim() || !oName.trim()) {
      onToast("Team code and name are required.", "error");
      return;
    }
    setBusy(true);
    try {
      const payload: OrgUnit = {
        id: editOrgId,
        tenantId: DEFAULT_TENANT_ID,
        code: oCode.trim().toUpperCase(),
        name: oName.trim(),
        managerUserId: oMgrId || bootstrap.users[0]?.id || ""
      };
      await adapter.upsertOrgUnit(payload, actorId);
      await onRefreshBootstrap();
      setEditOrgId("");
      setOCode("");
      setOName("");
      onToast("Team saved.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to save team", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOrg = async (id: string) => {
    setBusy(true);
    try {
      await adapter.deleteOrgUnit(DEFAULT_TENANT_ID, id, actorId);
      await onRefreshBootstrap();
      onToast("Team removed.", "info");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Delete failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCo = async () => {
    if (!coCode.trim() || !coLabel.trim()) {
      onToast("Code and description are required.", "error");
      return;
    }
    setBusy(true);
    try {
      const payload: CostObject = {
        id: editCoId,
        tenantId: DEFAULT_TENANT_ID,
        objectType: coType,
        code: coCode.trim().toUpperCase(),
        subCode: coSub.trim().toUpperCase(),
        label: coLabel.trim(),
        orgUnitId: coOrgId || bootstrap.orgUnits[0]?.id || "",
        status: coStatus,
        validFrom: "2026-01-01",
        validTo: "2028-12-31"
      };
      await adapter.upsertCostObject(payload, actorId);
      await onRefreshBootstrap();
      setEditCoId("");
      setCoCode("");
      setCoSub("");
      setCoLabel("");
      setCoStatus("ACTIVE");
      onToast("Booking object saved.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to save booking object", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSc = async () => {
    const w = Number(scWeight.replace(",", "."));
    if (!scCode.trim() || !scLabel.trim() || Number.isNaN(w) || w < 0) {
      onToast("Provide a valid code, label, and non-negative PO weight multiplier.", "error");
      return;
    }
    setBusy(true);
    try {
      const payload: ServiceCode = {
        id: editScId,
        tenantId: DEFAULT_TENANT_ID,
        code: scCode.trim().toUpperCase(),
        label: scLabel.trim(),
        poWeight: w,
        sortOrder: editScId ? (bootstrap.serviceCodes.find((s) => s.id === editScId)?.sortOrder ?? 9) : bootstrap.serviceCodes.length + 1,
        active: scActive
      };
      await adapter.upsertServiceCode(payload, actorId);
      await onRefreshBootstrap();
      setEditScId("");
      setScCode("");
      setScLabel("");
      setScWeight("1.0");
      setScActive(true);
      onToast("Tariff code saved.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to save tariff code", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Master Data</h1>
          <p className="text-xs text-slate-500">
            Configure your organization’s users, teams, booking objects, and PO tariff weight multipliers.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-semibold shadow-2xs">
          {(
            [
              { id: "USERS", label: `Users (${bootstrap.users.length})`, icon: Users },
              { id: "TEAMS", label: `Teams (${bootstrap.orgUnits.length})`, icon: Building2 },
              { id: "OBJECTS", label: `Booking Objects (${bootstrap.costObjects.length})`, icon: FolderKanban },
              { id: "TARIFFS", label: `Tariff Codes (${bootstrap.serviceCodes.length})`, icon: Tag }
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  tab === t.id ? "btn-brand shadow-2xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* USERS TAB */}
      {tab === "USERS" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                {editUserId ? "Edit User" : "Add User / Consultant"}
              </h2>
              {editUserId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditUserId("");
                    setUEmpId("");
                    setUName("");
                    setUEmail("");
                    setUOrgId(bootstrap.orgUnits[0]?.id ?? "");
                    setURoles(["CONSULTANT"]);
                    setUActive(true);
                    setUPassword("");
                  }}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="space-y-2.5 text-xs">
              <div>
                <label className="font-medium text-slate-600">Employee ID</label>
                <input
                  value={uEmpId}
                  onChange={(e) => setUEmpId(e.target.value)}
                  placeholder="EXT-1007"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono focus:border-slate-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="font-medium text-slate-600">Full Name</label>
                <input
                  value={uName}
                  onChange={(e) => setUName(e.target.value)}
                  placeholder="Sarah Janssens"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 focus:border-slate-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="font-medium text-slate-600">Email</label>
                <input
                  type="email"
                  value={uEmail}
                  onChange={(e) => setUEmail(e.target.value)}
                  placeholder="sarah@company.com"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 focus:border-slate-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="font-medium text-slate-600">Team</label>
                <select
                  value={uOrgId}
                  onChange={(e) => setUOrgId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  {bootstrap.orgUnits.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-medium text-slate-600">Roles</label>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {(["CONSULTANT", "APPROVER", "ADMIN"] as Role[]).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => toggleRole(r)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                        uRoles.includes(r)
                          ? "border-brand-soft bg-brand-soft text-brand"
                          : "border-slate-200 bg-white text-slate-500"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="font-medium text-slate-600">Password (optional for Production login)</label>
                <input
                  type="password"
                  value={uPassword}
                  onChange={(e) => setUPassword(e.target.value)}
                  placeholder="Leave blank to keep unchanged"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 focus:border-slate-400 focus:outline-none"
                />
              </div>
              <label className="flex items-center gap-2 pt-1 font-medium text-slate-700">
                <input type="checkbox" checked={uActive} onChange={(e) => setUActive(e.target.checked)} />
                Active account (counts toward seat limit)
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveUser}
                className="btn-brand mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-xs font-semibold"
              >
                {editUserId ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {editUserId ? "Update User" : "Create User"}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs lg:col-span-8">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">User</th>
                  <th className="px-4 py-3 font-semibold">Team</th>
                  <th className="px-4 py-3 font-semibold">Roles</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bootstrap.users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{u.fullName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {u.externalEmpId} · {u.email}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{orgMap.get(u.orgUnitId) ?? "-"}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {u.roles.map((r) => (
                          <span key={r} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                            {r}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          u.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {u.active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditUserId(u.id);
                          setUEmpId(u.externalEmpId);
                          setUName(u.fullName);
                          setUEmail(u.email);
                          setUOrgId(u.orgUnitId);
                          setURoles(u.roles);
                          setUActive(u.active);
                          setUPassword("");
                        }}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TEAMS TAB */}
      {tab === "TEAMS" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">{editOrgId ? "Edit Team" : "Add Team / Org Unit"}</h2>
              {editOrgId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditOrgId("");
                    setOCode("");
                    setOName("");
                    setOMgrId(bootstrap.users[0]?.id ?? "");
                  }}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Cancel
                </button>
              )}
            </div>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="font-medium text-slate-600">Team Code</label>
                <input
                  value={oCode}
                  onChange={(e) => setOCode(e.target.value.toUpperCase())}
                  placeholder="FINOPS"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="font-medium text-slate-600">Team Name</label>
                <input
                  value={oName}
                  onChange={(e) => setOName(e.target.value)}
                  placeholder="Enterprise Architecture"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="font-medium text-slate-600">Team Lead / Manager</label>
                <select
                  value={oMgrId}
                  onChange={(e) => setOMgrId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  {bootstrap.users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveOrg}
                className="btn-brand mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-xs font-semibold"
              >
                <Save className="h-3.5 w-3.5" /> {editOrgId ? "Update Team" : "Create Team"}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs lg:col-span-8">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Code</th>
                  <th className="px-4 py-3 font-semibold">Team Name</th>
                  <th className="px-4 py-3 font-semibold">Manager</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bootstrap.orgUnits.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="font-mono px-4 py-2.5 font-semibold text-slate-900">{o.code}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{o.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{userMap.get(o.managerUserId) ?? "-"}</td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditOrgId(o.id);
                            setOCode(o.code);
                            setOName(o.name);
                            setOMgrId(o.managerUserId);
                          }}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete team ${o.name}`}
                          disabled={bootstrap.orgUnits.length <= 1}
                          onClick={() => {
                            if (window.confirm(`Delete team "${o.name}" (${o.code})?`)) {
                              void handleDeleteOrg(o.id);
                            }
                          }}
                          className="rounded-lg border border-rose-200 p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* BOOKING OBJECTS TAB */}
      {tab === "OBJECTS" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                {editCoId ? "Edit Booking Object" : "Add Booking Object"}
              </h2>
              {editCoId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditCoId("");
                    setCoType("PROJECT_TASK");
                    setCoCode("");
                    setCoSub("");
                    setCoLabel("");
                    setCoOrgId(bootstrap.orgUnits[0]?.id ?? "");
                    setCoStatus("ACTIVE");
                  }}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Cancel
                </button>
              )}
            </div>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="font-medium text-slate-600">Object Type</label>
                <select
                  value={coType}
                  onChange={(e) => setCoType(e.target.value as CostObjectType)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <option value="PROJECT_TASK">Project + Task</option>
                  <option value="CLIENT_ENGAGEMENT">Client + Engagement</option>
                  <option value="COST_CENTRE_ORDER">Cost Centre + Order</option>
                  <option value="INTERNAL_ORDER">Internal Order</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-medium text-slate-600">Primary Code</label>
                  <input
                    value={coCode}
                    onChange={(e) => setCoCode(e.target.value.toUpperCase())}
                    placeholder="PRJ-6000"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="font-medium text-slate-600">Sub-Code</label>
                  <input
                    value={coSub}
                    onChange={(e) => setCoSub(e.target.value.toUpperCase())}
                    placeholder="BUILD"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="font-medium text-slate-600">Description</label>
                <input
                  value={coLabel}
                  onChange={(e) => setCoLabel(e.target.value)}
                  placeholder="Cloud Data Platform Migration"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-medium text-slate-600">Owning Team</label>
                  <select
                    value={coOrgId}
                    onChange={(e) => setCoOrgId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2"
                  >
                    {bootstrap.orgUnits.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-medium text-slate-600">Status</label>
                  <select
                    value={coStatus}
                    onChange={(e) => setCoStatus(e.target.value as "ACTIVE" | "CLOSED")}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="CLOSED">CLOSED</option>
                  </select>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveCo}
                className="btn-brand mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-xs font-semibold"
              >
                <Save className="h-3.5 w-3.5" /> {editCoId ? "Update Object" : "Create Object"}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs lg:col-span-8">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Code</th>
                  <th className="px-4 py-3 font-semibold">Description</th>
                  <th className="px-4 py-3 font-semibold">Type</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bootstrap.costObjects.map((co) => (
                  <tr key={co.id} className="hover:bg-slate-50/70">
                    <td className="font-mono px-4 py-2.5 font-semibold text-slate-900">
                      {co.code}
                      {co.subCode ? ` / ${co.subCode}` : ""}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-800">{co.label}</div>
                      <div className="text-[11px] text-slate-400">{orgMap.get(co.orgUnitId)}</div>
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">{co.objectType.replace(/_/g, " ")}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          co.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {co.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditCoId(co.id);
                          setCoType(co.objectType);
                          setCoCode(co.code);
                          setCoSub(co.subCode);
                          setCoLabel(co.label);
                          setCoOrgId(co.orgUnitId);
                          setCoStatus(co.status);
                        }}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TARIFF / SERVICE CODES TAB */}
      {tab === "TARIFFS" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                {editScId ? "Edit Tariff Code" : "Add Tariff / Service Code"}
              </h2>
              {editScId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditScId("");
                    setScCode("");
                    setScLabel("");
                    setScWeight("1.0");
                    setScActive(true);
                  }}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Cancel
                </button>
              )}
            </div>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="font-medium text-slate-600">Short Code</label>
                <input
                  value={scCode}
                  onChange={(e) => setScCode(e.target.value.toUpperCase())}
                  placeholder="URG"
                  maxLength={8}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="font-medium text-slate-600">Label</label>
                <input
                  value={scLabel}
                  onChange={(e) => setScLabel(e.target.value)}
                  placeholder="Urgent Weekend Callout"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="font-medium text-slate-600">PO Budget Weight Multiplier (e.g. 1.0, 1.5, 2.0, 0.0)</label>
                <input
                  value={scWeight}
                  onChange={(e) => setScWeight(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                />
              </div>
              <label className="flex items-center gap-2 pt-1 font-medium text-slate-700">
                <input type="checkbox" checked={scActive} onChange={(e) => setScActive(e.target.checked)} />
                Active in Consultant dropdown
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveSc}
                className="btn-brand mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-xs font-semibold"
              >
                <Save className="h-3.5 w-3.5" /> {editScId ? "Update Tariff" : "Create Tariff"}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs lg:col-span-8">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Code</th>
                  <th className="px-4 py-3 font-semibold">Label</th>
                  <th className="px-4 py-3 text-right font-semibold">PO Multiplier</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bootstrap.serviceCodes.map((sc) => (
                  <tr key={sc.id} className="hover:bg-slate-50/70">
                    <td className="font-mono px-4 py-2.5 font-bold text-slate-900">{sc.code}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-700">{sc.label}</td>
                    <td className="tabular-nums px-4 py-2.5 text-right font-semibold text-brand">
                      {sc.poWeight.toFixed(2)}x
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          sc.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {sc.active ? "Active" : "Disabled"}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditScId(sc.id);
                          setScCode(sc.code);
                          setScLabel(sc.label);
                          setScWeight(String(sc.poWeight));
                          setScActive(sc.active);
                        }}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
