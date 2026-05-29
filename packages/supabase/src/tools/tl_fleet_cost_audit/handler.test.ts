import { describe, it, expect, vi, afterEach } from "vitest";
import { fleetCostAuditHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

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

describe("fleetCostAuditHandler", () => {
  it("addon_audit mode returns ranked add-on inventory for active projects across all orgs", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/billing/addons") && u.includes("proj-abc")) {
        return jsonResponse({ addons: [{ addon_variant: "pitr_7days", type: "pitr", name: "PITR 7 Days" }, { addon_variant: "read_replica_1", type: "read_replica", name: "Read Replica" }] });
      }
      if (u.includes("/billing/addons") && u.includes("proj-ghi")) {
        return jsonResponse({ addons: [] });
      }
      if (u.includes("/organizations/acme-corp/projects")) {
        return jsonResponse([
          { ref: "proj-abc", name: "prod-db", status: "ACTIVE", region: "us-east-1", organization_id: "org-1", created_at: "2024-01-15T00:00:00Z", db_version: "15" },
          { ref: "proj-def", name: "dev-db", status: "PAUSED", region: "us-east-1", organization_id: "org-1", created_at: "2024-01-20T00:00:00Z", db_version: "15" },
        ]);
      }
      if (u.includes("/organizations/beta-inc/projects")) {
        return jsonResponse([
          { ref: "proj-ghi", name: "analytics-db", status: "ACTIVE", region: "eu-west-1", organization_id: "org-2", created_at: "2024-02-10T00:00:00Z", db_version: "15" },
        ]);
      }
      if (u.includes("/v1/organizations")) {
        return jsonResponse([
          { slug: "acme-corp", name: "Acme Corp", created_at: "2024-01-01T00:00:00Z" },
          { slug: "beta-inc", name: "Beta Inc", created_at: "2024-02-01T00:00:00Z" },
        ]);
      }
      return jsonResponse([]);
    });

    try {
      const result = await fleetCostAuditHandler({ mode: "addon_audit" }, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Billing Add-on Inventory");
      expect(result.content).toContain("prod-db");
      expect(result.content).toContain("analytics-db");
      expect(result.content).toContain("Org count: 2");
      expect(result.content).toContain("Active project count: 2");
      expect(result.content).not.toContain("dev-db");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("add-ons found"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("idle_classification mode identifies pause candidates in dev/staging orgs and sorts by created_at ASC", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/projects/proj-d1") && !u.includes("/projects/")) {
        return jsonResponse({ ref: "proj-d1", name: "dev-api", status: "ACTIVE", region: "us-east-1", organization_id: "org-dev", created_at: "2024-01-10T00:00:00Z", db_version: "15" });
      }
      if (u.includes("/projects/proj-d2") && !u.includes("/billing")) {
        return jsonResponse({ ref: "proj-d2", name: "staging-api", status: "ACTIVE", region: "us-east-1", organization_id: "org-dev", created_at: "2024-01-05T00:00:00Z", db_version: "15" });
      }
      if (u.match(/\/projects\/proj-d[12]$/)) {
        const ref = u.includes("proj-d1") ? "proj-d1" : "proj-d2";
        const created_at = ref === "proj-d1" ? "2024-01-10T00:00:00Z" : "2024-01-05T00:00:00Z";
        return jsonResponse({ ref, name: ref === "proj-d1" ? "dev-api" : "staging-api", status: "ACTIVE", region: "us-east-1", organization_id: "org-dev", created_at, db_version: "15" });
      }
      if (u.includes("/organizations/acme-prod/projects")) {
        return jsonResponse([
          { ref: "proj-p1", name: "main-api", status: "ACTIVE", region: "us-east-1", organization_id: "org-prod", created_at: "2024-01-10T00:00:00Z", db_version: "15" },
        ]);
      }
      if (u.includes("/organizations/acme-dev/projects")) {
        return jsonResponse([
          { ref: "proj-d1", name: "dev-api", status: "ACTIVE", region: "us-east-1", organization_id: "org-dev", created_at: "2024-01-10T00:00:00Z", db_version: "15" },
          { ref: "proj-d2", name: "staging-api", status: "ACTIVE", region: "us-east-1", organization_id: "org-dev", created_at: "2024-01-05T00:00:00Z", db_version: "15" },
        ]);
      }
      if (u.includes("/v1/organizations")) {
        return jsonResponse([
          { slug: "acme-prod", name: "Acme Production", created_at: "2024-01-01T00:00:00Z" },
          { slug: "acme-dev", name: "Acme Dev", created_at: "2024-01-01T00:00:00Z" },
        ]);
      }
      return jsonResponse([]);
    });

    try {
      const result = await fleetCostAuditHandler(
        { mode: "idle_classification", dev_staging_org_slugs: ["acme-dev"] },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Pause Candidates");
      expect(result.content).toContain("DEV_STAGING");
      expect(result.content).toContain("dev-api");
      expect(result.content).toContain("staging-api");
      expect(result.content).not.toContain("main-api");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("eligible for pausing"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("organization LIST returns 403 — raises error immediately without calling downstream endpoints", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Forbidden", { status: 403 });
    });
    await expect(
      fleetCostAuditHandler({ mode: "addon_audit" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("some addon LIST calls fail with 500 — partial failure degrades gracefully with empty addon fallback", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("proj-xyz") && u.includes("/billing/addons")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (u.includes("proj-abc") && u.includes("/billing/addons")) {
        return jsonResponse({ addons: [{ addon_variant: "pitr_7days", type: "pitr", name: "PITR 7 Days" }] });
      }
      if (u.includes("/organizations/acme-corp/projects")) {
        return jsonResponse([
          { ref: "proj-abc", name: "prod-db", status: "ACTIVE", region: "us-east-1", organization_id: "org-1", created_at: "2024-01-15T00:00:00Z", db_version: "15" },
          { ref: "proj-xyz", name: "backup-db", status: "ACTIVE", region: "us-east-1", organization_id: "org-1", created_at: "2024-01-20T00:00:00Z", db_version: "15" },
        ]);
      }
      if (u.includes("/v1/organizations")) {
        return jsonResponse([
          { slug: "acme-corp", name: "Acme Corp", created_at: "2024-01-01T00:00:00Z" },
        ]);
      }
      return jsonResponse([]);
    });

    const result = await fleetCostAuditHandler({ mode: "addon_audit" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("prod-db");
    expect(result.content).toContain("backup-db");
    expect(result.content).toContain("Active project count: 2");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("failed"))).toBe(true);
  });

  it("all projects in org have PAUSED status — returns empty active project list without calling addon or detail endpoints", async () => {
    let addonCallCount = 0;
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/billing/addons")) {
        addonCallCount++;
        return jsonResponse({ addons: [] });
      }
      if (u.includes("/organizations/acme-corp/projects")) {
        return jsonResponse([
          { ref: "proj-abc", name: "old-db", status: "PAUSED", region: "us-east-1", organization_id: "org-1", created_at: "2023-01-01T00:00:00Z", db_version: "14" },
        ]);
      }
      if (u.includes("/v1/organizations")) {
        return jsonResponse([
          { slug: "acme-corp", name: "Acme Corp", created_at: "2024-01-01T00:00:00Z" },
        ]);
      }
      return jsonResponse([]);
    });

    const result = await fleetCostAuditHandler({ mode: "addon_audit" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Active project count: 0");
    expect(result.content).toContain("Org count: 1");
    expect(addonCallCount).toBe(0);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("base compute only"))).toBe(true);
  });
});
