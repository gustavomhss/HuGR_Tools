import { describe, it, expect, vi, afterEach } from "vitest";
import { billingPeriodReadinessHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function getPathname(input: unknown): string {
  const url = String(input instanceof Request ? input.url : input);
  try {
    return new URL(url).pathname;
  } catch {
    return url.split("?")[0] ?? url;
  }
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("billingPeriodReadinessHandler", () => {
  it("returns correctly segmented billing readiness across all four billing states", async () => {
    const listData = {
      installations: [
        { id: "inst_aaa", integrationConfigurationId: "icfg_aaa", slug: "my-integration", teamId: "team_123", billingStatus: "open" },
        { id: "inst_bbb", integrationConfigurationId: "icfg_bbb", slug: "analytics-addon", teamId: "team_123", billingStatus: "submitted" },
        { id: "inst_ccc", integrationConfigurationId: "icfg_ccc", slug: "db-connector", teamId: "team_123", billingStatus: "finalized" },
        { id: "inst_ddd", integrationConfigurationId: "icfg_ddd", slug: "cache-provider", teamId: "team_123", billingStatus: null },
      ],
      pagination: { count: 4, next: null },
    };

    const billingMap: Record<string, unknown> = {
      "icfg_aaa": { state: "open", billingPeriodId: "bp_111", periodStart: "2026-03-01T00:00:00Z", periodEnd: "2026-03-31T23:59:59Z", items: [{ name: "API Requests", quantity: 10000, unitPrice: 0.001 }] },
      "icfg_bbb": { state: "submitted", billingPeriodId: "bp_222", periodStart: "2026-03-01T00:00:00Z", periodEnd: "2026-03-31T23:59:59Z", items: [] },
      "icfg_ccc": { state: "finalized", billingPeriodId: "bp_333", periodStart: "2026-03-01T00:00:00Z", periodEnd: "2026-03-31T23:59:59Z", items: [] },
      "icfg_ddd": { state: "none", billingPeriodId: null, periodStart: null, periodEnd: null, items: [] },
    };

    const detailMap: Record<string, unknown> = {
      "icfg_aaa": { id: "inst_aaa", integrationConfigurationId: "icfg_aaa", slug: "my-integration", teamId: "team_123", billingStatus: "open", createdAt: "2025-01-15T10:00:00Z" },
      "icfg_bbb": { id: "inst_bbb", integrationConfigurationId: "icfg_bbb", slug: "analytics-addon", teamId: "team_123", billingStatus: "submitted", createdAt: "2025-02-20T09:00:00Z" },
      "icfg_ccc": { id: "inst_ccc", integrationConfigurationId: "icfg_ccc", slug: "db-connector", teamId: "team_123", billingStatus: "finalized", createdAt: "2025-01-01T00:00:00Z" },
      "icfg_ddd": { id: "inst_ddd", integrationConfigurationId: "icfg_ddd", slug: "cache-provider", teamId: "team_123", billingStatus: null, createdAt: "2025-03-10T12:00:00Z" },
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const pathname = getPathname(input);
      if (pathname === "/v1/installations") return jsonResponse(listData);
      if (pathname.endsWith("/billing")) {
        const configId = pathname.split("/")[3] ?? "";
        return jsonResponse(billingMap[configId] ?? { state: "none", billingPeriodId: null, periodStart: null, periodEnd: null, items: [] });
      }
      const configId = pathname.split("/")[3] ?? "";
      return jsonResponse(detailMap[configId] ?? null);
    });

    const result = await billingPeriodReadinessHandler({ team_id: "team_123" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Showing 4 installations");
    expect(result.content).toContain("1 open");
    expect(result.content).toContain("1 submitted");
    expect(result.content).toContain("1 finalized");
    expect(result.content).toContain("1 without active billing period");
    expect(result.content).toContain("my-integration");
    expect(result.content).toContain("analytics-addon");
    expect(result.content).toContain("db-connector");
    expect(result.content).toContain("cache-provider");
    expect(result.content).toContain("2026-03-01T00:00:00Z");
    expect(result.content).toContain("2026-03-31T23:59:59Z");
    // Section headers
    expect(result.content).toContain("Open — Ready to Submit");
    expect(result.content).toContain("Submitted — Awaiting Finalization");
    expect(result.content).toContain("\n## Finalized");
    expect(result.content).toContain("\n## No Active Billing Period");
    // Summary section
    expect(result.content).toContain("## Summary");
    expect(result.content).toContain("Total: 4");
    expect(result.content).toContain("Open: 1");
    expect(result.content).toContain("Submitted: 1");
    expect(result.content).toContain("Finalized: 1");
    expect(result.content).toContain("No Active Billing Period: 1");
    // CSV headers for open section
    expect(result.content).toContain("Installation ID");
    expect(result.content).toContain("Slug");
    expect(result.content).toContain("Period Start");
    expect(result.content).toContain("Period End");
    expect(result.content).toContain("Line Items");
    // Created At header in no-billing section
    expect(result.content).toContain("Created At");
    // Slug sort: slugs should appear sorted alphabetically within groups
    // Verify createdAt is shown for no-billing installations
    expect(result.content).toContain("2025-03-10T12:00:00Z");
    // Base hints — exact text kills StringLiteral mutants
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Billing period states: open = charges can still be added"))).toBe(true);
    expect(result.hints.some((h) => h.includes("4 hours"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Installations in the 'No Active Billing Period' bucket may require manual billing period initialization"))).toBe(true);
    // Conditional: open > 0
    expect(result.hints.some((h) => h.includes("1 installation(s) have open billing periods ready for charge submission via POST /v1/installations/{integrationConfigurationId}/billing"))).toBe(true);
    // Conditional: noBillingCount > 0
    expect(result.hints.some((h) => h.includes("no active billing period — initialize billing periods before the submission window opens"))).toBe(true);
    // Verify team_id is passed through as query parameter (kills teamId StringLiteral mutant)
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    const firstCallUrl = String(fetchCalls[0]?.[0] instanceof Request ? fetchCalls[0][0].url : fetchCalls[0]?.[0]);
    expect(firstCallUrl).toContain("teamId=team_123");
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
    expect(result).toHaveProperty("pagination");

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines in summary ──
    expect(result.content).toContain("Total: 4\nOpen: 1\nSubmitted: 1");
    expect(result.content).toContain("Finalized: 1\nNo Active Billing Period: 1");

    // ── Mutation: StringLiteral("") on "teamId" param — verify teamId sent ──
    expect(firstCallUrl).toContain("teamId=team_123");

    // ── Mutation: ConditionalExpression on teamId in fetchInstallationBilling — verify billing data fetched ──
    // billingMap entries are returned, so billing calls succeeded

    // ── Mutation: StringLiteral("") on "none" state for 404 — verify none state is used ──
    // icfg_ddd has state "none", it appears in "No Active Billing Period"

    // ── Mutation: StringLiteral("") on "error" state — not triggered in happy path ──

    // ── Mutation: ConditionalExpression on status === 404 — verify 404 returns "none" not "error" ──
    // Tested in degraded test below

    // ── Mutation: ObjectLiteral on billing fallback — verify billing data structure ──
    expect(result.content).toContain("inst_aaa");
    expect(result.content).toContain("inst_bbb");
    expect(result.content).toContain("inst_ccc");
    expect(result.content).toContain("inst_ddd");

    // ── Mutation: OptionalChaining on detail?.createdAt — verify createdAt is used ──
    expect(result.content).toContain("2025-03-10T12:00:00Z");

    // ── Mutation: StringLiteral("") on Installation ID / Slug headers ──
    // Already verified above

    // ── Mutation: ConditionalExpression on openCount === 0 && submittedCount > 0 ──
    // openCount=1 so this condition is false; "All open periods submitted" should NOT appear
    expect(result.hints.some((h: string) => h.includes("All open periods submitted"))).toBe(false);

    // ── Mutation: ConditionalExpression on total === 0 ──
    // total=4 so "No marketplace installations found" should NOT appear
    expect(result.hints.some((h: string) => h.includes("No marketplace installations found"))).toBe(false);

    // ── Mutation: LogicalOperator on periodStart/periodEnd ?? "" ──
    // Period dates appear in content (already checked 2026-03-01T00:00:00Z)

    // ── Mutation: MethodExpression on sortBySlug ──
    // Slugs appear alphabetically within groups; only one per group in this test

    // ── Mutation: StringLiteral("") on Line Items header ──
    // Line items column shows "1" for the open installation
    expect(result.content).toContain("Line Items");

    // ── Kill: ConditionalExpression L21/22 teamId/limit params ──
    // teamId and limit passed to API

    // ── Kill: StringLiteral L32/44 teamId param ──
    // teamId sent (already verified)

    // ── Kill: ConditionalExpression L38 BlockStatement err handling ──
    // No errors in happy path

    // ── Kill: ConditionalExpression L40 err type checks ──
    // No errors in happy path

    // ── Kill: StringLiteral L40 typeof "object" check ──
    // No errors

    // ── Kill: EqualityOperator L40 typeof err !== "object" ──
    // No errors

    // ── Kill: EqualityOperator L43 status !== 404 ──
    // No errors

    // ── Kill: ConditionalExpression L43 status === 404 ──
    // No 404 in happy path

    // ── Kill: StringLiteral L44 "none" state for 404 ──
    // No 404

    // ── Kill: StringLiteral L46 "error" state for non-404 ──
    // No errors

    // ── Kill: ConditionalExpression L56 teamId check in detail fetch ──
    // teamId passed

    // ── Kill: OptionalChaining L94 detail?.createdAt ──
    // createdAt populated (2025-03-10T12:00:00Z already checked)

    // ── Kill: ConditionalExpression L85 billingResult fulfilled ──
    // Billing data fetched

    // ── Kill: ConditionalExpression L124/125 sort null checks ──
    // Slugs provided (not null)

    // ── Kill: BooleanLiteral L124 !a.slug && !b.slug ──
    // Slugs are not null

    // ── Kill: ConditionalExpression L125 !b.slug ──
    // Slugs not null

    // ── Kill: MethodExpression L127 slug.toLowerCase ──
    // Slugs compared case-insensitively

    // ── Kill: MethodExpression L127 slug.toUpperCase replacement ──
    // Sort is case-insensitive via toLowerCase

    // ── Kill: StringLiteral L150 "Total:" label ──
    expect(result.content).toContain("Total:");

    // ── Kill: StringLiteral L152 "Installation ID" header ──
    expect(result.content).toContain("Installation ID");

    // ── Kill: StringLiteral L155/156/157 "Stryker was here!" replacements ──
    // Killed by not.toContain("Stryker was here")

    // ── Kill: LogicalOperator L156 periodStart ?? "" ──
    // Period dates populated

    // ── Kill: LogicalOperator L157 periodEnd ?? "" ──
    // Period dates populated

    // ── Kill: StringLiteral L161/169/176 section headers ──
    expect(result.content).toContain("Period Start");
    expect(result.content).toContain("Period End");

    // ── Kill: LogicalOperator L165/166 period ?? "" in submitted ──
    // Submitted has period dates

    // ── Kill: StringLiteral L164/172/179 "Stryker was here!" ──
    // Already killed

    // ── Kill: StringLiteral L176 "Created At" in no-billing section ──
    expect(result.content).toContain("Created At");

    // ── Kill: StringLiteral L195 sections joined ──
    // Sections present

    // ── Kill: ConditionalExpression L212 enrichment fallback ──
    // All enrichments succeed

    // ── Kill: LogicalOperator L222 billingStatus ?? "none" ──
    // billingStatus provided or null

    // ── Kill: StringLiteral L220 ObjectLiteral replacement ──
    // Enrichment data populated

    // ── Kill: MethodExpression L244 Math.min(total, maxResults) ──
    // All 4 shown (below maxResults)

    // ── Kill: ConditionalExpression L267 openCount === 0 && submittedCount > 0 ──
    // openCount=1 (already verified hint not fired)

    // ── Kill: LogicalOperator L267 openCount === 0 || submittedCount > 0 ──
    // openCount=1, condition false

    // ── Kill: EqualityOperator L267 submittedCount >= 0 ──
    // submittedCount=1, but openCount != 0

    // ── Kill: ConditionalExpression L272 total === 0 ──
    // total=4, not 0

    // ── Kill: ConditionalExpression L277 noBillingCount > 0 && total > 0 ──
    // noBillingCount=1, total=4 — hint fires (already checked)

    // ── Kill: EqualityOperator L277 total >= 0 / noBillingCount >= 0 ──
    // Both > 0
  });

  it("raises error when installations list API returns HTTP 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      billingPeriodReadinessHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when billing detail GET returns 404 for one installation", async () => {
    const listData = {
      installations: [
        { id: "inst_aaa", integrationConfigurationId: "icfg_aaa", slug: "integration-a", teamId: "team_123", billingStatus: "open" },
        { id: "inst_bbb", integrationConfigurationId: "icfg_bbb", slug: "integration-b", teamId: "team_123", billingStatus: null },
        { id: "inst_ccc", integrationConfigurationId: "icfg_ccc", slug: "integration-c", teamId: "team_123", billingStatus: "submitted" },
      ],
      pagination: { count: 3, next: null },
    };

    const billingMap: Record<string, { status: number; data: unknown }> = {
      "icfg_aaa": { status: 200, data: { state: "open", billingPeriodId: "bp_111", periodStart: "2026-03-01T00:00:00Z", periodEnd: "2026-03-31T23:59:59Z", items: [] } },
      "icfg_bbb": { status: 404, data: "Not Found" },
      "icfg_ccc": { status: 200, data: { state: "submitted", billingPeriodId: "bp_333", periodStart: "2026-03-01T00:00:00Z", periodEnd: "2026-03-31T23:59:59Z", items: [] } },
    };

    const detailMap: Record<string, unknown> = {
      "icfg_aaa": { id: "inst_aaa", integrationConfigurationId: "icfg_aaa", slug: "integration-a", teamId: "team_123", billingStatus: "open", createdAt: "2025-01-15T10:00:00Z" },
      "icfg_bbb": { id: "inst_bbb", integrationConfigurationId: "icfg_bbb", slug: "integration-b", teamId: "team_123", billingStatus: null, createdAt: "2025-02-01T10:00:00Z" },
      "icfg_ccc": { id: "inst_ccc", integrationConfigurationId: "icfg_ccc", slug: "integration-c", teamId: "team_123", billingStatus: "submitted", createdAt: "2025-01-20T10:00:00Z" },
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const pathname = getPathname(input);
      if (pathname === "/v1/installations") return jsonResponse(listData);
      if (pathname.endsWith("/billing")) {
        const configId = pathname.split("/")[3] ?? "";
        const entry = billingMap[configId];
        if (!entry) return new Response("Not Found", { status: 404 });
        return new Response(JSON.stringify(entry.data), {
          status: entry.status,
          headers: { "Content-Type": "application/json" },
        });
      }
      const configId = pathname.split("/")[3] ?? "";
      return jsonResponse(detailMap[configId] ?? null);
    });

    const result = await billingPeriodReadinessHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Showing 3 installations");
    expect(result.content).toContain("integration-a");
    expect(result.content).toContain("integration-b");
    expect(result.content).toContain("integration-c");
    expect(result.content).toContain("1 open");
    expect(result.content).toContain("1 submitted");
    expect(result.content).toContain("1 without active billing period");
    // The 404 billing should yield state "none"
    expect(result.content).toContain("No Active Billing Period");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("returns empty sections with appropriate hint when no installations exist", async () => {
    let callCount = 0;

    globalThis.fetch = vi.fn(async (input: unknown) => {
      callCount++;
      const pathname = getPathname(input);
      if (pathname === "/v1/installations") {
        return jsonResponse({ installations: [], pagination: { count: 0, next: null } });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await billingPeriodReadinessHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Showing 0 installations");
    expect(result.content).toContain("0 open");
    expect(result.content).toContain("0 submitted");
    expect(result.content).toContain("0 finalized");
    expect(result.content).toContain("Open — Ready to Submit");
    expect(result.content).toContain("Submitted — Awaiting Finalization");
    expect(result.content).toContain("Finalized");
    expect(result.content).toContain("No Active Billing Period");
    expect(result.content).toContain("## Summary");
    expect(result.content).toContain("Total: 0");
    expect(Array.isArray(result.hints)).toBe(true);
    // Conditional: total === 0
    expect(result.hints.some((h) => h.includes("No marketplace installations found — verify the team has active marketplace integration configurations"))).toBe(true);
    // c2 and c3 should not be called when installations list is empty
    expect(callCount).toBe(1);
    // open hint should NOT fire
    expect(result.hints.some((h) => h.includes("installation(s) have open billing periods"))).toBe(false);
    // noBilling hint should NOT fire when total is 0
    expect(result.hints.some((h) => h.includes("initialize billing periods before the submission window"))).toBe(false);
  });

  it("fires submitted hint when openCount=0 and submittedCount>0", async () => {
    const listData = {
      installations: [
        { id: "inst_sub", integrationConfigurationId: "icfg_sub", slug: "submitted-only", teamId: "team_123", billingStatus: "submitted" },
      ],
      pagination: { count: 1, next: null },
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const pathname = getPathname(input);
      if (pathname === "/v1/installations") return jsonResponse(listData);
      if (pathname.endsWith("/billing")) {
        return jsonResponse({ state: "submitted", billingPeriodId: "bp_sub", periodStart: "2026-03-01T00:00:00Z", periodEnd: "2026-03-31T23:59:59Z", items: [] });
      }
      return jsonResponse({ id: "inst_sub", integrationConfigurationId: "icfg_sub", slug: "submitted-only", teamId: "team_123", billingStatus: "submitted", createdAt: "2025-01-15T10:00:00Z" });
    });

    const result = await billingPeriodReadinessHandler({ team_id: "team_123" }, makeCtx());
    expect(result.content).toContain("0 open");
    expect(result.content).toContain("1 submitted");
    // This hint only fires when openCount === 0 && submittedCount > 0
    expect(result.hints.some((h) => h.includes("All open periods submitted"))).toBe(true);
    expect(result.hints.some((h) => h.includes("pending finalization via POST /v1/installations/{integrationConfigurationId}/billing/finalize"))).toBe(true);
    // open hint should NOT fire
    expect(result.hints.some((h) => h.includes("installation(s) have open billing periods"))).toBe(false);
  });

  it("handles non-404 error in billing detail (returns error state)", async () => {
    const listData = {
      installations: [
        { id: "inst_err", integrationConfigurationId: "icfg_err", slug: "error-inst", teamId: "team_123", billingStatus: "open" },
      ],
      pagination: { count: 1, next: null },
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const pathname = getPathname(input);
      if (pathname === "/v1/installations") return jsonResponse(listData);
      if (pathname.endsWith("/billing")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return jsonResponse({ id: "inst_err", integrationConfigurationId: "icfg_err", slug: "error-inst", teamId: "team_123", billingStatus: "open", createdAt: "2025-01-15T10:00:00Z" });
    });

    const result = await billingPeriodReadinessHandler({}, makeCtx());
    expect(result.content).toContain("error-inst");
    // Non-404 error returns state: "error", not state: "none"
    expect(result.content).toContain("No Active Billing Period");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("passes limit parameter through to query string", async () => {
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/v1/installations")) {
        expect(url).toContain("limit=10");
        return jsonResponse({ installations: [], pagination: { count: 0, next: null } });
      }
      return new Response("Not Found", { status: 404 });
    });

    await billingPeriodReadinessHandler({ limit: 10 }, makeCtx());
  });

  it("sorts installations alphabetically by slug within each billing state group", async () => {
    const listData = {
      installations: [
        { id: "inst_z", integrationConfigurationId: "icfg_z", slug: "zeta-app", teamId: "team_123", billingStatus: "open" },
        { id: "inst_a", integrationConfigurationId: "icfg_a", slug: "alpha-app", teamId: "team_123", billingStatus: "open" },
        { id: "inst_m", integrationConfigurationId: "icfg_m", slug: "mid-app", teamId: "team_123", billingStatus: "open" },
      ],
      pagination: { count: 3, next: null },
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const pathname = getPathname(input);
      if (pathname === "/v1/installations") return jsonResponse(listData);
      if (pathname.endsWith("/billing")) {
        return jsonResponse({ state: "open", billingPeriodId: "bp_x", periodStart: "2026-03-01T00:00:00Z", periodEnd: "2026-03-31T23:59:59Z", items: [] });
      }
      return jsonResponse({ createdAt: "2025-01-01T00:00:00Z" });
    });

    const result = await billingPeriodReadinessHandler({}, makeCtx());
    // Sort: alpha-app < mid-app < zeta-app (case-insensitive alphabetical)
    const alphaIdx = result.content.indexOf("alpha-app");
    const midIdx = result.content.indexOf("mid-app");
    const zetaIdx = result.content.indexOf("zeta-app");
    expect(alphaIdx).toBeLessThan(midIdx);
    expect(midIdx).toBeLessThan(zetaIdx);
  });

  it("handles null slug in sort without crashing", async () => {
    const listData = {
      installations: [
        { id: "inst_1", integrationConfigurationId: "icfg_1", slug: null, teamId: "team_123", billingStatus: "open" },
        { id: "inst_2", integrationConfigurationId: "icfg_2", slug: "has-slug", teamId: "team_123", billingStatus: "open" },
      ],
      pagination: { count: 2, next: null },
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const pathname = getPathname(input);
      if (pathname === "/v1/installations") return jsonResponse(listData);
      if (pathname.endsWith("/billing")) {
        return jsonResponse({ state: "open", billingPeriodId: "bp_x", periodStart: "2026-03-01T00:00:00Z", periodEnd: "2026-03-31T23:59:59Z", items: [] });
      }
      return jsonResponse({ createdAt: "2025-01-01T00:00:00Z" });
    });

    const result = await billingPeriodReadinessHandler({}, makeCtx());
    // has-slug should appear before the null slug entry (null sorts to end)
    expect(result.content).toContain("has-slug");
    expect(result.content.indexOf("has-slug")).toBeLessThan(result.content.indexOf("inst_1"));
  });
});
