import { describe, it, expect, vi, afterEach } from "vitest";
import { replicaScaleReadinessHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function mockRoutedResponses(
  routes: Array<{ pattern: string; data: unknown; status?: number }>,
) {
  return vi.fn(async (url: unknown) => {
    const urlStr = String(url);
    for (const route of routes) {
      if (urlStr.includes(route.pattern)) {
        const status = route.status ?? 200;
        return new Response(
          JSON.stringify(route.data),
          status >= 400
            ? { status }
            : { status, headers: { "Content-Type": "application/json" } },
        );
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("replicaScaleReadinessHandler", () => {
  it("returns READY verdict when project is healthy and pooler is correctly configured", async () => {
    globalThis.fetch = mockRoutedResponses([
      {
        pattern: "pgbouncer",
        data: { pool_mode: "transaction", pool_size: 15, max_client_conn: 200, default_pool_size: 15, pgbouncer_enabled: true },
      },
      {
        pattern: "database/postgres",
        data: { effective_cache_size: 524288, max_connections: 100, shared_buffers_bytes: 134217728, work_mem: 4096 },
      },
      {
        pattern: "/v1/projects/",
        data: { ref: "abcdefghijklmnop", name: "my-production-db", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-abc123", created_at: "2024-01-15T10:00:00Z", db_version: "15.1.0.117" },
      },
    ]);

    try {
      const result = await replicaScaleReadinessHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("Readiness Verdict");
      expect(result.content).toContain("Prerequisites Checklist");
      expect(result.content).toContain("PASS");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("read-replicas/setup"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when project is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "Project not found" }), { status: 404 });
    });

    await expect(
      replicaScaleReadinessHandler({ project_ref: "nonexistentref00" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns NOT_READY when project status is INACTIVE", async () => {
    globalThis.fetch = mockRoutedResponses([
      {
        pattern: "pgbouncer",
        data: { pool_mode: "transaction", pool_size: 20, max_client_conn: 200, default_pool_size: 20, pgbouncer_enabled: true },
      },
      {
        pattern: "database/postgres",
        data: { effective_cache_size: 524288, max_connections: 100, shared_buffers_bytes: 134217728, work_mem: 4096 },
      },
      {
        pattern: "/v1/projects/",
        data: { ref: "abcdefghijklmnop", name: "my-paused-db", status: "INACTIVE", region: "us-east-1", organization_id: "org-abc123", created_at: "2024-01-15T10:00:00Z", db_version: "15.1.0.117" },
      },
    ]);

    try {
      const result = await replicaScaleReadinessHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("NOT_READY");
      expect(result.content).toContain("INACTIVE");
      expect(result.content).toContain("FAIL");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("failed"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("returns NEEDS_REVIEW when postgres config is unavailable and pool mode is session", async () => {
    globalThis.fetch = mockRoutedResponses([
      {
        pattern: "pgbouncer",
        data: { pool_mode: "session", pool_size: 15, max_client_conn: 200, default_pool_size: 15, pgbouncer_enabled: true },
      },
      {
        pattern: "database/postgres",
        data: { message: "Internal server error" },
        status: 500,
      },
      {
        pattern: "/v1/projects/",
        data: { ref: "abcdefghijklmnop", name: "my-production-db", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-abc123", created_at: "2024-01-15T10:00:00Z", db_version: "15.1.0.117" },
      },
    ]);

    try {
      const result = await replicaScaleReadinessHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("NEEDS_REVIEW");
      expect(result.content).toContain("WARNING");
      expect(result.content).toContain("session");
      expect(result.content).toContain("postgres config");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
      expect(result.hints.some((h) => h.includes("transaction mode"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
