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
  CheckCircle2,
  ChevronDown,
  Command,
  Copy,
  Github,
  Info,
  LogOut,
  Menu,
  RefreshCw,
  RotateCcw,
  X
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveStorageAdapter } from "./adapters/createAdapter";
import { ApiRequestError, HttpApiAdapter } from "./adapters/httpAdapter";
import { CommandPalette, type CommandItem } from "./components/CommandPalette";
import { InfoPopover } from "./components/InfoPopover";
import { ScreenIntroStrip } from "./components/ScreenIntroStrip";
import { formatTimeHm } from "./components/StatusBadge";
import { AdminView, type AdminSection } from "./views/AdminView";
import { ApprovalsView } from "./views/ApprovalsView";
import { BrandingView } from "./views/BrandingView";
import { BulkUploadView } from "./views/BulkUploadView";
import { ConsultantView } from "./views/ConsultantView";
import { LicenseView } from "./views/LicenseView";
import { MasterDataView } from "./views/MasterDataView";
import { FirstRunSetupView, ProductionLoginView } from "./views/SetupAuthViews";

declare const __TAKTSHEET_VERSION__: string;
const APP_VERSION = typeof __TAKTSHEET_VERSION__ !== "undefined" ? __TAKTSHEET_VERSION__ : "0.4.0";

export type NavRoute =
  | "TIMESHEET"
  | "MY_MONTHS"
  | "APPROVALS"
  | "BULK_UPLOAD"
  | "UNLOCK"
  | "PO_BUDGETS"
  | "EXPORTS"
  | "CUTOFFS"
  | "PARAMS"
  | "SAFETY_NET"
  | "MASTER_DATA"
  | "BRANDING"
  | "LICENSE";

interface NavItemDef {
  id: NavRoute;
  label: string;
  badge?: number;
  sepBefore?: boolean;
  danger?: boolean;
  disabled?: boolean;
  disabledTip?: string;
}

interface ToastState {
  id: number;
  message: string;
  tone: "success" | "error" | "info";
  details?: string;
}

const SCREEN_GUIDES: Partial<Record<NavRoute, { title: string; description: string }>> = {
  APPROVALS: {
    title: "Team Lead Approval",
    description:
      "Review, adjust, approve, or send back your team's released timesheets so hours are ready for invoicing. Before the consultant deadline you can send a timesheet back; after it, edit it yourself and approve. Once approved, only an administrator can unlock it unless Team Lead unapprove is enabled."
  },
  BULK_UPLOAD: {
    title: "Bulk Upload Timesheets",
    description:
      "Import timesheets for one or more consultants from a CSV file or by pasting from Excel. This speeds up monthly entry while running the exact same checks as manual entry. Released, approved, and closed months are never overwritten; only Draft uploads can be undone in one click."
  },
  UNLOCK: {
    title: "Timesheet Status Administration",
    description:
      "Monitor all consultant timesheets for a period and handle status exceptions or bulk imports. Use this screen to unlock approved months, reopen released months to Draft, or inspect version history. Changes take effect immediately and are recorded in the version history."
  },
  PO_BUDGETS: {
    title: "Purchase Order Budgets",
    description:
      "Maintain the available purchase order hours per consultant and period, individually or via spreadsheet paste. Accurate balances prevent consultants and Team Leads from releasing or approving hours beyond the contracted budget. Budget updates take effect immediately."
  },
  EXPORTS: {
    title: "Month-End Accounting Export (Net-Delta)",
    description:
      "Finalize approved timesheets into immutable accounting batches so they become available for finance invoicing with zero double-billing. Any later approvals or post-export adjustments automatically generate exact ADJUSTMENT or REVERSAL lines in the next batch."
  },
  CUTOFFS: {
    title: "Period Calendar and Deadlines",
    description:
      "Set the monthly submission deadline for consultants and the approval deadline for Team Leads, or manually close and reopen individual periods. Closing a period immediately blocks edits for consultants and Team Leads, and you can reopen a period at any time if late corrections are needed."
  },
  PARAMS: {
    title: "Application Settings & Governance Rules",
    description:
      "Control application-wide switches such as Team Lead permissions, low-budget alerts, and validation rules (R1..R9). Adjusting these settings adapts governance without a software release; changes apply immediately once saved."
  },
  SAFETY_NET: {
    title: "Emergency Repair (Safety Net)",
    description:
      "Rebuild a consultant's working copy from their original submitted snapshot after a coding incident. Any later Team Lead edits are overwritten, though the previous version is automatically backed up in Version History."
  },
  MASTER_DATA: {
    title: "Master Data Management",
    description:
      "Maintain active users, teams (org units), booking objects, and tariff codes with PO weighting multipliers. Deactivating an object prevents future bookings while preserving historical ledger integrity."
  },
  BRANDING: {
    title: "Workspace Branding & Header Theme",
    description:
      "Customize your company name, logo, primary accent color, header appearance, public holiday calendar, and booking object terminology. Branding changes take effect immediately across all screens and A4 PDF reports."
  },
  LICENSE: {
    title: "License & Commercial Plan",
    description:
      "Verify your active TaktSheet Community (GNU AGPLv3) or Commercial offline Ed25519 license key and active seat utilization."
  }
};

