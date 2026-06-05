// BYOK contract for the Stripe worker: the Stripe key comes PER REQUEST via the
// STRIPE-API-KEY header, never from a worker-stored env key. A missing header fails
// closed; a present one is passed through to the Stripe API as a Bearer token for
// THAT caller.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleRequest } from "../src/server.js";

// base64(JSON) pro-user fixture (same shape the cloudflare/apm server tests use).
const PRO_USER_TOKEN =
  "eyJzdWIiOiJ0ZXN0LXVzZXIiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJwbGFuIjoicHJvIiwic2NvcGVzIjpbImh1Z3I6dG9vbHMiXX0=";
const INTROSPECT_URL = "https://auth.hugr.dev/introspect";
const ENV = { HUGR_INTROSPECT_URL: INTROSPECT_URL };

const STRIPE_API_KEY = "sk_test_0123456789abcdef0123456789abcdef";

let lastStripe: { url: string; headers: Record<string, string> } | null = null;

beforeEach(() => {
  lastStripe = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: { body?: string; headers?: Record<string, string> }) => {
      const url = typeof input === "string" ? input : String((input as { url?: string }).url ?? input);
      if (url.includes("/introspect")) {
        const key = JSON.parse(init?.body ?? "{}").key as string;
        const payload = JSON.parse(atob(key)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            active: true,
            claims: { client_id: payload["sub"], plan: payload["plan"], scopes: payload["scopes"], ...payload },
          }),
          { status: 200 },
        );
      }
      // Stripe API call — capture the credentials this request carried, return empty list.
      lastStripe = { url, headers: (init?.headers ?? {}) as Record<string, string> };
      return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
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
        params: { name: "stripe_account_capability_audit", arguments: {} },
      }),
    }),
    ENV,
  );
}

describe("stripe — BYOK credentials", () => {
  it("fails closed when no STRIPE-API-KEY header is sent (no env fallback)", async () => {
    const res = await call({});
    // buildProvider throws before the handler runs, so auth_missing surfaces as a
    // JSON-RPC error (not a tool result). The exact shape doesn't matter — what matters
    // is the request is rejected and the Stripe API is never reached.
    const body = (await res.json()) as unknown;
    expect(JSON.stringify(body)).toContain("Missing Stripe credentials");
    expect(lastStripe).toBeNull(); // never reached the Stripe API
  });

  it("passes the caller's STRIPE-API-KEY through to the Stripe API as a Bearer token", async () => {
    await call({ "STRIPE-API-KEY": STRIPE_API_KEY });
    expect(lastStripe).not.toBeNull();
    expect(lastStripe!.headers["Authorization"]).toBe(`Bearer ${STRIPE_API_KEY}`);
    expect(lastStripe!.url).toContain("api.stripe.com");
  });
});
