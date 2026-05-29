import { describe, it, expect, vi, afterEach } from "vitest";
import { advisorBriefHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const PROJECT_C1 = {
  id: "proj_abc123",
  ref: "abcdefghij",
  name: "my-production-db",
  status: "ACTIVE_HEALTHY",
  region: "us-east-1",
  organization_id: "org_xyz",
  created_at: "2025-01-01T00:00:00Z",
  db_version: "15.1.0.146",
};

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("advisorBriefHandler", () => {
  it("happy path — single environment with mixed findings", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input.toString();
      if (url.includes("/advisors/performance")) {
        return jsonResponse([
          { name: "no_index_on_fk", title: "Missing index on foreign key", detail: "Table orders(user_id) has no index.", remediation: "CREATE INDEX ON orders(user_id)", severity: "HIGH", categories: ["performance"], cache_key: "no_index_on_fk_orders_user_id", metadata: {} },
          { name: "seq_scan_large_table", title: "Sequential scan on large table", detail: "Table events has 2M rows and is frequently scanned.", remediation: "Add a covering index on the most-used filter columns.", severity: "MEDIUM", categories: ["performance"], cache_key: "seq_scan_events", metadata: {} },
        ]);
      }
      if (url.includes("/advisors/security")) {
        return jsonResponse([
          { name: "rls_disabled", title: "Row Level Security disabled", detail: "Table users has RLS disabled.", remediation: "Enable RLS: ALTER TABLE users ENABLE ROW LEVEL SECURITY", severity: "CRITICAL", categories: ["security"], cache_key: "rls_disabled_users", metadata: {} },
        ]);
      }
      return jsonResponse(PROJECT_C1);
    });

    const result = await advisorBriefHandler({ project_ref: "abcdefghij" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("abcdefghij");
    expect(result.content).toContain("Row Level Security disabled");
    expect(result.content).toContain("Missing index on foreign key");
    expect(result.content).toContain("Sequential scan on large table");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("performance: 2");
    expect(result.content).toContain("security: 1");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("CRITICAL") || h.includes("HIGH"))).toBe(true);
  });

  it("happy path — dual environment diff mode", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input.toString();
      if (url.includes("zyxwvutsrq") && url.includes("performance")) {
        return jsonResponse([
          { name: "no_index_on_fk", title: "Missing index on foreign key", detail: "Table orders(user_id) has no index.", remediation: "CREATE INDEX ON orders(user_id)", severity: "HIGH", categories: ["performance"], cache_key: "no_index_on_fk", metadata: {} },
          { name: "unvacuumed_table", title: "Table not vacuumed recently", detail: "Table logs has not been vacuumed in 7 days.", remediation: "Run VACUUM ANALYZE logs", severity: "MEDIUM", categories: ["performance"], cache_key: "unvacuumed_logs", metadata: {} },
        ]);
      }
      if (url.includes("zyxwvutsrq") && url.includes("security")) {
        return jsonResponse([
          { name: "anon_key_exposed", title: "Anon key potentially exposed", detail: "Anon key detected in a public-facing configuration.", remediation: "Rotate the anon key and audit all usages.", severity: "CRITICAL", categories: ["security"], cache_key: "anon_key_exposed", metadata: {} },
        ]);
      }
      if (url.includes("/advisors/performance")) {
        return jsonResponse([
          { name: "no_index_on_fk", title: "Missing index on foreign key", detail: "Table orders(user_id) has no index.", remediation: "CREATE INDEX ON orders(user_id)", severity: "HIGH", categories: ["performance"], cache_key: "no_index_on_fk", metadata: {} },
        ]);
      }
      if (url.includes("/advisors/security")) {
        return jsonResponse([]);
      }
      return jsonResponse(PROJECT_C1);
    });

    const result = await advisorBriefHandler(
      { project_ref: "abcdefghij", compare_ref: "zyxwvutsrq" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Missing index on foreign key");
    expect(result.content).toContain("Anon key potentially exposed");
    expect(result.content).toContain("Table not vacuumed recently");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("zyxwvutsrq") && h.includes("abcdefghij"))).toBe(true);
  });

  it("error — project not found (c1 returns 404)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "Project not found" }), { status: 404 });
    });

    await expect(
      advisorBriefHandler({ project_ref: "nonexistent1" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("partial failure — performance advisor endpoint returns 500, degrades gracefully", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input.toString();
      if (url.includes("/advisors/performance")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/advisors/security")) {
        return jsonResponse([
          { name: "rls_disabled", title: "Row Level Security disabled", detail: "Table users has RLS disabled.", remediation: "Enable RLS on the users table.", severity: "HIGH", categories: ["security"], cache_key: "rls_disabled_users", metadata: {} },
        ]);
      }
      return jsonResponse({ ...PROJECT_C1, name: "production-db" });
    });

    const result = await advisorBriefHandler({ project_ref: "abcdefghij" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Row Level Security disabled");
    expect(result.content).toContain("security: 1");
    expect(result.content).toContain("performance: 0");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable") || h.includes("HIGH") || h.includes("CRITICAL"))).toBe(true);
  });

  it("edge case — both advisor endpoints return empty arrays", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input.toString();
      if (url.includes("/advisors/")) {
        return jsonResponse([]);
      }
      return jsonResponse({
        id: "proj_clean",
        ref: "cleanrefxxxx",
        name: "clean-project",
        status: "ACTIVE_HEALTHY",
        region: "eu-west-1",
        organization_id: "org_abc",
        created_at: "2026-01-01T00:00:00Z",
        db_version: "15.1.0.200",
      });
    });

    const result = await advisorBriefHandler({ project_ref: "cleanrefxxxx" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("performance: 0");
    expect(result.content).toContain("security: 0");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No advisor findings"))).toBe(true);
    expect(result.hints.some((h) => h.includes("HIGH or CRITICAL security finding(s) detected"))).toBe(false);
  });

  it("handles API error gracefully when advisor endpoints throw", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input.toString();
      if (url.includes("/advisors/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return jsonResponse(PROJECT_C1);
    });

    try {
      const result = await advisorBriefHandler({ project_ref: "abcdefghij" }, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
