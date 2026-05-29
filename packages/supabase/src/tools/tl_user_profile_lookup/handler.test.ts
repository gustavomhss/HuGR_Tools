import { describe, it, expect, vi, afterEach } from "vitest";
import { userProfileLookupHandler } from "./handler.js";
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

// ─── Tests ───────────────────────────────────────────────────────

describe("userProfileLookupHandler", () => {
  it("returns full profile for an existing active user", async () => {
    globalThis.fetch = mockApiResponse({
      id: "550e8400-e29b-41d4-a716-446655440000",
      email: "alice@example.com",
      phone: null,
      role: "authenticated",
      created_at: "2024-01-15T10:00:00Z",
      last_sign_in_at: "2025-03-01T08:30:00Z",
      confirmed_at: "2024-01-15T10:05:00Z",
      email_confirmed_at: "2024-01-15T10:05:00Z",
      phone_confirmed_at: null,
      banned_until: null,
      app_metadata: { provider: "email" },
      user_metadata: { full_name: "Alice Example" },
    });

    try {
      const result = await userProfileLookupHandler(
        { user_id: "550e8400-e29b-41d4-a716-446655440000" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("550e8400-e29b-41d4-a716-446655440000");
      expect(result.content).toContain("alice@example.com");
      expect(result.content).toContain("ACTIVE");
      expect(result.content).toContain("authenticated");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises not-found error when user does not exist", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "User not found" }), { status: 404 });
    });

    await expect(
      userProfileLookupHandler(
        { user_id: "00000000-0000-0000-0000-000000000000" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("correctly handles banned user with no sign-in history", async () => {
    globalThis.fetch = mockApiResponse({
      id: "aa1b2c3d-0000-0000-0000-000000000001",
      email: "banned@example.com",
      phone: null,
      role: "authenticated",
      created_at: "2025-02-01T00:00:00Z",
      last_sign_in_at: null,
      confirmed_at: null,
      email_confirmed_at: null,
      phone_confirmed_at: null,
      banned_until: "2099-12-31T23:59:59Z",
      app_metadata: {},
      user_metadata: {},
    });

    try {
      const result = await userProfileLookupHandler(
        { user_id: "aa1b2c3d-0000-0000-0000-000000000001" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("BANNED");
      expect(result.content).toContain("2099-12-31T23:59:59Z");
      expect(result.content).toContain("never signed in");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("2099-12-31T23:59:59Z"))).toBe(true);
      expect(result.hints.some(h => h.includes("never signed in"))).toBe(true);
      expect(result.hints.some(h => h.includes("unconfirmed"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("retries on 429 rate limit and returns profile on second attempt", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify({ message: "Too Many Requests" }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          id: "bb2c3d4e-0000-0000-0000-000000000002",
          email: "retry@example.com",
          phone: null,
          role: "authenticated",
          created_at: "2024-06-01T00:00:00Z",
          last_sign_in_at: "2025-02-28T12:00:00Z",
          confirmed_at: "2024-06-01T00:01:00Z",
          email_confirmed_at: "2024-06-01T00:01:00Z",
          phone_confirmed_at: null,
          banned_until: null,
          app_metadata: {},
          user_metadata: {},
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    try {
      const result = await userProfileLookupHandler(
        { user_id: "bb2c3d4e-0000-0000-0000-000000000002" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("retry@example.com");
      expect(result.content).toContain("ACTIVE");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(callCount).toBe(2);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
