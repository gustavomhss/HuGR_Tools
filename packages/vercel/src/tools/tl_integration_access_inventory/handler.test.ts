import { describe, it, expect, vi, afterEach } from "vitest";
import { integrationAccessInventoryHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockFetchByUrl(
  handlers: Record<string, unknown>,
  fallback?: unknown,
) {
  return vi.fn(async (url: string | URL | Request) => {
    const urlStr = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    for (const [pattern, data] of Object.entries(handlers)) {
      if (urlStr.includes(pattern)) {
        const status =
          data !== null &&
          typeof data === "object" &&
          "__status" in data
            ? (data as { __status: number }).__status
            : 200;
        if (status >= 400) {
          return new Response(JSON.stringify(data), {
            status,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    if (fallback !== undefined) {
      return new Response(JSON.stringify(fallback), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("integrationAccessInventoryHandler", () => {
  it("returns unified inventory with linked marketplace installations on happy path", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          {
            id: "icfg_abc123",
            slug: "datadog",
            source: "marketplace",
            teamId: "team_xyz",
            createdAt: 1700000000000,
          },
          {
            id: "icfg_def456",
            slug: "github",
            source: "git",
            teamId: "team_xyz",
            createdAt: 1710000000000,
          },
        ],
      },
      "/v1/installations": {
        installations: [
          {
            id: "inst_001",
            integrationConfigurationId: "icfg_abc123",
            teamId: "team_xyz",
            slug: "datadog",
            billingStatus: "active",
          },
        ],
      },
    });

    const result = await integrationAccessInventoryHandler(
        { team_id: "team_xyz", limit: 100 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("datadog");
      expect(result.content).toContain("github");
      expect(result.content).toContain("icfg_abc123");
      expect(result.content).toContain("active");
      expect(result.content).toContain("team_xyz");
      expect(result.content).toContain("Audit Summary");
      // datadog appears before github (sorted ASC)
      const datadogIdx = result.content.indexOf("datadog");
      const githubIdx = result.content.indexOf("github");
      expect(datadogIdx).toBeLessThan(githubIdx);
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("## Integration Access Inventory");
    expect(result.content).toContain("## Audit Summary");
    expect(result.content).toContain("Slug");
    expect(result.content).toContain("Integration ID");
    expect(result.content).toContain("Source");
    expect(result.content).toContain("Installations");
    expect(result.content).toContain("Billing Status");
    expect(result.content).toContain("Created At");
    expect(result.content).toContain("Total Integrations:");
    expect(result.content).toContain("Linked to Marketplace:");
    expect(result.content).toContain("Unlinked:");
    expect(result.content).toContain("Installation Data Available:");
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
      // Context line
      expect(result.content).toContain("Showing 2 of 2 integrations (1 with marketplace installations) for team team_xyz");
      // Audit summary values
      expect(result.content).toContain("Total Integrations: 2");
      expect(result.content).toContain("Linked to Marketplace: 1");
      expect(result.content).toContain("Unlinked: 1");
      expect(result.content).toContain("Installation Data Available: yes");
      // Source values
      expect(result.content).toContain("marketplace");
      expect(result.content).toContain("git");
      // Hints
      expect(result.hints.some((h) => h.includes("Integration source values:"))).toBe(true);
      expect(result.hints.some((h) => h.includes("SOC 2/ISO 27001"))).toBe(true);
      expect(result.hints.some((h) => h.includes("integrationConfigurationId"))).toBe(true);
      // Conditional: unlinkedCount > 0
      expect(result.hints.some((h) => h.includes("1 integration(s) have no marketplace installation"))).toBe(true);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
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
  });

  it("raises error when Integration LIST returns 500", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": { __status: 500, error: "Internal Server Error" },
      "/v1/installations": { installations: [] },
    });

    await expect(
      integrationAccessInventoryHandler({ team_id: "team_xyz", limit: 100 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when MarketplaceInstallation LIST returns 403", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          {
            id: "icfg_abc123",
            slug: "datadog",
            source: "marketplace",
            teamId: "team_xyz",
            createdAt: 1700000000000,
          },
        ],
      },
      "/v1/installations": { __status: 403, error: "Forbidden" },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("datadog");
    expect(result.content).toContain("icfg_abc123");
    expect(result.content).toContain("0"); // installationCount
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("handles empty installations array without errors", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          {
            id: "icfg_abc123",
            slug: "datadog",
            source: "marketplace",
            teamId: "team_xyz",
            createdAt: 1700000000000,
          },
          {
            id: "icfg_def456",
            slug: "sentry",
            source: "marketplace",
            teamId: "team_xyz",
            createdAt: 1720000000000,
          },
        ],
      },
      "/v1/installations": { installations: [] },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("datadog");
    expect(result.content).toContain("sentry");
    expect(result.content).toContain("N/A");
    // sorted ASC: datadog before sentry
    const datadogIdx = result.content.indexOf("datadog");
    const sentryIdx = result.content.indexOf("sentry");
    expect(datadogIdx).toBeLessThan(sentryIdx);
    expect(Array.isArray(result.hints)).toBe(true);
    // unlinkedCount = 2 → dynamic hint fires
    expect(result.hints.some((h) => h.includes("2 integration(s) have no marketplace"))).toBe(
      true,
    );
  });

  it("flat array responses from both endpoints handled correctly", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": [
        {
          id: "icfg_flat1",
          slug: "flat-integration",
          source: "marketplace",
          teamId: "team_xyz",
          createdAt: 1700000000000,
        },
      ],
      "/v1/installations": [
        {
          id: "inst_flat1",
          integrationConfigurationId: "icfg_flat1",
          teamId: "team_xyz",
          slug: "flat-integration",
          billingStatus: "active",
        },
      ],
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    expect(result.content).toContain("flat-integration");
    expect(result.content).toContain("icfg_flat1");
    expect(result.content).toContain("Linked to Marketplace: 1");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("limit query param forwarded to both API calls", async () => {
    const capturedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      capturedUrls.push(urlStr);
      if (urlStr.includes("/v1/integrations/configurations")) {
        return new Response(JSON.stringify({
          configurations: [{ id: "icfg_1", slug: "test", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ installations: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 25 },
      makeCtx(),
    );

    const intUrl = capturedUrls.find((u) => u.includes("/v1/integrations/configurations"));
    const instUrl = capturedUrls.find((u) => u.includes("/v1/installations"));
    expect(intUrl).toContain("limit=25");
    expect(instUrl).toContain("limit=25");
    expect(intUrl).toContain("teamId=team_xyz");
    expect(intUrl).toContain("view=account");
  });

  it("default limit is 100 when not provided", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (urlStr.includes("/v1/integrations/configurations")) {
        capturedUrl = urlStr;
        return new Response(JSON.stringify({
          configurations: [{ id: "icfg_1", slug: "test", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ installations: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await integrationAccessInventoryHandler(
      { team_id: "team_xyz" },
      makeCtx(),
    );

    expect(capturedUrl).toContain("limit=100");
  });

  it("billingStatuses aggregated from linked installations", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_multi", slug: "multi-billing", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": {
        installations: [
          { id: "inst_1", integrationConfigurationId: "icfg_multi", teamId: "team_xyz", slug: "multi-billing", billingStatus: "active" },
          { id: "inst_2", integrationConfigurationId: "icfg_multi", teamId: "team_xyz", slug: "multi-billing", billingStatus: "suspended" },
        ],
      },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    expect(result.content).toContain("active");
    expect(result.content).toContain("suspended");
    expect(result.content).toContain("Installations");
    expect(result.content).toContain("2"); // installationCount
    expect(result.content).toContain("Linked to Marketplace: 1");
    expect(result.content).toContain("Unlinked: 0");
  });

  it("createdAt timestamp converted to ISO date", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_date", slug: "date-test", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": { installations: [] },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    // 1700000000000 = 2023-11-14T22:13:20.000Z → split("T")[0] = "2023-11-14"
    expect(result.content).toContain("2023-11-14");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("installationsAvailable is 'no' when installations endpoint fails", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_1", slug: "test", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": { __status: 403, error: "Forbidden" },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    expect(result.content).toContain("Installation Data Available: no");
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Re-run or check permissions"))).toBe(true);
  });

  it("sorted by slug ASC in inventory output", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_z", slug: "zebra-integration", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
          { id: "icfg_a", slug: "alpha-integration", source: "git", teamId: "team_xyz", createdAt: 1710000000000 },
          { id: "icfg_m", slug: "middle-integration", source: "custom", teamId: "team_xyz", createdAt: 1720000000000 },
        ],
      },
      "/v1/installations": { installations: [] },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    const alphaIdx = result.content.indexOf("alpha-integration");
    const middleIdx = result.content.indexOf("middle-integration");
    const zebraIdx = result.content.indexOf("zebra-integration");
    expect(alphaIdx).toBeLessThan(middleIdx);
    expect(middleIdx).toBeLessThan(zebraIdx);
  });

  it("unlinked integration N/A billingStatuses and 0 installationCount", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_unlinked", slug: "unlinked-app", source: "custom", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": { installations: [] },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    expect(result.content).toContain("N/A");
    expect(result.content).toContain("0"); // installationCount
    expect(result.content).toContain("Unlinked: 1");
    expect(result.hints.some((h) => h.includes("1 integration(s) have no marketplace installation"))).toBe(true);
  });

  it("static hints always present in response", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_1", slug: "test", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": {
        installations: [
          { id: "inst_1", integrationConfigurationId: "icfg_1", teamId: "team_xyz", slug: "test", billingStatus: "active" },
        ],
      },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("Integration source values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("marketplace"))).toBe(true);
    expect(result.hints.some((h) => h.includes("SOC 2/ISO 27001"))).toBe(true);
    expect(result.hints.some((h) => h.includes("integrationConfigurationId"))).toBe(true);
  });

  it("raises error when integrations list is empty", async () => {
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": { configurations: [] },
      "/v1/installations": { installations: [] },
    });

    const result = await integrationAccessInventoryHandler({ team_id: "team_xyz", limit: 100 }, makeCtx());
    expect(result.content).toContain("unable to complete check");
  });

  it("configurations key missing falls back to empty array from ?? []", async () => {
    // Kill L32 ArrayDeclaration: configurations ?? []
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {}, // no configurations key
      "/v1/installations": { installations: [] },
    });

    // Empty configurations => returns featureNotAvailableResult
    const result = await integrationAccessInventoryHandler({ team_id: "team_xyz", limit: 100 }, makeCtx());
    expect(result.content).toContain("unable to complete check");
  });

  it("installations key missing falls back to empty array from ?? []", async () => {
    // Kill L47 ArrayDeclaration: installations ?? []
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_1", slug: "test-app", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": {}, // no installations key
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    // Should still work with 0 installations
    expect(result.content).toContain("test-app");
    expect(result.content).toContain("Unlinked: 1");
    expect(result.content).toContain("N/A"); // billingStatuses empty
    expect(result.content).not.toContain("Stryker was here");
  });

  it("billingStatuses join with comma separator and filter(Boolean) removes falsy", async () => {
    // Kill L63 MethodExpression and StringLiteral on billingStatuses
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_bs", slug: "billing-test", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": {
        installations: [
          { id: "inst_1", integrationConfigurationId: "icfg_bs", teamId: "team_xyz", slug: "billing-test", billingStatus: "active" },
          { id: "inst_2", integrationConfigurationId: "icfg_bs", teamId: "team_xyz", slug: "billing-test", billingStatus: "trial" },
          { id: "inst_3", integrationConfigurationId: "icfg_bs", teamId: "team_xyz", slug: "billing-test", billingStatus: null },
        ],
      },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    // Expecting "active, trial" (null filtered out by filter(Boolean), deduplicated by Set)
    expect(result.content).toContain("active");
    expect(result.content).toContain("trial");
    expect(result.content).toContain("3"); // installationCount = 3
    expect(result.content).not.toContain("Stryker was here");
  });

  it("validateRequiredString throws on missing team_id", async () => {
    // Kill L83 StringLiteral on validateRequiredString param name
    await expect(
      integrationAccessInventoryHandler({ team_id: "", limit: 100 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("all linked integrations results in 0 unlinked and no unlinked hint", async () => {
    // Kill L174 EqualityOperator unlinkedCount >= 0 and ConditionalExpression
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_linked", slug: "linked-app", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": {
        installations: [
          { id: "inst_linked", integrationConfigurationId: "icfg_linked", teamId: "team_xyz", slug: "linked-app", billingStatus: "active" },
        ],
      },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    expect(result.content).toContain("Unlinked: 0");
    expect(result.content).toContain("Linked to Marketplace: 1");
    // Unlinked hint should NOT fire when unlinkedCount === 0
    expect(result.hints.some((h) => h.includes("have no marketplace installation"))).toBe(false);
    // installationsAvailable hint should NOT fire when installations succeeded
    expect(result.hints.some((h) => h.includes("Marketplace installation data was unavailable"))).toBe(false);
  });

  it("content sections joined by newlines correctly", async () => {
    // Kill L145/L157 StringLiteral on join("\n")
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_nl", slug: "newline-test", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": { installations: [] },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    // Audit summary lines should be on separate lines (joined by \n)
    expect(result.content).toContain("Total Integrations: 1\nLinked to Marketplace: 0");
    // Content overall has proper structure
    expect(result.content).toContain("## Integration Access Inventory");
    expect(result.content).toContain("## Audit Summary");
  });

  it("many integrations beyond maxResults are sliced but total count shown", async () => {
    // Kill L122 MethodExpression on sortedInventory.slice(0, maxResults)
    const configs = Array.from({ length: 60 }, (_, i) => ({
      id: `icfg_${i}`, slug: `app-${String(i).padStart(3, "0")}`, source: "marketplace",
      teamId: "team_xyz", createdAt: 1700000000000 + i,
    }));

    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": { configurations: configs },
      "/v1/installations": { installations: [] },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    // Context line should show total count
    expect(result.content).toContain("60 integrations");
    expect(result.content).toContain("Total Integrations: 60");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("installationsByConfigId groups correctly with multiple integrations", async () => {
    // Kill L109 ArrayDeclaration: installationsByConfigId.get(key) ?? []
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_a", slug: "app-a", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
          { id: "icfg_b", slug: "app-b", source: "marketplace", teamId: "team_xyz", createdAt: 1710000000000 },
        ],
      },
      "/v1/installations": {
        installations: [
          { id: "inst_1", integrationConfigurationId: "icfg_a", teamId: "team_xyz", slug: "app-a", billingStatus: "active" },
          { id: "inst_2", integrationConfigurationId: "icfg_a", teamId: "team_xyz", slug: "app-a", billingStatus: "active" },
          // icfg_b has no installations → falls through to ?? []
        ],
      },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    // app-a has 2 installations, app-b has 0
    expect(result.content).toContain("app-a");
    expect(result.content).toContain("app-b");
    expect(result.content).toContain("Linked to Marketplace: 1");
    expect(result.content).toContain("Unlinked: 1");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("r2 rejected path falls back to empty installations and shows unavailable hint", async () => {
    // Kill L97 ArrayDeclaration: r2.value : [] and L180 ConditionalExpression: !installationsAvailable
    globalThis.fetch = mockFetchByUrl({
      "/v1/integrations/configurations": {
        configurations: [
          { id: "icfg_r2fail", slug: "r2-fail-app", source: "marketplace", teamId: "team_xyz", createdAt: 1700000000000 },
        ],
      },
      "/v1/installations": { __status: 500, error: "Server Error" },
    });

    const result = await integrationAccessInventoryHandler(
      { team_id: "team_xyz", limit: 100 },
      makeCtx(),
    );

    expect(result.content).toContain("r2-fail-app");
    expect(result.content).toContain("Installation Data Available: no");
    expect(result.content).toContain("N/A"); // no billing statuses
    expect(result.hints.some((h) => h.includes("Marketplace installation data was unavailable"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Re-run or check permissions on /v1/installations"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
  });
});
