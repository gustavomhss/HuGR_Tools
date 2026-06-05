// BYOK contract for the PagerDuty worker: the PagerDuty API token comes PER
// REQUEST via the PAGERDUTY-API-TOKEN header, never from a worker-stored env key.
// A missing header fails closed; a present one is passed through to the PagerDuty
// API for THAT caller.
//
// PagerDuty does NOT use `Authorization: Bearer` — its auth header is
// `Authorization: Token token=<KEY>` (see adapter/client.ts), so the pass-through
// test asserts that exact format.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleRequest } from "../src/server.js";

// base64(JSON) pro-user fixture (same shape the cloudflare/apm server tests use).
const PRO_USER_TOKEN =
  "eyJzdWIiOiJ0ZXN0LXVzZXIiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJwbGFuIjoicHJvIiwic2NvcGVzIjpbImh1Z3I6dG9vbHMiXX0=";
const INTROSPECT_URL = "https://auth.hugr.dev/introspect";
const ENV = { HUGR_INTROSPECT_URL: INTROSPECT_URL };

// The client validates apiToken.length >= 10 at construction.
const PD_TOKEN = "u+abcdefghij1234567890";

let lastPd: { url: string; headers: Record<string, string> } | null = null;

beforeEach(() => {
  lastPd = null;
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
      // PagerDuty API call — capture the auth this request carried, return a
      // minimal valid session-config payload so the handler completes.
      lastPd = { url, headers: (init?.headers ?? {}) as Record<string, string> };
      return new Response(
        JSON.stringify({
          session_configuration: {
            session_timeout_minutes: 480,
            require_https: true,
            require_mfa: true,
            mobile_app_session_timeout: 60,
            account_subdomain: "acme",
            created_at: "2024-01-15T00:00:00Z",
            updated_at: "2024-01-15T00:00:00Z",
          },
        }),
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
        params: { name: "pd_session_policy_evidence", arguments: {} },
      }),
    }),
    ENV,
  );
}

describe("pagerduty — BYOK credentials", () => {
  it("fails closed when no PAGERDUTY-API-TOKEN header is sent (no env fallback)", async () => {
    const res = await call({});
    // buildProvider throws before the handler runs, so auth_missing surfaces as a
    // JSON-RPC error (not a tool result). What matters: the request is rejected and
    // the PagerDuty API is never reached.
    const body = (await res.json()) as unknown;
    expect(JSON.stringify(body)).toContain("Missing PagerDuty credentials");
    expect(lastPd).toBeNull(); // never reached the PagerDuty API
  });

  it("passes the caller's token through as `Authorization: Token token=<KEY>`", async () => {
    await call({ "PAGERDUTY-API-TOKEN": PD_TOKEN });
    expect(lastPd).not.toBeNull();
    expect(lastPd!.headers["Authorization"]).toBe(`Token token=${PD_TOKEN}`);
    // Crucially NOT the inbound Bearer JWT — the PagerDuty call carries the caller's
    // PagerDuty token, not the HuGR auth token.
    expect(lastPd!.headers["Authorization"]).not.toContain("Bearer");
    expect(lastPd!.url).toContain("api.pagerduty.com");
  });
});
