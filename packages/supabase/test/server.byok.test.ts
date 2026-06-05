// BYOK contract for the Supabase worker: credentials come PER REQUEST via the
// SUPABASE-ACCESS-TOKEN (required management PAT) / SUPABASE-PROJECT-REF /
// SUPABASE-SERVICE-ROLE-KEY (optional, GoTrue data-plane) headers, never from a
// worker-stored env key. A missing access-token header fails closed; a present one
// is passed through to the Supabase Management API for THAT caller.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleRequest } from "../src/server.js";

// base64(JSON) pro-user fixture (same shape the kernel introspect tests use).
const PRO_USER_TOKEN =
  "eyJzdWIiOiJ0ZXN0LXVzZXIiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJwbGFuIjoicHJvIiwic2NvcGVzIjpbImh1Z3I6dG9vbHMiXX0=";
const INTROSPECT_URL = "https://auth.hugr.dev/introspect";
const ENV = { HUGR_INTROSPECT_URL: INTROSPECT_URL };

// A Supabase management access token (the client requires length >= 10).
const SB_ACCESS_TOKEN = "sbp_test_token_for_unit_tests_only";

let lastSb: { url: string; headers: Record<string, string> } | null = null;

beforeEach(() => {
  lastSb = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: { body?: string; headers?: Record<string, string> }) => {
      const url = typeof input === "string" ? input : String((input as { url?: string }).url ?? input);
      if (url.includes("/introspect")) {
        const key = JSON.parse(init?.body ?? "{}").key as string;
        const payload = JSON.parse(atob(key)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ active: true, claims: { client_id: payload["sub"], plan: payload["plan"], scopes: payload["scopes"], ...payload } }),
          { status: 200 },
        );
      }
      // Supabase Management API call — capture the credentials this request carried.
      lastSb = { url, headers: (init?.headers ?? {}) as Record<string, string> };
      // tl_fleet_db_audit's first call is GET /v1/projects → array of projects.
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
});

function call(headers: Record<string, string>): Promise<Response> {
  return handleRequest(
    new Request("https://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${PRO_USER_TOKEN}`, ...headers },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "supabase_fleet_db_audit", arguments: {} },
      }),
    }),
    ENV,
  );
}

describe("supabase — BYOK credentials", () => {
  it("fails closed when no SUPABASE-ACCESS-TOKEN header is sent (no env fallback)", async () => {
    const res = await call({});
    // buildProvider throws before the handler runs, so auth_missing surfaces as a
    // JSON-RPC error (not a tool result). The exact shape doesn't matter — what matters
    // is the request is rejected and the Supabase Management API is never reached.
    const body = (await res.json()) as unknown;
    expect(JSON.stringify(body)).toContain("Missing Supabase credentials");
    expect(lastSb).toBeNull(); // never reached the Supabase API
  });

  it("passes the caller's SUPABASE-ACCESS-TOKEN through to the Supabase Management API", async () => {
    await call({ "SUPABASE-ACCESS-TOKEN": SB_ACCESS_TOKEN });
    expect(lastSb).not.toBeNull();
    expect(lastSb!.headers["Authorization"]).toBe(`Bearer ${SB_ACCESS_TOKEN}`);
    expect(lastSb!.url).toContain("api.supabase.com");
  });
});
