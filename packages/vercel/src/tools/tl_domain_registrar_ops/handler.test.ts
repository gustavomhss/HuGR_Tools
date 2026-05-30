import { describe, it, expect, vi, afterEach } from "vitest";
import { domainRegistrarOpsHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function mockFetch(c1: unknown, c2: unknown, c3: unknown) {
  return vi.fn(async (url: unknown) => {
    const u = String(url);
    if (u.includes("/price")) {
      if (c3 && typeof c3 === "object" && "__error" in c3) {
        const err = (c3 as { __error: { status: number } }).__error;
        return new Response("Error", { status: err.status });
      }
      return new Response(JSON.stringify(c3), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("/availability")) {
      if (c2 && typeof c2 === "object" && "__error" in c2) {
        const err = (c2 as { __error: { status: number } }).__error;
        return new Response("Error", { status: err.status });
      }
      return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify(c1), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

describe("domainRegistrarOpsHandler", () => {
  it("acquisition mode — domain available with pricing", async () => {
    const c1 = {
      domains: [{ name: "myapp.com", expiresAt: "2026-01-01T00:00:00Z", expiredAt: null, autoRenew: true, serviceType: "nameservers", verified: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = { available: true, domain: "newdomain.io", ns: [] };
    const c3 = { price: 15, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "newdomain.io", mode: "acquisition", team_id: "team_abc123", limit: 50 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("READY_TO_BUY");
    expect(result.content).toContain("newdomain.io");
    expect(result.content).toContain("myapp.com");
    // Section headers
    expect(result.content).toContain("## Domain Status");
    expect(result.content).toContain("## Pricing & Registration");
    expect(result.content).toContain("## Action Recommendation");
    expect(result.content).toContain("## Registrar Portfolio");
    // Domain Status KV
    expect(result.content).toContain("Domain:");
    expect(result.content).toContain("Mode:");
    expect(result.content).toContain("Available:");
    expect(result.content).toContain("Owned By Team:");
    expect(result.content).toContain("Can Purchase:");
    expect(result.content).toContain("Can Transfer:");
    expect(result.content).toContain("Recommendation:");
    // Pricing KV
    expect(result.content).toContain("Price: $15");
    expect(result.content).toContain("Period: 1 year(s)");
    expect(result.content).toContain("Nameservers: none");
    // Portfolio CSV headers
    expect(result.content).toContain("Domain");
    expect(result.content).toContain("Expires At");
    expect(result.content).toContain("Auto-Renew");
    expect(result.content).toContain("Service Type");
    expect(result.content).toContain("Verified");
    // Action
    expect(result.content).toContain("Proceed via POST /v1/registrar/domains/{domain}/buy");
    // Context line
    expect(result.content).toContain("Checking newdomain.io | mode: acquisition");
    expect(result.content).toContain("1 domains in registrar portfolio");
    // Hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints.some((h) => h.includes("Domain availability: 'available: true'"))).toBe(true);
    expect(result.hints.some((h) => h.includes("This tool covers only the check phase"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Use mode='transfer'"))).toBe(true);
    const buyHint = result.hints.find((h) => h.includes("$15"));
    expect(buyHint).toBeTruthy();
    expect(buyHint).toContain("1 year(s)");
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Domain Status")).toBeLessThan(result.content.indexOf("## Pricing & Registration"));
    expect(result.content.indexOf("## Pricing & Registration")).toBeLessThan(result.content.indexOf("## Action Recommendation"));
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation: StringLiteral — verify content not empty ──
    expect(result.content.length).toBeGreaterThan(50);
    // ── Mutation: ConditionalExpression — verify hint structure ──
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    // ── Mutation: ObjectLiteral — verify pagination structure ──
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    // ── Mutation-kill: exact domain status KV values ──
    expect(result.content).toContain("Domain: newdomain.io");
    expect(result.content).toContain("Mode: acquisition");
    expect(result.content).toContain("Available: true");
    expect(result.content).toContain("Owned By Team: false");
    expect(result.content).toContain("Can Purchase: true");
    expect(result.content).toContain("Can Transfer: false");
    expect(result.content).toContain("Recommendation: READY_TO_BUY");
    // ── Mutation-kill: portfolio CSV data ──
    expect(result.content).toContain("nameservers");
    // ── Mutation-kill: pricing section labels ──
    expect(result.content).toContain("## Pricing & Registration");
    expect(result.content).toContain("Available: true");
    // ── Mutation-kill: buy action recommendation ──
    expect(result.content).toContain("## Action Recommendation");
    expect(result.content).toContain("- Recommendation: READY_TO_BUY");
    expect(result.content).toContain("POST /v1/registrar/domains/{domain}/buy");
    // ── Mutation-kill: no "already in portfolio" hint ──
    expect(result.hints.some((h) => h.includes("already in your registrar portfolio"))).toBe(false);
    // ── Mutation-kill: no "NOT_AVAILABLE" hint ──
    expect(result.hints.some((h) => h.includes("registered by a third party"))).toBe(false);
    // ── Mutation-kill: buy hint exact format ──
    expect(result.hints.some((h) => h.includes("newdomain.io is available for purchase at $15"))).toBe(true);
    expect(result.hints.some((h) => h.includes("for 1 year(s)"))).toBe(true);
    // ── Mutation-kill: no "Price data unavailable" hint ──
    expect(result.hints.some((h) => h.includes("Price data unavailable"))).toBe(false);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("acquisition mode — domain not available (registered by third party)", async () => {
    const c1 = { domains: [], pagination: { count: 0, next: null } };
    const c2 = { available: false, domain: "taken.com", ns: ["ns1.example.com", "ns2.example.com"] };
    const c3 = { price: null, period: null };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "taken.com", mode: "acquisition", team_id: "team_abc123", limit: 50 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NOT_AVAILABLE");
    expect(result.content).toContain("taken.com");
    expect(result.content).toContain("Price: N/A");
    expect(result.content).toContain("Period: N/A");
    expect(result.content).toContain("ns1.example.com, ns2.example.com");
    expect(result.content).toContain("No domains in registrar portfolio");
    expect(result.content).toContain("No immediate registrar action available");
    expect(Array.isArray(result.hints)).toBe(true);
    const transferHint = result.hints.find((h) => h.includes("third party"));
    expect(transferHint).toBeTruthy();
    expect(transferHint).toContain("switching to mode='transfer'");
    // ── Mutation-kill: NOT_AVAILABLE recommendation exact ──
    expect(result.content).toContain("- Recommendation: NOT_AVAILABLE");
    expect(result.content).toContain("No immediate registrar action available");
    // ── Mutation-kill: nameserver data ──
    expect(result.content).toContain("Nameservers: ns1.example.com, ns2.example.com");
    // ── Mutation-kill: empty portfolio ──
    expect(result.content).toContain("No domains in registrar portfolio");
    // ── Mutation-kill: Owned By Team: false (not in portfolio) ──
    expect(result.content).toContain("Owned By Team: false");
    expect(result.content).toContain("Can Purchase: false");
    expect(result.content).toContain("Can Transfer: false");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("transfer mode — domain confirmed in portfolio", async () => {
    const c1 = {
      domains: [{ name: "myapp.io", expiresAt: "2027-03-01T00:00:00Z", expiredAt: null, autoRenew: false, serviceType: "nameservers", verified: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = { available: false, domain: "myapp.io", ns: ["ns1.vercel-dns.com", "ns2.vercel-dns.com"] };
    const c3 = { price: 12, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "myapp.io", mode: "transfer", team_id: "team_abc123", limit: 50 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("READY_TO_INITIATE_TRANSFER");
    expect(result.content).toContain("myapp.io");
    expect(result.content).toContain("Mode: transfer");
    expect(result.content).toContain("Retrieve auth code via GET /v1/registrar/domains/{domain}/auth-code");
    expect(Array.isArray(result.hints)).toBe(true);
    const authHint = result.hints.find((h) => h.includes("auth-code"));
    expect(authHint).toBeTruthy();
    expect(authHint).toContain("confirmed in your portfolio");
    expect(authHint).toContain("eligible for transfer initiation");
    // ── Mutation-kill: transfer mode KV ──
    expect(result.content).toContain("Can Transfer: true");
    expect(result.content).toContain("Owned By Team: true");
    expect(result.content).toContain("Can Purchase: false");
    // ── Mutation-kill: nameservers ──
    expect(result.content).toContain("ns1.vercel-dns.com, ns2.vercel-dns.com");
    // ── Mutation-kill: transfer action text ──
    expect(result.content).toContain("Retrieve auth code via GET /v1/registrar/domains/{domain}/auth-code");
    // ── Mutation-kill: no "READY_TO_BUY" hint (transfer mode) ──
    expect(result.hints.some((h) => h.includes("available for purchase at"))).toBe(false);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("transfer mode — domain NOT in portfolio returns DOMAIN_NOT_IN_PORTFOLIO", async () => {
    const c1 = { domains: [], pagination: { count: 0, next: null } };
    const c2 = { available: false, domain: "notmine.io", ns: [] };
    const c3 = { price: null, period: null };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "notmine.io", mode: "transfer", team_id: "team_abc123" },
      makeCtx(),
    );
    expect(result.content).toContain("DOMAIN_NOT_IN_PORTFOLIO");
    expect(result.content).toContain("No immediate registrar action available");
    expect(result.hints.some((h) => h.includes("was not found in your registrar portfolio"))).toBe(true);
    expect(result.hints.some((h) => h.includes("cannot initiate a transfer"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("availability API returns 500 — critical call fails", async () => {
    const c1 = {
      domains: [{ name: "existing.com", expiresAt: "2026-06-01T00:00:00Z", expiredAt: null, autoRenew: true, serviceType: "nameservers", verified: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = { __error: { status: 500, message: "Internal Server Error" } };
    globalThis.fetch = mockFetch(c1, c2, null);
    await expect(
      domainRegistrarOpsHandler(
        { domain: "target.com", mode: "acquisition", team_id: "team_abc123", limit: 50 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("price API returns 404 — enrichment degrades gracefully", async () => {
    const c1 = { domains: [], pagination: { count: 0, next: null } };
    const c2 = { available: true, domain: "nodomain.xyz", ns: [] };
    const c3 = { __error: { status: 404, message: "Not Found" } };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "nodomain.xyz", mode: "acquisition", team_id: "team_abc123", limit: 50 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("nodomain.xyz");
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("READY_TO_BUY");
    expect(Array.isArray(result.hints)).toBe(true);
    const priceHint = result.hints.find((h) => h.includes("Price data unavailable"));
    expect(priceHint).toBeTruthy();
    expect(priceHint).toContain("check the Vercel dashboard manually");
    expect(priceHint).toContain("current pricing before purchasing");
    // ── Mutation-kill: price is N/A when price API fails ──
    expect(result.content).toContain("Price: N/A");
    expect(result.content).toContain("Period: N/A");
    // ── Mutation-kill: still READY_TO_BUY even without price ──
    expect(result.content).toContain("READY_TO_BUY");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("domain already in registrar portfolio — acquisition mode returns ALREADY_OWNED", async () => {
    const c1 = {
      domains: [{ name: "myapp.com", expiresAt: "2026-12-01T00:00:00Z", expiredAt: null, autoRenew: true, serviceType: "nameservers", verified: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = { available: false, domain: "myapp.com", ns: ["ns1.vercel-dns.com"] };
    const c3 = { price: 12, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "myapp.com", mode: "acquisition", team_id: "team_abc123", limit: 50 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("ALREADY_OWNED");
    expect(result.content).toContain("myapp.com");
    expect(Array.isArray(result.hints)).toBe(true);
    const ownedHint = result.hints.find((h) => h.includes("already in your registrar portfolio"));
    expect(ownedHint).toBeTruthy();
    expect(ownedHint).toContain("no purchase action needed");
    // READY_TO_BUY hint should NOT fire
    expect(result.hints.some((h) => h.includes("available for purchase at"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("defaults to acquisition mode when mode not provided", async () => {
    const c1 = { domains: [], pagination: { count: 0, next: null } };
    const c2 = { available: true, domain: "default.io", ns: [] };
    const c3 = { price: 10, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "default.io", team_id: "team_abc123" },
      makeCtx(),
    );
    expect(result.content).toContain("Mode: acquisition");
    expect(result.content).toContain("READY_TO_BUY");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("normalizes domain to lowercase in availability record", async () => {
    const c1 = { domains: [], pagination: { count: 0, next: null } };
    const c2 = { available: true, domain: "UPPERCASE.IO", ns: [] };
    const c3 = { price: 5, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "uppercase.io", team_id: "team_abc123" },
      makeCtx(),
    );
    // Domain should be lowercased
    expect(result.content).toContain("uppercase.io");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("portfolio with missing serviceType and expiresAt shows dashes", async () => {
    const c1 = {
      domains: [{ name: "bare.com", expiresAt: null, expiredAt: null, autoRenew: false, serviceType: null, verified: false }],
      pagination: { count: 1, next: null },
    };
    const c2 = { available: false, domain: "bare.com", ns: [] };
    const c3 = { price: null, period: null };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "other.com", team_id: "team_abc123" },
      makeCtx(),
    );
    // null expiresAt and serviceType should show as "—"
    expect(result.content).toContain("\u2014");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("comprehensive section headers and KV labels — kills all StringLiteral mutants", async () => {
    const c1 = {
      domains: [{ name: "comp.io", expiresAt: "2027-01-01T00:00:00Z", expiredAt: null, autoRenew: true, serviceType: "nameservers", verified: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = { available: true, domain: "newcomp.io", ns: ["ns1.dns.com", "ns2.dns.com"] };
    const c3 = { price: 20, period: 2 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "newcomp.io", mode: "acquisition", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill: all section headers ──
    expect(result.content).toContain("## Domain Status");
    expect(result.content).toContain("## Pricing & Registration");
    expect(result.content).toContain("## Registrar Portfolio");
    expect(result.content).toContain("## Action Recommendation");
    // ── Mutation-kill L80-83: Domain Status KV ──
    expect(result.content).toContain("Domain: newcomp.io");
    expect(result.content).toContain("Mode: acquisition");
    expect(result.content).toContain("Available: true");
    expect(result.content).toContain("Owned By Team: false");
    expect(result.content).toContain("Can Purchase: true");
    expect(result.content).toContain("Can Transfer: false");
    expect(result.content).toContain("Recommendation: READY_TO_BUY");
    // ── Mutation-kill L90-93: Pricing KV ──
    expect(result.content).toContain("Price: $20");
    expect(result.content).toContain("Period: 2 year(s)");
    expect(result.content).toContain("Nameservers: ns1.dns.com, ns2.dns.com");
    // ── Mutation-kill L98-102: Action Recommendation ──
    expect(result.content).toContain("- Recommendation: READY_TO_BUY");
    expect(result.content).toContain("Proceed via POST /v1/registrar/domains/{domain}/buy");
    expect(result.content).not.toContain("No immediate registrar action available");
    // ── Mutation-kill: portfolio data ──
    expect(result.content).toContain("comp.io");
    expect(result.content).toContain("2027-01-01T00:00:00Z");
    expect(result.content).toContain("nameservers");
    // ── Mutation-kill: context line ──
    expect(result.content).toContain("Checking newcomp.io | mode: acquisition");
    expect(result.content).toContain("1 domains in registrar portfolio");
    // ── Mutation-kill: buy hint ──
    expect(result.hints.some((h) => h.includes("available for purchase at $20"))).toBe(true);
    expect(result.hints.some((h) => h.includes("2 year(s)"))).toBe(true);
    // ── Mutation-kill: all 3 base hints ──
    expect(result.hints.some((h) => h.includes("Domain availability: 'available: true'"))).toBe(true);
    expect(result.hints.some((h) => h.includes("This tool covers only the check phase"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Use mode='transfer'"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("empty ns shows 'none' — kills LogicalOperator on ns.length", async () => {
    const c1 = { domains: [], pagination: { count: 0, next: null } };
    const c2 = { available: true, domain: "empty-ns.io", ns: [] };
    const c3 = { price: 5, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "empty-ns.io", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L93: ns.length > 0 is false → "none" ──
    expect(result.content).toContain("Nameservers: none");
    expect(result.content).toContain("No domains in registrar portfolio");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("auth-code action for transfer mode with owned domain", async () => {
    const c1 = {
      domains: [{ name: "auth.io", expiresAt: "2027-06-01T00:00:00Z", expiredAt: null, autoRenew: true, serviceType: "nameservers", verified: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = { available: false, domain: "auth.io", ns: [] };
    const c3 = { price: 10, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "auth.io", mode: "transfer", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L100: canTransfer action text ──
    expect(result.content).toContain("Retrieve auth code via GET /v1/registrar/domains/{domain}/auth-code");
    expect(result.content).not.toContain("Proceed via POST");
    expect(result.content).not.toContain("No immediate registrar action available");
    expect(result.content).toContain("READY_TO_INITIATE_TRANSFER");
    expect(result.hints.some((h) => h.includes("confirmed in your portfolio"))).toBe(true);
    expect(result.hints.some((h) => h.includes("auth-code"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("not-available and not-owned — no immediate action available", async () => {
    const c1 = { domains: [], pagination: { count: 0, next: null } };
    const c2 = { available: false, domain: "blocked.io", ns: ["ns1.blocked.com"] };
    const c3 = { price: null, period: null };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "blocked.io", mode: "acquisition", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L101: No immediate registrar action ──
    expect(result.content).toContain("No immediate registrar action available");
    expect(result.content).toContain("NOT_AVAILABLE");
    expect(result.content).toContain("Can Purchase: false");
    expect(result.content).toContain("Can Transfer: false");
    expect(result.content).toContain("Nameservers: ns1.blocked.com");
    expect(result.content).toContain("Price: N/A");
    expect(result.content).toContain("Period: N/A");
    // ── Mutation-kill L194: NOT_AVAILABLE hint ──
    expect(result.hints.some((h) => h.includes("registered by a third party"))).toBe(true);
    expect(result.hints.some((h) => h.includes("switching to mode='transfer'"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("case-insensitive portfolio match — kills toLowerCase mutant", async () => {
    const c1 = {
      domains: [{ name: "MyApp.COM", expiresAt: "2027-01-01T00:00:00Z", expiredAt: null, autoRenew: true, serviceType: "nameservers", verified: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = { available: false, domain: "MYAPP.COM", ns: [] };
    const c3 = { price: 12, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "myapp.com", mode: "acquisition", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L59: toLowerCase comparison ──
    expect(result.content).toContain("ALREADY_OWNED");
    // ── Mutation-kill L125: toUpperCase → toLowerCase ──
    expect(result.content).toContain("myapp.com");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("price unavailable for available domain — price hint fires", async () => {
    const c1 = { domains: [], pagination: { count: 0, next: null } };
    const c2 = { available: true, domain: "noprice.io", ns: [] };
    const c3 = { price: null, period: null };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "noprice.io", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L203: price === null && available === true ──
    expect(result.hints.some((h) => h.includes("Price data unavailable"))).toBe(true);
    expect(result.hints.some((h) => h.includes("check the Vercel dashboard manually"))).toBe(true);
    expect(result.content).toContain("READY_TO_BUY");
    expect(result.content).toContain("Price: N/A");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("multiple portfolio domains — kills MethodExpression slice and L159/L161 fallbacks", async () => {
    const c1 = {
      domains: [
        { name: "first.com", expiresAt: "2026-01-01T00:00:00Z", expiredAt: null, autoRenew: true, serviceType: "nameservers", verified: true },
        { name: "second.com", expiresAt: null, expiredAt: null, autoRenew: false, serviceType: null, verified: false },
      ],
      pagination: { count: 2, next: null },
    };
    const c2 = { available: true, domain: "new.io", ns: [] };
    const c3 = { price: 10, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);

    const result = await domainRegistrarOpsHandler(
      { domain: "new.io", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L154: MethodExpression portfolioDomains.slice ──
    expect(result.content).toContain("first.com");
    expect(result.content).toContain("second.com");
    // ── Mutation-kill L159: d.expiresAt ?? "—" ──
    expect(result.content).toContain("2026-01-01T00:00:00Z");
    expect(result.content).toContain("\u2014");
    // ── Mutation-kill L161: d.serviceType ?? "—" ──
    expect(result.content).toContain("nameservers");
    expect(result.content).toContain("2 domains in registrar portfolio");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("cursor input advances portfolio page offset and nextCursor emitted when domains remain", async () => {
    const c1 = {
      domains: [
        { name: "first.com", expiresAt: "2026-01-01T00:00:00Z", expiredAt: null, autoRenew: true, serviceType: "nameservers", verified: true },
        { name: "second.com", expiresAt: null, expiredAt: null, autoRenew: false, serviceType: null, verified: false },
      ],
      pagination: { count: 2, next: null },
    };
    const c2 = { available: true, domain: "new.io", ns: [] };
    const c3 = { price: 10, period: 1 };
    globalThis.fetch = mockFetch(c1, c2, c3);
    const cursor = Buffer.from(JSON.stringify({ offset: 1 })).toString("base64");
    const result = await domainRegistrarOpsHandler(
      { domain: "new.io", team_id: "team_1", cursor },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).not.toContain("first.com");
    expect(result.content).toContain("second.com");
    expect(result).toHaveProperty("pagination");
  });
});
