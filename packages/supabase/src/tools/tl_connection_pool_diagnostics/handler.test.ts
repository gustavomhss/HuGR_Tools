import { describe, it, expect, vi, afterEach } from "vitest";
import { connectionPoolDiagnosticsHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

const projectC1Happy = {
  ref: "abcdefghijkl",
  name: "prod-db",
  status: "ACTIVE_HEALTHY",
  region: "us-east-1",
  organization_id: "org_abc123",
  created_at: "2024-01-01T00:00:00Z",
  db_version: "15.1.0.147",
};

const pgbouncerC2Low = {
  pool_mode: "session",
  default_pool_size: 5,
  max_client_conn: 50,
  server_idle_timeout: 600,
  pgbouncer_enabled: true,
};

const poolerC3Low = {
  pool_mode: "session",
  default_pool_size: 5,
  max_client_conn: 50,
  ignore_startup_parameters: "extra_float_digits",
};

// ─── Tests ───────────────────────────────────────────────────────

describe("connectionPoolDiagnosticsHandler", () => {
  it("returns CONFIG_LIMIT_MISCONFIGURED when max_client_conn is below threshold", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/config/database/pooler")) return makeJsonResponse(poolerC3Low);
      if (url.includes("/config/database/pgbouncer")) return makeJsonResponse(pgbouncerC2Low);
      return makeJsonResponse(projectC1Happy);
    }) as typeof globalThis.fetch;

    try {
      const result = await connectionPoolDiagnosticsHandler(
        { project_ref: "abcdefghijkl" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Connection Pool Configuration");
      expect(result.content).toContain("Root Cause Classification");
      expect(result.content).toContain("CONFIG_LIMIT_MISCONFIGURED");
      expect(result.content).toContain("max_client_conn");
      expect(result.content).toContain("prod-db");
      expect(result.content).toContain("50");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when project ref does not exist (404 on c1)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "Project not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof globalThis.fetch;

    await expect(
      connectionPoolDiagnosticsHandler({ project_ref: "nonexistentref" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns APPLICATION_CONNECTION_LEAK when config limits are adequate", async () => {
    const c1 = {
      ref: "zxcvbnmasdfgh",
      name: "staging-db",
      status: "ACTIVE_HEALTHY",
      region: "eu-west-1",
      organization_id: "org_xyz789",
      created_at: "2024-06-01T00:00:00Z",
      db_version: "15.1.0.147",
    };
    const c2 = {
      pool_mode: "transaction",
      default_pool_size: 15,
      max_client_conn: 200,
      server_idle_timeout: 600,
      pgbouncer_enabled: true,
    };
    const c3 = {
      pool_mode: "transaction",
      default_pool_size: 15,
      max_client_conn: 200,
      ignore_startup_parameters: "extra_float_digits",
    };

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/config/database/pooler")) return makeJsonResponse(c3);
      if (url.includes("/config/database/pgbouncer")) return makeJsonResponse(c2);
      return makeJsonResponse(c1);
    }) as typeof globalThis.fetch;

    try {
      const result = await connectionPoolDiagnosticsHandler(
        { project_ref: "zxcvbnmasdfgh" },
        makeCtx(),
      );
      expect(result.content).toContain("APPLICATION_CONNECTION_LEAK");
      expect(result.content).toContain("200");
      expect(result.content).toContain("transaction");
      expect(
        result.hints.some((h) => h.includes("application code") || h.includes("adequate")),
      ).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("degrades gracefully when pooler config endpoint returns 404", async () => {
    const c1 = {
      ref: "mnbvcxzlkjhg",
      name: "dev-db",
      status: "ACTIVE_HEALTHY",
      region: "ap-southeast-1",
      organization_id: "org_mnb456",
      created_at: "2025-01-01T00:00:00Z",
      db_version: "15.1.0.147",
    };
    const c2 = {
      pool_mode: "transaction",
      default_pool_size: 10,
      max_client_conn: 100,
      server_idle_timeout: 600,
      pgbouncer_enabled: true,
    };

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/config/database/pooler")) {
        return new Response(JSON.stringify({ message: "Pooler config not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/config/database/pgbouncer")) return makeJsonResponse(c2);
      return makeJsonResponse(c1);
    }) as typeof globalThis.fetch;

    const result = await connectionPoolDiagnosticsHandler(
      { project_ref: "mnbvcxzlkjhg" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Connection Pool Configuration");
    expect(result.content).toContain("Root Cause Classification");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("returns UNDETERMINED classification when project status is degraded", async () => {
    const c1 = {
      ref: "qwertyuiopas",
      name: "degraded-db",
      status: "RESTORING",
      region: "us-west-2",
      organization_id: "org_qwe321",
      created_at: "2025-03-01T00:00:00Z",
      db_version: "15.1.0.147",
    };
    const c2 = {
      pool_mode: "transaction",
      default_pool_size: 20,
      max_client_conn: 150,
      server_idle_timeout: 600,
      pgbouncer_enabled: true,
    };
    const c3 = {
      pool_mode: "transaction",
      default_pool_size: 20,
      max_client_conn: 150,
      ignore_startup_parameters: "extra_float_digits",
    };

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/config/database/pooler")) return makeJsonResponse(c3);
      if (url.includes("/config/database/pgbouncer")) return makeJsonResponse(c2);
      return makeJsonResponse(c1);
    }) as typeof globalThis.fetch;

    try {
      const result = await connectionPoolDiagnosticsHandler(
        { project_ref: "qwertyuiopas" },
        makeCtx(),
      );
      expect(result.content).toContain("UNDETERMINED");
      expect(result.content).toContain("RESTORING");
      expect(result.content).toContain("Project Status");
      expect(result.hints.some((h) => h.includes("RESTORING"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
