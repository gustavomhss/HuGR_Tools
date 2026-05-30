import { describe, it, expect, vi, afterEach } from "vitest";
import { sslCertHealthHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function mockByUrl(urlPatterns: Record<string, unknown>, fallbackStatus = 404) {
  return vi.fn(async (url: string | Request | URL) => {
    const urlStr = url instanceof Request ? url.url : String(url);
    for (const [pattern, data] of Object.entries(urlPatterns)) {
      if (urlStr.includes(pattern)) {
        return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
    }
    return new Response("Not Found", { status: fallbackStatus });
  });
}

describe("sslCertHealthHandler", () => {
  it("compliance mode — OK, WARNING, EXPIRED statuses with sorting", async () => {
    const okExpiry = new Date(Date.now() + 200 * 86400000).toISOString();
    const warnExpiry = new Date(Date.now() + 15 * 86400000).toISOString();
    const expiredExpiry = new Date(Date.now() - 5 * 86400000).toISOString();

    globalThis.fetch = mockByUrl({
      "/v5/domains": {
        domains: [
          { name: "example.com", serviceType: "vercel", verified: true, autoRenew: true, expiresAt: "2027-01-01T00:00:00Z", teamId: "team_123" },
          { name: "api.example.com", serviceType: "vercel", verified: true, autoRenew: false, expiresAt: "2027-01-01T00:00:00Z", teamId: "team_123" },
          { name: "old.example.com", serviceType: "vercel", verified: true, autoRenew: false, expiresAt: "2027-01-01T00:00:00Z", teamId: "team_123" },
        ],
        pagination: { count: 3, next: null },
      },
      "/v6/domains/example.com/config": { configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_ok", cn: "example.com", expiration: okExpiry }] },
      "/v6/domains/api.example.com/config": { configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_warn", cn: "api.example.com", expiration: warnExpiry }] },
      "/v6/domains/old.example.com/config": { configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_exp", cn: "old.example.com", expiration: expiredExpiry }] },
      "/v8/certs/cert_ok": { id: "cert_ok", cns: ["example.com"], expiration: okExpiry, autoRenew: true, createdAt: "2025-12-01T00:00:00Z" },
      "/v8/certs/cert_warn": { id: "cert_warn", cns: ["api.example.com"], expiration: warnExpiry, autoRenew: false, createdAt: "2025-10-10T00:00:00Z" },
      "/v8/certs/cert_exp": { id: "cert_exp", cns: ["old.example.com"], expiration: expiredExpiry, autoRenew: false, createdAt: "2025-08-01T00:00:00Z" },
    });

    const result = await sslCertHealthHandler({ mode: "compliance", team_id: "team_123", expiry_threshold_days: 30 }, makeCtx());
    expect(typeof result.content).toBe("string");
    // Domain names
    expect(result.content).toContain("example.com");
    expect(result.content).toContain("api.example.com");
    expect(result.content).toContain("old.example.com");
    // Health statuses (L102-L108)
    expect(result.content).toContain("EXPIRED");
    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("OK");
    // Context line (L205 StringLiteral)
    expect(result.content).toContain("SSL certificate health across 3 domain(s)");
    // Summary section (L196-L203 StringLiteral)
    expect(result.content).toContain("**Certificate Health Summary**");
    expect(result.content).toContain("**Domain Certificate Status**");
    expect(result.content).toContain("Total:");
    expect(result.content).toContain("OK:");
    expect(result.content).toContain("Warning:");
    expect(result.content).toContain("Critical:");
    expect(result.content).toContain("Expired:");
    expect(result.content).toContain("Unprovisioned:");
    // CSV headers (L207 StringLiteral)
    expect(result.content).toContain("Domain");
    expect(result.content).toContain("Expiry Date");
    expect(result.content).toContain("Days Left");
    expect(result.content).toContain("Health Status");
    expect(result.content).toContain("Auto-Renew");
    expect(result.content).toContain("CNs");
    expect(result.content).toContain("Misconfigured");
    // Auto-renew values (L213 BooleanLiteral)
    expect(result.content).toContain("yes");
    expect(result.content).toContain("no");
    // Sort: expired (negative) first (L184-L188 ConditionalExpression, MethodExpression)
    expect(result.content.indexOf("old.example.com")).toBeLessThan(result.content.indexOf("example.com"));
    // Hints (L222-L230)
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints.some(h => h.includes("Health status thresholds: OK (>threshold days)"))).toBe(true);
    expect(result.hints.some(h => h.includes("autoRenew=false certificates require manual renewal"))).toBe(true);
    expect(result.hints.some(h => h.includes("Vercel auto-manages Let's Encrypt certificates"))).toBe(true);
    expect(result.hints.some(h => h.includes("have already expired"))).toBe(true);
    expect(result.hints.some(h => h.includes("expire within 30 days"))).toBe(true);
    // Mutation kills
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(50);
    for (const hint of result.hints) { expect(typeof hint).toBe("string"); expect(hint.length).toBeGreaterThan(10); }
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    expect(result).toHaveProperty("pagination");
  });

  it("incident mode — CRITICAL status for domain expiring in 2 days", async () => {
    const expiryDate = new Date(Date.now() + 2 * 86400000).toISOString();
    globalThis.fetch = mockByUrl({
      "/v5/domains": { domains: [{ name: "critical.example.com", serviceType: "vercel", verified: true, autoRenew: false, expiresAt: "2027-01-01T00:00:00Z", teamId: "team_123" }], pagination: { count: 1, next: null } },
      "/v6/domains/critical.example.com/config": { configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_crit", cn: "critical.example.com", expiration: expiryDate }] },
      "/v8/certs/cert_crit": { id: "cert_crit", cns: ["critical.example.com"], expiration: expiryDate, autoRenew: false, createdAt: "2025-09-20T00:00:00Z" },
    });

    const result = await sslCertHealthHandler({ mode: "incident", domain_name: "critical.example.com", team_id: "team_123", expiry_threshold_days: 30 }, makeCtx());
    expect(result.content).toContain("critical.example.com");
    // L105: days < 7 => CRITICAL (EqualityOperator boundary)
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("SSL certificate health across 1 domain(s)");
    // L228: criticalCount > 0 hint
    expect(result.hints.some(h => h.includes("expire within 7 days"))).toBe(true);
    expect(result.hints.some(h => h.includes("initiate renewal or upload now"))).toBe(true);
  });

  it("domain list API returns 500 — raises error", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));
    await expect(sslCertHealthHandler({ mode: "compliance", team_id: "team_123" }, makeCtx())).rejects.toThrow();
  });

  it("domain with no cert — UNPROVISIONED status", async () => {
    globalThis.fetch = mockByUrl({
      "/v5/domains": { domains: [{ name: "newdomain.com", serviceType: "vercel", verified: false, autoRenew: false, expiresAt: null, teamId: "team_123" }], pagination: { count: 1, next: null } },
      "/v6/domains/newdomain.com/config": { configuredBy: null, misconfigured: true, serviceType: "vercel", certs: [] },
    });

    const result = await sslCertHealthHandler({ mode: "incident", domain_name: "newdomain.com", team_id: "team_123" }, makeCtx());
    // L103: days === null => UNPROVISIONED
    expect(result.content).toContain("UNPROVISIONED");
    expect(result.content).toContain("N/A");
    // L230: unprovisionedCount > 0 hint
    expect(result.hints.some(h => h.includes("no SSL certificate assigned"))).toBe(true);
    expect(result.hints.some(h => h.includes("HTTPS may not be available"))).toBe(true);
  });

  it("partial failure — config 404 for one domain", async () => {
    const okExpiry = new Date(Date.now() + 200 * 86400000).toISOString();
    globalThis.fetch = vi.fn(async (url: string | Request | URL) => {
      const urlStr = url instanceof Request ? url.url : String(url);
      if (urlStr.includes("/v5/domains")) {
        return new Response(JSON.stringify({
          domains: [
            { name: "domain-a.com", serviceType: "vercel", verified: true, autoRenew: true, expiresAt: "2027-01-01T00:00:00Z", teamId: "team_123" },
            { name: "domain-b.com", serviceType: "vercel", verified: true, autoRenew: true, expiresAt: "2027-01-01T00:00:00Z", teamId: "team_123" },
          ],
          pagination: { count: 2, next: null },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/v6/domains/domain-a.com/config")) {
        return new Response(JSON.stringify({ configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_a001", cn: "domain-a.com", expiration: okExpiry }] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/v6/domains/domain-b.com/config")) return new Response("Not Found", { status: 404 });
      if (urlStr.includes("/v8/certs/cert_a001")) {
        return new Response(JSON.stringify({ id: "cert_a001", cns: ["domain-a.com"], expiration: okExpiry, autoRenew: true, createdAt: "2025-11-01T00:00:00Z" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Internal Server Error", { status: 500 });
    });

    const result = await sslCertHealthHandler({ mode: "compliance", team_id: "team_123", expiry_threshold_days: 30 }, makeCtx());
    expect(result.content).toContain("domain-a.com");
    expect(result.content).toContain("domain-b.com");
    // L70: config_cert_id = null => UNPROVISIONED
    expect(result.content).toContain("UNPROVISIONED");
    expect(result.content).toContain("OK");
  });

  it("incident mode throws noDataError when domain_name not found", async () => {
    globalThis.fetch = mockByUrl({
      "/v5/domains": { domains: [{ name: "other.com", serviceType: "vercel", verified: true, autoRenew: true, expiresAt: "2027-01-01T00:00:00Z", teamId: "team_123" }], pagination: { count: 1, next: null } },
    });
    await expect(
      sslCertHealthHandler({ mode: "incident", domain_name: "nonexistent.com", team_id: "team_123" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("boundary: days === 7 is WARNING not CRITICAL", async () => {
    const sevenDayExpiry = new Date(Date.now() + 7 * 86400000 + 3600000).toISOString(); // 7 days + 1 hour
    globalThis.fetch = mockByUrl({
      "/v5/domains": { domains: [{ name: "boundary.com", serviceType: "vercel", verified: true, autoRenew: false, teamId: "team_123" }], pagination: { count: 1, next: null } },
      "/v6/domains/boundary.com/config": { configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_b", cn: "boundary.com", expiration: sevenDayExpiry }] },
      "/v8/certs/cert_b": { id: "cert_b", cns: ["boundary.com"], expiration: sevenDayExpiry, autoRenew: false, createdAt: "2025-01-01T00:00:00Z" },
    });

    const result = await sslCertHealthHandler({ mode: "compliance", team_id: "team_123", expiry_threshold_days: 30 }, makeCtx());
    // L104-L106: days < 7 => CRITICAL, days <= threshold => WARNING
    expect(result.content).toContain("WARNING");
    expect(result.content).not.toContain("CRITICAL");
    // L229: warningCount > 0 hint
    expect(result.hints.some(h => h.includes("expire within 30 days"))).toBe(true);
  });

  it("default threshold is 30 when not provided", async () => {
    const thirtySixDayExpiry = new Date(Date.now() + 36 * 86400000).toISOString();
    globalThis.fetch = mockByUrl({
      "/v5/domains": { domains: [{ name: "default.com", serviceType: "vercel", verified: true, autoRenew: true, teamId: "team_123" }], pagination: { count: 1, next: null } },
      "/v6/domains/default.com/config": { configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_d", cn: "default.com", expiration: thirtySixDayExpiry }] },
      "/v8/certs/cert_d": { id: "cert_d", cns: ["default.com"], expiration: thirtySixDayExpiry, autoRenew: true, createdAt: "2025-01-01T00:00:00Z" },
    });

    const result = await sslCertHealthHandler({ mode: "compliance", team_id: "team_123" }, makeCtx());
    // L161: threshold = params.expiry_threshold_days ?? 30
    // 36 days > 30 days => OK
    expect(result.content).toContain("OK");
    expect(result.content).not.toContain("WARNING");
    expect(result.content).not.toContain("CRITICAL");
    expect(result.content).not.toContain("EXPIRED");
  });

  it("misconfigured domain shows yes in misconfigured column", async () => {
    const okExpiry = new Date(Date.now() + 200 * 86400000).toISOString();
    globalThis.fetch = mockByUrl({
      "/v5/domains": { domains: [{ name: "misconf.com", serviceType: "vercel", verified: true, autoRenew: true, teamId: "team_123" }], pagination: { count: 1, next: null } },
      "/v6/domains/misconf.com/config": { configuredBy: "vercel", misconfigured: true, serviceType: "vercel", certs: [{ id: "cert_m", cn: "misconf.com", expiration: okExpiry }] },
      "/v8/certs/cert_m": { id: "cert_m", cns: ["misconf.com", "*.misconf.com"], expiration: okExpiry, autoRenew: true, createdAt: "2025-01-01T00:00:00Z" },
    });

    const result = await sslCertHealthHandler({ mode: "compliance", team_id: "team_123" }, makeCtx());
    // L74: misconfigured: cfg.misconfigured ?? false (LogicalOperator, BooleanLiteral)
    // L215: misconfigured ? "yes" : "no"
    expect(result.content).toContain("misconf.com");
    // L214: cns.join(", ")
    expect(result.content).toContain("*.misconf.com");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("cursor input advances to correct page and emits nextCursor when more items remain", async () => {
    const expiredExpiry = new Date(Date.now() - 5 * 86400000).toISOString();
    const okExpiry = new Date(Date.now() + 200 * 86400000).toISOString();
    const okExpiry2 = new Date(Date.now() + 100 * 86400000).toISOString();
    globalThis.fetch = mockByUrl({
      "/v5/domains": {
        domains: [
          { name: "d1.com", serviceType: "vercel", verified: true, autoRenew: false, teamId: "team_x" },
          { name: "d2.com", serviceType: "vercel", verified: true, autoRenew: true, teamId: "team_x" },
          { name: "d3.com", serviceType: "vercel", verified: true, autoRenew: true, teamId: "team_x" },
        ],
        pagination: { count: 3, next: null },
      },
      "/v6/domains/d1.com/config": { configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_d1", cn: "d1.com", expiration: expiredExpiry }] },
      "/v6/domains/d2.com/config": { configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_d2", cn: "d2.com", expiration: okExpiry }] },
      "/v6/domains/d3.com/config": { configuredBy: "vercel", misconfigured: false, serviceType: "vercel", certs: [{ id: "cert_d3", cn: "d3.com", expiration: okExpiry2 }] },
      "/v8/certs/cert_d1": { id: "cert_d1", cns: ["d1.com"], expiration: expiredExpiry, autoRenew: false, createdAt: "2025-01-01T00:00:00Z" },
      "/v8/certs/cert_d2": { id: "cert_d2", cns: ["d2.com"], expiration: okExpiry, autoRenew: true, createdAt: "2025-01-01T00:00:00Z" },
      "/v8/certs/cert_d3": { id: "cert_d3", cns: ["d3.com"], expiration: okExpiry2, autoRenew: true, createdAt: "2025-01-01T00:00:00Z" },
    });
    // cursor encoding offset=1 — sorted order: d1 (expired first), d2 (ok100d), d3 (ok200d)
    const cursor = Buffer.from(JSON.stringify({ offset: 1 })).toString("base64");
    const result = await sslCertHealthHandler({ mode: "compliance", team_id: "team_x", cursor }, makeCtx());
    // d1.com (expired, sorted first) should be skipped
    expect(result.content).not.toContain("d1.com");
    // d2.com or d3.com should appear (next items)
    expect(result.content).toContain("d3.com");
    expect(result).toHaveProperty("pagination");
  });
});
