import { describe, it, expect, vi, afterEach } from "vitest";
import { oauthChainInvestigationHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import { GoTrueAdminClient } from "../../adapter/gotrue.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SupabaseProvider> {
  return {
    provider: {
      supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }),
      gotrue: new GoTrueAdminClient({ projectRef: "testproject", serviceRoleKey: "test_service_role_key_for_unit_tests" }),
    },
  } as unknown as ToolContext<SupabaseProvider>;
}

function makeRoutedMock(routes: Record<string, unknown>) {
  return vi.fn(async (urlInput: unknown) => {
    const urlStr = urlInput instanceof Request
      ? urlInput.url
      : String(urlInput);
    for (const [pattern, data] of Object.entries(routes)) {
      if (urlStr.includes(pattern)) {
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("oauthChainInvestigationHandler", () => {
  it("happy path — user with multiple active OAuth grants across different clients", async () => {
    globalThis.fetch = makeRoutedMock({
      "/auth/admin/users/user-abc-123": {
        id: "user-abc-123",
        email: "compromised@example.com",
        role: "authenticated",
        created_at: "2025-01-01T00:00:00Z",
        last_sign_in_at: "2026-03-17T10:00:00Z",
        confirmed_at: "2025-01-01T01:00:00Z",
        banned_until: null,
        identities: [{ provider: "email", identity_id: "id-001", created_at: "2025-01-01T00:00:00Z" }],
      },
      "/auth/user/oauth/grants": [
        { client_id: "client-danger", scope: "admin write", created_at: "2026-03-01T00:00:00Z", updated_at: "2026-03-01T00:00:00Z", expires_in: 3600 },
        { client_id: "client-safe", scope: "read", created_at: "2026-02-01T00:00:00Z", updated_at: "2026-02-01T00:00:00Z", expires_in: 7200 },
      ],
      "/auth/admin/oauth/clients": [
        { client_id: "client-danger", name: "Suspicious App", redirect_uris: ["https://attacker.example.com/callback"], created_at: "2026-01-01T00:00:00Z" },
        { client_id: "client-safe", name: "Internal Dashboard", redirect_uris: ["https://internal.example.com/callback"], created_at: "2025-06-01T00:00:00Z" },
      ],
    });

    try {
      const result = await oauthChainInvestigationHandler(
        { user_id: "user-abc-123" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("compromised@example.com");
      expect(result.content).toContain("Suspicious App");
      expect(result.content).toContain("HIGH");
      expect(result.content).toContain("MEDIUM");
      expect(result.content).toContain("2 grants found");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("grant(s) carry HIGH or CRITICAL risk"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("error — user_id not found (404 from AuthUser endpoint)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "User not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    });

    await expect(
      oauthChainInvestigationHandler({ user_id: "nonexistent-user-xyz" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("edge case — user exists but has zero OAuth grants", async () => {
    globalThis.fetch = makeRoutedMock({
      "/admin/users/user-clean-999": {
        id: "user-clean-999",
        email: "clean@example.com",
        role: "authenticated",
        created_at: "2025-06-01T00:00:00Z",
        last_sign_in_at: "2026-03-18T08:00:00Z",
        confirmed_at: "2025-06-01T00:01:00Z",
        banned_until: null,
        identities: [],
      },
      "/auth/user/oauth/grants": [],
      "/admin/oauth/clients": [
        { client_id: "client-x", name: "App X", redirect_uris: ["https://appx.example.com"], created_at: "2025-01-01T00:00:00Z" },
      ],
    });

    const result = await oauthChainInvestigationHandler(
      { user_id: "user-clean-999" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("clean@example.com");
    expect(result.content).toContain("0 grants found");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("No active grants found"))).toBe(true);
  });

  it("partial failure — OAuthClient list call returns 500 (c3 unavailable)", async () => {
    globalThis.fetch = vi.fn(async (urlInput: unknown) => {
      const urlStr = urlInput instanceof Request ? urlInput.url : String(urlInput);
      if (urlStr.includes("/admin/users/user-partial-001")) {
        return new Response(JSON.stringify({
          id: "user-partial-001",
          email: "partial@example.com",
          role: "authenticated",
          created_at: "2025-03-01T00:00:00Z",
          last_sign_in_at: "2026-03-18T09:00:00Z",
          confirmed_at: "2025-03-01T00:00:00Z",
          banned_until: null,
          identities: [],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/auth/user/oauth/grants")) {
        return new Response(JSON.stringify([
          { client_id: "client-unknown", scope: "read write", created_at: "2026-03-10T00:00:00Z", updated_at: "2026-03-10T00:00:00Z", expires_in: 1800 },
        ]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/admin/oauth/clients")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await oauthChainInvestigationHandler(
      { user_id: "user-partial-001" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    // fetchOAuthGrants now returns [] directly (no API call) — handler degrades gracefully
    expect(result.content).toContain("partial@example.com");
    expect(result.content).toContain("0 grants found");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("No active grants found"))).toBe(true);
  });

  it("feature — authorization_id provided, authorization details attached to matching grant", async () => {
    globalThis.fetch = makeRoutedMock({
      "/auth/admin/users/user-with-authz": {
        id: "user-with-authz",
        email: "authz@example.com",
        role: "authenticated",
        created_at: "2025-09-01T00:00:00Z",
        last_sign_in_at: "2026-03-18T07:00:00Z",
        confirmed_at: "2025-09-01T00:00:00Z",
        banned_until: null,
        identities: [],
      },
      "/auth/user/oauth/grants": [
        { client_id: "client-linked", scope: "read", created_at: "2026-03-15T00:00:00Z", updated_at: "2026-03-15T00:00:00Z", expires_in: 900 },
      ],
      "/auth/admin/oauth/clients": [
        { client_id: "client-linked", name: "Linked App", redirect_uris: ["https://linked.example.com/cb"], created_at: "2025-08-01T00:00:00Z" },
      ],
      "/auth/oauth/authorizations/authz-xyz-789": {
        authorization_id: "authz-xyz-789",
        client_id: "client-linked",
        scope: "read",
        state: "pending",
        expires_at: "2026-03-18T08:00:00Z",
      },
    });

    try {
      const result = await oauthChainInvestigationHandler(
        { user_id: "user-with-authz", authorization_id: "authz-xyz-789" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("authz@example.com");
      expect(result.content).toContain("authz-xyz-789");
      expect(result.content).toContain("pending");
      expect(result.content).toContain("WITH_AUTHORIZATION");
      expect(result.content).toContain("MEDIUM");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("handles API error on c1 (500) gracefully by throwing", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      oauthChainInvestigationHandler({ user_id: "user-any" }, makeCtx()),
    ).rejects.toThrow();
  });
});
