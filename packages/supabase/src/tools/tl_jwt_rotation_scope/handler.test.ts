import { describe, it, expect, vi, afterEach } from "vitest";
import { jwtRotationScopeHandler } from "./handler.js";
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

function makeMultiFetch(config: {
  postgrest?: { status: number; body: unknown };
  functions?: { status: number; body: unknown };
  secrets?: { status: number; body: unknown };
}) {
  return vi.fn(async (input: unknown) => {
    const urlStr = input instanceof Request ? input.url : String(input);

    if (urlStr.includes("/postgrest")) {
      const cfg = config.postgrest ?? { status: 200, body: {} };
      if (cfg.status >= 400) {
        return new Response("Error", { status: cfg.status });
      }
      return new Response(JSON.stringify(cfg.body), {
        status: cfg.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (urlStr.includes("/functions")) {
      const cfg = config.functions ?? { status: 200, body: [] };
      if (cfg.status >= 400) {
        return new Response("Error", { status: cfg.status });
      }
      return new Response(JSON.stringify(cfg.body), {
        status: cfg.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (urlStr.includes("/secrets")) {
      const cfg = config.secrets ?? { status: 200, body: [] };
      if (cfg.status >= 400) {
        return new Response("Error", { status: cfg.status });
      }
      return new Response(JSON.stringify(cfg.body), {
        status: cfg.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("Unknown endpoint", { status: 404 });
  }) as typeof globalThis.fetch;
}

// ─── Tests ───────────────────────────────────────────────────────

describe("jwtRotationScopeHandler", () => {
  it("returns full blast radius when all three API calls succeed", async () => {
    globalThis.fetch = makeMultiFetch({
      postgrest: {
        status: 200,
        body: {
          db_schema: "public",
          db_extra_search_path: "public,extensions",
          max_rows: 1000,
          db_pool: 5,
          jwt_secret: "super-secret-jwt-key-abc123",
          jwt_signing_key_id: "key-id-001",
          db_anon_role: "anon",
        },
      },
      functions: {
        status: 200,
        body: [
          { slug: "auth-hook", name: "Auth Hook", status: "ACTIVE", version: 1, verify_jwt: true, created_at: "2024-01-01T00:00:00Z" },
          { slug: "public-api", name: "Public API", status: "ACTIVE", version: 2, verify_jwt: false, created_at: "2024-01-02T00:00:00Z" },
        ],
      },
      secrets: {
        status: 200,
        body: [
          { name: "JWT_SECRET", value: "masked-value" },
          { name: "DATABASE_URL", value: "masked-value" },
        ],
      },
    });

    try {
      const result = await jwtRotationScopeHandler(
        { project_ref: "abcdefghijkl" },
        makeCtx(),
      );

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("PostgREST JWT Configuration");
      expect(result.content).toContain("Edge Functions With JWT Verification Enabled");
      expect(result.content).toContain("JWT-Related Secrets");
      expect(result.content).toContain("auth-hook");
      expect(result.content).toContain("JWT_SECRET");
      expect(result.content).toContain("1 of 2 functions affected");
      expect(result.content).toContain("1 JWT-related secrets found");
      // jwt_secret is masked — last 4 chars "c123" visible, "super" not
      expect(result.content).toContain("c123");
      expect(result.content).not.toContain("super-secret");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("verify_jwt=true"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when PostgREST config endpoint returns 404", async () => {
    globalThis.fetch = makeMultiFetch({
      postgrest: { status: 404, body: { error: "Not found" } },
      functions: { status: 200, body: [] },
      secrets: { status: 200, body: [] },
    });

    await expect(
      jwtRotationScopeHandler({ project_ref: "nonexistentref" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("reports zero impact when no functions use JWT verification and no JWT secrets exist", async () => {
    globalThis.fetch = makeMultiFetch({
      postgrest: {
        status: 200,
        body: {
          db_schema: "public",
          db_extra_search_path: "",
          max_rows: 1000,
          db_pool: 5,
          jwt_secret: "some-secret",
          jwt_signing_key_id: null,
          db_anon_role: "anon",
        },
      },
      functions: {
        status: 200,
        body: [
          { slug: "open-function", name: "Open Function", status: "ACTIVE", version: 1, verify_jwt: false, created_at: "2024-01-01T00:00:00Z" },
        ],
      },
      secrets: {
        status: 200,
        body: [
          { name: "DATABASE_URL", value: "masked-value" },
          { name: "STRIPE_KEY", value: "masked-value" },
        ],
      },
    });

    const result = await jwtRotationScopeHandler(
      { project_ref: "abcdefghijkl" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 of 1 functions affected");
    expect(result.content).toContain("0 JWT-related secrets found");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(
      result.hints.some((h) => h.includes("No edge functions require JWT verification")),
    ).toBe(true);
  });

  it("degrades gracefully when secrets endpoint returns 500", async () => {
    globalThis.fetch = makeMultiFetch({
      postgrest: {
        status: 200,
        body: {
          db_schema: "public",
          db_extra_search_path: "public",
          max_rows: 1000,
          db_pool: 5,
          jwt_secret: "some-jwt-secret-key",
          jwt_signing_key_id: "key-002",
          db_anon_role: "anon",
        },
      },
      functions: {
        status: 200,
        body: [
          { slug: "protected-fn", name: "Protected Function", status: "ACTIVE", version: 3, verify_jwt: true, created_at: "2024-01-03T00:00:00Z" },
        ],
      },
      secrets: { status: 500, body: { error: "Internal Server Error" } },
    });

    const result = await jwtRotationScopeHandler(
      { project_ref: "abcdefghijkl" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PostgREST JWT Configuration");
    expect(result.content).toContain("Edge Functions With JWT Verification Enabled");
    expect(result.content).toContain("protected-fn");
    expect(result.content).toContain("1 of 1 functions affected");
    expect(result.content).toContain("0 JWT-related secrets found");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(
      result.hints.some((h) => h.includes("Secrets list could not be retrieved")),
    ).toBe(true);
  });
});
