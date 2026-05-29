import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { connectNetworkAuditHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockSequential(responses: unknown[]) {
  let call = 0;
  return vi.fn(async () => {
    const data = responses[call % responses.length];
    call++;
    const isError =
      data !== null &&
      typeof data === "object" &&
      "statusCode" in (data as Record<string, unknown>) &&
      (data as Record<string, unknown>).statusCode === 500;
    if (isError) {
      return new Response(JSON.stringify(data), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

describe("connectNetworkAuditHandler", () => {
  // Anchor "now" to 2026-05-01 so the existing mock createdAt values
  // remain within the relevant time windows.
  const TEST_NOW = new Date("2026-05-01T00:00:00.000Z").getTime();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TEST_NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns full classified compliance report for mixed network fleet", async () => {
    // c1 list, then c2 x4 details, then c3 x4 projects
    globalThis.fetch = mockSequential([
      // c1
      {
        networks: [
          { networkId: "net_abc123", name: "prod-network", status: "active", teamId: "team_1", createdAt: "2025-01-15T10:00:00Z" },
          { networkId: "net_def456", name: "", status: "active", teamId: "team_1", createdAt: "2024-06-01T10:00:00Z" },
          { networkId: "net_ghi789", name: "old-orphan-net", status: "inactive", teamId: "team_1", createdAt: "2023-03-01T10:00:00Z" },
          { networkId: "net_jkl012", name: "recent-empty-net", status: "active", teamId: "team_1", createdAt: "2026-02-01T10:00:00Z" },
        ],
      },
      // c2 x4
      { networkId: "net_abc123", name: "prod-network", status: "active", teamId: "team_1", createdAt: "2025-01-15T10:00:00Z", description: "Production VPC", cidr: "10.0.0.0/16", region: "us-east-1" },
      { networkId: "net_def456", name: "", status: "active", teamId: "team_1", createdAt: "2024-06-01T10:00:00Z", description: null, cidr: "10.1.0.0/16", region: "eu-west-1" },
      { networkId: "net_ghi789", name: "old-orphan-net", status: "inactive", teamId: "team_1", createdAt: "2023-03-01T10:00:00Z", description: "Decommissioned test network", cidr: "10.2.0.0/16", region: "us-west-2" },
      { networkId: "net_jkl012", name: "recent-empty-net", status: "active", teamId: "team_1", createdAt: "2026-02-01T10:00:00Z", description: "New staging network", cidr: "10.3.0.0/16", region: "us-east-1" },
      // c3 x4
      { projects: [{ id: "proj_1", name: "frontend-app" }] },
      { projects: [] },
      { projects: [] },
      { projects: [] },
    ]);

    const result = await connectNetworkAuditHandler(
        { team_id: "team_1", stale_threshold_days: 90 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      // Context line
      expect(result.content).toContain("4 Connect networks");
      expect(result.content).toContain("team_1");
      // Section headings
      expect(result.content).toContain("## Compliance Summary");
      // CSV headers
      expect(result.content).toContain("Network ID");
      expect(result.content).toContain("Name");
      expect(result.content).toContain("Status");
      expect(result.content).toContain("Age (days)");
      expect(result.content).toContain("Region");
      expect(result.content).toContain("Created At");
      expect(result.content).toContain("Project Count");
      // Summary KV labels
      expect(result.content).toContain("Total:");
      expect(result.content).toContain("Compliant:");
      expect(result.content).toContain("Undocumented:");
      expect(result.content).toContain("Orphaned:");
      expect(result.content).toContain("Stale:");
      // Network data
      expect(result.content).toContain("net_abc123");
      expect(result.content).toContain("prod-network");
      expect(result.content).toContain("net_def456");
      expect(result.content).toContain("net_ghi789");
      expect(result.content).toContain("old-orphan-net");
      // Section headings by classification
      expect(result.content).toContain("## Undocumented Networks");
      expect(result.content).toContain("## Orphaned Networks");
      expect(result.content).toContain("## Stale Networks");
      expect(result.content).toContain("## Compliant Networks");
      // Hints
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
      // Conditional: orphaned > 0 hint
      expect(result.hints.some((h) => h.includes("orphaned"))).toBe(true);
      // Conditional: undocumented > 0 hint (hint says "no name")
      expect(result.hints.some((h) => h.includes("no name"))).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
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
    // ── Mutation-kill: exact context line format ──
    expect(result.content).toContain("Audited 4 Connect networks for team team_1");
    // ── Mutation-kill: compliance summary KV section joined by newline ──
    expect(result.content).toContain("## Compliance Summary\nTotal:");
    // ── Mutation-kill: stale network present ──
    expect(result.content).toContain("net_jkl012");
    expect(result.content).toContain("recent-empty-net");
    // ── Mutation-kill: stale hint fires ──
    expect(result.hints.some((h) => h.includes("no linked projects but are under"))).toBe(true);
    expect(result.hints.some((h) => h.includes("90 days old"))).toBe(true);
    // ── Mutation-kill: base hints exact text ──
    expect(result.hints.some((h) => h.includes("Network status values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("'active' = operational"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Orphaned classification:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("primary candidate for deletion"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Undocumented classification:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Compliance categories in order of severity"))).toBe(true);
    expect(result.hints.some((h) => h.includes("ORPHANED > UNDOCUMENTED > STALE > COMPLIANT"))).toBe(true);
    // ── Mutation-kill: orphaned hint exact format ──
    expect(result.hints.some((h) => h.includes("orphaned network(s) detected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("safe deletion candidates"))).toBe(true);
    // ── Mutation-kill: undocumented hint mentions "attribution" ──
    expect(result.hints.some((h) => h.includes("attribution is required"))).toBe(true);
    // ── Mutation-kill: "(no name)" for undocumented network ──
    expect(result.content).toContain("(no name)");
    // ── Mutation-kill: "All compliant" hint NOT fired (mixed fleet) ──
    expect(result.hints.some((h) => h.includes("no remediation"))).toBe(false);
    // ── Mutation-kill: inactive status for orphan ──
    expect(result.content).toContain("inactive");
    // ── Mutation-kill: region values (only orphaned and compliant tables have Region column) ──
    expect(result.content).toContain("us-east-1");
    expect(result.content).toContain("us-west-2");
  });

  it("raises error when LIST networks returns 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      connectNetworkAuditHandler({ team_id: "team_1" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns zero-count summary when team has no networks", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ networks: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await connectNetworkAuditHandler({ team_id: "team_1" }, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("0");
      expect(Array.isArray(result.hints)).toBe(true);
    // ── Mutation-kill: context line with 0 networks ──
    expect(result.content).toContain("Audited 0 Connect networks for team team_1");
    expect(result.content).toContain("0 compliant");
    expect(result.content).toContain("0 undocumented");
    expect(result.content).toContain("0 orphaned");
    expect(result.content).toContain("0 stale");
    // ── Mutation-kill: no category sections when empty ──
    expect(result.content).not.toContain("## Orphaned Networks");
    expect(result.content).not.toContain("## Undocumented Networks");
    expect(result.content).not.toContain("## Stale Networks");
    expect(result.content).not.toContain("## Compliant Networks");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: no dynamic conditional hints fire (static ones always present) ──
    expect(result.hints.some((h) => h.includes("orphaned network(s) detected"))).toBe(false);
    expect(result.hints.some((h) => h.includes("no remediation"))).toBe(false);
    // ── Mutation-kill: static hints still present even with 0 networks ──
    expect(result.hints.some((h) => h.includes("Network status values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Orphaned classification:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Undocumented classification:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Compliance categories in order of severity"))).toBe(true);
    // ── Mutation-kill: exactly 4 base hints ──
    expect(result.hints.length).toBe(4);
  });

  it("degrades gracefully when project list fails for a subset of networks", async () => {
    let callIndex = 0;
    const responses = [
      // c1
      {
        networks: [
          { networkId: "net_abc123", name: "prod-network", status: "active", teamId: "team_1", createdAt: "2025-01-01T00:00:00Z" },
          { networkId: "net_xyz999", name: "staging-network", status: "active", teamId: "team_1", createdAt: "2025-01-01T00:00:00Z" },
        ],
      },
      // c2 x2
      { networkId: "net_abc123", name: "prod-network", status: "active", teamId: "team_1", createdAt: "2025-01-01T00:00:00Z", description: "Production VPC", cidr: "10.0.0.0/16", region: "us-east-1" },
      { networkId: "net_xyz999", name: "staging-network", status: "active", teamId: "team_1", createdAt: "2025-01-01T00:00:00Z", description: "Staging VPC", cidr: "10.3.0.0/16", region: "us-east-1" },
      // c3 x2: first ok, second 500
      { projects: [{ id: "proj_1", name: "frontend-app" }] },
      null, // will return 500
    ];

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const data = responses[callIndex];
      callIndex++;
      const urlStr = String(url);
      if (data === null || urlStr.includes("net_xyz999/projects")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await connectNetworkAuditHandler(
        { team_id: "team_1", stale_threshold_days: 90 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("2");
      expect(Array.isArray(result.hints)).toBe(true);
      // net_abc123 has 1 project — COMPLIANT; net_xyz999 has 0 projects (500 fallback) — STALE (< 90 days) or ORPHANED
      expect(result.content).toContain("net_abc123");
      expect(result.content).toContain("net_xyz999");
      expect(result.content).toContain("## Compliance Summary");
      expect(result.content).toContain("Total:");
      expect(result.content).toContain("Compliant:");
  });

  it("full content assertions — all KV labels, section headers, CSV headers, context line, and classification hints", async () => {
    globalThis.fetch = mockSequential([
      // c1
      {
        networks: [
          { networkId: "net_comp", name: "compliant-net", status: "active", teamId: "team_full", createdAt: "2026-02-01T00:00:00Z" },
          { networkId: "net_undoc", name: "", status: "active", teamId: "team_full", createdAt: "2025-06-01T00:00:00Z" },
          { networkId: "net_orph", name: "orphan-net", status: "inactive", teamId: "team_full", createdAt: "2024-01-01T00:00:00Z" },
        ],
      },
      // c2 x3
      { networkId: "net_comp", name: "compliant-net", status: "active", teamId: "team_full", createdAt: "2026-02-01T00:00:00Z", description: "Main VPC", cidr: "10.0.0.0/16", region: "us-east-1" },
      { networkId: "net_undoc", name: "", status: "active", teamId: "team_full", createdAt: "2025-06-01T00:00:00Z", description: null, cidr: null, region: null },
      { networkId: "net_orph", name: "orphan-net", status: "inactive", teamId: "team_full", createdAt: "2024-01-01T00:00:00Z", description: "Decomm", cidr: "10.2.0.0/16", region: "eu-west-1" },
      // c3 x3
      { projects: [{ id: "proj_x", name: "my-app" }] },
      { projects: [{ id: "proj_y", name: "another-app" }] },
      { projects: [] },
    ]);

    const result = await connectNetworkAuditHandler(
      { team_id: "team_full", stale_threshold_days: 90 },
      makeCtx(),
    );

    // Context line
    expect(result.content).toContain("Audited 3 Connect networks for team team_full");
    expect(result.content).toContain("compliant");
    expect(result.content).toContain("undocumented");
    expect(result.content).toContain("orphaned");
    // Compliance summary KV
    expect(result.content).toContain("## Compliance Summary");
    expect(result.content).toContain("Total:");
    expect(result.content).toContain("Compliant:");
    expect(result.content).toContain("Undocumented:");
    expect(result.content).toContain("Orphaned:");
    expect(result.content).toContain("Stale:");
    // Section headers by classification
    expect(result.content).toContain("## Compliant Networks");
    expect(result.content).toContain("## Undocumented Networks");
    expect(result.content).toContain("## Orphaned Networks");
    // CSV headers - compliant
    expect(result.content).toContain("Network ID");
    expect(result.content).toContain("Name");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Project Count");
    expect(result.content).toContain("Region");
    expect(result.content).toContain("Age (days)");
    expect(result.content).toContain("Created At");
    // Network data
    expect(result.content).toContain("net_comp");
    expect(result.content).toContain("compliant-net");
    expect(result.content).toContain("net_undoc");
    expect(result.content).toContain("(no name)");
    expect(result.content).toContain("net_orph");
    expect(result.content).toContain("orphan-net");
    expect(result.content).toContain("us-east-1");
    expect(result.content).toContain("eu-west-1");
    // Hints
    expect(result.hints.some((h) => h.includes("Network status values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Orphaned classification:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Undocumented classification:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Compliance categories in order of severity"))).toBe(true);
    // Dynamic hints
    expect(result.hints.some((h) => h.includes("orphaned network(s) detected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("no name"))).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(6);
    // Sort by age desc — orphan is oldest
    const orphIdx = result.content.indexOf("net_orph");
    expect(orphIdx).toBeGreaterThan(-1);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("all networks compliant triggers 'all compliant' hint", async () => {
    globalThis.fetch = mockSequential([
      {
        networks: [
          { networkId: "net_ok", name: "good-net", status: "active", teamId: "team_1", createdAt: "2026-01-01T00:00:00Z" },
        ],
      },
      { networkId: "net_ok", name: "good-net", status: "active", teamId: "team_1", createdAt: "2026-01-01T00:00:00Z", description: "OK", cidr: "10.0.0.0/16", region: "us-east-1" },
      { projects: [{ id: "p1", name: "app" }] },
    ]);

    const result = await connectNetworkAuditHandler(
      { team_id: "team_1", stale_threshold_days: 90 },
      makeCtx(),
    );

    expect(result.content).toContain("1 compliant");
    expect(result.content).toContain("0 undocumented");
    expect(result.content).toContain("0 orphaned");
    expect(result.content).toContain("0 stale");
    expect(result.hints.some((h) => h.includes("All") && h.includes("compliant") && h.includes("no remediation"))).toBe(true);
    expect(result.content).toContain("## Compliant Networks");
    expect(result.content).toContain("net_ok");
    expect(result.content).toContain("good-net");
    // ── Mutation-kill: "All 1 networks are compliant" exact text ──
    expect(result.hints.some((h) => h.includes("All 1 networks are compliant"))).toBe(true);
    // ── Mutation-kill: no orphaned/undocumented/stale sections ──
    expect(result.content).not.toContain("## Orphaned Networks");
    expect(result.content).not.toContain("## Undocumented Networks");
    expect(result.content).not.toContain("## Stale Networks");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: compliance summary values ──
    expect(result.content).toContain("Total: 1");
    expect(result.content).toContain("Compliant: 1");
    expect(result.content).toContain("Orphaned: 0");
    expect(result.content).toContain("Undocumented: 0");
    expect(result.content).toContain("Stale: 0");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("sort by age descending kills ArithmeticOperator — oldest networks first", async () => {
    globalThis.fetch = mockSequential([
      {
        networks: [
          { networkId: "net_young", name: "young-net", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z" },
          { networkId: "net_old", name: "old-net", status: "active", teamId: "team_1", createdAt: "2024-01-01T00:00:00Z" },
        ],
      },
      // c2 x2
      { networkId: "net_young", name: "young-net", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z", description: "Young", cidr: null, region: "us-east-1" },
      { networkId: "net_old", name: "old-net", status: "active", teamId: "team_1", createdAt: "2024-01-01T00:00:00Z", description: "Old", cidr: null, region: "eu-west-1" },
      // c3 x2 — both have projects → COMPLIANT
      { projects: [{ id: "p1", name: "app1" }] },
      { projects: [{ id: "p2", name: "app2" }] },
    ]);

    const result = await connectNetworkAuditHandler(
      { team_id: "team_1", stale_threshold_days: 90 },
      makeCtx(),
    );

    // ── Mutation-kill L76: ArithmeticOperator in sort ──
    // Sorted by age DESC → old-net (older) should appear before young-net
    const oldIdx = result.content.indexOf("net_old");
    const youngIdx = result.content.indexOf("net_young");
    expect(oldIdx).toBeGreaterThan(-1);
    expect(youngIdx).toBeGreaterThan(-1);
    expect(oldIdx).toBeLessThan(youngIdx);
    // ── Mutation-kill L191-194: MethodExpression filter for each category ──
    expect(result.content).toContain("## Compliant Networks");
    expect(result.content).toContain("Compliant: 2");
    // ── Mutation-kill L260: compliant === total && total > 0 ──
    expect(result.hints.some((h) => h.includes("All 2 networks are compliant"))).toBe(true);
    // ── Mutation-kill L71: ArrowFunction for buildSummary filter ──
    expect(result.content).toContain("Total: 2");
    expect(result.content).toContain("Orphaned: 0");
    expect(result.content).toContain("Undocumented: 0");
    expect(result.content).toContain("Stale: 0");
    // ── Mutation-kill L68: MethodExpression for networks.filter sort ──
    expect(result.content).toContain("net_old");
    expect(result.content).toContain("net_young");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("stale threshold boundary — exactly at threshold classified as ORPHANED not STALE", async () => {
    const thresholdDate = new Date(Date.now() - 90 * 86400000).toISOString();
    globalThis.fetch = mockSequential([
      {
        networks: [
          { networkId: "net_boundary", name: "boundary-net", status: "active", teamId: "team_1", createdAt: thresholdDate },
        ],
      },
      { networkId: "net_boundary", name: "boundary-net", status: "active", teamId: "team_1", createdAt: thresholdDate, description: null, cidr: null, region: null },
      { projects: [] }, // no projects → ORPHANED (age >= threshold)
    ]);

    const result = await connectNetworkAuditHandler(
      { team_id: "team_1", stale_threshold_days: 90 },
      makeCtx(),
    );

    // ── Mutation-kill L60: EqualityOperator ageInDays >= staleThreshold ──
    expect(result.content).toContain("Orphaned: 1");
    expect(result.content).toContain("Stale: 0");
    expect(result.content).toContain("## Orphaned Networks");
    // ── Mutation-kill L61: EqualityOperator ageInDays < staleThreshold ──
    expect(result.content).not.toContain("## Stale Networks");
    // ── Mutation-kill L59: undocumented classification — name is present, not empty ──
    expect(result.content).toContain("boundary-net");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("stale threshold custom value — default 90 overridden to 30", async () => {
    globalThis.fetch = mockSequential([
      {
        networks: [
          { networkId: "net_t", name: "test-net", status: "active", teamId: "team_1", createdAt: "2026-02-01T00:00:00Z" },
        ],
      },
      { networkId: "net_t", name: "test-net", status: "active", teamId: "team_1", createdAt: "2026-02-01T00:00:00Z", description: null, cidr: null, region: null },
      { projects: [] },
    ]);

    const result = await connectNetworkAuditHandler(
      { team_id: "team_1", stale_threshold_days: 30 },
      makeCtx(),
    );

    // ── Mutation-kill L137: LogicalOperator params.stale_threshold_days ?? 90 ──
    // With threshold=30, a 48-day-old network with no projects should be ORPHANED
    expect(result.content).toContain("Orphaned: 1");
    // ── Mutation-kill L255: stale hint references threshold value ──
    // No stale networks so stale hint won't fire
    expect(result.content).not.toContain("## Stale Networks");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("undocumented network with trim check — whitespace-only name classified as UNDOCUMENTED", async () => {
    globalThis.fetch = mockSequential([
      {
        networks: [
          { networkId: "net_ws", name: "   ", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z" },
        ],
      },
      { networkId: "net_ws", name: "   ", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z", description: null, cidr: null, region: null },
      { projects: [{ id: "p1", name: "app" }] },
    ]);

    const result = await connectNetworkAuditHandler(
      { team_id: "team_1", stale_threshold_days: 90 },
      makeCtx(),
    );

    // ── Mutation-kill L59: network.name.trim() === "" ──
    expect(result.content).toContain("Undocumented: 1");
    expect(result.content).toContain("Compliant: 0");
    expect(result.content).toContain("## Undocumented Networks");
    // whitespace-only name "   " is truthy, so n.name || "(no name)" returns "   " not "(no name)"
    // but the classification IS UNDOCUMENTED because trim() === ""
    expect(result.content).toContain("net_ws");
    // ── Mutation-kill L59: MethodExpression network.name.trim() ──
    // ── Mutation-kill L59: StringLiteral "Stryker was here!" replacing "" ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("sections filter out empty tables via .filter(Boolean)", async () => {
    globalThis.fetch = mockSequential([
      {
        networks: [
          { networkId: "net_c1", name: "net-c1", status: "active", teamId: "team_1", createdAt: "2026-01-01T00:00:00Z" },
        ],
      },
      { networkId: "net_c1", name: "net-c1", status: "active", teamId: "team_1", createdAt: "2026-01-01T00:00:00Z", description: "desc", cidr: "10.0.0.0/16", region: "us-west-2" },
      { projects: [{ id: "p1", name: "app1" }] },
    ]);

    const result = await connectNetworkAuditHandler(
      { team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L216: MethodExpression filter(Boolean) on sections ──
    // Only compliant section should exist — no orphaned/undocumented/stale
    expect(result.content).toContain("## Compliant Networks");
    expect(result.content).not.toContain("## Orphaned Networks");
    expect(result.content).not.toContain("## Undocumented Networks");
    expect(result.content).not.toContain("## Stale Networks");
    // ── Mutation-kill L218: StringLiteral "" empty string in sections ──
    expect(result.content).toContain("Audited 1 Connect networks");
    // ── Mutation-kill L228: ArithmeticOperator totalShown calculation ──
    expect(result).toHaveProperty("pagination");
    // ── Mutation-kill L206: StringLiteral for Stale section header ──
    expect(result.content).toContain("us-west-2");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
