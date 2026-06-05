// BYOK contract for the Datadog APM worker: credentials come PER REQUEST via the
// DD-API-KEY / DD-APPLICATION-KEY / DD-SITE headers, never from a worker-stored env
// key. A missing header fails closed; a present one is passed through to the Datadog
// API for THAT caller. (apm/logs/monitors share the same server shape — this covers
// the wiring for all three.)

import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleRequest } from "../src/server.js";

// base64(JSON) pro-user fixture (same shape the cloudflare server tests use).
const PRO_USER_TOKEN =
  "eyJzdWIiOiJ0ZXN0LXVzZXIiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJwbGFuIjoicHJvIiwic2NvcGVzIjpbImh1Z3I6dG9vbHMiXX0=";
const INTROSPECT_URL = "https://auth.hugr.dev/introspect";
const ENV = { HUGR_INTROSPECT_URL: INTROSPECT_URL };

// A real Datadog API key is 32 hex chars (the client validates this at construction).
const DD_API_KEY = "0123456789abcdef0123456789abcdef";
const DD_APP_KEY = "abcdef0123456789abcdef0123456789abcdef01";

let lastDd: { url: string; headers: Record<string, string> } | null = null;

beforeEach(() => {
  lastDd = null;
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
      // Datadog API call — capture the credentials this request carried, return empty.
      lastDd = { url, headers: (init?.headers ?? {}) as Record<string, string> };
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
});

function call(headers: Record<string, string>): Promise<Response> {
  return handleRequest(
    new Request("https://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${PRO_USER_TOKEN}`, ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "apm_service_list", arguments: {} } }),
    }),
    ENV,
  );
}

describe("datadog apm — BYOK credentials", () => {
  it("fails closed when no Datadog headers are sent (no env fallback)", async () => {
    const res = await call({});
    // buildProvider throws before the handler runs, so the auth_missing surfaces as a
    // JSON-RPC error (not a tool result). The exact shape doesn't matter — what matters
    // is the request is rejected and the Datadog API is never reached.
    const body = (await res.json()) as unknown;
    expect(JSON.stringify(body)).toContain("Missing Datadog credentials");
    expect(lastDd).toBeNull(); // never reached the Datadog API
  });

  it("passes the caller's DD-API-KEY / DD-APPLICATION-KEY through to the Datadog API", async () => {
    await call({ "DD-API-KEY": DD_API_KEY, "DD-APPLICATION-KEY": DD_APP_KEY });
    expect(lastDd).not.toBeNull();
    expect(lastDd!.headers["DD-API-KEY"]).toBe(DD_API_KEY);
    expect(lastDd!.headers["DD-APPLICATION-KEY"]).toBe(DD_APP_KEY);
    expect(lastDd!.url).toContain("api.datadoghq.com"); // default site (US1)
  });

  it("routes to the caller's DD-SITE region", async () => {
    await call({ "DD-API-KEY": DD_API_KEY, "DD-APPLICATION-KEY": DD_APP_KEY, "DD-SITE": "us5.datadoghq.com" });
    expect(lastDd!.url).toContain("api.us5.datadoghq.com");
  });
});
