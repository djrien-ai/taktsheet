import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import {
  ConcurrencyConflictError,
  DEFAULT_TENANT_ID,
  ValidationFailedError,
  type AdminUnlockCommand,
  type ApprovalWorklistFilter,
  type ApproveCommand,
  type ApproverEditCommand,
  type AuthSession,
  type BulkTimesheetTargetAction,
  type BulkTimesheetUploadCommand,
  type BulkTimesheetUploadItem,
  type CorrectionRequestCommand,
  type CostObject,
  type InitialSetupCommand,
  type OrgUnit,
  type PeriodCutoff,
  type PoBudgetImportRow,
  type RejectCommand,
  type ReleaseCommand,
  type RestoreVersionCommand,
  type SaveDraftCommand,
  type ServiceCode,
  type SystemParameters,
  type TenantUpdateCommand,
  type UnapproveCommand,
  type User
} from "@taktsheet/core";
import {
  buildClearSessionCookie,
  buildSessionCookie,
  getSessionCookieName,
  parseCookieHeader,
  signSessionToken,
  verifySessionToken
} from "./auth.js";
import { SqliteStorageAdapter } from "./sqliteAdapter.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface ServerOptions {
  authSecret?: string;
}

declare module "fastify" {
  interface FastifyRequest {
    authUser?: User | null;
  }
}

function isValidYmParam(ym: string): boolean {
  if (!/^\d{6}$/.test(ym)) return false;
  const m = Number(ym.slice(4, 6));
  return m >= 1 && m <= 12;
}

function isValidYearParam(raw: string): number | null {
  if (!/^\d{4}$/.test(raw)) return null;
  const y = Number(raw);
  return y >= 2000 && y <= 2100 ? y : null;
}

function highestRole(user: User): "CONSULTANT" | "APPROVER" | "ADMIN" {
  if (user.roles.includes("ADMIN")) return "ADMIN";
  if (user.roles.includes("APPROVER")) return "APPROVER";
  return "CONSULTANT";
}

function hasAnyRole(user: User, ...roles: ("CONSULTANT" | "APPROVER" | "ADMIN")[]): boolean {
  return roles.some((r) => user.roles.includes(r));
}