function measureNavLabelPx(text: string): number {
  if (typeof document === "undefined") return Math.ceil(text.length * 8.2);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return Math.ceil(text.length * 8.2);
  ctx.font = "600 13.5px 'Inter', 'Segoe UI', system-ui, sans-serif";
  return Math.ceil(ctx.measureText(text).width);
}

function defaultRouteForPortal(portal: Role): NavRoute {
  if (portal === "ADMIN") return "UNLOCK";
  if (portal === "APPROVER") return "APPROVALS";
  return "TIMESHEET";
}

function portalForRoute(r: NavRoute): Role {
  if (r === "TIMESHEET" || r === "MY_MONTHS") return "CONSULTANT";
  if (r === "APPROVALS" || r === "BULK_UPLOAD") return "APPROVER";
  return "ADMIN";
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
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);

  const [demoRole, setDemoRole] = useState<Role>("CONSULTANT");
  const [prodPortal, setProdPortal] = useState<Role | null>(null);
  const [consultantUserId, setConsultantUserId] = useState("u-cons-1");
  const [consultantPeriod, setConsultantPeriod] = useState("202612");
  const [approvalsPeriod, setApprovalsPeriod] = useState("202611");
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(4);
  const [approverEditTarget, setApproverEditTarget] = useState<{ userId: string; periodYm: string } | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>(() => new Date().toISOString());
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [toast, setToast] = useState<ToastState | null>(null);
  const [toastDetailsOpen, setToastDetailsOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const headerRowRef = useRef<HTMLDivElement>(null);
  const brandRef = useRef<HTMLButtonElement>(null);
  const headerRightRef = useRef<HTMLDivElement>(null);
  const [navAvailWidth, setNavAvailWidth] = useState<number>(9999);

  const showToast = useCallback((message: string, tone: ToastState["tone"] = "info", details?: string) => {
    const id = Date.now();
    setToast({ id, message, tone, details });
    setToastDetailsOpen(false);
    if (tone !== "error") {
      setTimeout(() => setToast((cur) => (cur?.id === id ? null : cur)), 4400);
    }
  }, []);

  const handleApiError = useCallback(
    (err: unknown, fallbackMsg: string) => {
      if (err instanceof ApiRequestError && err.statusCode === 401) {
        setAuthSession({ mode: "production", needsSetup: false, authenticated: false, user: null });
        showToast(err.message, "error", err.details);
        return;
      }
      if (err instanceof ApiRequestError) {
        showToast(err.message, "error", err.details);
        return;
      }
      showToast(err instanceof Error ? err.message : fallbackMsg, "error");
    },
    [showToast]
  );

  const loadBootstrap = useCallback(async (activeAdapter: StorageAdapter) => {
    const boot = await activeAdapter.bootstrap(DEFAULT_TENANT_ID);
    setBootstrap(boot);
    setLastRefreshedAt(new Date().toISOString());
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

  useEffect(() => {
    if (bootstrap?.tenant.branding.primaryColor) {
      document.documentElement.style.setProperty("--brand-primary", bootstrap.tenant.branding.primaryColor);
    }
  }, [bootstrap?.tenant.branding.primaryColor]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [moreMenuOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setMobileNavOpen(false);
        setMoreMenuOpen(false);
        setCmdOpen((v) => !v);
      } else if (e.key === "Escape") {
        if (moreMenuOpen) setMoreMenuOpen(false);
        if (mobileNavOpen) setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen, moreMenuOpen]);

  const refreshBootstrap = useCallback(async () => {
    if (!adapter) return;
    try {
      await loadBootstrap(adapter);
      setRefreshNonce((n) => n + 1);
    } catch (e) {
      handleApiError(e, "Failed to refresh workspace.");
    }
  }, [adapter, handleApiError, loadBootstrap]);

  const handleCompleteSetup = async (cmd: InitialSetupCommand) => {
    if (!(adapter instanceof HttpApiAdapter)) return;
    const { user } = await adapter.completeSetup(cmd);
    setAuthSession({ mode: "production", needsSetup: false, authenticated: true, user });
    setConsultantUserId(user.id);
    await loadBootstrap(adapter);
    showToast("Production workspace initialized.", "success");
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
    await loadBootstrap(adapter);
    setApproverEditTarget(null);
    setConsultantUserId("u-cons-1");
    setConsultantPeriod("202612");
    setApprovalsPeriod("202611");
    setRefreshNonce((n) => n + 1);
    showToast("Demo dataset reset to clean seed state.", "info");
  };

  const availablePortals: Role[] = useMemo(() => {
    if (authSession.mode === "production" && authSession.user) {
      const r = authSession.user.roles;
      const ordered: Role[] = [];
      if (r.includes("CONSULTANT")) ordered.push("CONSULTANT");
      if (r.includes("APPROVER")) ordered.push("APPROVER");
      if (r.includes("ADMIN")) ordered.push("ADMIN");
      return ordered.length > 0 ? ordered : ["CONSULTANT"];
    }
    return ["CONSULTANT", "APPROVER", "ADMIN"];
  }, [authSession.mode, authSession.user]);

  const activePortal: Role =
    authSession.mode === "production" && authSession.user
      ? prodPortal && availablePortals.includes(prodPortal)
        ? prodPortal
        : availablePortals[0]
      : demoRole;

  const canAdmin =
    activePortal === "ADMIN" &&
    (authSession.mode !== "production" || !!authSession.user?.roles.includes("ADMIN"));
  const activeRoleLabel =
    activePortal === "ADMIN" ? "Administrator" : activePortal === "APPROVER" ? "Team Lead" : "Consultant";
  const allowTlBulk = bootstrap?.systemParameters.allowApproverBulkUpload ?? true;

  const switchPortal = useCallback(
    (nextPortal: Role, targetRoute?: NavRoute) => {
      if (authSession.mode === "production") {
        setProdPortal(nextPortal);
      } else {
        setDemoRole(nextPortal);
      }
      setApproverEditTarget(null);
      setMoreMenuOpen(false);
      setMobileNavOpen(false);
      setRoute(targetRoute ?? defaultRouteForPortal(nextPortal));
    },
    [authSession.mode]
  );

  // Strict per-portal header navigation (matches TRACE Fiori portal separation)
  const { portalPrimaryNav, portalStaticOverflow } = useMemo((): {
    portalPrimaryNav: NavItemDef[];
    portalStaticOverflow: NavItemDef[];
  } => {
    if (activePortal === "CONSULTANT") {
      return {
        portalPrimaryNav: [
          { id: "TIMESHEET", label: "Timesheet" },
          { id: "MY_MONTHS", label: "My months" }
        ],
        portalStaticOverflow: []
      };
    }

    if (activePortal === "APPROVER") {
      return {
        portalPrimaryNav: [
          { id: "APPROVALS", label: "Approval", badge: pendingApprovalsCount },
          {
            id: "BULK_UPLOAD",
            label: !allowTlBulk ? "Bulk upload (disabled by admin)" : "Bulk upload",
            disabled: !allowTlBulk,
            disabledTip:
              "Bulk upload for Team Leads is disabled by admin. Contact your FinOps Administrator if you need access."
          }
        ],
        portalStaticOverflow: []
      };
    }

    // ADMIN portal
    return {
      portalPrimaryNav: [
        { id: "UNLOCK", label: "Timesheets" },
        { id: "PO_BUDGETS", label: "PO budgets" },
        { id: "EXPORTS", label: "Month-end close" },
        { id: "CUTOFFS", label: "Period calendar" },
        { id: "PARAMS", label: "Settings" }
      ],
      portalStaticOverflow: [
        { id: "BULK_UPLOAD", label: "Bulk upload timesheets" },
        { id: "MASTER_DATA", label: "Master data (Users, Teams, Objects, Tariffs)" },
        { id: "BRANDING", label: "Branding & header theme" },
        { id: "LICENSE", label: "License & plan" },
        { id: "SAFETY_NET", label: "Safety net (Emergency repair)", danger: true, sepBefore: true }
      ]
    };
  }, [activePortal, allowTlBulk, pendingApprovalsCount]);

  // Dynamic ResizeObserver overflow calculation (matches TRACE _recalcHeaderOverflow)
  useLayoutEffect(() => {
    const recalc = () => {
      const row = headerRowRef.current;
      if (!row) return;
      const brandW = brandRef.current ? brandRef.current.offsetWidth : 240;
      const rightW = headerRightRef.current ? headerRightRef.current.offsetWidth : 280;
      const avail = Math.max(0, row.clientWidth - brandW - rightW - 72);
      setNavAvailWidth(avail);
    };
    recalc();
    if (typeof ResizeObserver === "undefined" || !headerRowRef.current) {
      window.addEventListener("resize", recalc);
      return () => window.removeEventListener("resize", recalc);
    }
    const ro = new ResizeObserver(recalc);
    ro.observe(headerRowRef.current);
    if (brandRef.current) ro.observe(brandRef.current);
    if (headerRightRef.current) ro.observe(headerRightRef.current);
    return () => ro.disconnect();
  }, [bootstrap?.tenant.name, activePortal, authSession.mode]);

  const { primaryNav, overflowNav } = useMemo((): { primaryNav: NavItemDef[]; overflowNav: NavItemDef[] } => {
    const itemWidths = portalPrimaryNav.map((it, idx) => {
      let w = measureNavLabelPx(it.label) + 8;
      if (it.badge !== undefined && it.badge > 0) w += 28;
      if (it.disabled && it.disabledTip) w += 24;
      if (it.sepBefore && idx > 0) w += 20;
      return w;
    });

    const gap = 20;
    const moreReserve = 94;
    const hasStaticOverflow = portalStaticOverflow.length > 0;
    const totalPrimaryWidth = itemWidths.reduce((acc, w, idx) => acc + w + (idx > 0 ? gap : 0), 0);
    const budget = hasStaticOverflow ? Math.max(0, navAvailWidth - moreReserve) : navAvailWidth;

    if (totalPrimaryWidth <= budget) {
      return { primaryNav: portalPrimaryNav, overflowNav: portalStaticOverflow };
    }

    const fitBudget = Math.max(0, navAvailWidth - moreReserve);
    const visible: NavItemDef[] = [];
    let autoOverflow: NavItemDef[] = [];
    let used = 0;

    for (let i = 0; i < portalPrimaryNav.length; i++) {
      const need = itemWidths[i] + (visible.length > 0 ? gap : 0);
      if (used + need <= fitBudget) {
        visible.push(portalPrimaryNav[i]);
        used += need;
      } else {
        autoOverflow = portalPrimaryNav.slice(i);
        break;
      }
    }

    const combinedOverflow: NavItemDef[] = [...autoOverflow];
    if (autoOverflow.length > 0 && portalStaticOverflow.length > 0) {
      combinedOverflow.push({ ...portalStaticOverflow[0], sepBefore: true }, ...portalStaticOverflow.slice(1));
    } else {
      combinedOverflow.push(...portalStaticOverflow);
    }

    return { primaryNav: visible, overflowNav: combinedOverflow };
  }, [navAvailWidth, portalPrimaryNav, portalStaticOverflow]);

  const overflowHasActive = overflowNav.some((item) => !approverEditTarget && item.id === route);

  const navigateTo = useCallback(
    (target: NavRoute) => {
      setApproverEditTarget(null);
      setRoute(target);
      setMoreMenuOpen(false);
      setMobileNavOpen(false);
      if (target === "BULK_UPLOAD" && activePortal === "ADMIN") {
        return;
      }
      const neededPortal = portalForRoute(target);
      if (neededPortal !== activePortal && availablePortals.includes(neededPortal)) {
        if (authSession.mode === "production") {
          setProdPortal(neededPortal);
        } else {
          setDemoRole(neededPortal);
        }
      }
    },
    [activePortal, authSession.mode, availablePortals]
  );

  const commandItems: CommandItem[] = useMemo(() => {
    const canSeeApprove = availablePortals.includes("APPROVER") || availablePortals.includes("ADMIN");
    const canSeeAdmin = availablePortals.includes("ADMIN");
    const base: CommandItem[] = [
      { id: "nav-ts", group: "Consultant", label: "Timesheet Grid", hint: "Time entry", onRun: () => switchPortal("CONSULTANT", "TIMESHEET") },
      { id: "nav-months", group: "Consultant", label: "My Months Overview", hint: "Annual status", onRun: () => switchPortal("CONSULTANT", "MY_MONTHS") }
    ];
    if (canSeeApprove) {
      base.push(
        { id: "nav-app", group: "Team Lead", label: "Team Lead Approval Worklist", hint: `${pendingApprovalsCount} open`, onRun: () => switchPortal("APPROVER", "APPROVALS") },
        { id: "nav-bulk", group: "Team Lead", label: "Bulk Upload Timesheets (4-Step Wizard & Runs)", hint: "CSV / Undo", onRun: () => switchPortal(canSeeAdmin ? "ADMIN" : "APPROVER", "BULK_UPLOAD") }
      );
    }
    if (canSeeAdmin) {
      base.push(
        { id: "nav-unl", group: "Admin", label: "Timesheets Status Administration", onRun: () => switchPortal("ADMIN", "UNLOCK") },
        { id: "nav-po", group: "Admin", label: "PO Budgets & Bulk Excel Paste", onRun: () => switchPortal("ADMIN", "PO_BUDGETS") },
        { id: "nav-exp", group: "Admin", label: "Month-End Close (Net-Delta Exports)", onRun: () => switchPortal("ADMIN", "EXPORTS") },
        { id: "nav-cut", group: "Admin", label: "Period Calendar & Deadlines", onRun: () => switchPortal("ADMIN", "CUTOFFS") },
        { id: "nav-par", group: "Admin", label: "Application Settings & Governance Rules", onRun: () => switchPortal("ADMIN", "PARAMS") },
        { id: "nav-md", group: "Admin", label: "Master Data (Users, Teams, Objects, Tariffs)", onRun: () => switchPortal("ADMIN", "MASTER_DATA") },
        { id: "nav-br", group: "Admin", label: "Branding, Logo & Header Theme", onRun: () => switchPortal("ADMIN", "BRANDING") },
        { id: "nav-lic", group: "Admin", label: "License Key & Plan", onRun: () => switchPortal("ADMIN", "LICENSE") },
        { id: "nav-sn", group: "Admin", label: "Safety Net (Emergency Repair)", hint: "Danger", onRun: () => switchPortal("ADMIN", "SAFETY_NET") }
      );
    }
    return base;
  }, [availablePortals, pendingApprovalsCount, switchPortal]);

  if (authSession.mode === "production" && authSession.needsSetup) {
    return <FirstRunSetupView onCompleteSetup={handleCompleteSetup} />;
  }
  if (authSession.mode === "production" && !authSession.authenticated) {
    return <ProductionLoginView onLogin={handleLogin} />;
  }
  if (!adapter || !bootstrap) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-page text-xs font-medium text-slate-500">
        Loading TaktSheet workspace...
      </div>
    );
  }

  const isLightHeader = bootstrap.tenant.branding.sidebarStyle === "LIGHT";
  const hasWhiteLabel = bootstrap.licenseStatus.unlockedFeatures.includes("WHITE_LABEL");
  const actorId =
    authSession.user?.id ??
    (demoRole === "ADMIN" ? "u-admin-1" : demoRole === "APPROVER" ? "u-lead-1" : consultantUserId);
  const currentActorUser = bootstrap.users.find((u) => u.id === actorId) ?? bootstrap.users[0];
  const currentActorOrg = bootstrap.orgUnits.find((o) => o.id === currentActorUser?.orgUnitId);
  const activeGuide = !approverEditTarget ? SCREEN_GUIDES[route] : undefined;

  return (
    <div className="flex min-h-screen flex-col bg-surface-page">
      {/* TRACE-INSPIRED EXECUTIVE TOP CHROME */}
      <div className="no-print sticky top-0 z-40 shadow-xs">
        <header className={isLightHeader ? "trc-header-light" : "trc-header"}>
          <div
            ref={headerRowRef}
            className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6"
          >
            {/* Left: Brand + Dynamically-Sized Horizontal Link Nav + More Overflow */}
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md lg:hidden ${
                  isLightHeader ? "text-slate-700 hover:bg-slate-100" : "text-white hover:bg-white/15"
                }`}
              >
                <Menu className="h-5 w-5" />
              </button>

              <button
                ref={brandRef}
                type="button"
                onClick={() => navigateTo(defaultRouteForPortal(activePortal))}
                className="flex shrink-0 items-center gap-2.5 py-2 text-left"
              >
                {bootstrap.tenant.branding.logoDataUrl ? (
                  <img
                    src={bootstrap.tenant.branding.logoDataUrl}
                    alt={bootstrap.tenant.name}
                    className="h-9 w-9 shrink-0 rounded-md bg-white object-contain p-0.5 shadow-2xs"
                  />
                ) : (
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-xs font-bold tracking-tight ${
                      isLightHeader
                        ? "btn-brand"
                        : "border border-white/30 bg-white/15 text-white"
                    }`}
                  >
                    TS
                  </div>
                )}
                <span className="whitespace-nowrap text-[17px] font-semibold tracking-tight">
                  {bootstrap.tenant.name}
                </span>
              </button>

              {/* Desktop Horizontal Link Nav (auto-overflows cleanly into More) */}
              <nav aria-label="Primary navigation" className="ml-4 hidden min-w-0 items-center gap-5 lg:flex">
                {primaryNav.map((item) => {
                  const active = !approverEditTarget && route === item.id;
                  return (
                    <div key={item.id} className="inline-flex shrink-0 items-center gap-1.5">
                      {item.sepBefore && (
                        <span
                          aria-hidden="true"
                          className={`mr-1.5 select-none text-sm ${
                            isLightHeader ? "text-slate-300" : "text-white/35"
                          }`}
                        >
                          |
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={item.disabled}
                        data-active={active ? "true" : undefined}
                        data-danger={item.danger ? "true" : undefined}
                        onClick={() => !item.disabled && navigateTo(item.id)}
                        className="trc-nav-link"
                      >
                        <span>{item.label}</span>
                        {item.badge !== undefined && item.badge > 0 && (
                          <span
                            className={`rounded px-1.5 py-0.2 text-[10.5px] font-bold ${
                              isLightHeader
                                ? "bg-amber-100 text-amber-900"
                                : "bg-[#FF6200] text-[#13212F]"
                            }`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                      {item.disabled && item.disabledTip && (
                        <InfoPopover
                          title={item.label}
                          body={item.disabledTip}
                          inverted={!isLightHeader}
                        />
                      )}
                    </div>
                  );
                })}

                {overflowNav.length > 0 && (
                  <div ref={moreMenuRef} className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setMoreMenuOpen((v) => !v)}
                      aria-expanded={moreMenuOpen}
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-2.5 py-1 text-[13px] font-medium transition ${
                        isLightHeader
                          ? overflowHasActive
                            ? "border-[var(--brand-primary)] bg-brand-soft font-semibold text-brand"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                          : overflowHasActive
                            ? "border-white bg-white/25 font-semibold text-white"
                            : "border-white/35 bg-white/10 text-white hover:bg-white/20"
                      }`}
                    >
                      More
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>

                    {moreMenuOpen && (
                      <div className="modal-surface absolute left-0 top-10 z-50 w-72 rounded-md border border-slate-200 bg-white py-1 text-slate-800">
                        {overflowNav.map((item) => {
                          const active = !approverEditTarget && route === item.id;
                          return (
                            <div key={item.id}>
                              {item.sepBefore && <div className="my-1 border-t border-slate-200" />}
                              <button
                                type="button"
                                disabled={item.disabled}
                                onClick={() => !item.disabled && navigateTo(item.id)}
                                className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-xs transition ${
                                  active
                                    ? "bg-[#eaf2fa] font-bold text-brand"
                                    : item.danger
                                      ? "font-semibold text-[#bb0000] hover:bg-rose-50"
                                      : "text-slate-700 hover:bg-slate-50 disabled:text-slate-400"
                                }`}
                              >
                                <span>{item.label}</span>
                                {item.badge !== undefined && item.badge > 0 && (
                                  <span className="rounded bg-[#FF6200] px-1.5 py-0.5 text-[10px] font-bold text-[#13212F]">
                                    {item.badge}
                                  </span>
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </nav>
            </div>

            {/* Right: Compact Quick Jump, Mode Badge, User Identity */}
            <div ref={headerRightRef} className="flex shrink-0 items-center gap-2.5 whitespace-nowrap">
              <button
                type="button"
                onClick={() => setCmdOpen(true)}
                title="Quick jump (Ctrl+K)"
                aria-label="Quick jump (Ctrl+K)"
                className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs font-medium transition ${
                  isLightHeader
                    ? "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    : "border-white/35 bg-white/10 text-white hover:bg-white/20"
                }`}
              >
                <Command className="h-3.5 w-3.5" />
                <kbd
                  className={`hidden rounded px-1 font-mono text-[10px] xl:inline ${
                    isLightHeader ? "border border-slate-200 bg-white text-slate-500" : "bg-white/15 text-white/90"
                  }`}
                >
                  Ctrl K
                </kbd>
              </button>

              <span
                className={`hidden rounded px-2 py-0.5 text-[10.5px] font-bold tracking-wide sm:inline-flex ${
                  runtimeMode === "DEMO_BROWSER"
                    ? "bg-[#FF6200] text-[#13212F]"
                    : isLightHeader
                      ? "bg-slate-800 text-white"
                      : "border border-white/30 bg-white/15 text-white"
                }`}
              >
                {runtimeMode === "DEMO_BROWSER" ? "DEMO" : "SQLITE"}
              </span>

              <div className="hidden text-right leading-tight md:block">
                <div className="text-[13px] font-semibold">
                  {currentActorUser?.fullName ?? "User"}{" "}
                  <span className="font-normal opacity-80">({currentActorUser?.externalEmpId ?? "-"})</span>
                </div>
                <div className="text-[11px] opacity-80">{activeRoleLabel}</div>
              </div>

              {authSession.mode === "production" && authSession.user && (
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign out"
                  aria-label="Sign out"
                  className={`rounded-md p-1.5 transition ${
                    isLightHeader ? "text-slate-600 hover:bg-slate-100" : "text-white/85 hover:bg-white/15 hover:text-white"
                  }`}
                >
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* CLEAN WHITE CONTEXT BAR (Org Unit, Portal/Role Switcher, Consultant Switcher, Refresh) */}
        <div className="trc-context-bar">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 py-1.5 sm:px-6">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[13px] font-semibold text-slate-900">
                {currentActorOrg ? `${currentActorOrg.code} · ${currentActorOrg.name}` : bootstrap.tenant.name}
              </span>

              {availablePortals.length > 1 && (
                <div className="flex items-center gap-1.5 border-l border-slate-200 pl-3">
                  <span className="text-xs text-slate-500">
                    {authSession.mode === "demo" ? "Role:" : "Portal:"}
                  </span>
                  <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11.5px] font-semibold">
                    {availablePortals.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => switchPortal(r)}
                        className={`rounded px-2.5 py-0.5 transition ${
                          activePortal === r ? "btn-brand" : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {r === "CONSULTANT" ? "Consultant" : r === "APPROVER" ? "Team Lead" : "Admin"}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {authSession.mode === "demo" && (route === "TIMESHEET" || route === "MY_MONTHS") && !approverEditTarget && (
                <div className="flex items-center gap-1.5 border-l border-slate-200 pl-3">
                  <label htmlFor="ctx-consultant-select" className="text-xs text-slate-500">
                    Consultant:
                  </label>
                  <select
                    id="ctx-consultant-select"
                    value={consultantUserId}
                    onChange={(e) => setConsultantUserId(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-800 focus:border-[var(--brand-primary)] focus:outline-none"
                  >
                    {bootstrap.users
                      .filter((u) => u.active)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.fullName} ({u.externalEmpId})
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="hidden text-slate-500 sm:inline">
                Last refreshed: <strong className="font-medium text-slate-700">{formatTimeHm(lastRefreshedAt)}</strong>
              </span>
              <button
                type="button"
                onClick={() => void refreshBootstrap()}
                className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </button>
              {runtimeMode === "DEMO_BROWSER" && adapter.resetDemo && (
                <button
                  type="button"
                  onClick={() => void handleResetDemo()}
                  className="inline-flex items-center gap-1 border-l border-slate-200 pl-3 font-medium text-slate-600 hover:text-slate-900"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset demo
                </button>
              )}
              {!hasWhiteLabel && (
                <a
                  href="https://github.com/djrien-ai/taktsheet"
                  target="_blank"
                  rel="noreferrer"
                  className="hidden items-center gap-1 border-l border-slate-200 pl-3 text-[11px] text-slate-500 hover:text-slate-900 xl:inline-flex"
                >
                  <Github className="h-3 w-3" /> TaktSheet v{APP_VERSION} · AGPLv3
                </a>
              )}
            </div>
          </div>
        </div>

        {/* REUSABLE COLLAPSIBLE SCREEN GUIDE (Hidden on Consultant Entry / My months) */}
        {activeGuide && (
          <ScreenIntroStrip
            screenKey={route}
            title={activeGuide.title}
            description={activeGuide.description}
          />
        )}
      </div>

      {/* MOBILE NAVIGATION DRAWER (< 1024px) */}
      {mobileNavOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex bg-slate-950/50 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        >
          <div
            className="flex h-full w-72 max-w-[85vw] flex-col bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <span className="font-semibold text-slate-900">{bootstrap.tenant.name}</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close menu"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto p-3">
              {[...primaryNav, ...overflowNav].map((item) => {
                const active = !approverEditTarget && route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={item.disabled}
                    onClick={() => !item.disabled && navigateTo(item.id)}
                    className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs font-medium ${
                      active
                        ? "bg-[#eaf2fa] font-bold text-brand"
                        : item.danger
                          ? "text-[#bb0000] hover:bg-rose-50"
                          : "text-slate-700 hover:bg-slate-100 disabled:text-slate-400"
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="rounded bg-[#FF6200] px-1.5 py-0.5 text-[10px] font-bold text-[#13212F]">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* FULL-WIDTH MAIN WORKSPACE CANVAS */}
      <main className="min-w-0 flex-1 px-4 py-4 sm:px-6">
        <div className="mx-auto max-w-[1600px]">
          {approverEditTarget ? (
            <ConsultantView
              key={`lead-${approverEditTarget.userId}-${approverEditTarget.periodYm}-${refreshNonce}`}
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
              key={`cons-${consultantUserId}-${refreshNonce}`}
              adapter={adapter}
              bootstrap={bootstrap}
              activeUserId={consultantUserId}
              actorId={actorId}
              actorRole="CONSULTANT"
              periodYm={consultantPeriod}
              viewTab={route === "MY_MONTHS" ? "MONTHS" : "GRID"}
              onChangePeriod={setConsultantPeriod}
              onSwitchToGrid={() => setRoute("TIMESHEET")}
              onToast={showToast}
            />
          ) : route === "APPROVALS" ? (
            <ApprovalsView
              key={`appr-${refreshNonce}`}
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
          ) : route === "BULK_UPLOAD" ? (
            <BulkUploadView
              key={`bulk-${refreshNonce}`}
              adapter={adapter}
              bootstrap={bootstrap}
              actorId={actorId}
              actorRole={canAdmin ? "ADMIN" : "APPROVER"}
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
              key={`adm-${route}-${refreshNonce}`}
              adapter={adapter}
              bootstrap={bootstrap}
              actorId={actorId}
              section={route as AdminSection}
              onNavigateSection={(sec) => navigateTo(sec)}
              onRefreshBootstrap={refreshBootstrap}
              onToast={showToast}
            />
          )}
        </div>
      </main>

      {/* Global Command Palette (Ctrl+K) */}
      <CommandPalette open={cmdOpen} items={commandItems} onClose={() => setCmdOpen(false)} />

      {/* Resilient Toast Notification with Expandable Technical Details & Copy */}
      {toast && (
        <div
          className="no-print fixed right-4 bottom-4 z-[70] max-w-md"
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live={toast.tone === "error" ? "assertive" : "polite"}
        >
          <div
            className={`rounded-lg border px-4 py-3 text-xs font-medium shadow-lg ${
              toast.tone === "success"
                ? "border-emerald-300 bg-[#107e3e] text-white"
                : toast.tone === "error"
                  ? "border-rose-300 bg-[#bb0000] text-white"
                  : "border-slate-700 bg-[#13212f] text-white"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {toast.tone === "error" ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : toast.tone === "info" ? (
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div>{toast.message}</div>
                {toast.details && (
                  <div className="mt-1.5 flex items-center gap-3 text-[11px] opacity-90">
                    <button
                      type="button"
                      onClick={() => setToastDetailsOpen((v) => !v)}
                      className="underline hover:opacity-100"
                    >
                      {toastDetailsOpen ? "Hide details" : "Show details"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(`${toast.message}\n${toast.details ?? ""}`);
                      }}
                      className="inline-flex items-center gap-1 underline hover:opacity-100"
                    >
                      <Copy className="h-3 w-3" /> Copy details
                    </button>
                  </div>
                )}
                {toast.details && toastDetailsOpen && (
                  <pre className="mt-2 max-h-32 overflow-auto rounded bg-black/25 p-2 font-mono text-[10.5px] whitespace-pre-wrap">
                    {toast.details}
                  </pre>
                )}
              </div>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss notification"
                className="rounded p-0.5 opacity-80 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
