import {
  DEFAULT_TENANT_ID,
  type AuthSession,
  type BootstrapPayload,
  type InitialSetupCommand,
  type Role,
  type StorageAdapter
} from "@taktsheet/core";
import {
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
  LogOut,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Settings2,
  Unlock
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
  const [cmdOpen, setCmdOpen] = useState(false);

  const [demoRole, setDemoRole] = useState<Role>("ADMIN");
  const [consultantUserId, setConsultantUserId] = useState("u-cons-1");
  const [consultantPeriod, setConsultantPeriod] = useState("202612");
  const [approvalsPeriod, setApprovalsPeriod] = useState("202611");
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(4);
  const [approverEditTarget, setApproverEditTarget] = useState<{ userId: string; periodYm: string } | null>(null);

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

  // Global Ctrl+K / Cmd+K Command Palette listener
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
    showToast("Production workspace initialized!", "success");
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
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs font-medium text-slate-500">
        Loading TaktSheet workspace...
      </div>
    );
  }

  const isDarkSidebar = bootstrap.tenant.branding.sidebarStyle === "DARK";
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
              { id: "UNLOCK" as NavRoute, label: "Unlock & Replay", icon: Unlock }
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
    <div className="flex min-h-screen bg-[#F8FAFC]">
      {/* MODERN COLLAPSIBLE LEFT SIDEBAR */}
      <aside
        className={`no-print sticky top-0 flex h-screen shrink-0 flex-col justify-between transition-all duration-200 ${
          sidebarCollapsed ? "w-[70px]" : "w-[248px]"
        } ${
          isDarkSidebar
            ? "bg-[#0B1120] text-slate-200 border-r border-slate-800/80"
            : "bg-white text-slate-700 border-r border-slate-200"
        }`}
      >
        {/* Top Workspace Identity */}
        <div className="flex flex-col overflow-hidden">
          <div className={`flex items-center justify-between px-3.5 py-4 ${isDarkSidebar ? "border-b border-slate-800/80" : "border-b border-slate-100"}`}>
            <div className="flex min-w-0 items-center gap-2.5">
              {bootstrap.tenant.branding.logoDataUrl ? (
                <img
                  src={bootstrap.tenant.branding.logoDataUrl}
                  alt={bootstrap.tenant.name}
                  className="h-8 w-8 shrink-0 rounded-lg bg-white object-contain p-0.5 shadow-2xs"
                />
              ) : (
                <div className="btn-brand flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-black shadow-2xs">
                  TS
                </div>
              )}
              {!sidebarCollapsed && (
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
              className={`rounded-lg p-1.5 opacity-60 hover:opacity-100 ${isDarkSidebar ? "hover:bg-slate-800" : "hover:bg-slate-100"}`}
              title="Toggle sidebar"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
          </div>

          {/* Cmd+K Search Trigger */}
          {!sidebarCollapsed && (
            <div className="px-3 pt-3">
              <button
                type="button"
                onClick={() => setCmdOpen(true)}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs transition ${
                  isDarkSidebar
                    ? "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                    : "border-slate-200 bg-slate-50 text-slate-500 hover:border-slate-300"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Command className="h-3.5 w-3.5" /> Quick jump...
                </span>
                <kbd className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${isDarkSidebar ? "bg-slate-800 text-slate-400" : "bg-white text-slate-500 border border-slate-200"}`}>
                  Ctrl K
                </kbd>
              </button>
            </div>
          )}

          {/* Grouped Navigation */}
          <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
            {navGroups.map((group) => (
              <div key={group.title}>
                {!sidebarCollapsed && (
                  <div className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider uppercase opacity-45">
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
                        }}
                        title={sidebarCollapsed ? item.label : undefined}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                          active
                            ? "btn-brand shadow-2xs font-semibold"
                            : isDarkSidebar
                              ? "text-slate-300 hover:bg-slate-800/80 hover:text-white"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        }`}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <Icon className="h-4 w-4 shrink-0" />
                          {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                        </span>
                        {!sidebarCollapsed && item.badge !== undefined && item.badge > 0 && (
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                              active ? "bg-white/20 text-white" : "bg-amber-500/20 text-amber-400"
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
          {!sidebarCollapsed && authSession.mode === "demo" && (
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase opacity-50">Demo Role View</div>
              <div className={`grid grid-cols-3 gap-1 rounded-lg p-0.5 text-[10px] font-semibold ${isDarkSidebar ? "bg-slate-900" : "bg-slate-100"}`}>
                {(["CONSULTANT", "APPROVER", "ADMIN"] as Role[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      setDemoRole(r);
                      if (r === "CONSULTANT" && route !== "TIMESHEET" && route !== "MY_MONTHS") setRoute("TIMESHEET");
                      if (r === "APPROVER" && !["TIMESHEET", "MY_MONTHS", "APPROVALS"].includes(route)) setRoute("APPROVALS");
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

          {authSession.mode === "production" && authSession.user && !sidebarCollapsed && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="truncate font-semibold">{authSession.user.fullName}</div>
                <div className="truncate text-[10px] opacity-60">{authSession.user.email}</div>
              </div>
              <button type="button" onClick={handleLogout} className="rounded-lg p-1.5 opacity-70 hover:opacity-100" title="Sign out">
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}

          {!sidebarCollapsed && (
            <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] opacity-60">
              {!hasWhiteLabel ? (
                <a href="https://github.com/djrien-ai/taktsheet" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:opacity-100">
                  <Github className="h-3 w-3" /> TaktSheet · AGPLv3
                </a>
              ) : (
                <span>Commercial Licensed</span>
              )}
              {runtimeMode === "DEMO_BROWSER" && adapter.resetDemo && (
                <button type="button" onClick={handleResetDemo} className="inline-flex items-center gap-1 hover:opacity-100" title="Reset demo">
                  <RotateCcw className="h-3 w-3" /> Reset
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* CLEAN MAIN CONTENT CANVAS */}
      <main className="min-w-0 flex-1 px-6 py-6 lg:px-8">
        <div className="mx-auto max-w-[1320px]">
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
        <div className="no-print fixed top-5 right-5 z-50 max-w-md">
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold shadow-xl ${
              toast.tone === "success"
                ? "border-emerald-200 bg-emerald-950 text-emerald-50"
                : toast.tone === "error"
                  ? "border-rose-300 bg-rose-950 text-rose-50"
                  : "border-slate-700 bg-slate-900 text-white"
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}
