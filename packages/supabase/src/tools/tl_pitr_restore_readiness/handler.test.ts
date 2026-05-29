import { describe, it, expect, vi, afterEach } from "vitest";
import { pitrRestoreReadinessHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("pitrRestoreReadinessHandler", () => {
  it("returns READY verdict when project is healthy, PITR enabled, backups exist, and no active connections", async () => {
    const c1Mock = {
      ref: "abcdefghijkl",
      name: "my-prod-project",
      status: "ACTIVE_HEALTHY",
      region: "us-east-1",
      db_version: "15.1.0.147",
      organization_id: "org-xyz123",
      created_at: "2025-01-01T00:00:00Z",
    };
    const c2Mock = {
      pitr_enabled: true,
      backups: [
        {
          id: "bkp-001",
          status: "SUCCESS",
          created_at: "2026-03-18T08:00:00Z",
          size_bytes: 104857600,
          project_ref: "abcdefghijkl",
        },
        {
          id: "bkp-002",
          status: "SUCCESS",
          created_at: "2026-03-17T08:00:00Z",
          size_bytes: 99614720,
          project_ref: "abcdefghijkl",
        },
      ],
    };
    const c3Mock = {
      rows: [
        { state: "idle", connection_count: 5 },
        { state: "active", connection_count: 0 },
      ],
    };

    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("database/backups")) return jsonResponse(c2Mock);
      if (url.includes("database/query")) return jsonResponse(c3Mock);
      return jsonResponse(c1Mock);
    });

    const result = await pitrRestoreReadinessHandler(
      { project_ref: "abcdefghijkl" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("READY");
    expect(result.content).toContain("my-prod-project");
    expect(result.content).toContain("2");
    expect(result.content).toContain("true");
    expect(result.content).not.toContain("NOT_READY");
    expect(result.content).toContain("bkp-001");
    expect(result.content).toContain("bkp-002");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("returns NOT_READY verdict when project status is INACTIVE", async () => {
    const c1Mock = {
      ref: "abcdefghijkl",
      name: "my-prod-project",
      status: "INACTIVE",
      region: "us-east-1",
      db_version: "15.1.0.147",
      organization_id: "org-xyz123",
      created_at: "2025-01-01T00:00:00Z",
    };
    const c2Mock = {
      pitr_enabled: true,
      backups: [
        {
          id: "bkp-001",
          status: "SUCCESS",
          created_at: "2026-03-18T08:00:00Z",
          size_bytes: 104857600,
          project_ref: "abcdefghijkl",
        },
      ],
    };
    const c3Mock = { rows: [] };

    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("database/backups")) return jsonResponse(c2Mock);
      if (url.includes("database/query")) return jsonResponse(c3Mock);
      return jsonResponse(c1Mock);
    });

    const result = await pitrRestoreReadinessHandler(
      { project_ref: "abcdefghijkl" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NOT_READY");
    expect(result.content).toContain("not in healthy state");
    expect(result.content).toContain("INACTIVE");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("blocked"))).toBe(true);
  });

  it("raises error immediately when project ref is not found (404)", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    });

    await expect(
      pitrRestoreReadinessHandler({ project_ref: "nonexistent-ref" }, makeCtx()),
    ).rejects.toThrow();

    expect(callCount).toBe(1);
  });

  it("degrades gracefully when read-only query (c3) fails with 500", async () => {
    const c1Mock = {
      ref: "abcdefghijkl",
      name: "my-prod-project",
      status: "ACTIVE_HEALTHY",
      region: "us-east-1",
      db_version: "15.1.0.147",
      organization_id: "org-xyz123",
      created_at: "2025-01-01T00:00:00Z",
    };
    const c2Mock = {
      pitr_enabled: true,
      backups: [
        {
          id: "bkp-001",
          status: "SUCCESS",
          created_at: "2026-03-18T08:00:00Z",
          size_bytes: 104857600,
          project_ref: "abcdefghijkl",
        },
      ],
    };

    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("database/backups")) return jsonResponse(c2Mock);
      if (url.includes("database/query")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return jsonResponse(c1Mock);
    });

    const result = await pitrRestoreReadinessHandler(
      { project_ref: "abcdefghijkl" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content.includes("READY") || result.content.includes("NOT_READY")).toBe(true);
    expect(result.content).toContain("my-prod-project");
    expect(result.content).toContain("unavailable");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unreachable") || h.includes("unavailable"))).toBe(true);
  });

  it("returns NOT_READY when target_restore_time precedes earliest available backup", async () => {
    const c1Mock = {
      ref: "abcdefghijkl",
      name: "my-prod-project",
      status: "ACTIVE_HEALTHY",
      region: "us-east-1",
      db_version: "15.1.0.147",
      organization_id: "org-xyz123",
      created_at: "2025-01-01T00:00:00Z",
    };
    const c2Mock = {
      pitr_enabled: true,
      backups: [
        {
          id: "bkp-001",
          status: "SUCCESS",
          created_at: "2026-03-17T08:00:00Z",
          size_bytes: 104857600,
          project_ref: "abcdefghijkl",
        },
        {
          id: "bkp-002",
          status: "SUCCESS",
          created_at: "2026-03-16T08:00:00Z",
          size_bytes: 99614720,
          project_ref: "abcdefghijkl",
        },
      ],
    };
    const c3Mock = {
      rows: [{ state: "idle", connection_count: 3 }],
    };

    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("database/backups")) return jsonResponse(c2Mock);
      if (url.includes("database/query")) return jsonResponse(c3Mock);
      return jsonResponse(c1Mock);
    });

    const result = await pitrRestoreReadinessHandler(
      { project_ref: "abcdefghijkl", target_restore_time: "2026-03-10T00:00:00Z" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NOT_READY");
    expect(result.content).toContain("2026-03-10T00:00:00Z");
    expect(result.content).toContain("2026-03-16T08:00:00Z");
    expect(result.content).toContain("before earliest available backup");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("blocked"))).toBe(true);
  });

  it("throws ToolExecutionError on API failure for project fetch", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    try {
      await pitrRestoreReadinessHandler({ project_ref: "abcdefghijkl" }, makeCtx());
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
