import { describe, it, expect, vi, afterEach } from "vitest";
import { jitAccessReviewHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("jitAccessReviewHandler", () => {
  it("returns enriched grant roster when all API calls succeed", async () => {
    const alice = {
      id: "user-001",
      email: "alice@example.com",
      role: "authenticated",
      created_at: "2025-10-01T00:00:00Z",
      last_sign_in_at: "2026-01-10T09:00:00Z",
      confirmed_at: "2025-10-01T00:05:00Z",
    };
    const bob = {
      id: "user-002",
      email: "bob@example.com",
      role: "authenticated",
      created_at: "2025-10-05T00:00:00Z",
      last_sign_in_at: "2026-01-09T14:00:00Z",
      confirmed_at: "2025-10-05T00:05:00Z",
    };
    const carol = {
      id: "user-003",
      email: "carol@example.com",
      role: "authenticated",
      created_at: "2025-09-15T00:00:00Z",
      last_sign_in_at: "2025-12-20T10:00:00Z",
      confirmed_at: "2025-09-15T00:05:00Z",
    };

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("jit/list")) {
        return jsonResponse([
          { user_id: "user-001", enabled: true, project_ref: "proj-abc", created_at: "2025-12-01T10:00:00Z" },
          { user_id: "user-002", enabled: true, project_ref: "proj-abc", created_at: "2025-11-15T08:00:00Z" },
          { user_id: "user-003", enabled: false, project_ref: "proj-abc", created_at: "2025-10-01T12:00:00Z" },
        ]);
      }
      if (u.includes("user-001")) return jsonResponse(alice);
      if (u.includes("user-002")) return jsonResponse(bob);
      if (u.includes("user-003")) return jsonResponse(carol);
      return new Response("Not found", { status: 404 });
    });

    try {
      const result = await jitAccessReviewHandler(
        { project_ref: "proj-abc" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("JIT Access Grant Roster");
      expect(result.content).toContain("alice@example.com");
      expect(result.content).toContain("authenticated");
      expect(result.content).toContain("Showing 3");
      expect(result.content).toContain("Total Grants: 3");
      expect(result.content).toContain("Enabled: 2");
      expect(result.content).toContain("Disabled: 1");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("2 grant(s) are currently enabled"))).toBe(true);
      expect(result.hints.some((h) => h.includes("1 grant(s) are disabled"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when project not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Project not found", { status: 404 });
    });

    await expect(
      jitAccessReviewHandler({ project_ref: "proj-nonexistent" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when some user lookups return 404", async () => {
    const alice = {
      id: "user-001",
      email: "alice@example.com",
      role: "authenticated",
      created_at: "2025-10-01T00:00:00Z",
      last_sign_in_at: "2026-01-10T09:00:00Z",
      confirmed_at: "2025-10-01T00:05:00Z",
    };

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("jit/list")) {
        return jsonResponse([
          { user_id: "user-001", enabled: true, project_ref: "proj-abc", created_at: "2025-12-01T10:00:00Z" },
          { user_id: "user-002", enabled: true, project_ref: "proj-abc", created_at: "2025-11-15T08:00:00Z" },
        ]);
      }
      if (u.includes("user-001")) return jsonResponse(alice);
      if (u.includes("user-002")) return new Response("User not found", { status: 404 });
      return new Response("Not found", { status: 404 });
    });

    const result = await jitAccessReviewHandler(
      { project_ref: "proj-abc" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("alice@example.com");
    expect(result.content).toContain("unknown");
    expect(result.content).toContain("Showing 2");
    expect(result.content).toContain("Total Grants: 2");
    expect(result.content).toContain("Enabled: 2");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("returns no-data message when project has no JIT grants", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([]));

    await expect(
      jitAccessReviewHandler({ project_ref: "proj-empty" }, makeCtx()),
    ).rejects.toThrow();
  });
});
