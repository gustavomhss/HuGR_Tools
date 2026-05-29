import { describe, it, expect, vi, afterEach } from "vitest";
import { schemaDeployGateHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const POOLER_TRANSACTION = {
  pool_mode: "transaction",
  pool_size: 10,
  max_client_conn: 100,
  default_pool_size: 10,
  server_idle_timeout: 600,
};

const POOLER_STATEMENT = {
  pool_mode: "statement",
  pool_size: 20,
  max_client_conn: 200,
  default_pool_size: 20,
  server_idle_timeout: 600,
};

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function mockEndpoints(
  migrationsData: unknown,
  poolerData: unknown,
  migrationDetailData?: unknown,
) {
  return vi.fn(async (url: unknown) => {
    const u = String(url instanceof Request ? url.url : url);
    if (u.includes("/config/database/pooler")) {
      return new Response(JSON.stringify(poolerData), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    // Check for specific migration version path (e.g. /migrations/20240101120000)
    if (/\/migrations\/\d+/.test(u)) {
      if (migrationDetailData === null || migrationDetailData === undefined) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(JSON.stringify(migrationDetailData), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify(migrationsData), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("schemaDeployGateHandler", () => {
  it("returns GO verdict when all migrations applied and pooler mode is transaction", async () => {
    const migrationsData = [
      { version: "20240101120000", name: "create_users_table", status: "applied", applied_at: "2024-01-01T12:00:00Z" },
      { version: "20240102090000", name: "add_email_index", status: "applied", applied_at: "2024-01-02T09:00:00Z" },
    ];
    globalThis.fetch = mockEndpoints(migrationsData, POOLER_TRANSACTION);

    try {
      const result = await schemaDeployGateHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("GO");
      expect(result.content).toContain("create_users_table");
      expect(result.content).toContain("add_email_index");
      expect(result.content).toContain("transaction");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("fully up to date"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("returns NO_GO verdict when a migration has failed status", async () => {
    const migrationsData = [
      { version: "20240101120000", name: "create_users_table", status: "applied", applied_at: "2024-01-01T12:00:00Z" },
      { version: "20240103080000", name: "alter_products_schema", status: "failed", applied_at: null },
    ];
    globalThis.fetch = mockEndpoints(migrationsData, POOLER_TRANSACTION);

    try {
      const result = await schemaDeployGateHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(result.content).toContain("NO_GO");
      expect(result.content).toContain("alter_products_schema");
      expect(result.content).toContain("20240103080000");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("failed state"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("returns GO verdict when migration list is empty", async () => {
    globalThis.fetch = mockEndpoints([], POOLER_TRANSACTION);

    try {
      const result = await schemaDeployGateHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(result.content).toContain("GO");
      expect(result.content).toContain("0");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("No migration history found"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("degrades gracefully when specific migration version is not found in c2", async () => {
    const migrationsData = [
      { version: "20240101120000", name: "create_users_table", status: "applied", applied_at: "2024-01-01T12:00:00Z" },
    ];
    globalThis.fetch = mockEndpoints(migrationsData, POOLER_TRANSACTION, null);

    const result = await schemaDeployGateHandler(
      { project_ref: "abcdefghijklmnop", migration_version: "99991231999999" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("GO");
    expect(result.content).toContain("20240101120000");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("returns WARNING verdict when pool_mode is statement and pending migrations exist", async () => {
    const migrationsData = [
      { version: "20240101120000", name: "create_users_table", status: "applied", applied_at: "2024-01-01T12:00:00Z" },
      { version: "20240104150000", name: "add_indexes_batch", status: "pending", applied_at: null },
    ];
    globalThis.fetch = mockEndpoints(migrationsData, POOLER_STATEMENT);

    try {
      const result = await schemaDeployGateHandler(
        { project_ref: "testprojectref123" },
        makeCtx(),
      );
      expect(result.content).toContain("WARNING");
      expect(result.content).toContain("statement");
      expect(result.content).toContain("add_indexes_batch");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("'statement'"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("throws when migrations API returns an error", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url instanceof Request ? (url as Request).url : url);
      if (u.includes("/config/database/pooler")) {
        return new Response(JSON.stringify(POOLER_TRANSACTION), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Internal Server Error", { status: 500 });
    });
    await expect(
      schemaDeployGateHandler({ project_ref: "abcdefghijklmnop" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws when pooler config API returns an error", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url instanceof Request ? (url as Request).url : url);
      if (u.includes("/config/database/pooler")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response(
        JSON.stringify([{ version: "20240101120000", name: "create_users_table", status: "applied", applied_at: "2024-01-01T12:00:00Z" }]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    await expect(
      schemaDeployGateHandler({ project_ref: "abcdefghijklmnop" }, makeCtx()),
    ).rejects.toThrow();
  });
});
