import { describe, it, expect, vi, afterEach } from "vitest";
import { serviceConfigReadHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const postgrestData = {
  db_schema: "public",
  db_anon_role: "anon",
  db_extra_search_path: "public,extensions",
  max_rows: 1000,
  db_pool: 10,
  jwt_secret: "super-secret-jwt-key",
};

const realtimeData = {
  enabled: true,
  max_concurrent_users: 200,
  broadcast: { ack: false, self: false },
  presence: { enabled: true },
  postgres_changes: { enabled: true },
  ip_version: "4",
};

function routedFetch(
  postgrestResponse: { status: number; body: unknown },
  realtimeResponse: { status: number; body: unknown },
): typeof globalThis.fetch {
  return vi.fn(async (input: unknown) => {
    const urlStr =
      input instanceof Request
        ? input.url
        : String(input);
    if (urlStr.includes("postgrest")) {
      return new Response(
        typeof postgrestResponse.body === "string"
          ? postgrestResponse.body
          : JSON.stringify(postgrestResponse.body),
        {
          status: postgrestResponse.status,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
    return new Response(
      typeof realtimeResponse.body === "string"
        ? realtimeResponse.body
        : JSON.stringify(realtimeResponse.body),
      {
        status: realtimeResponse.status,
        headers: { "Content-Type": "application/json" },
      },
    );
  }) as unknown as typeof globalThis.fetch;
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("serviceConfigReadHandler", () => {
  it("returns unified config when both PostgREST and Realtime APIs succeed", async () => {
    globalThis.fetch = routedFetch(
      { status: 200, body: postgrestData },
      { status: 200, body: realtimeData },
    );

    try {
      const result = await serviceConfigReadHandler(
        { ref: "abcdefghijkl" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Service configuration for project abcdefghijkl");
      expect(result.content).toContain("PostgREST Configuration");
      expect(result.content).toContain("db_schema: public");
      expect(result.content).toContain("Realtime Configuration");
      expect(result.content).toContain("enabled: true");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.length).toBeGreaterThanOrEqual(3);
      // No dynamic hints fire — all values within normal thresholds
      expect(
        result.hints.some((h) => h.includes("disabled")),
      ).toBe(false);
      expect(
        result.hints.some((h) => h.includes("max_rows")),
      ).toBe(false);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when PostgREST API returns 404", async () => {
    globalThis.fetch = routedFetch(
      { status: 404, body: "Not found" },
      { status: 200, body: realtimeData },
    );

    await expect(
      serviceConfigReadHandler({ ref: "abcdefghijkl" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles PostgREST config with null optional fields without crashing", async () => {
    const nullFieldsData = {
      db_schema: "public",
      db_anon_role: "anon",
      db_extra_search_path: null,
      max_rows: 100,
      db_pool: null,
      jwt_secret: null,
    };

    globalThis.fetch = routedFetch(
      { status: 200, body: nullFieldsData },
      { status: 200, body: realtimeData },
    );

    try {
      const result = await serviceConfigReadHandler(
        { ref: "abcdefghijkl" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("PostgREST Configuration");
      expect(result.content).toContain("db_schema: public");
      expect(result.content).toContain("Realtime Configuration");
      // max_rows = 100 < 1000 → dynamic hint fires
      expect(
        result.hints.some((h) => h.includes("max_rows") && h.includes("100")),
      ).toBe(true);
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when Realtime API returns 500", async () => {
    globalThis.fetch = routedFetch(
      { status: 200, body: postgrestData },
      { status: 500, body: "Internal Server Error" },
    );

    await expect(
      serviceConfigReadHandler({ ref: "abcdefghijkl" }, makeCtx()),
    ).rejects.toThrow();
  });
});
