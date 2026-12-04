import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import {
  ConcurrencyConflictError,
  DEFAULT_TENANT_ID,
  ValidationFailedError,
  type AdminUnlockCommand,
  type ApproveCommand,
  type ApproverEditCommand,
  type CorrectionRequestCommand,
  type PeriodCutoff,
  type PoBudgetImportRow,
  type RejectCommand,
  type ReleaseCommand,
  type SaveDraftCommand,
  type StorageAdapter,
  type SystemParameters,
  type UnapproveCommand
} from "@taktsheet/core";
import { SqliteStorageAdapter } from "./sqliteAdapter.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function buildServer(adapter: StorageAdapter): FastifyInstance {
  const app = Fastify({ logger: false });

  app.register(cors, { origin: true });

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
    adapter: adapter.adapterName,
    timestamp: new Date().toISOString()
  }));

  app.get("/api/bootstrap", async () => adapter.bootstrap(DEFAULT_TENANT_ID));

  app.get<{ Params: { userId: string; periodYm: string } }>("/api/timesheets/:userId/:periodYm", async (req) =>
    adapter.getTimesheet(DEFAULT_TENANT_ID, req.params.userId, req.params.periodYm)
  );

  app.get<{ Params: { userId: string; year: string } }>("/api/users/:userId/months/:year", async (req) =>
    adapter.listUserMonths(DEFAULT_TENANT_ID, req.params.userId, Number(req.params.year))
  );

  app.get<{ Params: { userId: string; periodYm: string } }>(
    "/api/timesheets/:userId/:periodYm/copy-previous",
    async (req) => adapter.copyPreviousMonthLines(DEFAULT_TENANT_ID, req.params.userId, req.params.periodYm)
  );

  app.post<{ Body: SaveDraftCommand }>("/api/timesheets/draft", async (req) =>
    adapter.saveDraft({ ...req.body, tenantId: DEFAULT_TENANT_ID })
  );

  app.post<{ Body: ReleaseCommand }>("/api/timesheets/release", async (req) =>
    adapter.releaseMonth({ ...req.body, tenantId: DEFAULT_TENANT_ID })
  );

  app.post<{ Body: ApproverEditCommand }>("/api/timesheets/approver-edit", async (req) =>
    adapter.saveApproverEdits({ ...req.body, tenantId: DEFAULT_TENANT_ID })
  );

  app.post<{ Body: ApproveCommand }>("/api/timesheets/approve", async (req) =>
    adapter.approveMonth({ ...req.body, tenantId: DEFAULT_TENANT_ID })
  );

  app.post<{ Body: RejectCommand }>("/api/timesheets/reject", async (req) =>
    adapter.rejectMonth({ ...req.body, tenantId: DEFAULT_TENANT_ID })
  );

  app.post<{ Body: UnapproveCommand }>("/api/timesheets/unapprove", async (req) =>
    adapter.unapproveMonth({ ...req.body, tenantId: DEFAULT_TENANT_ID })
  );

  app.post<{ Body: CorrectionRequestCommand }>("/api/timesheets/correction", async (req) =>
    adapter.requestCorrection({ ...req.body, tenantId: DEFAULT_TENANT_ID })
  );

  app.get<{ Querystring: { periodYm: string; orgUnitId?: string; status?: "ALL" | "TO_VALIDATE" | "APPROVED"; search?: string } }>(
    "/api/approvals",
    async (req) =>
      adapter.listApprovals({
        tenantId: DEFAULT_TENANT_ID,
        periodYm: req.query.periodYm || "202611",
        orgUnitId: req.query.orgUnitId,
        status: req.query.status,
        search: req.query.search
      })
  );

  app.get<{ Querystring: { year?: string } }>("/api/admin/cutoffs", async (req) =>
    adapter.listPeriodCutoffs(DEFAULT_TENANT_ID, req.query.year ? Number(req.query.year) : undefined)
  );

  app.post<{ Body: { cutoff: PeriodCutoff; actorId: string } }>("/api/admin/cutoffs", async (req) =>
    adapter.upsertPeriodCutoff({ ...req.body.cutoff, tenantId: DEFAULT_TENANT_ID }, req.body.actorId)
  );

  app.post<{ Body: { year: number; overwrite: boolean; actorId: string } }>(
    "/api/admin/cutoffs/init-year",
    async (req) => adapter.initializeYearCutoffs(DEFAULT_TENANT_ID, req.body.year, req.body.overwrite, req.body.actorId)
  );

  app.get<{ Querystring: { periodYm: string } }>("/api/admin/po-budgets", async (req) =>
    adapter.listPoBudgets(DEFAULT_TENANT_ID, req.query.periodYm || "202612")
  );

  app.post<{
    Body: {
      userId: string;
      periodYm: string;
      allocatedHours: number;
      poNumber: string;
      poItem: string;
      actorId: string;
    };
  }>("/api/admin/po-budgets", async (req) =>
    adapter.upsertPoBudget(
      DEFAULT_TENANT_ID,
      req.body.userId,
      req.body.periodYm,
      req.body.allocatedHours,
      req.body.poNumber,
      req.body.poItem,
      req.body.actorId
    )
  );

  app.post<{ Body: { periodYm: string; rows: PoBudgetImportRow[]; actorId: string } }>(
    "/api/admin/po-budgets/bulk",
    async (req) => adapter.bulkUpsertPoBudgets(DEFAULT_TENANT_ID, req.body.periodYm, req.body.rows, req.body.actorId)
  );

  app.post<{ Body: AdminUnlockCommand }>("/api/admin/unlock", async (req) =>
    adapter.adminUnlock({ ...req.body, tenantId: DEFAULT_TENANT_ID })
  );

  app.get<{ Querystring: { periodYm: string } }>("/api/admin/exports/preview", async (req) =>
    adapter.previewAccountingExport(DEFAULT_TENANT_ID, req.query.periodYm || "202611")
  );

  app.post<{ Body: { periodYm: string; actorId: string } }>("/api/admin/exports/execute", async (req) =>
    adapter.executeAccountingExport(DEFAULT_TENANT_ID, req.body.periodYm, req.body.actorId)
  );

  app.get<{ Querystring: { periodYm?: string } }>("/api/admin/exports/batches", async (req) =>
    adapter.listExportBatches(DEFAULT_TENANT_ID, req.query.periodYm)
  );

  app.get("/api/admin/parameters", async () => adapter.getSystemParameters(DEFAULT_TENANT_ID));

  app.post<{ Body: { params: SystemParameters; actorId: string } }>("/api/admin/parameters", async (req) =>
    adapter.saveSystemParameters(DEFAULT_TENANT_ID, req.body.params, req.body.actorId)
  );

  app.get<{ Querystring: { limit?: string } }>("/api/audit", async (req) =>
    adapter.listAuditEvents(DEFAULT_TENANT_ID, req.query.limit ? Number(req.query.limit) : 100)
  );

  // Serve built frontend in Docker / production single-container mode
  const webDistDir = path.resolve(__dirname, "../../web/dist");
  if (fs.existsSync(webDistDir)) {
    app.register(fastifyStatic, {
      root: webDistDir,
      prefix: "/"
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) {
        return reply.status(404).send({ error: "API route not found" });
      }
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

  const adapter = new SqliteStorageAdapter(dbPath);
  const app = buildServer(adapter);

  app
    .listen({ port, host })
    .then(() => {
      console.log(`TaktSheet API listening on http://${host}:${port} (adapter: ${adapter.adapterName})`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
