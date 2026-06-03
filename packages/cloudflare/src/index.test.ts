/**
 * Tests for CF index.ts prefix routing (N5).
 *
 * Verifies that sub-paths like /dns/tools/call and /security/x/y/z route to
 * the correct subserver rather than falling through to the mega server.
 */

import { describe, it, expect, vi } from "vitest";

// --- Minimal stubs for the subservers and mega server ---

const dnsHandled: string[] = [];
const securityHandled: string[] = [];
const megaHandled: string[] = [];

vi.mock("./server.js", () => ({
  handleRequest: async (req: Request) => {
    megaHandled.push(new URL(req.url).pathname);
    return new Response("mega", { status: 200 });
  },
  health: async (_req: Request) => new Response(JSON.stringify({ status: "ok", server: "hugr-cloudflare" }), { status: 200, headers: { "Content-Type": "application/json" } }),
}));

vi.mock("./servers/dns.js", () => ({
  dnsServer: {
    handleRequest: async (req: Request) => {
      dnsHandled.push(new URL(req.url).pathname);
      return new Response("dns", { status: 200 });
    },
  },
}));

vi.mock("./servers/security.js", () => ({
  securityServer: {
    handleRequest: async (req: Request) => {
      securityHandled.push(new URL(req.url).pathname);
      return new Response("security", { status: 200 });
    },
  },
}));

vi.mock("./servers/workers.js", () => ({
  workersServer: { handleRequest: async () => new Response("workers") },
}));
vi.mock("./servers/network.js", () => ({
  networkServer: { handleRequest: async () => new Response("network") },
}));
vi.mock("./servers/intel.js", () => ({
  intelServer: { handleRequest: async () => new Response("intel") },
}));
vi.mock("./servers/platform.js", () => ({
  platformServer: { handleRequest: async () => new Response("platform") },
}));

// Dynamic import after mocks are in place
const { default: worker } = await import("./index.js");

describe("CF index — prefix routing (N5)", () => {
  it("routes /dns to dnsServer", async () => {
    const req = new Request("https://example.com/dns");
    const res = await worker.fetch(req, {});
    expect(await res.text()).toBe("dns");
  });

  it("routes /dns/tools/call to dnsServer (prefix match)", async () => {
    const req = new Request("https://example.com/dns/tools/call");
    const res = await worker.fetch(req, {});
    expect(await res.text()).toBe("dns");
  });

  it("routes /security to securityServer", async () => {
    const req = new Request("https://example.com/security");
    const res = await worker.fetch(req, {});
    expect(await res.text()).toBe("security");
  });

  it("routes /security/x/y/z to securityServer (deep prefix)", async () => {
    const req = new Request("https://example.com/security/x/y/z");
    const res = await worker.fetch(req, {});
    expect(await res.text()).toBe("security");
  });

  it("falls through to mega server for unmatched paths", async () => {
    const req = new Request("https://example.com/");
    const res = await worker.fetch(req, {});
    expect(await res.text()).toBe("mega");
  });

  it("does not match /dnsextra as /dns prefix", async () => {
    const req = new Request("https://example.com/dnsextra");
    const res = await worker.fetch(req, {});
    expect(await res.text()).toBe("mega");
  });

  it("routes /healthz to health handler before domain dispatch", async () => {
    const req = new Request("https://example.com/healthz");
    const res = await worker.fetch(req, {});
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("ok");
  });

  it("routes /health alias to health handler", async () => {
    const req = new Request("https://example.com/health");
    const res = await worker.fetch(req, {});
    expect(res.status).toBe(200);
  });
});

describe("CF index — pre-auth rate gate", () => {
  it("allows requests up to the per-IP ceiling, then returns 429", async () => {
    const headers = { "CF-Connecting-IP": "203.0.113.7" };
    // DEFAULT_PRE_AUTH_GATE allows 300 requests / 60 s per source.
    for (let i = 0; i < 300; i++) {
      const res = await worker.fetch(new Request("https://example.com/", { headers }), {});
      expect(res.status).not.toBe(429);
    }
    const blocked = await worker.fetch(new Request("https://example.com/", { headers }), {});
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
    const body = (await blocked.json()) as { error?: { data?: { error?: string } } };
    expect(body.error?.data?.error).toBe("rate_limited");
  });

  it("keeps a separate budget per source IP", async () => {
    // A fresh IP is unaffected by another IP having tripped the gate above.
    const res = await worker.fetch(
      new Request("https://example.com/", { headers: { "CF-Connecting-IP": "203.0.113.9" } }),
      {},
    );
    expect(res.status).not.toBe(429);
  });

  it("falls back to per-isolate memory limiting when no DO binding is present", async () => {
    // env carries no RATE_LIMITER binding here — resolveRateLimitStore degrades to
    // the memory fallback rather than failing open, and routing still proceeds.
    const res = await worker.fetch(
      new Request("https://example.com/dns", { headers: { "CF-Connecting-IP": "203.0.113.11" } }),
      {},
    );
    expect(res.status).not.toBe(429);
    expect(await res.text()).toBe("dns");
  });
});
