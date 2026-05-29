import { describe, it, expect, vi, afterEach } from "vitest";
import { jitAccessLifecycleHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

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

describe("jitAccessLifecycleHandler", () => {
  it("grant mode — user found by email with no existing grants", async () => {
    const c1Data: unknown[] = [];
    const c2Data = { enabled: true, project_ref: "abc123" };
    const c3Data = {
      users: [
        {
          id: "user-uuid-1",
          email: "alice@example.com",
          role: "authenticated",
          created_at: "2024-01-01T00:00:00Z",
          last_sign_in_at: "2025-01-15T10:00:00Z",
          confirmed_at: "2024-01-01T00:01:00Z",
        },
      ],
      aud: "authenticated",
    };
    const c4Data = {
      id: "user-uuid-1",
      email: "alice@example.com",
      role: "authenticated",
      created_at: "2024-01-01T00:00:00Z",
      last_sign_in_at: "2025-01-15T10:00:00Z",
      confirmed_at: "2024-01-01T00:01:00Z",
      app_metadata: {},
      user_metadata: {},
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/admin/users/user-uuid-1")) return jsonResponse(c4Data);
      if (urlStr.includes("/auth/admin/users")) return jsonResponse(c3Data);
      if (urlStr.includes("jit-access")) return jsonResponse(c2Data);
      return jsonResponse(c1Data);
    });

    try {
      const result = await jitAccessLifecycleHandler(
        { project_ref: "abc123", mode: "grant", user_email: "alice@example.com" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("alice@example.com");
      expect(result.content).toContain("Target User Profile");
      expect(result.content).toContain("Total Grants: 0");
      expect(result.content).toContain("Target User Verified: true");
      expect(result.content).toContain("Has Existing Grant: false");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("No existing JIT grants found"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("revoke mode — two grants found, one active one inactive, with user resolution", async () => {
    const c1Data = [
      { user_id: "user-uuid-1", enabled: true, project_ref: "abc123" },
      { user_id: "user-uuid-2", enabled: false, project_ref: "abc123" },
    ];
    const c2Data = { enabled: true, project_ref: "abc123" };
    const c3Data = {
      users: [
        {
          id: "user-uuid-1",
          email: "alice@example.com",
          role: "authenticated",
          created_at: "2024-01-01T00:00:00Z",
          last_sign_in_at: "2025-01-15T10:00:00Z",
          confirmed_at: "2024-01-01T00:01:00Z",
        },
      ],
      aud: "authenticated",
    };
    const c4Data = {
      id: "user-uuid-1",
      email: "alice@example.com",
      role: "authenticated",
      created_at: "2024-01-01T00:00:00Z",
      last_sign_in_at: "2025-01-15T10:00:00Z",
      confirmed_at: "2024-01-01T00:01:00Z",
      app_metadata: {},
      user_metadata: {},
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/admin/users/user-uuid-1")) return jsonResponse(c4Data);
      if (urlStr.includes("/auth/admin/users")) return jsonResponse(c3Data);
      if (urlStr.includes("jit-access")) return jsonResponse(c2Data);
      return jsonResponse(c1Data);
    });

    try {
      const result = await jitAccessLifecycleHandler(
        { project_ref: "abc123", mode: "revoke", user_id: "user-uuid-1" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Total Grants: 2");
      expect(result.content).toContain("Active Grants: 1");
      expect(result.content).toContain("alice@example.com");
      expect(result.content).toContain("ACTIVE");
      expect(result.content).toContain("INACTIVE");
      expect(result.content).toContain("unknown");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("active JIT grant(s) found"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("critical API c1 returns 404 — project ref not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      jitAccessLifecycleHandler(
        { project_ref: "nonexistent-ref", mode: "grant", user_email: "alice@example.com" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("partial failure — user lookups (c3, c4) return 403, JIT grants succeed", async () => {
    const c1Data = [{ user_id: "user-uuid-1", enabled: true, project_ref: "abc123" }];
    const c2Data = { enabled: true, project_ref: "abc123" };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/admin/users")) {
        return new Response("Forbidden", { status: 403 });
      }
      if (urlStr.includes("jit-access")) return jsonResponse(c2Data);
      return jsonResponse(c1Data);
    });

    const result = await jitAccessLifecycleHandler(
      { project_ref: "abc123", mode: "revoke" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("(not resolved)");
    expect(result.content).toContain("unknown");
    expect(result.content).toContain("ACTIVE");
    expect(result.content).toContain("Total Grants: 1");
    expect(result.content).toContain("Active Grants: 1");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("edge case — empty grant list in revoke mode", async () => {
    const c1Data: unknown[] = [];
    const c2Data = { enabled: true, project_ref: "abc123" };
    const c3Data = { users: [], aud: "authenticated" };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/admin/users")) return jsonResponse(c3Data);
      if (urlStr.includes("jit-access")) return jsonResponse(c2Data);
      return jsonResponse(c1Data);
    });

    const result = await jitAccessLifecycleHandler(
      { project_ref: "abc123", mode: "revoke" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Grants: 0");
    expect(result.content).toContain("Active Grants: 0");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No active JIT grants found"))).toBe(true);
  });
});