export function buildServer(adapter: SqliteStorageAdapter, options?: ServerOptions): FastifyInstance {
  const app = Fastify({ logger: false });
  const isProdMode = adapter.mode === "production";
  const providedSecret = options?.authSecret ?? process.env.TAKTSHEET_AUTH_SECRET;
  if (isProdMode && !providedSecret) {
    console.warn("[TaktSheet] WARNING: TAKTSHEET_AUTH_SECRET is not set in production mode. Using ephemeral key; sessions will reset on restart.");
  }
  const authSecret = providedSecret ?? crypto.randomBytes(32).toString("hex");
  const cookieSecure = process.env.COOKIE_SECURE === "true";

  // Harden CORS in production: restrict to explicit allowlist or disable cross-origin when serving same-origin SPA
  const corsAllowlist = (process.env.TAKTSHEET_CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!isProdMode) {
    app.register(cors, { origin: true, credentials: true });
  } else if (corsAllowlist.length > 0) {
    app.register(cors, { origin: corsAllowlist, credentials: true });
  }

  const getAuthenticatedUser = (req: FastifyRequest): User | null => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const token = cookies[getSessionCookieName()];
    const verified = verifySessionToken(token, authSecret);
    if (!verified) return null;
    return adapter.getUserById(verified.userId);
  };

  // Production authentication, RBAC & setup guard
  app.addHook("preHandler", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    if (
      req.url.startsWith("/api/health") ||
      req.url.startsWith("/api/auth/")
    ) {
      return;
    }
    if (!isProdMode) return;

    if (!adapter.isInitialized()) {
      return reply.status(503).send({ error: "Initial setup required.", code: "NEEDS_SETUP" });
    }
    const user = getAuthenticatedUser(req);
    if (!user) {
      return reply.status(401).send({ error: "Authentication required.", code: "UNAUTHORIZED" });
    }
    req.authUser = user;
    if (req.url.startsWith("/api/admin/") && !user.roles.includes("ADMIN")) {
      return reply.status(403).send({ error: "Administrator role required.", code: "FORBIDDEN" });
    }
    if (
      (req.url.startsWith("/api/approvals") || req.url.startsWith("/api/audit") || req.url.startsWith("/api/bulk-upload")) &&
      !hasAnyRole(user, "APPROVER", "ADMIN")
    ) {
      return reply.status(403).send({ error: "Approver or Administrator role required.", code: "FORBIDDEN" });
    }
  });

  const resolveActorId = (req: FastifyRequest, fallback?: string): string => {
    if (isProdMode && req.authUser) return req.authUser.id;
    return fallback || "u-admin-1";
  };

  const resolveConsultantActorRole = (
    req: FastifyRequest,
    fallback: "CONSULTANT" | "APPROVER" | "ADMIN"
  ): "CONSULTANT" | "APPROVER" | "ADMIN" => {
    if (isProdMode && req.authUser) {
      return req.authUser.roles.includes("ADMIN") ? "ADMIN" : "CONSULTANT";
    }
    return fallback;
  };

  const requireApproverOrAdmin = (req: FastifyRequest): "APPROVER" | "ADMIN" => {
    if (!isProdMode) {
      const bodyRole = (req.body as { actorRole?: string } | undefined)?.actorRole;
      return bodyRole === "ADMIN" ? "ADMIN" : "APPROVER";
    }
    const user = req.authUser;
    if (!user || !hasAnyRole(user, "APPROVER", "ADMIN")) {
      const err = new Error("Approver or Administrator role required.") as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }
    return user.roles.includes("ADMIN") ? "ADMIN" : "APPROVER";
  };

  const assertSelfOrReviewer = (req: FastifyRequest, targetUserId: string): void => {
    if (!isProdMode) return;
    const user = req.authUser;
    if (!user) {
      const err = new Error("Authentication required.") as Error & { statusCode?: number };
      err.statusCode = 401;
      throw err;
    }
    if (user.id !== targetUserId && !hasAnyRole(user, "APPROVER", "ADMIN")) {
      const err = new Error("You are not authorized to access another user's timesheet.") as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }
  };

  const assertSelfOrAdmin = (req: FastifyRequest, targetUserId: string): void => {
    if (!isProdMode) return;
    const user = req.authUser;
    if (!user) {
      const err = new Error("Authentication required.") as Error & { statusCode?: number };
      err.statusCode = 401;
      throw err;
    }
    if (user.id !== targetUserId && !user.roles.includes("ADMIN")) {
      const err = new Error("You can only modify your own timesheet.") as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }
  };

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ConcurrencyConflictError) {
      return reply.status(409).send({ error: err.message, code: "CONCURRENCY_CONFLICT" });
    }
    if (err instanceof ValidationFailedError) {
      return reply.status(422).send({ error: err.message, code: "VALIDATION_FAILED", issues: err.issues });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 400;
    return reply.status(status).send({ error: err instanceof Error ? err.message : "Unexpected error" });
  });

  app.get("/api/health", async () => ({
    status: "ok",
    mode: adapter.mode,
    initialized: adapter.isInitialized(),
    adapter: adapter.adapterName,
    timestamp: new Date().toISOString()
  }));

  // --- Auth & First-Run Setup Endpoints ---

  app.get("/api/auth/session", async (req): Promise<AuthSession> => {
    const needsSetup = !adapter.isInitialized();
    if (!isProdMode) {
      return { mode: "demo", needsSetup: false, authenticated: true, user: null };
    }
    if (needsSetup) {
      return { mode: "production", needsSetup: true, authenticated: false, user: null };
    }
    const user = getAuthenticatedUser(req);
    return { mode: "production", needsSetup: false, authenticated: Boolean(user), user };
  });

  app.post<{ Body: InitialSetupCommand }>("/api/auth/setup", async (req, reply) => {
    const admin = adapter.completeInitialSetup(req.body);
    const token = signSessionToken(
      { userId: admin.id, tenantId: admin.tenantId, exp: Date.now() + 7 * 86400000 },
      authSecret
    );
    reply.header("Set-Cookie", buildSessionCookie(token, cookieSecure));
    return { user: admin };
  });

  app.post<{ Body: { email: string; password: string } }>("/api/auth/login", async (req, reply) => {
    const user = adapter.verifyCredentials(req.body.email, req.body.password);
    if (!user) {
      return reply.status(401).send({ error: "Invalid email or password." });
    }
    const token = signSessionToken(
      { userId: user.id, tenantId: user.tenantId, exp: Date.now() + 7 * 86400000 },
      authSecret
    );
    reply.header("Set-Cookie", buildSessionCookie(token, cookieSecure));
    return { user };
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    reply.header("Set-Cookie", buildClearSessionCookie(cookieSecure));
    return { ok: true };
  });

  // --- Core Domain Endpoints ---

  app.get("/api/bootstrap", async () => adapter.bootstrap(DEFAULT_TENANT_ID));

  app.get<{ Params: { userId: string; periodYm: string } }>("/api/timesheets/:userId/:periodYm", async (req) => {
    assertSelfOrReviewer(req, req.params.userId);
    if (!isValidYmParam(req.params.periodYm)) {
      throw new Error(`Invalid period "${req.params.periodYm}". Expected YYYYMM.`);
    }
    return adapter.getTimesheet(DEFAULT_TENANT_ID, req.params.userId, req.params.periodYm);
  });

  app.get<{ Params: { userId: string; year: string } }>("/api/users/:userId/months/:year", async (req) => {
    assertSelfOrReviewer(req, req.params.userId);
    const year = isValidYearParam(req.params.year);
    if (!year) throw new Error(`Invalid year "${req.params.year}".`);
    return adapter.listUserMonths(DEFAULT_TENANT_ID, req.params.userId, year);
  });

  app.get<{ Params: { userId: string; periodYm: string } }>(
    "/api/timesheets/:userId/:periodYm/copy-previous",
    async (req) => {
      assertSelfOrReviewer(req, req.params.userId);
      if (!isValidYmParam(req.params.periodYm)) {
        throw new Error(`Invalid period "${req.params.periodYm}". Expected YYYYMM.`);
      }
      return adapter.copyPreviousMonthLines(DEFAULT_TENANT_ID, req.params.userId, req.params.periodYm);
    }
  );

  app.post<{ Body: SaveDraftCommand }>("/api/timesheets/draft", async (req) => {
    assertSelfOrAdmin(req, req.body.userId);
    return adapter.saveDraft({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId),
      actorRole: resolveConsultantActorRole(req, req.body.actorRole)
    });
  });

  app.post<{ Body: ReleaseCommand }>("/api/timesheets/release", async (req) => {
    assertSelfOrAdmin(req, req.body.userId);
    return adapter.releaseMonth({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId),
      actorRole: resolveConsultantActorRole(req, req.body.actorRole)
    });
  });

  app.post<{ Body: ApproverEditCommand }>("/api/timesheets/approver-edit", async (req) => {
    const actorRole = requireApproverOrAdmin(req);
    return adapter.saveApproverEdits({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId),
      actorRole
    });
  });

  app.post<{ Body: ApproveCommand }>("/api/timesheets/approve", async (req) => {
    const actorRole = requireApproverOrAdmin(req);
    return adapter.approveMonth({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId),
      actorRole,
      forceBypassPo: actorRole === "ADMIN" ? Boolean(req.body.forceBypassPo) : false
    });
  });

  app.post<{ Body: RejectCommand }>("/api/timesheets/reject", async (req) => {
    const actorRole = requireApproverOrAdmin(req);
    return adapter.rejectMonth({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId),
      actorRole
    });
  });

  app.post<{ Body: UnapproveCommand }>("/api/timesheets/unapprove", async (req) => {
    const actorRole = requireApproverOrAdmin(req);
    return adapter.unapproveMonth({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId),
      actorRole
    });
  });

  app.post<{ Body: CorrectionRequestCommand }>("/api/timesheets/correction", async (req) => {
    assertSelfOrAdmin(req, req.body.userId);
    return adapter.requestCorrection({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId)
    });
  });

  // --- Version History & Restore Endpoints ---

  app.get<{ Params: { userId: string; periodYm: string } }>(
    "/api/timesheets/:userId/:periodYm/versions",
    async (req) => {
      assertSelfOrReviewer(req, req.params.userId);
      if (!isValidYmParam(req.params.periodYm)) {
        throw new Error(`Invalid period "${req.params.periodYm}". Expected YYYYMM.`);
      }
      return adapter.listTimesheetVersions(DEFAULT_TENANT_ID, req.params.userId, req.params.periodYm);
    }
  );

  app.post<{ Body: RestoreVersionCommand }>("/api/timesheets/restore", async (req) => {
    assertSelfOrReviewer(req, req.body.userId);
    let actorRole = req.body.actorRole;
    if (isProdMode && req.authUser) {
      actorRole = highestRole(req.authUser);
    }
    return adapter.restoreTimesheetVersion({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId),
      actorRole
    });
  });

  // --- Guided Bulk Upload & Runs (Team Lead + Admin) ---

  app.post<{
    Body: {
      actorId?: string;
      actorRole?: "CONSULTANT" | "APPROVER" | "ADMIN";
      targetAction: BulkTimesheetTargetAction;
      items: BulkTimesheetUploadItem[];
    };
  }>("/api/bulk-upload/preview", async (req) => {
    const actorRole = requireApproverOrAdmin(req);
    return adapter.previewBulkUpload(
      DEFAULT_TENANT_ID,
      resolveActorId(req, req.body.actorId),
      actorRole,
      req.body.targetAction,
      req.body.items
    );
  });

  app.post<{ Body: BulkTimesheetUploadCommand }>("/api/bulk-upload/execute", async (req) => {
    const actorRole = requireApproverOrAdmin(req);
    return adapter.bulkUploadTimesheets({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId),
      actorRole
    });
  });

  app.get<{ Querystring: { limit?: string } }>("/api/bulk-upload/runs", async (req) => {
    requireApproverOrAdmin(req);
    return adapter.listBulkUploadRuns(DEFAULT_TENANT_ID, req.query.limit ? Number(req.query.limit) : 50);
  });

  app.post<{ Params: { runId: string }; Body: { actorId?: string; actorRole?: "APPROVER" | "ADMIN" } }>(
    "/api/bulk-upload/runs/:runId/undo",
    async (req) => {
      const actorRole = requireApproverOrAdmin(req);
      return adapter.undoBulkUploadRun(
        DEFAULT_TENANT_ID,
        req.params.runId,
        resolveActorId(req, req.body?.actorId),
        actorRole
      );
    }
  );

  app.get<{
    Querystring: {
      periodYm: string;
      orgUnitId?: string;
      status?: ApprovalWorklistFilter["status"];
      search?: string;
      includeDrafts?: string;
    };
  }>("/api/approvals", async (req) =>
    adapter.listApprovals({
      tenantId: DEFAULT_TENANT_ID,
      periodYm: req.query.periodYm || "202611",
      orgUnitId: req.query.orgUnitId,
      status: req.query.status,
      search: req.query.search,
      includeDrafts: req.query.includeDrafts === "true"
    })
  );

  // --- FinOps Admin, Master Data, Branding & License Endpoints ---

  app.get<{ Querystring: { year?: string } }>("/api/admin/cutoffs", async (req) =>
    adapter.listPeriodCutoffs(DEFAULT_TENANT_ID, req.query.year ? Number(req.query.year) : undefined)
  );

  app.post<{ Body: { cutoff: PeriodCutoff; actorId: string } }>("/api/admin/cutoffs", async (req) =>
    adapter.upsertPeriodCutoff({ ...req.body.cutoff, tenantId: DEFAULT_TENANT_ID }, resolveActorId(req, req.body.actorId))
  );

  app.post<{ Body: { year: number; overwrite: boolean; actorId: string } }>(
    "/api/admin/cutoffs/init-year",
    async (req) =>
      adapter.initializeYearCutoffs(DEFAULT_TENANT_ID, req.body.year, req.body.overwrite, resolveActorId(req, req.body.actorId))
  );

  app.get<{ Querystring: { periodYm: string } }>("/api/admin/po-budgets", async (req) =>
    adapter.listPoBudgets(DEFAULT_TENANT_ID, req.query.periodYm || "202612")
  );

  app.post<{
    Body: { userId: string; periodYm: string; allocatedHours: number; poNumber: string; poItem: string; actorId: string };
  }>("/api/admin/po-budgets", async (req) =>
    adapter.upsertPoBudget(
      DEFAULT_TENANT_ID,
      req.body.userId,
      req.body.periodYm,
      req.body.allocatedHours,
      req.body.poNumber,
      req.body.poItem,
      resolveActorId(req, req.body.actorId)
    )
  );

  app.post<{ Body: { periodYm: string; rows: PoBudgetImportRow[]; actorId: string } }>(
    "/api/admin/po-budgets/bulk",
    async (req) => adapter.bulkUpsertPoBudgets(DEFAULT_TENANT_ID, req.body.periodYm, req.body.rows, resolveActorId(req, req.body.actorId))
  );

  app.post<{ Body: AdminUnlockCommand }>("/api/admin/unlock", async (req) =>
    adapter.adminUnlock({ ...req.body, tenantId: DEFAULT_TENANT_ID, actorId: resolveActorId(req, req.body.actorId) })
  );

  app.post<{ Body: BulkTimesheetUploadCommand }>("/api/admin/timesheets/bulk-upload", async (req) =>
    adapter.bulkUploadTimesheets({
      ...req.body,
      tenantId: DEFAULT_TENANT_ID,
      actorId: resolveActorId(req, req.body.actorId),
      actorRole: "ADMIN"
    })
  );

  app.get<{ Querystring: { periodYm: string } }>("/api/admin/exports/preview", async (req) =>
    adapter.previewAccountingExport(DEFAULT_TENANT_ID, req.query.periodYm || "202611")
  );

  app.post<{ Body: { periodYm: string; actorId: string } }>("/api/admin/exports/execute", async (req) =>
    adapter.executeAccountingExport(DEFAULT_TENANT_ID, req.body.periodYm, resolveActorId(req, req.body.actorId))
  );

  app.get<{ Querystring: { periodYm?: string } }>("/api/admin/exports/batches", async (req) =>
    adapter.listExportBatches(DEFAULT_TENANT_ID, req.query.periodYm)
  );

  app.get("/api/admin/parameters", async () => adapter.getSystemParameters(DEFAULT_TENANT_ID));

  app.post<{ Body: { params: SystemParameters; actorId: string } }>("/api/admin/parameters", async (req) =>
    adapter.saveSystemParameters(DEFAULT_TENANT_ID, req.body.params, resolveActorId(req, req.body.actorId))
  );

  app.get<{ Querystring: { limit?: string } }>("/api/audit", async (req) =>
    adapter.listAuditEvents(DEFAULT_TENANT_ID, req.query.limit ? Number(req.query.limit) : 100)
  );

  app.post<{ Body: { update: TenantUpdateCommand; actorId: string } }>("/api/admin/tenant", async (req) =>
    adapter.updateTenant(DEFAULT_TENANT_ID, req.body.update, resolveActorId(req, req.body.actorId))
  );

  app.post<{ Body: { orgUnit: OrgUnit; actorId: string } }>("/api/admin/org-units", async (req) =>
    adapter.upsertOrgUnit({ ...req.body.orgUnit, tenantId: DEFAULT_TENANT_ID }, resolveActorId(req, req.body.actorId))
  );

  app.delete<{ Params: { id: string }; Querystring: { actorId?: string } }>("/api/admin/org-units/:id", async (req) => {
    await adapter.deleteOrgUnit(DEFAULT_TENANT_ID, req.params.id, resolveActorId(req, req.query.actorId));
    return { ok: true };
  });

  app.post<{ Body: { user: User; password?: string; actorId: string } }>("/api/admin/users", async (req) =>
    adapter.upsertUser({ ...req.body.user, tenantId: DEFAULT_TENANT_ID }, resolveActorId(req, req.body.actorId), req.body.password)
  );

  app.post<{ Body: { costObject: CostObject; actorId: string } }>("/api/admin/cost-objects", async (req) =>
    adapter.upsertCostObject({ ...req.body.costObject, tenantId: DEFAULT_TENANT_ID }, resolveActorId(req, req.body.actorId))
  );

  app.post<{ Body: { serviceCode: ServiceCode; actorId: string } }>("/api/admin/service-codes", async (req) =>
    adapter.upsertServiceCode({ ...req.body.serviceCode, tenantId: DEFAULT_TENANT_ID }, resolveActorId(req, req.body.actorId))
  );

  app.get("/api/admin/license", async () => adapter.getLicenseStatus(DEFAULT_TENANT_ID));

  app.post<{ Body: { licenseKey: string; actorId: string } }>("/api/admin/license", async (req) =>
    adapter.activateLicenseKey(DEFAULT_TENANT_ID, req.body.licenseKey, resolveActorId(req, req.body.actorId))
  );

  // Keep highestRole referenced if needed by future extensions
  void highestRole;

  const webDistDir = path.resolve(__dirname, "../../web/dist");
  if (fs.existsSync(webDistDir)) {
    app.register(fastifyStatic, { root: webDistDir, prefix: "/" });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.status(404).send({ error: "API route not found" });
      return reply.sendFile("index.html");
    });
  }

  return app;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? "0.0.0.0";
  const dbPath = process.env.TAKTSHEET_DB_PATH ?? path.resolve(process.cwd(), "taktsheet.db");
  const mode = process.env.TAKTSHEET_MODE === "production" ? "production" : "demo";

  const adapter = new SqliteStorageAdapter(dbPath, {
    mode,
    envLicenseKey: process.env.TAKTSHEET_LICENSE_KEY
  });
  const app = buildServer(adapter);

  app
    .listen({ port, host })
    .then(() => {
      console.log(`TaktSheet API listening on http://${host}:${port} (mode: ${mode}, adapter: ${adapter.adapterName})`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
