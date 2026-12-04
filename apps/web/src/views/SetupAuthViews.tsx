import type { HolidayCountry, InitialSetupCommand, ObjectTerminology } from "@taktsheet/core";
import { ArrowRight, CheckCircle2, Lock, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";

interface SetupProps {
  onCompleteSetup: (cmd: InitialSetupCommand) => Promise<void>;
}

export function FirstRunSetupView({ onCompleteSetup }: SetupProps) {
  const [companyName, setCompanyName] = useState("");
  const [holidayCountry, setHolidayCountry] = useState<HolidayCountry>("BE");
  const [primaryColor, setPrimaryColor] = useState("#025DA4");
  const [objectTerminology, setObjectTerminology] = useState<ObjectTerminology>("PROJECT_TASK");
  const [adminFullName, setAdminFullName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [includeStarterServiceCodes, setIncludeStarterServiceCodes] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onCompleteSetup({
        companyName,
        holidayCountry,
        primaryColor,
        logoDataUrl: null,
        objectTerminology,
        adminFullName,
        adminEmail,
        adminPassword,
        includeStarterServiceCodes
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-800 bg-white shadow-2xl">
        <div className="bg-slate-900 px-6 py-5 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl text-sm font-black text-white" style={{ backgroundColor: primaryColor }}>
              TS
            </div>
            <div>
              <h1 className="text-base font-bold">Welcome to TaktSheet Production Setup</h1>
              <p className="text-xs text-slate-400">Initialize your clean SQLite database and create the first FinOps Administrator.</p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6 text-xs">
          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-700">{error}</div>}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="font-semibold text-slate-700">Company / Organization Name</label>
              <input
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Acme Engineering NV"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Holiday Calendar</label>
              <select
                value={holidayCountry}
                onChange={(e) => setHolidayCountry(e.target.value as HolidayCountry)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
              >
                <option value="BE">Belgium (BE)</option>
                <option value="NL">Netherlands (NL)</option>
                <option value="FR">France (FR)</option>
                <option value="DE">Germany (DE)</option>
                <option value="US">United States (US)</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="font-semibold text-slate-700">Brand Accent Color</label>
              <div className="mt-1 flex items-center gap-2">
                {["#025DA4", "#4338CA", "#047857", "#1E293B", "#BE123C"].map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setPrimaryColor(hex)}
                    className={`h-7 w-7 rounded-full border-2 ${primaryColor === hex ? "border-slate-900 scale-110" : "border-transparent"}`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
            <div>
              <label className="font-semibold text-slate-700">Terminology</label>
              <select
                value={objectTerminology}
                onChange={(e) => setObjectTerminology(e.target.value as ObjectTerminology)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="PROJECT_TASK">Project &amp; Task</option>
                <option value="CLIENT_ENGAGEMENT">Client &amp; Engagement</option>
                <option value="FINOPS_ERP">Cost Centre &amp; Order</option>
              </select>
            </div>
          </div>

          <hr className="border-slate-100" />

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="font-semibold text-slate-700">Administrator Full Name</label>
              <input
                required
                value={adminFullName}
                onChange={(e) => setAdminFullName(e.target.value)}
                placeholder="Jane Doe"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Administrator Email</label>
              <input
                required
                type="email"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="admin@company.com"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="font-semibold text-slate-700">Administrator Password (min 8 characters)</label>
            <input
              required
              minLength={8}
              type="password"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="Create a strong password"
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>

          <label className="flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={includeStarterServiceCodes}
              onChange={(e) => setIncludeStarterServiceCodes(e.target.checked)}
            />
            Pre-load standard tariff codes (STD 1.0x, SAT 1.5x, SUN 2.0x, NGT 1.5x, ONC 0.0x)
          </label>

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
            style={{ backgroundColor: primaryColor }}
          >
            <CheckCircle2 className="h-4 w-4" />
            {busy ? "Initializing Workspace..." : "Initialize Production Workspace"}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
}

interface LoginProps {
  onLogin: (email: string, password: string) => Promise<void>;
}

export function ProductionLoginView({ onLogin }: LoginProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onLogin(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid credentials");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-slate-800 bg-white shadow-2xl">
        <div className="bg-slate-900 px-6 py-5 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#025DA4] text-xs font-black">TS</div>
            <div>
              <h1 className="text-base font-bold">Sign in to TaktSheet</h1>
              <p className="text-xs text-slate-400">Enterprise PO &amp; Contractor Time Governance</p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6 text-xs">
          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-700">{error}</div>}
          <div>
            <label className="font-semibold text-slate-700">Email</label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="font-semibold text-slate-700">Password</label>
            <input
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="btn-brand flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold"
          >
            <Lock className="h-3.5 w-3.5" />
            {busy ? "Signing in..." : "Sign In"}
          </button>
          <div className="flex items-center justify-center gap-1.5 pt-1 text-[11px] text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5" /> Signed HttpOnly session · Scrypt password hashing
          </div>
        </form>
      </div>
    </div>
  );
}
