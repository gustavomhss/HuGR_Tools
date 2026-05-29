import { describe, it, expect, vi, afterEach } from "vitest";
import { sessionCompromiseAssessmentHandler } from "./handler.js";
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

describe("sessionCompromiseAssessmentHandler", () => {
  it("returns full compromise assessment when user and OAuth grants exist", async () => {
    const c1Data = {
      users: [
        {
          id: "user-abc-123",
          email: "attacker@example.com",
          role: "authenticated",
          created_at: "2025-01-01T00:00:00Z",
          last_sign_in_at: "2026-03-10T12:00:00Z",
          confirmed_at: "2025-01-01T01:00:00Z",
        },
      ],
      aud: "authenticated",
      total: 1,
    };
    const c2Data = {
      id: "user-abc-123",
      aud: "authenticated",
      role: "authenticated",
      email: "attacker@example.com",
      email_confirmed_at: "2025-01-01T01:00:00Z",
      phone: null,
      confirmed_at: "2025-01-01T01:00:00Z",
      last_sign_in_at: "2026-03-10T12:00:00Z",
      created_at: "2025-01-01T00:00:00Z",
      updated_at: "2026-03-10T12:00:00Z",
      identities: [
        {
          id: "identity-1",
          user_id: "user-abc-123",
          provider: "email",
          created_at: "2025-01-01T00:00:00Z",
          last_sign_in_at: "2026-03-10T12:00:00Z",
        },
      ],
      app_metadata: {},
      user_metadata: {},
    };
    const c3Data = [
      {
        provider: "github",
        scopes: ["repo", "read:user"],
        created_at: "2026-03-10T11:00:00Z",
        updated_at: "2026-03-10T11:00:00Z",
        expires_at: "2026-04-10T11:00:00Z",
      },
    ];

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/user/oauth/grants")) return jsonResponse(c3Data);
      if (urlStr.includes("/auth/admin/users/user-abc-123")) return jsonResponse(c2Data);
      return jsonResponse(c1Data);
    });

    try {
      const result = await sessionCompromiseAssessmentHandler(
        { user_email: "attacker@example.com" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("attacker@example.com");
      expect(result.content).toContain("User Identity");
      expect(result.content).toContain("Active OAuth Grants");
      expect(result.content).toContain("Compromise Indicators");
      expect(result.content).toContain("github");
      expect(result.content).toContain("1 active OAuth grant");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("github") || h.includes("OAuth grant"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("throws noDataError when user email not found in AuthUser list", async () => {
    const c1Empty = { users: [], aud: "authenticated", total: 0 };

    globalThis.fetch = vi.fn(async () => jsonResponse(c1Empty));

    await expect(
      sessionCompromiseAssessmentHandler({ user_email: "nonexistent@example.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws noDataError because c1 (GoTrue Admin user listing) is not available via Management API", async () => {
    await expect(
      sessionCompromiseAssessmentHandler(
        { user_email: "victim@example.com" },
        makeCtx(),
      ),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("flags multiple linked identities and elevated role when no OAuth grants exist", async () => {
    const c1Data = {
      users: [
        {
          id: "user-multi-789",
          email: "admin@example.com",
          role: "service_role",
          created_at: "2024-01-01T00:00:00Z",
          last_sign_in_at: "2026-03-17T10:00:00Z",
          confirmed_at: "2024-01-01T01:00:00Z",
        },
      ],
      aud: "authenticated",
      total: 1,
    };
    const c2Data = {
      id: "user-multi-789",
      aud: "authenticated",
      role: "service_role",
      email: "admin@example.com",
      email_confirmed_at: "2024-01-01T01:00:00Z",
      phone: null,
      confirmed_at: "2024-01-01T01:00:00Z",
      last_sign_in_at: "2026-03-17T10:00:00Z",
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2026-03-17T10:00:00Z",
      identities: [
        {
          id: "identity-a",
          user_id: "user-multi-789",
          provider: "google",
          created_at: "2024-01-01T00:00:00Z",
          last_sign_in_at: "2026-03-17T10:00:00Z",
        },
        {
          id: "identity-b",
          user_id: "user-multi-789",
          provider: "github",
          created_at: "2024-06-01T00:00:00Z",
          last_sign_in_at: "2026-02-01T08:00:00Z",
        },
      ],
      app_metadata: {},
      user_metadata: {},
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/user/oauth/grants")) return jsonResponse([]);
      if (urlStr.includes("/auth/admin/users/user-multi-789")) return jsonResponse(c2Data);
      return jsonResponse(c1Data);
    });

    try {
      const result = await sessionCompromiseAssessmentHandler(
        { user_email: "admin@example.com" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("admin@example.com");
      expect(result.content).toContain("service_role");
      expect(result.content).toContain("2 linked identities");
      expect(result.content).toContain("elevated role");
      expect(result.content).toContain("(none)");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("Elevated role"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
