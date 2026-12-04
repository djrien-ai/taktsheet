import { DEFAULT_TENANT_ID, type BootstrapPayload, type Role, type StorageAdapter } from "@taktsheet/core";
import {
  CheckCircle2,
  ClipboardCheck,
  Database,
  Github,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  UserCheck
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { resolveStorageAdapter } from "./adapters/createAdapter";
import { AdminView } from "./views/AdminView";
import { ApprovalsView } from "./views/ApprovalsView";
import { ConsultantView } from "./views/ConsultantView";

interface ToastState {
  id: number;
  message: string;
  tone: "success" | "error" | "info";
}

export function App() {
  const [adapter, setAdapter] = useState<StorageAdapter | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<"DEMO_BROWSER" | "SQLITE_API">("DEMO_BROWSER");
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);

  const [activeRole, setActiveRole] = useState<Role>("CONSULTANT");
  const [consultantUserId, setConsultantUserId] = useState("u-cons-1");
  const [consultantPeriod, setConsultantPeriod] = useState("202612");
  const [approvalsPeriod, setApprovalsPeriod] = useState("202611");

  // Approver Edit Mode target
  const [approverEditTarget, setApproverEditTarget] = useState<{ userId: string; periodYm: string } | null>(null);

  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((message: string, tone: ToastState["tone"] = "info") => {
    const id = Date.now();
    setToast({ id, message, tone });
    setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 4500);
  }, []);

  const init = useCallback(async () => {
    const resolved = await resolveStorageAdapter();
    setAdapter(resolved.adapter);
    setRuntimeMode(resolved.mode);
    const boot = await resolved.adapter.bootstrap(DEFAULT_TENANT_ID);
    setBootstrap(boot);
  }, []);

  useEffect(() => {
    void init();
  }, [init]);

  const refreshBootstrap = useCallback(async () => {
    if (!adapter) return;
    const boot = await adapter.bootstrap(DEFAULT_TENANT_ID);
    setBootstrap(boot);
  }, [adapter]);

  const handleResetDemo = async () => {
    if (!adapter?.resetDemo) return;
    await adapter.resetDemo();
    await refreshBootstrap();
    setApproverEditTarget(null);
    setConsultantUserId("u-cons-1");
    setConsultantPeriod("202612");
    setApprovalsPeriod("202611");
    showToast("Demo dataset reset to factory seed state.", "info");
  };

  if (!adapter || !bootstrap) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm font-medium text-slate-600">
        Loading TaktSheet...
      </div>
    );
  }

  const actorId =
    activeRole === "ADMIN" ? "u-admin-1" : activeRole === "APPROVER" ? "u-lead-1" : consultantUserId;

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Persistent Dark Slate Enterprise Shell Header */}
      <header className="no-print sticky top-0 z-40 border-b border-slate-800 bg-[#0F172A] text-white shadow-sm">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#025DA4] text-sm font-black tracking-tight text-white shadow-inner">
              TS
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold tracking-tight">TaktSheet</span>
                <span className="rounded-full border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-200">
                  {runtimeMode === "SQLITE_API" ? "SQLite ACID API" : "Interactive Live Demo"}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Open-Source PO &amp; Contractor Time Governance · {bootstrap.tenant.name}
              </p>
            </div>
          </div>

          {/* Role Switcher */}
          <nav className="flex items-center rounded-lg bg-slate-800/90 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setApproverEditTarget(null);
                setActiveRole("CONSULTANT");
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                activeRole === "CONSULTANT"
                  ? "bg-[#025DA4] text-white shadow-xs"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" />
              1. Consultant
            </button>
            <button
              type="button"
              onClick={() => {
                setApproverEditTarget(null);
                setActiveRole("APPROVER");
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                activeRole === "APPROVER"
                  ? "bg-[#025DA4] text-white shadow-xs"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              2. Team Lead
            </button>
            <button
              type="button"
              onClick={() => {
                setApproverEditTarget(null);
                setActiveRole("ADMIN");
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                activeRole === "ADMIN"
                  ? "bg-[#025DA4] text-white shadow-xs"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              3. FinOps Admin
            </button>
          </nav>

          {/* Right Meta Actions */}
          <div className="flex items-center gap-2">
            {runtimeMode === "DEMO_BROWSER" && adapter.resetDemo && (
              <button
                type="button"
                onClick={handleResetDemo}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                title="Reset browser localStorage demo dataset"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Demo
              </button>
            )}
            <a
              href="https://github.com/djrien-ai/taktsheet"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <Github className="h-3.5 w-3.5" /> GitHub
            </a>
          </div>
        </div>
      </header>

      {/* Subtle Guided Tour Strip for First-Time Evaluators */}
      <div className="no-print border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-2 text-[11px] text-slate-600 sm:px-6">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1 font-semibold text-[#025DA4]">
              <Shield className="h-3.5 w-3.5" /> Quick Try:
            </span>
            <span>
              <strong>Consultant:</strong> Add Saturday 1.5x hours &amp; watch weighted PO cap update live
            </span>
            <span className="text-slate-300">|</span>
            <span>
              <strong>Team Lead (Nov 2026):</strong> Click <em>Diff</em> on Lucas Peeters to inspect Dual-Snapshot Audit
            </span>
            <span className="text-slate-300">|</span>
            <span>
              <strong>FinOps Admin:</strong> Test <em>Bulk Excel PO Paste</em> &amp; <em>Net-Delta CSV Export</em>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400">
            <Database className="h-3 w-3" /> {adapter.adapterName}
          </span>
        </div>
      </div>

      {/* Main Content Workspace */}
      <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        {approverEditTarget ? (
          <ConsultantView
            adapter={adapter}
            bootstrap={bootstrap}
            activeUserId={approverEditTarget.userId}
            actorId={actorId}
            actorRole={activeRole === "ADMIN" ? "ADMIN" : "APPROVER"}
            periodYm={approverEditTarget.periodYm}
            onChangePeriod={(ym) => setApproverEditTarget({ ...approverEditTarget, periodYm: ym })}
            approverEditMode
            onExitApproverEdit={() => setApproverEditTarget(null)}
            onToast={showToast}
          />
        ) : activeRole === "CONSULTANT" ? (
          <ConsultantView
            adapter={adapter}
            bootstrap={bootstrap}
            activeUserId={consultantUserId}
            actorId={consultantUserId}
            actorRole="CONSULTANT"
            periodYm={consultantPeriod}
            onChangePeriod={setConsultantPeriod}
            onChangeUser={setConsultantUserId}
            onToast={showToast}
          />
        ) : activeRole === "APPROVER" ? (
          <ApprovalsView
            adapter={adapter}
            bootstrap={bootstrap}
            actorId="u-lead-1"
            actorRole="APPROVER"
            periodYm={approvalsPeriod}
            onChangePeriod={setApprovalsPeriod}
            onOpenApproverEdit={(userId, periodYm) => setApproverEditTarget({ userId, periodYm })}
            onToast={showToast}
          />
        ) : (
          <AdminView
            adapter={adapter}
            bootstrap={bootstrap}
            actorId="u-admin-1"
            onRefreshBootstrap={refreshBootstrap}
            onToast={showToast}
          />
        )}
      </main>

      {/* Toast Notification */}
      {toast && (
        <div className="no-print fixed top-16 right-5 z-50 max-w-md animate-fade-in">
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
