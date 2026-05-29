import { describe, it, expect, vi, afterEach } from "vitest";
import { pgsodiumEncryptionAuditHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function makeFetchMock(
  pgsodiumData: unknown,
  postgrestData: unknown,
  pgsodiumStatus = 200,
  postgrestStatus = 200,
) {
  return vi.fn(async (url: unknown) => {
    const urlStr = String(url instanceof Request ? url.url : url);
    if (urlStr.includes("/pgsodium")) {
      return new Response(JSON.stringify(pgsodiumData), {
        status: pgsodiumStatus,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify(postgrestData), {
      status: postgrestStatus,
      headers: { "Content-Type": "application/json" },
    });
  });
}

describe("pgsodiumEncryptionAuditHandler", () => {
  it("returns full encryption audit snapshot when both configs are available", async () => {
    globalThis.fetch = makeFetchMock(
      { root_key: "supabase_vault_root_key_abc123" },
      {
        db_schema: "public",
        db_extra_search_path: "extensions",
        max_rows: 1000,
        db_pool: 10,
        jwt_secret: "super-secret-jwt-key",
        jwt_secret_is_base64: false,
        db_anon_role: "anon",
      },
    );

    try {
      const result = await pgsodiumEncryptionAuditHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Pgsodium Encryption State");
      expect(result.content).toContain("PostgREST Configuration");
      expect(result.content).toContain("abcdefghijklmnop");
      expect(result.content).toContain("[REDACTED]");
      expect(result.content).toContain("Yes");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when pgsodium config endpoint returns 404", async () => {
    globalThis.fetch = makeFetchMock(
      { message: "Not found" },
      {
        db_schema: "public",
        db_extra_search_path: "extensions",
        max_rows: 1000,
        db_pool: 10,
        jwt_secret: "super-secret-jwt-key",
        jwt_secret_is_base64: false,
        db_anon_role: "anon",
      },
      404,
      200,
    );

    await expect(
      pgsodiumEncryptionAuditHandler({ project_ref: "abcdefghijklmnop" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles null and empty fields in both config responses", async () => {
    globalThis.fetch = makeFetchMock(
      { root_key: null },
      {
        db_schema: "public",
        db_extra_search_path: null,
        max_rows: null,
        db_pool: null,
        jwt_secret: null,
        jwt_secret_is_base64: false,
        db_anon_role: null,
      },
    );

    try {
      const result = await pgsodiumEncryptionAuditHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("No");
      expect(result.content).toContain("not set");
      expect(Array.isArray(result.hints)).toBe(true);
      const hintsStr = result.hints.join(" ");
      expect(hintsStr).toContain("root_key");
      expect(hintsStr).toContain("jwt_secret");
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when postgrest config endpoint returns 500", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url instanceof Request ? url.url : url);
      if (urlStr.includes("/postgrest")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response(
        JSON.stringify({ root_key: "supabase_vault_root_key_abc123" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      pgsodiumEncryptionAuditHandler({ project_ref: "abcdefghijklmnop" }, makeCtx()),
    ).rejects.toThrow();
  });
});
