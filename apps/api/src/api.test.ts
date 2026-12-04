import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
});
