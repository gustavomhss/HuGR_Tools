// BYOK contract for the Vercel worker: the Vercel token comes PER REQUEST via the
// VERCEL-API-TOKEN header, never from a worker-stored env key. A missing header fails
// closed; a present one is passed through (as `Authorization: Bearer <token>`) to the
// Vercel API for THAT caller.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleRequest } from "../src/server.js";

// base64(JSON) pro-user fixture (same shape the other server tests use).
const PRO_USER_TOKEN =
  "eyJzdWIiOiJ0ZXN0LXVzZXIiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJwbGFuIjoicHJvIiwic2NvcGVzIjpbImh1Z3I6dG9vbHMiXX0=";
const INTROSPECT_URL = "https://auth.hugr.dev/introspect";
const ENV = { HUGR_INTROSPECT_URL: INTROSPECT_URL };

// The VercelClient validates a token of length >= 10 at construction.
const VERCEL_TOKEN = "vercel_byok_test_token_0123456789";

let lastVercel: { url: string; headers: Record<string, string> } | null = null;

beforeEach(() => {
  lastVercel = null;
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
      // Vercel API call — capture the credentials this request carried, return empty.
      lastVercel = { url, headers: (init?.headers ?? {}) as Record<string, string> };
      return new Response(
        JSON.stringify({ installations: [], pagination: { count: 0, next: null }, data: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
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
        params: { name: "vercel_billing_period_readiness", arguments: {} },
      }),
    }),
    ENV,
  );
}

describe("vercel — BYOK credentials", () => {
  it("fails closed when no VERCEL-API-TOKEN header is sent (no env fallback)", async () => {
    const res = await call({});
    // buildProvider throws before the handler runs, so the auth_missing surfaces as a
    // JSON-RPC error (not a tool result). What matters is the request is rejected and
    // the Vercel API is never reached.
    const body = (await res.json()) as unknown;
    expect(JSON.stringify(body)).toContain("Missing Vercel credentials");
    expect(lastVercel).toBeNull(); // never reached the Vercel API
  });

  it("passes the caller's VERCEL-API-TOKEN through to the Vercel API as a Bearer token", async () => {
    await call({ "VERCEL-API-TOKEN": VERCEL_TOKEN });
    expect(lastVercel).not.toBeNull();
    expect(lastVercel!.headers["Authorization"]).toBe(`Bearer ${VERCEL_TOKEN}`);
    expect(lastVercel!.url).toContain("api.vercel.com"); // default Vercel API base
  });
});
