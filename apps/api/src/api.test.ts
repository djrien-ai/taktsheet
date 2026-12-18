import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { DEFAULT_TENANT_ID } from "@taktsheet/core";
import { buildServer } from "./server.js";
import { SqliteStorageAdapter } from "./sqliteAdapter.js";

describe("@taktsheet/api with ACID SQLite adapter", () => {
  it("boots in demo mode, serves bootstrap, enforces HTTP 409, and updates branding", async () => {
    const adapter = new SqliteStorageAdapter(":memory:", { mode: "demo" });
    const app = buildServer(adapter);

    try {
      const health = await app.inject({ method: "GET", url: "/api/health" });
      assert.equal(health.statusCode, 200);
      assert.equal(health.json().status, "ok");

      const tsRes = await app.inject({ method: "GET", url: "/api/timesheets/u-cons-1/202612" });
      assert.equal(tsRes.statusCode, 200);
      const ts = tsRes.json();

      // Stale version MUST return HTTP 409
      const conflictRes = await app.inject({
        method: "POST",
        url: "/api/timesheets/draft",
        payload: {
          userId: "u-cons-1",
          periodYm: "202612",
          expectedVersion: ts.header.version - 1,
          actorId: "u-cons-1",
          actorRole: "CONSULTANT",
          lines: [{ workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 8 }]
        }
      });
      assert.equal(conflictRes.statusCode, 409);

      // Branding update persists
      const brandRes = await app.inject({
        method: "POST",
        url: "/api/admin/tenant",
        payload: {
          actorId: "u-admin-1",
          update: {
            name: "Bohan Tech",
            holidayCountry: "BE",
            defaultLocale: "EN",
            branding: {
              logoDataUrl: null,
              primaryColor: "#047857",
              sidebarStyle: "LIGHT",
              objectTerminology: "CLIENT_ENGAGEMENT"
            }
          }
        }
      });
      assert.equal(brandRes.statusCode, 200);
      assert.equal(brandRes.json().branding.primaryColor, "#047857");
    } finally {
      await app.close();
      adapter.close();
    }
  });

  it("enforces First-Run Setup Wizard and session cookie auth in production mode", async () => {
    const adapter = new SqliteStorageAdapter(":memory:", { mode: "production" });
    const app = buildServer(adapter, { authSecret: "unit-test-secret" });

    try {
      const sess0 = await app.inject({ method: "GET", url: "/api/auth/session" });
      assert.equal(sess0.json().needsSetup, true);
      assert.equal(sess0.json().authenticated, false);

      // Uninitialized bootstrap must return 503 NEEDS_SETUP
      const bootBlocked = await app.inject({ method: "GET", url: "/api/bootstrap" });
      assert.equal(bootBlocked.statusCode, 503);

      // Complete First-Run Setup Wizard
      const setupRes = await app.inject({
        method: "POST",
        url: "/api/auth/setup",
        payload: {
          companyName: "Acme Corp NV",
          holidayCountry: "BE",
          primaryColor: "#4338CA",
          logoDataUrl: null,
          objectTerminology: "PROJECT_TASK",
          adminFullName: "Alice Admin",
          adminEmail: "alice@acme.example",
          adminPassword: "StrongPassword123!",
          includeStarterServiceCodes: true
        }
      });
      assert.equal(setupRes.statusCode, 200);
      const cookie = setupRes.headers["set-cookie"];
      assert.ok(cookie);

      // Without cookie -> 401
      const unauth = await app.inject({ method: "GET", url: "/api/bootstrap" });
      assert.equal(unauth.statusCode, 401);

      // With cookie -> 200 with clean company name
      const authed = await app.inject({
        method: "GET",
        url: "/api/bootstrap",
        headers: { cookie: Array.isArray(cookie) ? cookie[0] : String(cookie) }
      });
      assert.equal(authed.statusCode, 200);
      assert.equal(authed.json().tenant.name, "Acme Corp NV");
      assert.equal(authed.json().users.length, 1);
    } finally {
      await app.close();
      adapter.close();
    }
  });

  it("migrates legacy SQLite DB by adding correction_period without data loss", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "taktsheet-mig-"));
    const dbFile = path.join(tmpDir, "legacy.db");

    // Create a pre-migration legacy DB without correction_period on timesheet_lines
    const legacyDb = new DatabaseSync(dbFile);
    legacyDb.exec(`
      CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, default_locale TEXT NOT NULL, holiday_country TEXT NOT NULL);
      CREATE TABLE org_units (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, manager_user_id TEXT NOT NULL);
      CREATE TABLE users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, external_emp_id TEXT NOT NULL, email TEXT NOT NULL, full_name TEXT NOT NULL, roles_json TEXT NOT NULL, org_unit_id TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE cost_objects (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, object_type TEXT NOT NULL, code TEXT NOT NULL, sub_code TEXT NOT NULL, label TEXT NOT NULL, org_unit_id TEXT NOT NULL, status TEXT NOT NULL, valid_from TEXT NOT NULL, valid_to TEXT NOT NULL);
      CREATE TABLE service_codes (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, label TEXT NOT NULL, po_weight REAL NOT NULL, sort_order INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE period_cutoffs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, period_ym TEXT NOT NULL, consultant_cutoff TEXT NOT NULL, approver_cutoff TEXT NOT NULL, is_open INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE po_budgets (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, period_ym TEXT NOT NULL, po_number TEXT NOT NULL, po_item TEXT NOT NULL, allocated_hours REAL NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE timesheet_headers (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, period_ym TEXT NOT NULL, status TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, submitted_at TEXT, approved_at TEXT, approved_by TEXT, last_comment TEXT, edited_by_approver INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
      CREATE TABLE timesheet_lines (id TEXT PRIMARY KEY, header_id TEXT NOT NULL, layer TEXT NOT NULL, work_date TEXT NOT NULL, cost_object_id TEXT NOT NULL, service_code TEXT NOT NULL, hours REAL NOT NULL, note TEXT);
      CREATE TABLE system_parameters (tenant_id TEXT PRIMARY KEY, payload_json TEXT NOT NULL);
      CREATE TABLE audit_events (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, reason TEXT, payload_json TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE export_batches (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, period_ym TEXT NOT NULL, exported_at TEXT NOT NULL, exported_by TEXT NOT NULL, line_count INTEGER NOT NULL, total_hours_delta REAL NOT NULL, total_weighted_delta REAL NOT NULL, lines_json TEXT NOT NULL);

      INSERT INTO tenants VALUES ('tenant-demo', 'Legacy Corp', 'EN', 'BE');
      INSERT INTO org_units VALUES ('org-1', 'tenant-demo', 'ENG', 'Engineering', 'u-1');
      INSERT INTO users VALUES ('u-1', 'tenant-demo', 'EMP-1', 'a@legacy.test', 'Alice Legacy', '["CONSULTANT","ADMIN"]', 'org-1', 1);
      INSERT INTO cost_objects VALUES ('co-1', 'tenant-demo', 'PROJECT_TASK', 'PRJ-1', 'T1', 'Legacy Project', 'org-1', 'ACTIVE', '2026-01-01', '2027-12-31');
      INSERT INTO service_codes VALUES ('sc-1', 'tenant-demo', 'STD', 'Standard', 1.0, 1, 1);
      INSERT INTO period_cutoffs VALUES ('cut-202612', 'tenant-demo', '202612', '2027-01-15', '2027-01-20', 1);
      INSERT INTO timesheet_headers VALUES ('ts-u-1-202612', 'tenant-demo', 'u-1', '202612', 'DRAFT', 1, NULL, NULL, NULL, NULL, 0, '2026-12-01T00:00:00Z');
      INSERT INTO timesheet_lines VALUES ('ln-legacy-1', 'ts-u-1-202612', 'DRAFT', '2026-12-01', 'co-1', 'STD', 8.0, 'preserved row');
      INSERT INTO system_parameters VALUES ('tenant-demo', '{"allowApproverUnapprove":true,"allowAdminSuperApprove":false,"lowPoWarnHours":24,"maxDailyHours":12,"noPoPolicy":"WARN_NO_PO","ruleModes":{"R1":"ERROR","R2":"ERROR","R3":"ERROR","R4":"ERROR","R5":"WARNING","R6":"ERROR","R7":"ERROR","R8":"ERROR","R9":"ERROR"},"updatedBy":"u-1","updatedAt":"2026-12-01T00:00:00Z"}');
    `);
    legacyDb.close();

    const adapter = new SqliteStorageAdapter(dbFile, { mode: "production" });
    try {
      const ts = await adapter.getTimesheet("tenant-demo", "u-1", "202612");
      assert.equal(ts.activeLines.length, 1);
      assert.equal(ts.activeLines[0].hours, 8);
      assert.equal(ts.activeLines[0].note, "preserved row");
      assert.equal(ts.activeLines[0].correctionPeriod, null);

      // Verify we can now save a prior-month correction line on the migrated DB
      const saved = await adapter.saveDraft({
        tenantId: "tenant-demo",
        userId: "u-1",
        periodYm: "202612",
        expectedVersion: ts.header.version,
        actorId: "u-1",
        actorRole: "CONSULTANT",
        lines: [
          { workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 8 },
          { workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 3.5, correctionPeriod: "202611" }
        ]
      });
      assert.equal(saved.activeLines.length, 2);
      assert.ok(saved.activeLines.some((l) => l.correctionPeriod === "202611" && l.hours === 3.5));
    } finally {
      adapter.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("persists prior-month correction lines through save, release, approve, and net-delta export", async () => {
    const adapter = new SqliteStorageAdapter(":memory:", { mode: "demo" });
    const app = buildServer(adapter);

    try {
      const ts0 = (await app.inject({ method: "GET", url: "/api/timesheets/u-cons-1/202612" })).json();
      const relRes = await app.inject({
        method: "POST",
        url: "/api/timesheets/release",
        payload: {
          userId: "u-cons-1",
          periodYm: "202612",
          expectedVersion: ts0.header.version,
          actorId: "u-cons-1",
          actorRole: "CONSULTANT",
          lines: [
            { workDate: "2026-12-02", costObjectId: "co-1", serviceCode: "STD", hours: 8 },
            { workDate: "2026-12-02", costObjectId: "co-1", serviceCode: "STD", hours: 5.5, correctionPeriod: "202611" }
          ]
        }
      });
      assert.equal(relRes.statusCode, 200);
      const released = relRes.json();
      assert.equal(released.submittedSnapshot.length, 2);
      assert.ok(released.submittedSnapshot.some((l: { correctionPeriod?: string | null }) => l.correctionPeriod === "202611"));

      // Approvals worklist exposes correctionPeriods
      const appList = (await app.inject({ method: "GET", url: "/api/approvals?periodYm=202612" })).json();
      const elenaRow = appList.find((r: { userId: string }) => r.userId === "u-cons-1");
      assert.deepEqual(elenaRow.correctionPeriods, ["202611"]);

      // Approve and verify accounting export separates regular and correction lines
      const approveRes = await app.inject({
        method: "POST",
        url: "/api/timesheets/approve",
        payload: {
          userId: "u-cons-1",
          periodYm: "202612",
          expectedVersion: released.header.version,
          actorId: "u-lead-1",
          actorRole: "APPROVER"
        }
      });
      assert.equal(approveRes.statusCode, 200);

      const preview = (await app.inject({ method: "GET", url: "/api/admin/exports/preview?periodYm=202612" })).json();
      assert.equal(preview.length, 2);
      assert.ok(preview.some((l: { correctionPeriod?: string | null; hours: number }) => l.correctionPeriod === "202611" && l.hours === 5.5));
      assert.ok(preview.some((l: { correctionPeriod?: string | null; hours: number }) => !l.correctionPeriod && l.hours === 8));

      // Execute export batch -> subsequent preview must be empty (zero double-billing)
      const execRes = await app.inject({
        method: "POST",
        url: "/api/admin/exports/execute",
        payload: { periodYm: "202612", actorId: "u-admin-1" }
      });
      assert.equal(execRes.statusCode, 200);
      assert.equal(execRes.json().lineCount, 2);

      const previewAfter = (await app.inject({ method: "GET", url: "/api/admin/exports/preview?periodYm=202612" })).json();
      assert.equal(previewAfter.length, 0);

      // Unlock, increase ONLY the correction line from 5.5 -> 7.5, re-approve -> exact +2.00h ADJUSTMENT delta with correctionPeriod 202611
      const unappRes = await app.inject({
        method: "POST",
        url: "/api/admin/unlock",
        payload: {
          userId: "u-cons-1",
          periodYm: "202612",
          action: "UNAPPROVE",
          actorId: "u-admin-1",
          actorRole: "ADMIN",
          reason: "Adjust prior-month correction"
        }
      });
      assert.equal(unappRes.statusCode, 200);
      const unapp = unappRes.json();

      const editRes = await app.inject({
        method: "POST",
        url: "/api/timesheets/approver-edit",
        payload: {
          userId: "u-cons-1",
          periodYm: "202612",
          expectedVersion: unapp.header.version,
          actorId: "u-admin-1",
          actorRole: "ADMIN",
          approveAfterSave: true,
          lines: [
            { workDate: "2026-12-02", costObjectId: "co-1", serviceCode: "STD", hours: 8 },
            { workDate: "2026-12-02", costObjectId: "co-1", serviceCode: "STD", hours: 7.5, correctionPeriod: "202611" }
          ]
        }
      });
      assert.equal(editRes.statusCode, 200);

      const deltaAfterEdit = (await app.inject({ method: "GET", url: "/api/admin/exports/preview?periodYm=202612" })).json();
      assert.equal(deltaAfterEdit.length, 1);
      assert.equal(deltaAfterEdit[0].correctionPeriod, "202611");
      assert.equal(deltaAfterEdit[0].lineType, "ADJUSTMENT");
      assert.equal(deltaAfterEdit[0].hours, 2);
    } finally {
      await app.close();
      adapter.close();
    }
  });

  it("executes Admin Bulk Timesheet Upload (Draft, Release, lock-skip, validation rejection, audit trail)", async () => {
    const adapter = new SqliteStorageAdapter(":memory:", { mode: "demo" });
    const app = buildServer(adapter);

    try {
      // 1. Bulk upload as DRAFT for u-cons-2 (202612)
      const draftRes = await app.inject({
        method: "POST",
        url: "/api/admin/timesheets/bulk-upload",
        payload: {
          actorId: "u-admin-1",
          targetAction: "SAVE_DRAFT",
          skipLockedMonths: true,
          items: [
            {
              userId: "u-cons-2",
              periodYm: "202612",
              lines: [
                { workDate: "2026-12-01", costObjectId: "co-2", serviceCode: "STD", hours: 7.5 },
                { workDate: "2026-12-02", costObjectId: "co-2", serviceCode: "STD", hours: 4, correctionPeriod: "202611" }
              ]
            }
          ]
        }
      });
      assert.equal(draftRes.statusCode, 200);
      assert.equal(draftRes.json().importedCount, 1);

      const ts2 = (await app.inject({ method: "GET", url: "/api/timesheets/u-cons-2/202612" })).json();
      assert.equal(ts2.header.status, "DRAFT");
      assert.equal(ts2.baseTotal, 11.5);

      // 2. Bulk upload as SAVE_AND_RELEASE with a locked APPROVED month (u-cons-1 / 202611) + unlocked (u-cons-3 / 202612)
      const skipRes = await app.inject({
        method: "POST",
        url: "/api/admin/timesheets/bulk-upload",
        payload: {
          actorId: "u-admin-1",
          targetAction: "SAVE_AND_RELEASE",
          skipLockedMonths: true,
          items: [
            {
              userId: "u-cons-1",
              periodYm: "202611", // already APPROVED in seed
              lines: [{ workDate: "2026-11-02", costObjectId: "co-1", serviceCode: "STD", hours: 8 }]
            },
            {
              userId: "u-cons-3",
              periodYm: "202612",
              lines: [{ workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 8 }]
            }
          ]
        }
      });
      assert.equal(skipRes.statusCode, 200);
      const skipJson = skipRes.json();
      assert.equal(skipJson.importedCount, 1);
      assert.equal(skipJson.skippedCount, 1);
      assert.equal(skipJson.results.find((r: { userId: string }) => r.userId === "u-cons-1").status, "SKIPPED_LOCKED");

      const ts3 = (await app.inject({ method: "GET", url: "/api/timesheets/u-cons-3/202612" })).json();
      assert.equal(ts3.header.status, "RELEASED");

      // 3. Without skipLockedMonths -> fails atomically and does not modify u-cons-4
      const lockFailRes = await app.inject({
        method: "POST",
        url: "/api/admin/timesheets/bulk-upload",
        payload: {
          actorId: "u-admin-1",
          targetAction: "SAVE_DRAFT",
          skipLockedMonths: false,
          items: [
            {
              userId: "u-cons-4",
              periodYm: "202612",
              lines: [{ workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 8 }]
            },
            {
              userId: "u-cons-1",
              periodYm: "202611", // locked APPROVED
              lines: [{ workDate: "2026-11-02", costObjectId: "co-1", serviceCode: "STD", hours: 8 }]
            }
          ]
        }
      });
      assert.equal(lockFailRes.statusCode, 400);
      const ts4 = (await app.inject({ method: "GET", url: "/api/timesheets/u-cons-4/202612" })).json();
      assert.equal(ts4.baseTotal, 0);

      // 4. Validation rejection (> 24h hard ceiling) returns HTTP 422 and rolls back atomically
      const invalidRes = await app.inject({
        method: "POST",
        url: "/api/admin/timesheets/bulk-upload",
        payload: {
          actorId: "u-admin-1",
          targetAction: "SAVE_DRAFT",
          skipLockedMonths: true,
          items: [
            {
              userId: "u-cons-5",
              periodYm: "202612",
              lines: [{ workDate: "2026-12-01", costObjectId: "co-4", serviceCode: "STD", hours: 25 }]
            }
          ]
        }
      });
      assert.equal(invalidRes.statusCode, 422);
      assert.equal(invalidRes.json().code, "VALIDATION_FAILED");

      // 5. Audit trail records both bulk upload actions
      const audits = (await app.inject({ method: "GET", url: "/api/audit?limit=20" })).json();
      assert.ok(audits.some((a: { action: string }) => a.action === "BULK_UPLOAD_DRAFT"));
      assert.ok(audits.some((a: { action: string }) => a.action === "BULK_UPLOAD_RELEASED"));

      // 6. FORCE_APPROVE on a DRAFT timesheet in SQLite preserves all hours and produces accounting export lines
      const curParams = (await app.inject({ method: "GET", url: "/api/admin/parameters" })).json();
      await app.inject({
        method: "POST",
        url: "/api/admin/parameters",
        payload: { params: { ...curParams, allowAdminSuperApprove: true }, actorId: "u-admin-1" }
      });
      const forceRes = await app.inject({
        method: "POST",
        url: "/api/admin/unlock",
        payload: {
          userId: "u-cons-2",
          periodYm: "202612",
          action: "FORCE_APPROVE",
          actorId: "u-admin-1",
          actorRole: "ADMIN",
          reason: "Force approve imported draft"
        }
      });
      assert.equal(forceRes.statusCode, 200);
      const forced = forceRes.json();
      assert.equal(forced.header.status, "APPROVED");
      assert.equal(forced.baseTotal, 11.5);
      assert.equal(forced.submittedSnapshot.length, 2);
      assert.equal(forced.workingLines.length, 2);
    } finally {
      await app.close();
      adapter.close();
    }
  });

  it("enforces strict RBAC, prevents IDOR and actorRole spoofing in production mode, and supports DELETE org-unit without body", async () => {
    const adapter = new SqliteStorageAdapter(":memory:", { mode: "production" });
    const app = buildServer(adapter, { authSecret: "prod-rbac-secret-32-chars-minimum!!" });

    try {
      // 1. Setup admin
      const setupRes = await app.inject({
        method: "POST",
        url: "/api/auth/setup",
        payload: {
          companyName: "Secure Corp",
          holidayCountry: "BE",
          primaryColor: "#025DA4",
          objectTerminology: "PROJECT_TASK",
          adminFullName: "Admin Alice",
          adminEmail: "alice@secure.example",
          adminPassword: "AdminPassword123!"
        }
      });
      assert.equal(setupRes.statusCode, 200);
      const adminCookie = (setupRes.headers["set-cookie"] as string).split(";")[0];

      // 2. Create a Consultant user + an extra OrgUnit via admin
      const userRes = await app.inject({
        method: "POST",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
        payload: {
          actorId: "spoofed-actor",
          password: "ConsPassword123!",
          user: {
            id: "u-cons-sec",
            tenantId: DEFAULT_TENANT_ID,
            externalEmpId: "SEC-001",
            email: "bob@secure.example",
            fullName: "Bob Consultant",
            roles: ["CONSULTANT"],
            orgUnitId: "org-main",
            active: true
          }
        }
      });
      assert.equal(userRes.statusCode, 200);

      const orgRes = await app.inject({
        method: "POST",
        url: "/api/admin/org-units",
        headers: { cookie: adminCookie },
        payload: {
          actorId: "u-admin-1",
          orgUnit: { id: "org-temp", tenantId: DEFAULT_TENANT_ID, code: "TMP", name: "Temp Team", managerUserId: "u-admin-1" }
        }
      });
      assert.equal(orgRes.statusCode, 200);

      // Verify DELETE org-unit works with empty body (no Content-Type: application/json)
      const delRes = await app.inject({
        method: "DELETE",
        url: "/api/admin/org-units/org-temp",
        headers: { cookie: adminCookie }
      });
      assert.equal(delRes.statusCode, 200);

      // Verify Admin audit used authenticated admin id, NOT spoofed-actor
      const auditRes = await app.inject({ method: "GET", url: "/api/audit?limit=10", headers: { cookie: adminCookie } });
      const audits = auditRes.json() as { action: string; actorId: string }[];
      const userCreated = audits.find((a) => a.action === "USER_CREATED");
      assert.equal(userCreated?.actorId, "u-admin-1");

      // 3. Log in as Consultant Bob
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: "bob@secure.example", password: "ConsPassword123!" }
      });
      assert.equal(loginRes.statusCode, 200);
      const bobCookie = (loginRes.headers["set-cookie"] as string).split(";")[0];

      // 4. Consultant Bob CANNOT access Admin endpoints, Approvals worklist, Audit log, or Admin's timesheet
      assert.equal((await app.inject({ method: "GET", url: "/api/admin/parameters", headers: { cookie: bobCookie } })).statusCode, 403);
      assert.equal((await app.inject({ method: "GET", url: "/api/approvals?periodYm=202612", headers: { cookie: bobCookie } })).statusCode, 403);
      assert.equal((await app.inject({ method: "GET", url: "/api/audit", headers: { cookie: bobCookie } })).statusCode, 403);
      assert.equal((await app.inject({ method: "GET", url: "/api/timesheets/u-admin-1/202612", headers: { cookie: bobCookie } })).statusCode, 403);

      // 5. Consultant Bob CANNOT self-approve or spoof actorRole: "ADMIN"
      const selfApproveRes = await app.inject({
        method: "POST",
        url: "/api/timesheets/approve",
        headers: { cookie: bobCookie },
        payload: {
          userId: "u-cons-sec",
          periodYm: "202612",
          expectedVersion: 1,
          actorId: "u-admin-1",
          actorRole: "ADMIN",
          forceBypassPo: true
        }
      });
      assert.equal(selfApproveRes.statusCode, 403);

      // 6. Consultant Bob CANNOT save draft for another user
      const idorDraftRes = await app.inject({
        method: "POST",
        url: "/api/timesheets/draft",
        headers: { cookie: bobCookie },
        payload: {
          userId: "u-admin-1",
          periodYm: "202612",
          expectedVersion: 1,
          actorId: "u-admin-1",
          actorRole: "ADMIN",
          lines: []
        }
      });
      assert.equal(idorDraftRes.statusCode, 403);

      // 7. Consultant Bob CAN read his own timesheet
      const ownTsRes = await app.inject({
        method: "GET",
        url: "/api/timesheets/u-cons-sec/202612",
        headers: { cookie: bobCookie }
      });
      assert.equal(ownTsRes.statusCode, 200);

      // 8. Logout invalidates cookie
      const logoutRes = await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie: bobCookie } });
      assert.equal(logoutRes.statusCode, 200);
      assert.match(String(logoutRes.headers["set-cookie"]), /Max-Age=0/);
    } finally {
      await app.close();
      adapter.close();
    }
  });

  it("surfaces open advisories on /api/approvals and rejects negative PO budgets on /api/admin/po-budgets", async () => {
    const adapter = new SqliteStorageAdapter(":memory:", { mode: "demo" });
    const app = buildServer(adapter);

    try {
      const tsRes = await app.inject({ method: "GET", url: "/api/timesheets/u-cons-1/202612" });
      assert.equal(tsRes.statusCode, 200);
      const ts = tsRes.json();

      // Release with STD booked on Saturday 2026-12-05
      const relRes = await app.inject({
        method: "POST",
        url: "/api/timesheets/release",
        payload: {
          userId: "u-cons-1",
          periodYm: "202612",
          expectedVersion: ts.header.version,
          actorId: "u-cons-1",
          actorRole: "CONSULTANT",
          lines: [
            { workDate: "2026-12-04", costObjectId: "co-1", serviceCode: "STD", hours: 8 },
            { workDate: "2026-12-05", costObjectId: "co-1", serviceCode: "STD", hours: 4 }
          ]
        }
      });
      assert.equal(relRes.statusCode, 200);

      const appRes = await app.inject({ method: "GET", url: "/api/approvals?periodYm=202612" });
      assert.equal(appRes.statusCode, 200);
      const rows = appRes.json() as { userId: string; advisoryCount: number; advisories: { rule: string; severity: string }[] }[];
      const elena = rows.find((r) => r.userId === "u-cons-1");
      assert.ok(elena);
      assert.equal(elena.advisoryCount, 1);
      assert.equal(elena.advisories[0].rule, "R5");
      assert.equal(elena.advisories[0].severity, "WARNING");

      // Negative PO budget must be rejected with HTTP 400 and clear error message
      const negPoRes = await app.inject({
        method: "POST",
        url: "/api/admin/po-budgets",
        payload: {
          userId: "u-cons-1",
          periodYm: "202612",
          allocatedHours: -25,
          poNumber: "PO-2026-101",
          poItem: "L1",
          actorId: "u-admin-1"
        }
      });
      assert.equal(negPoRes.statusCode, 400);
      assert.match(String(negPoRes.json().error), /greater than or equal to 0/i);

      // Zero PO budget is valid
      const zeroPoRes = await app.inject({
        method: "POST",
        url: "/api/admin/po-budgets",
        payload: {
          userId: "u-cons-1",
          periodYm: "202612",
          allocatedHours: 0,
          poNumber: "PO-2026-101",
          poItem: "L1",
          actorId: "u-admin-1"
        }
      });
      assert.equal(zeroPoRes.statusCode, 200);
      assert.equal(zeroPoRes.json().allocatedHours, 0);
    } finally {
      await app.close();
      adapter.close();
    }
  });

  it("supports Version History, Restore, Bulk Preview, 3-Choice Upload, and 1-Click Run Undo via REST API", async () => {
    const adapter = new SqliteStorageAdapter(":memory:", { mode: "demo" });
    const app = buildServer(adapter);

    try {
      // 1. Fetch seeded Version History for Lucas Nov 2026
      const verRes = await app.inject({ method: "GET", url: "/api/timesheets/u-cons-2/202611/versions" });
      assert.equal(verRes.statusCode, 200);
      const versions = verRes.json() as { id: string; versionNo: number; source: string; fingerprint: string }[];
      assert.equal(versions.length, 2);
      assert.equal(versions[0].source, "APPROVER_EDIT");

      // 2. Restore v1 via POST /api/timesheets/restore
      const tsRes = await app.inject({ method: "GET", url: "/api/timesheets/u-cons-2/202611" });
      const ts = tsRes.json();
      const restoreRes = await app.inject({
        method: "POST",
        url: "/api/timesheets/restore",
        payload: {
          userId: "u-cons-2",
          periodYm: "202611",
          versionId: versions[1].id,
          expectedVersion: ts.header.version,
          actorId: "u-lead-1",
          actorRole: "APPROVER",
          note: "API restore test"
        }
      });
      assert.equal(restoreRes.statusCode, 200);
      assert.equal(restoreRes.json().fingerprint, versions[1].fingerprint);

      // 3. Bulk Preview (GREEN / ORANGE / RED)
      const prevRes = await app.inject({
        method: "POST",
        url: "/api/bulk-upload/preview",
        payload: {
          actorId: "u-lead-1",
          actorRole: "APPROVER",
          targetAction: "SAVE_DRAFT",
          items: [
            { userId: "u-cons-4", periodYm: "202612", lines: [{ workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 6.705 }] },
            { userId: "u-cons-1", periodYm: "202612", lines: [{ workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 8 }] },
            { userId: "u-cons-1", periodYm: "202611", lines: [{ workDate: "2026-11-02", costObjectId: "co-1", serviceCode: "STD", hours: 8 }] }
          ]
        }
      });
      assert.equal(prevRes.statusCode, 200);
      const prevGroups = prevRes.json() as { userId: string; periodYm: string; color: string }[];
      assert.equal(prevGroups.find((g) => g.userId === "u-cons-4")?.color, "GREEN");
      assert.equal(prevGroups.find((g) => g.userId === "u-cons-1" && g.periodYm === "202612")?.color, "ORANGE");
      assert.equal(prevGroups.find((g) => g.userId === "u-cons-1" && g.periodYm === "202611")?.color, "RED");

      // 4. Execute Draft bulk upload & Undo run in 1 click
      const execRes = await app.inject({
        method: "POST",
        url: "/api/bulk-upload/execute",
        payload: {
          actorId: "u-lead-1",
          actorRole: "APPROVER",
          fileName: "api-dec.csv",
          targetAction: "SAVE_DRAFT",
          skipLockedMonths: true,
          overwriteUserPeriods: [],
          items: [
            { userId: "u-cons-4", periodYm: "202612", lines: [{ workDate: "2026-12-01", costObjectId: "co-3", serviceCode: "STD", hours: 6.705 }] }
          ]
        }
      });
      assert.equal(execRes.statusCode, 200);
      const execBody = execRes.json();
      assert.ok(execBody.runId);
      assert.equal(execBody.importedCount, 1);

      const runsRes = await app.inject({ method: "GET", url: "/api/bulk-upload/runs" });
      assert.equal(runsRes.statusCode, 200);
      assert.equal(runsRes.json()[0].canUndo, true);

      const undoRes = await app.inject({
        method: "POST",
        url: `/api/bulk-upload/runs/${execBody.runId}/undo`,
        payload: { actorId: "u-lead-1", actorRole: "APPROVER" }
      });
      assert.equal(undoRes.statusCode, 200);
      assert.equal(undoRes.json().status, "UNDONE");

      // Verify 3-decimal value was reverted cleanly to 0
      const afterUndoTs = await app.inject({ method: "GET", url: "/api/timesheets/u-cons-4/202612" });
      assert.equal(afterUndoTs.json().baseTotal, 0);

      // 5. Execute Choice 3: SAVE_RELEASE_APPROVE
      const apprBulkRes = await app.inject({
        method: "POST",
        url: "/api/bulk-upload/execute",
        payload: {
          actorId: "u-lead-1",
          actorRole: "APPROVER",
          fileName: "api-dec-approve.csv",
          targetAction: "SAVE_RELEASE_APPROVE",
          skipLockedMonths: true,
          items: [
            { userId: "u-cons-4", periodYm: "202612", lines: [{ workDate: "2026-12-02", costObjectId: "co-3", serviceCode: "STD", hours: 7.867 }] }
          ]
        }
      });
      assert.equal(apprBulkRes.statusCode, 200);
      assert.equal(apprBulkRes.json().results[0].resultingStatus, "APPROVED");
      assert.equal(apprBulkRes.json().results[0].baseHours, 7.867);
    } finally {
      await app.close();
      adapter.close();
    }
  });
});
