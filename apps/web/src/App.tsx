import {
  DEFAULT_TENANT_ID,
  type AuthSession,
  type BootstrapPayload,
  type InitialSetupCommand,
  type Role,
  type StorageAdapter
} from "@taktsheet/core";
import {
  AlertTriangle,
  Award,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ClipboardCheck,
  ClipboardPaste,
  Clock,
  Command,
  Database,
  Download,
  Github,
  Info,
  LogOut,
  Menu,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Settings2,
  Unlock,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { resolveStorageAdapter } from "./adapters/createAdapter";
import { HttpApiAdapter } from "./adapters/httpAdapter";
import { CommandPalette, type CommandItem } from "./components/CommandPalette";
import { AdminView } from "./views/AdminView";
import { ApprovalsView } from "./views/ApprovalsView";
import { BrandingView } from "./views/BrandingView";
import { ConsultantView } from "./views/ConsultantView";
import { LicenseView } from "./views/LicenseView";
import { MasterDataView } from "./views/MasterDataView";
import { FirstRunSetupView, ProductionLoginView } from "./views/SetupAuthViews";

declare const __TAKTSHEET_VERSION__: string;
const APP_VERSION = typeof __TAKTSHEET_VERSION__ !== "undefined" ? __TAKTSHEET_VERSION__ : "0.3.0";

type NavRoute =
  | "TIMESHEET"
  | "MY_MONTHS"
  | "APPROVALS"
  | "PO_BUDGETS"
  | "EXPORTS"
  | "CUTOFFS"
  | "UNLOCK"
  | "MASTER_DATA"
  | "BRANDING"
  | "PARAMS"
  | "LICENSE";

interface ToastState {
  id: number;
  message: string;
  tone: "success" | "error" | "info";
}

export function App() {
  const [adapter, setAdapter] = useState<StorageAdapter | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<"DEMO_BROWSER" | "SQLITE_API">("DEMO_BROWSER");
  const [authSession, setAuthSession] = useState<AuthSession>({
    mode: "demo",
    needsSetup: false,
    authenticated: true,
    user: null
  });
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);

  const [route, setRoute] = useState<NavRoute>("TIMESHEET");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);

  const [demoRole, setDemoRole] = useState<Role>("ADMIN");
  const [consultantUserId, setConsultantUserId] = useState("u-cons-1");
  const [consultantPeriod, setConsultantPeriod] = useState("202612");
  const [approvalsPeriod, setApprovalsPeriod] = useState("202611");
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(4);
  const [approverEditTarget, setApproverEditTarget] = useState<{ userId: string; periodYm: string } | null>(null);
  const [demoBannerDismissed, setDemoBannerDismissed] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem("taktsheet_demo_tour_dismissed") === "1";
    } catch {
      return false;
    }
  });

  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((message: string, tone: ToastState["tone"] = "info") => {
    const id = Date.now();
    setToast({ id, message, tone });
    setTimeout(() => setToast((cur) => (cur?.id === id ? null : cur)), 4200);
  }, []);

  const loadBootstrap = useCallback(async (activeAdapter: StorageAdapter) => {
    const boot = await activeAdapter.bootstrap(DEFAULT_TENANT_ID);
    setBootstrap(boot);
    if (boot.users.length > 0 && !boot.users.some((u) => u.id === "u-cons-1")) {
      setConsultantUserId(boot.users[0].id);
    }
    try {
      const worklist = await activeAdapter.listApprovals({ tenantId: DEFAULT_TENANT_ID, periodYm: "202611" });
      setPendingApprovalsCount(worklist.filter((r) => r.status !== "APPROVED").length);
    } catch {
      // Ignore if empty
    }
  }, []);

  const init = useCallback(async () => {
    const resolved = await resolveStorageAdapter();
    setAdapter(resolved.adapter);
    setRuntimeMode(resolved.mode);

    if (resolved.adapter instanceof HttpApiAdapter) {
      const sess = await resolved.adapter.getSession();
      setAuthSession(sess);
      if (sess.needsSetup || !sess.authenticated) return;
      if (sess.user) setConsultantUserId(sess.user.id);
    }
    await loadBootstrap(resolved.adapter);
  }, [loadBootstrap]);

  useEffect(() => {
    void init();
  }, [init]);

  // Apply tenant brand color CSS variable live
  useEffect(() => {
    if (bootstrap?.tenant.branding.primaryColor) {
      document.documentElement.style.setProperty("--brand-primary", bootstrap.tenant.branding.primaryColor);
    }
  }, [bootstrap?.tenant.branding.primaryColor]);

  // Global Ctrl+K / Cmd+K Command Palette listener + Escape for mobile nav drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setMobileNavOpen(false);
        setCmdOpen((v) => !v);
      } else if (e.key === "Escape" && mobileNavOpen) {
        e.preventDefault();
        setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen]);

  const refreshBootstrap = useCallback(async () => {
    if (!adapter) return;
    await loadBootstrap(adapter);
  }, [adapter, loadBootstrap]);

  const handleCompleteSetup = async (cmd: InitialSetupCommand) => {
    if (!(adapter instanceof HttpApiAdapter)) return;
    const { user } = await adapter.completeSetup(cmd);
    setAuthSession({ mode: "production", needsSetup: false, authenticated: true, user });
    setConsultantUserId(user.id);
    await loadBootstrap(adapter);
    showToast("Production workspace initialized", "success");
  };

  const handleLogin = async (email: string, password: string) => {
    if (!(adapter instanceof HttpApiAdapter)) return;
    const { user } = await adapter.login(email, password);
    setAuthSession({ mode: "production", needsSetup: false, authenticated: true, user });
    setConsultantUserId(user.id);
    await loadBootstrap(adapter);
  };

  const handleLogout = async () => {
    if (!(adapter instanceof HttpApiAdapter)) return;
    await adapter.logout();
    setAuthSession({ mode: "production", needsSetup: false, authenticated: false, user: null });
    setBootstrap(null);
  };

  const handleResetDemo = async () => {
    if (!adapter?.resetDemo) return;
    await adapter.resetDemo();
    await refreshBootstrap();
    setApproverEditTarget(null);
    setConsultantUserId("u-cons-1");
    setConsultantPeriod("202612");
    setApprovalsPeriod("202611");
    showToast("Demo dataset reset to clean seed state.", "info");
  };

  const effectiveRoles: Role[] = authSession.mode === "production" && authSession.user
    ? authSession.user.roles
    : demoRole === "ADMIN"
      ? ["CONSULTANT", "APPROVER", "ADMIN"]
      : demoRole === "APPROVER"
        ? ["CONSULTANT", "APPROVER"]
        : ["CONSULTANT"];

  const canApprove = effectiveRoles.includes("APPROVER") || effectiveRoles.includes("ADMIN");
  const canAdmin = effectiveRoles.includes("ADMIN");

  const commandItems: CommandItem[] = useMemo(() => {
    const base: CommandItem[] = [
      { id: "nav-ts", group: "Workspace", label: "My Timesheet Grid", hint: "Time entry", onRun: () => { setApproverEditTarget(null); setRoute("TIMESHEET"); } },
      { id: "nav-months", group: "Workspace", label: "My Months History", hint: "Annual overview", onRun: () => { setApproverEditTarget(null); setRoute("MY_MONTHS"); } }
    ];
    if (canApprove) {
      base.push({ id: "nav-app", group: "Management", label: "Team Approvals & Audit Diff", hint: `${pendingApprovalsCount} open`, onRun: () => { setApproverEditTarget(null); setRoute("APPROVALS"); } });
    }
    if (canAdmin) {
      base.push(
        { id: "nav-po", group: "FinOps", label: "PO Budgets & Bulk Excel Paste", onRun: () => { setApproverEditTarget(null); setRoute("PO_BUDGETS"); } },
        { id: "nav-exp", group: "FinOps", label: "Accounting Net-Delta Export", onRun: () => { setApproverEditTarget(null); setRoute("EXPORTS"); } },
        { id: "nav-cut", group: "FinOps", label: "Period Deadlines & Holidays", onRun: () => { setApproverEditTarget(null); setRoute("CUTOFFS"); } },
        { id: "nav-unl", group: "FinOps", label: "Operations, Unlock & Bulk CSV Timesheet Upload", hint: "CSV / Replay", onRun: () => { setApproverEditTarget(null); setRoute("UNLOCK"); } },
        { id: "nav-md", group: "Admin", label: "Master Data (Users, Teams, Objects, Tariffs)", onRun: () => { setApproverEditTarget(null); setRoute("MASTER_DATA"); } },
        { id: "nav-br", group: "Admin", label: "Branding, Logo & Color Theme", onRun: () => { setApproverEditTarget(null); setRoute("BRANDING"); } },
        { id: "nav-par", group: "Admin", label: "Governance Rules (R1..R9) & Audit Log", onRun: () => { setApproverEditTarget(null); setRoute("PARAMS"); } },
        { id: "nav-lic", group: "Admin", label: "License Key & Bohan VOF Plan", onRun: () => { setApproverEditTarget(null); setRoute("LICENSE"); } }
      );
    }
    return base;
  }, [canAdmin, canApprove, pendingApprovalsCount]);

  if (authSession.mode === "production" && authSession.needsSetup) {
    return <FirstRunSetupView onCompleteSetup={handleCompleteSetup} />;
  }
  if (authSession.mode === "production" && !authSession.authenticated) {
    return <ProductionLoginView onLogin={handleLogin} />;
  }
  if (!adapter || !bootstrap) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-page text-xs font-medium text-slate-500">
        Loading TaktSheet workspace…
      </div>
    );
  }

  const isDarkSidebar = bootstrap.tenant.branding.sidebarStyle === "DARK";
  const isCompactSidebar = sidebarCollapsed && !mobileNavOpen;
  const hasWhiteLabel = bootstrap.licenseStatus.unlockedFeatures.includes("WHITE_LABEL");
  const actorId = authSession.user?.id ?? (demoRole === "ADMIN" ? "u-admin-1" : demoRole === "APPROVER" ? "u-lead-1" : consultantUserId);

  const navGroups: { title: string; items: { id: NavRoute; label: string; icon: typeof Clock; badge?: number }[] }[] = [
    {
      title: "Workspace",
      items: [
        { id: "TIMESHEET", label: "Timesheet", icon: Clock },
        { id: "MY_MONTHS", label: "My Months", icon: CalendarDays }
      ]
    },
    ...(canApprove
      ? [
          {
            title: "Management",
            items: [{ id: "APPROVALS" as NavRoute, label: "Approvals", icon: ClipboardCheck, badge: pendingApprovalsCount }]
          }
        ]
      : []),
    ...(canAdmin
      ? [
          {
            title: "FinOps",
            items: [
              { id: "PO_BUDGETS" as NavRoute, label: "PO Budgets", icon: ClipboardPaste },
              { id: "EXPORTS" as NavRoute, label: "Net-Delta Exports", icon: Download },
              { id: "CUTOFFS" as NavRoute, label: "Period Deadlines", icon: CalendarPlus },
              { id: "UNLOCK" as NavRoute, label: "Operations & Upload", icon: Unlock }
            ]
          },
          {
            title: "Administration",
            items: [
              { id: "MASTER_DATA" as NavRoute, label: "Master Data", icon: Database },
              { id: "BRANDING" as NavRoute, label: "Branding & Theme", icon: Palette },
              { id: "PARAMS" as NavRoute, label: "Rules & Audit", icon: Settings2 },
              { id: "LICENSE" as NavRoute, label: "License & Plan", icon: Award }
            ]
          }
        ]
      : [])
  ];

  return (
    <div className="flex min-h-screen flex-col bg-surface-page md:flex-row">
      {/* MOBILE TOP BAR (< 768px) */}
      <header
        className={`no-print sticky top-0 z-30 flex items-center justify-between gap-2 border-b px-3 py-2.5 md:hidden ${
          isDarkSidebar
            ? "border-slate-800/80 bg-sidebar-dark text-white"
            : "border-slate-200 bg-white text-slate-900"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={mobileNavOpen}
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition ${
              isDarkSidebar ? "text-slate-200 hover:bg-slate-800" : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            <Menu className="h-5 w-5" />
          </button>
          {bootstrap.tenant.branding.logoDataUrl ? (
            <img
              src={bootstrap.tenant.branding.logoDataUrl}
              alt={bootstrap.tenant.name}
              className="h-7 w-7 shrink-0 rounded-lg bg-white object-contain p-0.5 shadow-2xs"
            />
          ) : (
            <div className="btn-brand flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold tracking-tight shadow-2xs">
              TS
            </div>
          )}
          <span className="truncate text-sm font-bold tracking-tight">{bootstrap.tenant.name}</span>
        </div>

        <button
          type="button"
          onClick={() => setCmdOpen(true)}
          aria-label="Open quick jump command palette"
          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition ${
            isDarkSidebar
              ? "border-slate-800 bg-slate-900/70 text-slate-300 hover:bg-slate-800"
              : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Command className="h-4 w-4" />
        </button>
      </header>

      {/* MOBILE DRAWER BACKDROP (< 768px) */}
      {mobileNavOpen && (
        <div
          className="no-print fixed inset-0 z-40 bg-slate-950/50 md:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* MODERN COLLAPSIBLE LEFT SIDEBAR (OFF-CANVAS DRAWER BELOW 768px) */}
      <aside
        aria-label="Primary navigation"
        className={`no-print fixed inset-y-0 left-0 z-50 flex h-screen w-[264px] max-w-[85vw] shrink-0 flex-col justify-between transition-transform duration-200 ease-out md:sticky md:top-0 md:z-auto md:max-w-none md:translate-x-0 md:transition-colors md:duration-150 ${
          mobileNavOpen
            ? "translate-x-0 visible pointer-events-auto"
            : "-translate-x-full invisible pointer-events-none md:visible md:pointer-events-auto"
        } ${
          sidebarCollapsed ? "md:w-[70px]" : "md:w-[248px]"
        } ${
          isDarkSidebar
            ? "bg-sidebar-dark text-slate-200 border-r border-slate-800/80"
            : "bg-white text-slate-700 border-r border-slate-200"
        }`}
      >
        {/* Top Workspace Identity */}
        <div className="flex flex-col overflow-hidden">
          <div
            className={`flex ${
              isCompactSidebar ? "flex-col items-center gap-2 px-2 py-3" : "items-center justify-between px-3.5 py-4"
            } ${isDarkSidebar ? "border-b border-slate-800/80" : "border-b border-slate-100"}`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {bootstrap.tenant.branding.logoDataUrl ? (
                <img
                  src={bootstrap.tenant.branding.logoDataUrl}
                  alt={bootstrap.tenant.name}
                  className="h-8 w-8 shrink-0 rounded-lg bg-white object-contain p-0.5 shadow-2xs"
                />
              ) : (
                <div className="btn-brand flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold tracking-tight shadow-2xs">
                  TS
                </div>
              )}
              {!isCompactSidebar && (
                <div className="min-w-0">
                  <div className={`truncate text-sm font-bold tracking-tight ${isDarkSidebar ? "text-white" : "text-slate-900"}`}>
                    {bootstrap.tenant.name}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] opacity-60">
                    <span>{runtimeMode === "SQLITE_API" ? "SQLite ACID" : "Live Demo"}</span>
                    <span>·</span>
                    <span>{bootstrap.licenseStatus.state === "VALID_COMMERCIAL" ? "Commercial" : "AGPLv3"}</span>
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              className={`hidden rounded-lg p-1.5 opacity-70 hover:opacity-100 md:inline-flex ${isDarkSidebar ? "hover:bg-slate-800" : "hover:bg-slate-100"}`}
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className={`inline-flex rounded-lg p-1.5 opacity-70 hover:opacity-100 md:hidden ${isDarkSidebar ? "hover:bg-slate-800" : "hover:bg-slate-100"}`}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Cmd+K Search Trigger */}
          {isCompactSidebar ? (
            <div className="flex justify-center px-2 pt-3">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setCmdOpen(true);
                }}
                aria-label="Open quick jump command palette (Ctrl+K)"
                title="Quick jump (Ctrl+K)"
                className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
                  isDarkSidebar
                    ? "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                    : "border-slate-200 bg-slate-50 text-slate-500 hover:border-slate-300"
                }`}
              >
                <Command className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="px-3 pt-3">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setCmdOpen(true);
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs transition ${
                  isDarkSidebar
                    ? "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                    : "border-slate-200 bg-slate-50 text-slate-500 hover:border-slate-300"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Command className="h-3.5 w-3.5" /> Quick jump…
                </span>
                <kbd className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${isDarkSidebar ? "bg-slate-800 text-slate-400" : "bg-white text-slate-500 border border-slate-200"}`}>
                  Ctrl K
                </kbd>
              </button>
            </div>
          )}

          {/* Grouped Navigation */}
          <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
            {navGroups.map((group) => (
              <div key={group.title}>
                {!isCompactSidebar && (
                  <div className="mb-1.5 px-2.5 text-[11px] font-medium opacity-55">
                    {group.title}
                  </div>
                )}
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = !approverEditTarget && route === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setApproverEditTarget(null);
                          setRoute(item.id);
                          setMobileNavOpen(false);
                        }}
                        title={isCompactSidebar ? item.label : undefined}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                          active
                            ? `btn-brand shadow-2xs font-semibold ${isDarkSidebar ? "ring-1 ring-white/20" : ""}`
                            : isDarkSidebar
                              ? "text-slate-300 hover:bg-slate-800/80 hover:text-white"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        }`}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <Icon className="h-4 w-4 shrink-0" />
                          {!isCompactSidebar && <span className="truncate">{item.label}</span>}
                        </span>
                        {!isCompactSidebar && item.badge !== undefined && item.badge > 0 && (
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                              active
                                ? "bg-white/20 text-white"
                                : isDarkSidebar
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Bottom Role Switcher / User Session + AGPLv3 Attribution */}
        <div className={`space-y-2.5 p-3 ${isDarkSidebar ? "border-t border-slate-800/80" : "border-t border-slate-100"}`}>
          {!isCompactSidebar && authSession.mode === "demo" && (
            <div>
              <div className="mb-1.5 text-[11px] font-medium opacity-60">Demo role view</div>
              <div className={`grid grid-cols-3 gap-1 rounded-lg p-0.5 text-[10px] font-semibold ${isDarkSidebar ? "bg-slate-900" : "bg-slate-100"}`}>
                {(["CONSULTANT", "APPROVER", "ADMIN"] as Role[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      setDemoRole(r);
                      setApproverEditTarget(null);
                      if (r === "CONSULTANT" && route !== "TIMESHEET" && route !== "MY_MONTHS") setRoute("TIMESHEET");
                      if (r === "APPROVER" && !["TIMESHEET", "MY_MONTHS", "APPROVALS"].includes(route)) setRoute("APPROVALS");
                      setMobileNavOpen(false);
                    }}
                    className={`rounded-md py-1 transition ${
                      demoRole === r
                        ? "btn-brand"
                        : isDarkSidebar
                          ? "text-slate-400 hover:text-white"
                          : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {r === "CONSULTANT" ? "Cons." : r === "APPROVER" ? "Lead" : "Admin"}
                  </button>
                ))}
              </div>
            </div>
          )}

          {authSession.mode === "production" && authSession.user && !isCompactSidebar && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="truncate font-semibold">{authSession.user.fullName}</div>
                <div className="truncate text-[10px] opacity-60">{authSession.user.email}</div>
              </div>
              <button type="button" onClick={handleLogout} aria-label="Sign out" className="rounded-lg p-1.5 opacity-70 hover:opacity-100" title="Sign out">
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}

          {isCompactSidebar ? (
            runtimeMode === "DEMO_BROWSER" && adapter.resetDemo ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={handleResetDemo}
                  aria-label="Reset demo dataset"
                  title="Reset demo dataset"
                  className={`rounded-lg p-1.5 opacity-70 hover:opacity-100 ${isDarkSidebar ? "hover:bg-slate-800" : "hover:bg-slate-100"}`}
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              </div>
            ) : null
          ) : (
            <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] opacity-65">
              {!hasWhiteLabel ? (
                <a href="https://github.com/djrien-ai/taktsheet" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:opacity-100">
                  <Github className="h-3 w-3" /> TaktSheet v{APP_VERSION} · AGPLv3
                </a>
              ) : (
                <span>Commercial v{APP_VERSION}</span>
              )}
              {runtimeMode === "DEMO_BROWSER" && adapter.resetDemo && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    void handleResetDemo();
                  }}
                  className="inline-flex items-center gap-1 hover:opacity-100"
                  title="Reset demo"
                >
                  <RotateCcw className="h-3 w-3" /> Reset
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* CLEAN MAIN CONTENT CANVAS */}
      <main className="min-w-0 flex-1 px-3 py-4 sm:px-5 sm:py-5 md:px-6 md:py-6 lg:px-8">
        <div className="mx-auto max-w-[1320px]">
          {runtimeMode === "DEMO_BROWSER" && !demoBannerDismissed && (
            <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-soft bg-brand-soft px-3.5 py-2 text-xs text-slate-700">
              <div className="flex flex-wrap items-center gap-2">
                <Info className="h-3.5 w-3.5 shrink-0 text-brand" />
                <span className="font-semibold text-slate-900">Interactive Browser Demo (v{APP_VERSION})</span>
                <span className="text-slate-600">Stored locally in your browser. Try:</span>
                <button
                  type="button"
                  onClick={() => {
                    setDemoRole("ADMIN");
                    setApproverEditTarget(null);
                    setConsultantUserId("u-cons-1");
                    setConsultantPeriod("202612");
                    setRoute("TIMESHEET");
                  }}
                  className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  hh:mm &amp; Corr. Nov Grid
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDemoRole("ADMIN");
                    setApproverEditTarget(null);
                    setApprovalsPeriod("202611");
                    setRoute("APPROVALS");
                  }}
                  className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Audit Diff &amp; A4 PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDemoRole("ADMIN");
                    setApproverEditTarget(null);
                    setRoute("UNLOCK");
                  }}
                  className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Bulk CSV Upload
                </button>
              </div>
              <button
                type="button"
                aria-label="Dismiss demo tour banner"
                onClick={() => {
                  setDemoBannerDismissed(true);
                  try {
                    window.sessionStorage.setItem("taktsheet_demo_tour_dismissed", "1");
                  } catch {
                    // ignore
                  }
                }}
                className="rounded-md p-1 text-slate-500 hover:bg-white/70 hover:text-slate-900"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {approverEditTarget ? (
            <ConsultantView
              adapter={adapter}
              bootstrap={bootstrap}
              activeUserId={approverEditTarget.userId}
              actorId={actorId}
              actorRole={canAdmin ? "ADMIN" : "APPROVER"}
              periodYm={approverEditTarget.periodYm}
              onChangePeriod={(ym) => setApproverEditTarget({ ...approverEditTarget, periodYm: ym })}
              approverEditMode
              onExitApproverEdit={() => setApproverEditTarget(null)}
              onToast={showToast}
            />
          ) : route === "TIMESHEET" || route === "MY_MONTHS" ? (
            <ConsultantView
              adapter={adapter}
              bootstrap={bootstrap}
              activeUserId={consultantUserId}
              actorId={actorId}
              actorRole="CONSULTANT"
              periodYm={consultantPeriod}
              viewTab={route === "MY_MONTHS" ? "MONTHS" : "GRID"}
              onChangePeriod={setConsultantPeriod}
              onChangeUser={authSession.mode === "demo" ? setConsultantUserId : undefined}
              onSwitchToGrid={() => setRoute("TIMESHEET")}
              onToast={showToast}
            />
          ) : route === "APPROVALS" ? (
            <ApprovalsView
              adapter={adapter}
              bootstrap={bootstrap}
              actorId={actorId}
              actorRole={canAdmin ? "ADMIN" : "APPROVER"}
              periodYm={approvalsPeriod}
              onChangePeriod={setApprovalsPeriod}
              onOpenApproverEdit={(userId, periodYm) => setApproverEditTarget({ userId, periodYm })}
              onPendingCountChange={setPendingApprovalsCount}
              isDemoMode={runtimeMode === "DEMO_BROWSER"}
              onToast={showToast}
            />
          ) : route === "MASTER_DATA" ? (
            <MasterDataView
              adapter={adapter}
              bootstrap={bootstrap}
              actorId={actorId}
              onRefreshBootstrap={refreshBootstrap}
              onToast={showToast}
            />
          ) : route === "BRANDING" ? (
            <BrandingView
              adapter={adapter}
              bootstrap={bootstrap}
              actorId={actorId}
              onRefreshBootstrap={refreshBootstrap}
              onToast={showToast}
            />
          ) : route === "LICENSE" ? (
            <LicenseView
              adapter={adapter}
              bootstrap={bootstrap}
              actorId={actorId}
              onRefreshBootstrap={refreshBootstrap}
              onToast={showToast}
            />
          ) : (
            <AdminView
              adapter={adapter}
              bootstrap={bootstrap}
              actorId={actorId}
              section={route}
              onRefreshBootstrap={refreshBootstrap}
              onToast={showToast}
            />
          )}
        </div>
      </main>

      {/* Global Command Palette (Ctrl+K) */}
      <CommandPalette open={cmdOpen} items={commandItems} onClose={() => setCmdOpen(false)} />

      {/* Toast Notification */}
      {toast && (
        <div
          className="no-print fixed top-16 right-3 z-[60] max-w-[calc(100vw-1.5rem)] sm:top-5 sm:right-5 sm:max-w-md"
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live={toast.tone === "error" ? "assertive" : "polite"}
        >
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium shadow-md ${
              toast.tone === "success"
                ? "border-emerald-200 bg-emerald-950 text-emerald-50"
                : toast.tone === "error"
                  ? "border-rose-300 bg-rose-950 text-rose-50"
                  : "border-slate-700 bg-slate-900 text-white"
            }`}
          >
            {toast.tone === "error" ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-300" />
            ) : toast.tone === "info" ? (
              <Info className="h-4 w-4 shrink-0 text-sky-300" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
            )}
            <span className="flex-1">{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
