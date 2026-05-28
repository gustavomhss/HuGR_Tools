import { describe, it, expect, vi, afterEach } from "vitest";
import { vendorOffboardPrecheckHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

describe("vendorOffboardPrecheckHandler", () => {
  it("full dependency map with ordered deletion plan", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/integrations/configuration/")) return jsonResponse({ id: "icfg_abc123", slug: "my-vendor", teamId: "team_xyz", source: "marketplace", createdAt: 1700000000000 });
      if (u.includes("/integrations/log-drains")) return jsonResponse({ drains: [{ id: "ld_003", url: "https://logs.vendor.io/integration-drain", sources: ["static"], status: "ready", createdAt: 1700300000000, integrationConfigurationId: "icfg_abc123" }] });
      if (u.includes("/v1/log-drains")) return jsonResponse({
        drains: [
          { id: "ld_001", url: "https://logs.vendor.io/drain", sources: ["build", "runtime"], status: "ready", teamId: "team_xyz", createdAt: 1700100000000, integrationConfigurationId: "icfg_abc123" },
          { id: "ld_002", url: "https://logs.other.io/drain", sources: ["runtime"], status: "ready", teamId: "team_xyz", createdAt: 1700200000000, integrationConfigurationId: "icfg_other999" },
        ],
      });
      if (u.includes("/integrations/configurations")) return jsonResponse([{ id: "inst_111", integrationConfigurationId: "icfg_abc123", slug: "my-vendor", teamId: "team_xyz", billingStatus: "open" }]);
      return new Response("Not Found", { status: 404 });
    });

    const result = await vendorOffboardPrecheckHandler({ integration_configuration_id: "icfg_abc123" }, makeCtx());
    expect(typeof result.content).toBe("string");
    // Context line (L217-L219 StringLiteral)
    expect(result.content).toContain("Vendor offboard pre-check for my-vendor");
    expect(result.content).toContain("log drain(s)");
    expect(result.content).toContain("installation(s) pending deletion");
    // Integration summary (L114-L119 StringLiteral)
    expect(result.content).toContain("## Integration Summary");
    expect(result.content).toContain("ID: icfg_abc123");
    expect(result.content).toContain("Slug: my-vendor");
    expect(result.content).toContain("Team ID: team_xyz");
    expect(result.content).toContain("Source: marketplace");
    expect(result.content).toContain("Created At:");
    // Log drain section (L122-L132 StringLiteral)
    expect(result.content).toContain("## Log Drain Dependencies");
    expect(result.content).toContain("ld_001");
    expect(result.content).toContain("ld_003");
    expect(result.content).not.toContain("ld_002"); // different configId
    expect(result.content).toContain("ID");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("Sources");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Created At");
    expect(result.content).toContain("build, runtime"); // sources joined
    // Marketplace installations (L135-L145 StringLiteral)
    expect(result.content).toContain("## Marketplace Installations");
    expect(result.content).toContain("inst_111");
    expect(result.content).toContain("Billing Status");
    expect(result.content).toContain("Slug");
    // Deletion plan (L148-L160 StringLiteral)
    expect(result.content).toContain("## Ordered Deletion Plan");
    expect(result.content).toContain("[LogDrain]");
    expect(result.content).toContain("[MarketplaceInstallation]");
    expect(result.content).toContain("[Integration]");
    expect(result.content).toContain("Remove log drain dependency before integration deletion");
    expect(result.content).toContain("Cancel marketplace installation before integration deletion");
    expect(result.content).toContain("Delete integration configuration last after all dependencies removed");
    expect(result.content).toContain("(slug: my-vendor)");
    expect(result.content).toContain("[billing: open]");
    expect(result.content).toContain("(evidence:");
    // Log drains sorted by createdAt ASC (L202 MethodExpression, ArrowFunction, ArithmeticOperator)
    expect(result.content.indexOf("ld_001")).toBeLessThan(result.content.indexOf("ld_003"));
    // Step numbers (L71, L83 UpdateOperator)
    expect(result.content).toContain("1. [LogDrain]");
    expect(result.content).toContain("2. [LogDrain]");
    expect(result.content).toContain("3. [MarketplaceInstallation]");
    expect(result.content).toContain("4. [Integration]");
    // Hints (L227-L253)
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints.some(h => h.includes("Log drains must be deleted before the integration configuration"))).toBe(true);
    expect(result.hints.some(h => h.includes("Marketplace installations may have active billing periods"))).toBe(true);
    expect(result.hints.some(h => h.includes("Integration configuration deletion is irreversible"))).toBe(true);
    expect(result.hints.some(h => h.includes("log drain(s) will stop streaming data"))).toBe(true);
    // L239: open billing hint
    expect(result.hints.some(h => h.includes("One or more marketplace installations have an open billing period"))).toBe(true);
    // No dependencies hint should NOT fire
    expect(result.hints.some(h => h.includes("No active dependencies found"))).toBe(false);
    // Mutation kills
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(50);
    for (const hint of result.hints) { expect(typeof hint).toBe("string"); expect(hint.length).toBeGreaterThan(10); }
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    expect(result).toHaveProperty("pagination");
  });

  it("raises error when integration not found", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ error: "Not found" }, 404));
    const result = await vendorOffboardPrecheckHandler({ integration_configuration_id: "icfg_nonexistent" }, makeCtx());
    expect(result.content).toContain("unable to complete check");
  });

  it("only integration in deletion plan when no dependencies", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/integrations/configuration/")) return jsonResponse({ id: "icfg_clean", slug: "clean-vendor", teamId: "team_xyz", source: "marketplace", createdAt: 1700000000000 });
      if (u.includes("/integrations/log-drains")) return jsonResponse({ drains: [] });
      if (u.includes("/v1/log-drains")) return jsonResponse({ drains: [] });
      if (u.includes("/v1/installations")) return jsonResponse({ installations: [] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await vendorOffboardPrecheckHandler({ integration_configuration_id: "icfg_clean" }, makeCtx());
    expect(result.content).toContain("icfg_clean");
    expect(result.content).toContain("clean-vendor");
    expect(result.content).toContain("[Integration]");
    expect(result.content).not.toContain("## Log Drain Dependencies");
    expect(result.content).not.toContain("## Marketplace Installations");
    // L245: no deps hint
    expect(result.hints.some(h => h.includes("No active dependencies found. Integration configuration can be safely deleted"))).toBe(true);
    expect(result.hints.some(h => h.includes("log drain(s) will stop streaming"))).toBe(false);
    expect(result.hints.some(h => h.includes("open billing period"))).toBe(false);
    // Context line shows 0 counts
    expect(result.content).toContain("0 log drain(s)");
    expect(result.content).toContain("0 installation(s)");
  });

  it("degrades gracefully when integration log drain enrichment fails", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/integrations/configuration/")) return jsonResponse({ id: "icfg_abc123", slug: "my-vendor", teamId: "team_xyz", source: "marketplace", createdAt: 1700000000000 });
      if (u.includes("/integrations/log-drains")) return new Response("Error", { status: 500 });
      if (u.includes("/v1/log-drains")) return jsonResponse({ drains: [{ id: "ld_001", url: "https://logs.vendor.io/drain", sources: ["runtime"], status: "ready", teamId: "team_xyz", createdAt: 1700100000000, integrationConfigurationId: "icfg_abc123" }] });
      if (u.includes("/v1/installations")) return jsonResponse({ installations: [] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await vendorOffboardPrecheckHandler({ integration_configuration_id: "icfg_abc123" }, makeCtx());
    expect(result.content).toContain("ld_001");
    expect(result.content).toContain("https://logs.vendor.io/drain");
  });

  it("degrades gracefully when both log drain and installations APIs fail", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/integrations/configuration/")) return jsonResponse({ id: "icfg_deg", slug: "degraded-vendor", teamId: "team_xyz", source: "marketplace", createdAt: 1700000000000 });
      if (u.includes("/integrations/log-drains")) return new Response("Error", { status: 500 });
      if (u.includes("/v1/log-drains")) return new Response("Error", { status: 500 });
      if (u.includes("/v1/installations")) return new Response("Error", { status: 500 });
      return new Response("Not Found", { status: 404 });
    });

    const result = await vendorOffboardPrecheckHandler({ integration_configuration_id: "icfg_deg" }, makeCtx());
    expect(result.content).toContain("degraded-vendor");
    expect(result.content).toContain("[Integration]");
    // L251: degraded hint
    expect(result.hints.some(h => h.includes("Partial data: LogDrain, MarketplaceInstallation API(s) unavailable"))).toBe(true);
  });

  it("deduplicates log drains appearing in both self and integration lists", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/integrations/configuration/")) return jsonResponse({ id: "icfg_dup", slug: "dup-vendor", teamId: "team_xyz", source: "marketplace", createdAt: 1700000000000 });
      if (u.includes("/integrations/log-drains")) return jsonResponse({ drains: [{ id: "ld_shared", url: "https://logs.vendor.io/drain", sources: ["static"], status: "ready", createdAt: 1700100000000, integrationConfigurationId: "icfg_dup" }] });
      if (u.includes("/v1/log-drains")) return jsonResponse({ drains: [{ id: "ld_shared", url: "https://logs.vendor.io/drain", sources: ["static"], status: "ready", createdAt: 1700100000000, integrationConfigurationId: "icfg_dup" }] });
      if (u.includes("/v1/installations")) return jsonResponse({ installations: [] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await vendorOffboardPrecheckHandler({ integration_configuration_id: "icfg_dup" }, makeCtx());
    // L199-L201: dedup by id
    expect(result.content).toContain("1 log drain(s)");
    const matches = result.content.match(/ld_shared/g) ?? [];
    expect(matches.length).toBeLessThanOrEqual(3);
  });

  it("team_id is passed to all fetch calls when provided", async () => {
    let capturedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      capturedUrls.push(u);
      if (u.includes("/integrations/configuration/")) return jsonResponse({ id: "icfg_t", slug: "t-vendor", teamId: "team_pass", source: "marketplace", createdAt: 1700000000000 });
      if (u.includes("/integrations/log-drains")) return jsonResponse({ drains: [] });
      if (u.includes("/v1/log-drains")) return jsonResponse({ drains: [] });
      if (u.includes("/v1/installations")) return jsonResponse({ installations: [] });
      return new Response("Not Found", { status: 404 });
    });

    await vendorOffboardPrecheckHandler({ integration_configuration_id: "icfg_t", team_id: "team_pass" }, makeCtx());
    // L25, L37, L46, L55: team_id passed
    for (const url of capturedUrls) {
      expect(url).toContain("teamId=team_pass");
    }
  });

  it("deletion plan step order: log drains first, then installations, then integration last", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/integrations/configuration/")) return jsonResponse({ id: "icfg_ord", slug: "ordered", teamId: "team_xyz", source: "marketplace", createdAt: 1700000000000 });
      if (u.includes("/integrations/log-drains")) return jsonResponse({ drains: [] });
      if (u.includes("/v1/log-drains")) return jsonResponse({ drains: [{ id: "ld_x", url: "https://x.com", sources: ["build"], status: "ready", createdAt: 1700100000000, integrationConfigurationId: "icfg_ord" }] });
      if (u.includes("/integrations/configurations")) return jsonResponse([{ id: "inst_y", integrationConfigurationId: "icfg_ord", slug: "ordered", billingStatus: "closed" }]);
      return new Response("Not Found", { status: 404 });
    });

    const result = await vendorOffboardPrecheckHandler({ integration_configuration_id: "icfg_ord" }, makeCtx());
    // Step numbers verify order
    const logDrainIdx = result.content.indexOf("[LogDrain]");
    const instIdx = result.content.indexOf("[MarketplaceInstallation]");
    const intIdx = result.content.indexOf("[Integration]");
    expect(logDrainIdx).toBeLessThan(instIdx);
    expect(instIdx).toBeLessThan(intIdx);
    // No open billing hint (billingStatus is "closed")
    expect(result.hints.some(h => h.includes("open billing period"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });
});
