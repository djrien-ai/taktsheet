import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildServer } from "./server.js";
import { SqliteStorageAdapter } from "./sqliteAdapter.js";

describe("@taktsheet/api with ACID SQLite adapter", () => {
  it("boots cleanly, serves bootstrap, and enforces HTTP 409 optimistic concurrency", async () => {
    const adapter = new SqliteStorageAdapter(":memory:");
    const app = buildServer(adapter);

    try {
      const health = await app.inject({ method: "GET", url: "/api/health" });
      assert.equal(health.statusCode, 200);
      assert.equal(health.json().status, "ok");

      const tsRes = await app.inject({ method: "GET", url: "/api/timesheets/u-cons-1/202612" });
      assert.equal(tsRes.statusCode, 200);
      const ts = tsRes.json();
      assert.equal(ts.header.status, "DRAFT");

      // Stale version save MUST return HTTP 409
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

      // Valid version save MUST return 200 and increment version
      const okRes = await app.inject({
        method: "POST",
        url: "/api/timesheets/draft",
        payload: {
          userId: "u-cons-1",
          periodYm: "202612",
          expectedVersion: ts.header.version,
          actorId: "u-cons-1",
          actorRole: "CONSULTANT",
          lines: [{ workDate: "2026-12-01", costObjectId: "co-1", serviceCode: "STD", hours: 8 }]
        }
      });
      assert.equal(okRes.statusCode, 200);
      assert.equal(okRes.json().header.version, ts.header.version + 1);
    } finally {
      await app.close();
      adapter.close();
    }
  });
});
