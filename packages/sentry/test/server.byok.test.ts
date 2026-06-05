// BYOK contract for the Sentry worker: the Sentry auth token comes PER REQUEST
// via the SENTRY-AUTH-TOKEN header, never from a worker-stored env key. A missing
// header fails closed; a present one is forwarded as `Authorization: Bearer <token>`
// to the Sentry API for THAT caller only.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleRequest } from "../src/server.js";

// base64(JSON) pro-user fixture (same shape the cloudflare/apm server tests use).
const PRO_USER_TOKEN =
  "eyJzdWIiOiJ0ZXN0LXVzZXIiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJwbGFuIjoicHJvIiwic2NvcGVzIjpbImh1Z3I6dG9vbHMiXX0=";
const INTROSPECT_URL = "https://auth.hugr.dev/introspect";
const ENV = { HUGR_INTROSPECT_URL: INTROSPECT_URL };

// A caller-supplied Sentry auth token (the client requires >= 10 chars).
const SENTRY_TOKEN = "caller-sentry-token-abcdef0123456789";

let lastSentry: { url: string; headers: Record<string, string> } | null = null;

beforeEach(() => {
  lastSentry = null;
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
      // Sentry API call — capture the credentials this request carried.
      // Return one alert rule so the handler runs to completion (empty → noDataError).
      lastSentry = { url, headers: (init?.headers ?? {}) as Record<string, string> };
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
        params: { name: "sentry_alert_noise_audit", arguments: { organization_slug: "human-guardrail" } },
      }),
    }),
    ENV,
  );
}

describe("sentry — BYOK credentials", () => {
  it("fails closed when no SENTRY-AUTH-TOKEN header is sent (no env fallback)", async () => {
    const res = await call({});
    // buildProvider throws before the handler runs, so the auth_missing surfaces as a
    // JSON-RPC error (not a tool result). What matters: the request is rejected and the
    // Sentry API is never reached.
    const body = (await res.json()) as unknown;
    expect(JSON.stringify(body)).toContain("Missing Sentry credentials");
    expect(lastSentry).toBeNull(); // never reached the Sentry API
  });

  it("forwards the caller's SENTRY-AUTH-TOKEN as `Authorization: Bearer <token>` to the Sentry API", async () => {
    await call({ "SENTRY-AUTH-TOKEN": SENTRY_TOKEN });
    expect(lastSentry).not.toBeNull();
    expect(lastSentry!.headers["Authorization"]).toBe(`Bearer ${SENTRY_TOKEN}`);
    expect(lastSentry!.url).toContain("sentry.io/api/0"); // default Sentry API base
  });
});
