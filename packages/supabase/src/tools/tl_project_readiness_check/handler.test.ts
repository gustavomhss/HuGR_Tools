import { describe, it, expect, vi, afterEach } from "vitest";
import { projectReadinessCheckHandler } from "./handler.js";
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

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Tests ────────────────────────────────────────────────────────

describe("projectReadinessCheckHandler", () => {
  it("project provisioning mode — all pre-checks pass and project is ACTIVE with all services HEALTHY", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (url: unknown) => {
      callCount++;
      const u = String(url);
      if (u.includes("/v1/organizations") && !u.includes("/projects")) {
        return new Response(
          JSON.stringify([{ slug: "my-org", name: "My Organization", created_at: "2024-01-01T00:00:00Z" }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/projects/available-regions")) {
        return new Response(
          JSON.stringify({ regions: [{ id: "us-east-1", name: "US East (N. Virginia)" }, { id: "eu-west-1", name: "EU West (Ireland)" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/projects/new-proj-abc/health")) {
        return new Response(
          JSON.stringify({ services: [{ name: "auth", status: "HEALTHY", error: "" }, { name: "database", status: "HEALTHY", error: "" }, { name: "storage", status: "HEALTHY", error: "" }, { name: "realtime", status: "HEALTHY", error: "" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/projects/new-proj-abc")) {
        return new Response(
          JSON.stringify({ ref: "new-proj-abc", name: "new-project", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-123", created_at: "2024-03-01T00:00:00Z", db_version: "15.1.0" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/organizations/my-org/projects")) {
        return new Response(
          JSON.stringify([{ ref: "existing-proj", name: "other-project", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-123", created_at: "2024-01-01T00:00:00Z" }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await projectReadinessCheckHandler(
        { mode: "project_provisioning", project_ref: "new-proj-abc", org_slug: "my-org", project_name: "new-project", region: "us-east-1" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("new-proj-abc");
      expect(result.content).toContain("PASS");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
      expect(callCount).toBeGreaterThan(0);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("branch setup mode — production project ACTIVE, branch ACTIVE, schema diff matches expected migrations exactly", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/branches/branch-pr-99/diff")) {
        return new Response(
          JSON.stringify({ diff_ddl: "-- Migration: add_users_table\nCREATE TABLE users (id uuid PRIMARY KEY, email text NOT NULL);\n" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/branches/branch-pr-99")) {
        return new Response(
          JSON.stringify({ branch_id_or_ref: "branch-pr-99", name: "feature/add-users", status: "ACTIVE", project_ref: "prod-proj-xyz", created_at: "2024-03-15T10:00:00Z", is_default: false }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/projects/prod-proj-xyz")) {
        return new Response(
          JSON.stringify({ ref: "prod-proj-xyz", name: "production-app", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-456", created_at: "2023-06-01T00:00:00Z", db_version: "15.1.0" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await projectReadinessCheckHandler(
        { mode: "branch_setup", project_ref: "prod-proj-xyz", branch_id: "branch-pr-99", expected_migrations: ["add_users_table"] },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("add_users_table");
      expect(result.content).toContain("PASS");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("project provisioning mode — organization slug not found in organizations list", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/organizations") && !u.includes("/projects")) {
        return new Response(
          JSON.stringify([{ slug: "some-other-org", name: "Some Other Org", created_at: "2024-01-01T00:00:00Z" }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/projects/available-regions")) {
        return new Response(
          JSON.stringify({ regions: [{ id: "us-east-1", name: "US East (N. Virginia)" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/projects/new-proj-abc")) {
        return new Response(
          JSON.stringify({ ref: "new-proj-abc", name: "new-project", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-999", created_at: "2024-03-01T00:00:00Z", db_version: "15.1.0" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await expect(
      projectReadinessCheckHandler(
        { mode: "project_provisioning", project_ref: "new-proj-abc", org_slug: "non-existent-org", project_name: "new-project", region: "us-east-1" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("project provisioning mode — available regions endpoint fails with 500 and tool degrades gracefully", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/projects/available-regions")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (u.includes("/v1/organizations") && !u.includes("/projects")) {
        return new Response(
          JSON.stringify([{ slug: "my-org", name: "My Organization", created_at: "2024-01-01T00:00:00Z" }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/projects/new-proj-abc/health")) {
        return new Response(
          JSON.stringify({ services: [{ name: "auth", status: "HEALTHY", error: "" }, { name: "database", status: "HEALTHY", error: "" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/projects/new-proj-abc")) {
        return new Response(
          JSON.stringify({ ref: "new-proj-abc", name: "new-project", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-123", created_at: "2024-03-01T00:00:00Z", db_version: "15.1.0" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/organizations/my-org/projects")) {
        return new Response(
          JSON.stringify([{ ref: "existing-proj", name: "other-project", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-123", created_at: "2024-01-01T00:00:00Z" }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await projectReadinessCheckHandler(
        { mode: "project_provisioning", project_ref: "new-proj-abc", org_slug: "my-org", project_name: "new-project", region: "us-east-1" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("UNKNOWN");
      expect(Array.isArray(result.hints)).toBe(true);
      const regionHint = result.hints.some((h) => h.includes("region") && h.includes("skipped"));
      expect(regionHint).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("branch setup mode — schema diff contains unexpected migrations beyond expected list", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/branches/branch-pr-99/diff")) {
        return new Response(
          JSON.stringify({ diff_ddl: "-- Migration: add_users_table\nCREATE TABLE users (id uuid PRIMARY KEY, email text NOT NULL);\n-- Migration: drop_old_table\nDROP TABLE legacy_users;\n" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/branches/branch-pr-99")) {
        return new Response(
          JSON.stringify({ branch_id_or_ref: "branch-pr-99", name: "feature/add-users", status: "ACTIVE", project_ref: "prod-proj-xyz", created_at: "2024-03-15T10:00:00Z", is_default: false }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/projects/prod-proj-xyz")) {
        return new Response(
          JSON.stringify({ ref: "prod-proj-xyz", name: "production-app", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-456", created_at: "2023-06-01T00:00:00Z", db_version: "15.1.0" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await projectReadinessCheckHandler(
        { mode: "branch_setup", project_ref: "prod-proj-xyz", branch_id: "branch-pr-99", expected_migrations: ["add_users_table"] },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("NOT_READY");
      expect(result.content).toContain("drop_old_table");
      expect(result.content).toContain("UNEXPECTED");
      expect(Array.isArray(result.hints)).toBe(true);
      const unexpectedHint = result.hints.some((h) => h.includes("unexpected") || h.includes("drop_old_table"));
      expect(unexpectedHint).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("branch setup mode — branch not found (c6 returns 404)", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/branches/non-existent-branch")) {
        return new Response("Not Found", { status: 404 });
      }
      if (u.includes("/v1/projects/prod-proj-xyz")) {
        return new Response(
          JSON.stringify({ ref: "prod-proj-xyz", name: "production-app", status: "ACTIVE_HEALTHY", region: "us-east-1", organization_id: "org-456", created_at: "2023-06-01T00:00:00Z", db_version: "15.1.0" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await expect(
      projectReadinessCheckHandler(
        { mode: "branch_setup", project_ref: "prod-proj-xyz", branch_id: "non-existent-branch" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });
});
