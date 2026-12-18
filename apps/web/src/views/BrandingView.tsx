import {
  DEFAULT_TENANT_ID,
  type BootstrapPayload,
  type HolidayCountry,
  type ObjectTerminology,
  type SidebarStyle,
  type StorageAdapter
} from "@taktsheet/core";
import { Check, ImagePlus, Palette, Save, Trash2 } from "lucide-react";
import { useState, type ChangeEvent } from "react";

interface Props {
  adapter: StorageAdapter;
  bootstrap: BootstrapPayload;
  actorId: string;
  onRefreshBootstrap: () => Promise<void>;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

const THEME_PRESETS = [
  { name: "Cobalt", hex: "#025DA4" },
  { name: "Indigo", hex: "#4338CA" },
  { name: "Emerald", hex: "#047857" },
  { name: "Obsidian", hex: "#1E293B" },
  { name: "Crimson", hex: "#BE123C" },
  { name: "Amber", hex: "#B45309" }
];

function contrastRatioAgainstWhite(hex: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return 21;
  const toLin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * toLin(parseInt(m[1], 16)) + 0.7152 * toLin(parseInt(m[2], 16)) + 0.0722 * toLin(parseInt(m[3], 16));
  return (1.0 + 0.05) / (lum + 0.05);
}

export function BrandingView({ adapter, bootstrap, actorId, onRefreshBootstrap, onToast }: Props) {
  const [companyName, setCompanyName] = useState(bootstrap.tenant.name);
  const [country, setCountry] = useState<HolidayCountry>(bootstrap.tenant.holidayCountry);
  const [primaryColor, setPrimaryColor] = useState(bootstrap.tenant.branding.primaryColor);
  const [sidebarStyle, setSidebarStyle] = useState<SidebarStyle>(bootstrap.tenant.branding.sidebarStyle);
  const [terminology, setTerminology] = useState<ObjectTerminology>(bootstrap.tenant.branding.objectTerminology);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(bootstrap.tenant.branding.logoDataUrl);
  const [busy, setBusy] = useState(false);

  const handleLogoFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      onToast("Logo image must be under 512 KB (PNG, SVG, or JPG).", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setLogoDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    setBusy(true);
    try {
      await adapter.updateTenant(
        DEFAULT_TENANT_ID,
        {
          name: companyName.trim() || bootstrap.tenant.name,
          holidayCountry: country,
          defaultLocale: bootstrap.tenant.defaultLocale,
          branding: {
            logoDataUrl,
            primaryColor,
            sidebarStyle,
            objectTerminology: terminology
          }
        },
        actorId
      );
      await onRefreshBootstrap();
      onToast("Company branding, logo, and theme updated live across the workspace.", "success");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Failed to save branding", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Branding &amp; Theme Studio</h1>
          <p className="text-xs text-slate-500">
            Customize your organization’s logo, accent color, sidebar appearance, and regional holiday calendar.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={handleSave}
          className="btn-brand inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold shadow-xs"
        >
          <Save className="h-3.5 w-3.5" /> Save &amp; Apply Theme
        </button>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left Configuration Column */}
        <div className="space-y-5 lg:col-span-7">
          {/* Identity & Logo */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Organization Identity &amp; Logo</h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-600">Company / Workspace Name</label>
                <input
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium focus:border-slate-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Public Holiday Calendar</label>
                <select
                  value={country}
                  onChange={(e) => setCountry(e.target.value as HolidayCountry)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  <option value="BE">Belgium (BE)</option>
                  <option value="NL">Netherlands (NL)</option>
                  <option value="FR">France (FR)</option>
                  <option value="DE">Germany (DE)</option>
                  <option value="US">United States (US)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600">Company Logo (Sidebar Header &amp; A4 PDF Reports)</label>
              <div className="mt-2 flex flex-wrap items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                  {logoDataUrl ? (
                    <img src={logoDataUrl} alt="Company Logo" className="h-full w-full object-contain p-1.5" />
                  ) : (
                    <span className="text-xs font-bold text-slate-400">No Logo</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    <ImagePlus className="h-3.5 w-3.5" />
                    Upload PNG / SVG / JPG
                    <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" onChange={handleLogoFile} className="hidden" />
                  </label>
                  {logoDataUrl && (
                    <button
                      type="button"
                      onClick={() => setLogoDataUrl(null)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Color Theme & Sidebar Style */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-brand" />
              <h2 className="text-sm font-semibold text-slate-900">Color Theme &amp; Workspace Style</h2>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600">Primary Brand Color</label>
              <div className="mt-2 flex flex-wrap items-center gap-2.5">
                {THEME_PRESETS.map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    onClick={() => setPrimaryColor(preset.hex)}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      primaryColor.toLowerCase() === preset.hex.toLowerCase()
                        ? "border-slate-900 bg-slate-50 shadow-2xs"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <span className="flex h-4 w-4 items-center justify-center rounded-full" style={{ backgroundColor: preset.hex }}>
                      {primaryColor.toLowerCase() === preset.hex.toLowerCase() && <Check className="h-2.5 w-2.5 text-white" />}
                    </span>
                    {preset.name}
                  </button>
                ))}

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">
                  Custom
                  <input
                    type="color"
                    value={primaryColor}
                    onChange={(e) => setPrimaryColor(e.target.value)}
                    className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span className="font-mono text-[11px]">{primaryColor.toUpperCase()}</span>
                </label>
              </div>
              {contrastRatioAgainstWhite(primaryColor) < 4.5 && (
                <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-900">
                  Low contrast ({contrastRatioAgainstWhite(primaryColor).toFixed(1)}:1 against white). Pick a darker shade (4.5:1+ recommended) so white button labels stay crisp.
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-600">Header Appearance</label>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(["DARK", "LIGHT"] as SidebarStyle[]).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => setSidebarStyle(style)}
                      className={`rounded-lg border px-3 py-2.5 text-left text-xs font-semibold transition ${
                        sidebarStyle === style ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white hover:bg-slate-50"
                      }`}
                    >
                      <div>{style === "DARK" ? "Brand Color Header" : "Clean Light Header"}</div>
                      <div className="mt-0.5 text-[11px] font-normal text-slate-500">
                        {style === "DARK" ? "Executive brand top navigation bar" : "Crisp white top bar with brand accents"}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600">Booking Object Terminology</label>
                <select
                  value={terminology}
                  onChange={(e) => setTerminology(e.target.value as ObjectTerminology)}
                  className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium"
                >
                  <option value="PROJECT_TASK">Project &amp; Task (Engineering / IT)</option>
                  <option value="CLIENT_ENGAGEMENT">Client &amp; Engagement (Consultancy / Agency)</option>
                  <option value="FINOPS_ERP">Cost Centre &amp; Order (Enterprise FinOps)</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Live Brand Preview Card */}
        <div className="lg:col-span-5">
          <div className="sticky top-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-600">
              Live Workspace &amp; Header Preview
            </div>
            <div className="flex h-64">
              <div
                className={`flex w-44 flex-col justify-between p-4 ${
                  sidebarStyle === "DARK" ? "bg-sidebar-dark text-white" : "border-r border-slate-200 bg-white text-slate-900"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  {logoDataUrl ? (
                    <img src={logoDataUrl} alt="Logo" className="h-8 w-8 rounded-lg bg-white object-contain p-0.5" />
                  ) : (
                    <div
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-xs font-semibold text-white"
                      style={{ backgroundColor: primaryColor }}
                    >
                      {companyName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold">{companyName || "Workspace"}</div>
                    <div className="text-[10px] opacity-60">FinOps Ledger</div>
                  </div>
                </div>
                <div className="space-y-1.5 text-[11px]">
                  <div className="rounded-lg px-2.5 py-1.5 font-semibold text-white" style={{ backgroundColor: primaryColor }}>
                    My Timesheet
                  </div>
                  <div className="px-2.5 py-1 opacity-65">Approvals</div>
                  <div className="px-2.5 py-1 opacity-65">PO Budgets</div>
                </div>
                <div className="text-[10px] opacity-40">Calendar: {country}</div>
              </div>

              <div className="flex-1 bg-slate-50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">December 2026</span>
                  <span className="rounded-lg px-2.5 py-1 text-[10px] font-semibold text-white" style={{ backgroundColor: primaryColor }}>
                    Release Month
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[10px] text-slate-500">Weighted PO Budget</div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full w-3/5 rounded-full" style={{ backgroundColor: primaryColor }} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
