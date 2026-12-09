import {
  BOHAN_LICENSING_CONTACT,
  COMMERCIAL_FEATURE_LABELS,
  DEFAULT_TENANT_ID,
  type BootstrapPayload,
  type LicenseFeature,
  type StorageAdapter
} from "@taktsheet/core";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Lock,
  Mail,
  Scale,
  ShieldCheck
} from "lucide-react";
import { useState } from "react";

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  onRefreshBootstrap: () => Promise<void>;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

const ALL_FEATURES = Object.keys(COMMERCIAL_FEATURE_LABELS) as LicenseFeature[];

export function LicenseView({ adapter, bootstrap, actorId, onRefreshBootstrap, onToast }: Props) {
  const [keyInput, setKeyInput] = useState("");
  const [busy, setBusy] = useState(false);

  const lic = bootstrap.licenseStatus;
  const isCommercial = lic.state === "VALID_COMMERCIAL";

  const handleActivate = async () => {
    setBusy(true);
    try {
      const result = await adapter.activateLicenseKey(DEFAULT_TENANT_ID, keyInput, actorId);
      await onRefreshBootstrap();
      setKeyInput("");
      onToast(result.message, result.state === "VALID_COMMERCIAL" ? "success" : "info");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Invalid license key", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRevertCommunity = async () => {
    setBusy(true);
    try {
      await adapter.activateLicenseKey(DEFAULT_TENANT_ID, "", actorId);
      await onRefreshBootstrap();
      onToast("Reverted workspace to Community Edition (GNU AGPLv3).", "info");
    } finally {
      setBusy(false);
    }
  };

  const mailtoHref = `mailto:${BOHAN_LICENSING_CONTACT.email}?subject=${encodeURIComponent(
    `TaktSheet Commercial License Request - ${bootstrap.tenant.name}`
  )}&body=${encodeURIComponent(
    `Hello Rien / Bohan VOF,\n\nWe would like to request a TaktSheet Commercial License quote.\n\nOrganization: ${bootstrap.tenant.name}\nEstimated Active Seats: ${lic.activeSeats}\nInterested Modules: [White-Label / Entra ID SSO / M365 Zero-DB / ERP Net-Delta Connectors]\n\nBest regards,`
  )}`;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">License, Compliance &amp; Commercial Plan</h1>
        <p className="text-xs text-slate-500">
          Dual-licensed under <strong>GNU AGPLv3</strong> (Community Edition) and <strong>Bohan VOF Commercial License</strong> with offline Ed25519 cryptographic key verification.
        </p>
      </div>

      {/* Active License Status Card */}
      <div
        className={`rounded-2xl border p-5 shadow-2xs ${
          isCommercial
            ? "border-emerald-200 bg-emerald-50/50"
            : lic.state === "EXPIRED" || lic.state === "SEAT_LIMIT_EXCEEDED"
              ? "border-rose-200 bg-rose-50/50"
              : "border-slate-200 bg-white"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-xl ${
                isCommercial ? "bg-emerald-600 text-white" : "bg-slate-900 text-white"
              }`}
            >
              {isCommercial ? <Award className="h-5 w-5" /> : <Scale className="h-5 w-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">{lic.licenseType}</h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    isCommercial
                      ? "bg-emerald-100 text-emerald-800"
                      : lic.state === "COMMUNITY_AGPL"
                        ? "bg-slate-100 text-slate-700"
                        : "bg-rose-100 text-rose-700"
                  }`}
                >
                  {lic.state === "VALID_COMMERCIAL"
                    ? "Valid commercial"
                    : lic.state === "COMMUNITY_AGPL"
                      ? "Community AGPL"
                      : lic.state.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                </span>
              </div>
              <p className="mt-1 max-w-2xl text-xs text-slate-600">{lic.message}</p>

              {lic.payload && (
                <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-700">
                  <span>
                    Licensee: <strong>{lic.payload.customer}</strong>
                  </span>
                  <span>
                    License ID: <code className="font-mono font-semibold">{lic.payload.licenseId}</code>
                  </span>
                  <span>
                    Seats: <strong>{lic.activeSeats} / {lic.payload.maxSeats}</strong>
                  </span>
                  <span>
                    Valid until: <strong className="font-mono">{lic.payload.expiresAt}</strong>
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-500">Active Users</div>
            <div className="tabular-nums text-2xl font-bold text-slate-900">
              {lic.activeSeats}
              {lic.maxSeats ? <span className="text-sm font-normal text-slate-400"> / {lic.maxSeats}</span> : ""}
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Offline License Key Activation */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-7">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-brand" />
            <h3 className="text-sm font-semibold text-slate-900">Activate Signed Bohan VOF License Key (Offline Ed25519)</h3>
          </div>
          <p className="text-xs text-slate-500">
            Keys are verified 100% locally using Bohan VOF’s embedded Ed25519 public key. Zero internet call-home required, compatible with air-gapped enterprise servers. You can also set <code>TAKTSHEET_LICENSE_KEY</code> in your server <code>.env</code>.
          </p>

          <textarea
            rows={3}
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="Paste TAKTSHEET-V1.<payload>.<signature> issued by Bohan VOF…"
            className="w-full rounded-xl border border-slate-200 p-3 font-mono text-xs focus:border-slate-400 focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            {lic.payload ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleRevertCommunity}
                className="whitespace-nowrap text-xs font-medium text-slate-500 hover:text-rose-600"
              >
                Clear commercial key (revert to AGPLv3)
              </button>
            ) : (
              <span className="text-[11px] text-slate-400">Tampered or unsigned keys are rejected cryptographically.</span>
            )}

            <button
              type="button"
              disabled={busy || !keyInput.trim()}
              onClick={handleActivate}
              className="btn-brand inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-40"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Verify &amp; Activate Key
            </button>
          </div>

          {/* Commercial Features Matrix */}
          <div className="pt-2">
            <div className="mb-2 text-xs font-semibold text-slate-700">Enterprise Module Entitlements</div>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {ALL_FEATURES.map((feat) => {
                const unlocked = lic.unlockedFeatures.includes(feat);
                const info = COMMERCIAL_FEATURE_LABELS[feat];
                return (
                  <div key={feat} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{info.title}</div>
                      <div className="text-[11px] text-slate-500">{info.description}</div>
                    </div>
                    {unlocked ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" /> Unlocked
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                        <Lock className="h-3 w-3" /> Commercial
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bohan VOF Contact & Legal Disclaimer */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-slate-800 bg-sidebar-dark p-5 text-white shadow-sm">
            <h3 className="text-base font-semibold">Request a Commercial License from {BOHAN_LICENSING_CONTACT.company}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              Need closed-source modifications, SaaS/resale rights, white-label attribution removal, Microsoft Entra ID SSO, M365 SharePoint Zero-DB, or SAP/Odoo/Exact Net-Delta ERP connectors?
            </p>

            <div className="mt-4 space-y-2">
              <a
                href={mailtoHref}
                className="btn-brand flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
              >
                <Mail className="h-3.5 w-3.5" />
                Email {BOHAN_LICENSING_CONTACT.email}
              </a>
              <a
                href={BOHAN_LICENSING_CONTACT.linkedin}
                target="_blank"
                rel="noreferrer"
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Connect with {BOHAN_LICENSING_CONTACT.owner} on LinkedIn
              </a>
            </div>
          </div>

          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Legal Notice &amp; Disclaimer
            </div>
            <p className="leading-relaxed text-amber-900">
              TaktSheet is provided &quot;AS IS&quot; under GNU AGPLv3 without warranty of any kind. It is a deterministic governance and calculation ledger, not legal, tax, or payroll advice. Organizations remain solely responsible for verifying exported hours and overtime multipliers against local labor law and statutory accounting standards.
            </p>
            <p className="text-[11px] text-amber-800">
              Copyright 2026 {BOHAN_LICENSING_CONTACT.owner} ({BOHAN_LICENSING_CONTACT.company}). Commercial use beyond GNU AGPLv3 obligations requires a signed commercial license key.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
