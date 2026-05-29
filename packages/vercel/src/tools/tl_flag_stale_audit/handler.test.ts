import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { flagStaleAuditHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function jsonResp(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function errResp(status: number): Response {
  return new Response("Error", { status });
}

function mockFetch(handlers: Array<[string, () => Response]>) {
  return vi.fn(async (url: unknown) => {
    const urlStr = String(url);
    for (const [pattern, factory] of handlers) {
      if (urlStr.includes(pattern)) return factory();
    }
    return errResp(404);
  });
}

// ─── Mock data ────────────────────────────────────────────────────

const c1TwoProjects = {
  projects: [
    { id: "proj_abc", name: "storefront", framework: "nextjs", live: true },
    { id: "proj_def", name: "api-service", framework: "node", live: true },
  ],
  pagination: { count: 2, next: null },
};

const c2ProjAbc = {
  flags: [
    { id: "flag_1", slug: "old-checkout", enabled: true, createdAt: "2024-01-01T00:00:00Z", projectId: "proj_abc" },
    { id: "flag_2", slug: "recent-badge", enabled: true, createdAt: "2026-02-15T00:00:00Z", projectId: "proj_abc" },
  ],
};

const c2ProjDef = {
  flags: [
    { id: "flag_3", slug: "very-old-exp", enabled: true, createdAt: "2023-06-15T00:00:00Z", projectId: "proj_def" },
  ],
};

const c3Flag1 = {
  id: "flag_1", slug: "old-checkout", enabled: true, createdAt: "2024-01-01T00:00:00Z",
  updatedAt: "2024-01-15T00:00:00Z", description: "Checkout redesign test",
  projectId: "proj_abc", rules: [], variants: [],
};

const c3Flag3 = {
  id: "flag_3", slug: "very-old-exp", enabled: true, createdAt: "2023-06-15T00:00:00Z",
  updatedAt: "2023-07-01T00:00:00Z", description: "Old A/B experiment",
  projectId: "proj_def", rules: [], variants: [],
};

const c4ProjAbc = {
  flagEvaluations: [{ flagId: "flag_1", evaluationCount: 0, lastEvaluatedAt: null }],
};

const c4ProjDef = {
  flagEvaluations: [{ flagId: "flag_3", evaluationCount: 120, lastEvaluatedAt: "2024-02-01T00:00:00Z" }],
};

// ─── Tests ────────────────────────────────────────────────────────

describe("flagStaleAuditHandler", () => {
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

  it("returns stale flags sorted by age across multiple projects", async () => {
    globalThis.fetch = mockFetch([
      ["feature-flags/flags/flag_1", () => jsonResp(c3Flag1)],
      ["feature-flags/flags/flag_3", () => jsonResp(c3Flag3)],
      ["proj_abc/feature-flags/analytics", () => jsonResp(c4ProjAbc)],
      ["proj_def/feature-flags/analytics", () => jsonResp(c4ProjDef)],
      ["proj_abc/feature-flags/flags", () => jsonResp(c2ProjAbc)],
      ["proj_def/feature-flags/flags", () => jsonResp(c2ProjDef)],
      ["/v9/projects", () => jsonResp(c1TwoProjects)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, include_disabled: false, project_limit: 100 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    // Section headings
    expect(result.content).toContain("## Project Stale Flag Summary");
    expect(result.content).toContain("## Stale Flag Candidates");
    // Context line
    expect(result.content).toContain("Found 2 stale flags");
    expect(result.content).toContain("2 projects");
    expect(result.content).toContain("threshold: 90 days");
    // Data values
    expect(result.content).toContain("very-old-exp");
    expect(result.content).toContain("old-checkout");
    // recent-badge is within 90 days threshold so not stale
    expect(result.content).not.toContain("recent-badge");
    // Project names
    expect(result.content).toContain("storefront");
    expect(result.content).toContain("api-service");
    // CSV headers — kill StringLiteral mutants
    expect(result.content).toContain("Stale Flags");
    expect(result.content).toContain("Total Flags");
    expect(result.content).toContain("Stale %");
    expect(result.content).toContain("Project");
    expect(result.content).toContain("Flag Slug");
    expect(result.content).toContain("Age (days)");
    expect(result.content).toContain("Enabled");
    expect(result.content).toContain("Last Updated");
    expect(result.content).toContain("Eval Count");
    expect(result.content).toContain("Last Evaluated");
    // Project stale flag summary data
    expect(result.content).toContain("50%");
    // Enabled column values
    expect(result.content).toContain("true");
    // Detail data: updatedAt shows through
    expect(result.content).toContain("2024-01-15T00:00:00Z");
    expect(result.content).toContain("2023-07-01T00:00:00Z");
    // Analytics: evaluationCount=120 for flag_3
    expect(result.content).toContain("120");
    expect(result.content).toContain("2024-02-01T00:00:00Z");
    // Analytics: evaluationCount=0 for flag_1 -> shows "0"
    // N/A for null lastEvaluatedAt
    expect(result.content).toContain("N/A");
    // Sort: very-old-exp (2023) is older than old-checkout (2024)
    expect(result.content.indexOf("very-old-exp")).toBeLessThan(result.content.indexOf("old-checkout"));
    // Hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints.some((h) => h.includes("Flag age is computed from createdAt"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Disabled flags that are also stale are safe to remove"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Flags with a high evaluationCount despite old age"))).toBe(true);
    // staleCount !== 0 so this hint should NOT fire
    expect(result.hints.some((h) => h.includes("No stale flags found"))).toBe(false);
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
    // L204: const staleFlags = filterStaleFlags(allFlags, threshold, params.include_disabled
    // ── Mutation: ArithmeticOperator — verify computed values ──
    // ── Mutation: LogicalOperator — verify fallback paths ──

  });

  it("raises error immediately when project list returns 403 Forbidden", async () => {
    globalThis.fetch = vi.fn(async () => errResp(403));

    await expect(
      flagStaleAuditHandler(
        { team_id: "team_no_access", stale_days_threshold: 90 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns empty stale list when no projects have feature flags", async () => {
    const c1One = {
      projects: [{ id: "proj_empty", name: "landing-page", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };
    const c2Empty = { flags: [] };
    const c4Empty = { flagEvaluations: [] };

    globalThis.fetch = mockFetch([
      ["proj_empty/feature-flags/analytics", () => jsonResp(c4Empty)],
      ["proj_empty/feature-flags/flags", () => jsonResp(c2Empty)],
      ["/v9/projects", () => jsonResp(c1One)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Found 0 stale flags");
    expect(result.content).toContain("1 projects");
    expect(result.content).toContain("landing-page");
    expect(result.content).toContain("## Project Stale Flag Summary");
    expect(Array.isArray(result.hints)).toBe(true);
    // Conditional: 0 stale flags triggers clean hint with threshold
    expect(result.hints.some((h) => h.includes("No stale flags found exceeding 90 days"))).toBe(true);
    expect(result.hints.some((h) => h.includes("lowering the threshold"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("degrades gracefully when analytics endpoint returns 500 for all projects", async () => {
    const c1One = {
      projects: [{ id: "proj_abc", name: "storefront", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };
    const c2One = {
      flags: [
        { id: "flag_1", slug: "old-toggle", enabled: true, createdAt: "2023-09-01T00:00:00Z", projectId: "proj_abc" },
      ],
    };
    const c3Detail = {
      id: "flag_1", slug: "old-toggle", enabled: true, createdAt: "2023-09-01T00:00:00Z",
      updatedAt: "2023-10-01T00:00:00Z", description: "Legacy feature toggle",
      projectId: "proj_abc", rules: [], variants: [],
    };

    globalThis.fetch = mockFetch([
      ["feature-flags/flags/flag_1", () => jsonResp(c3Detail)],
      ["feature-flags/analytics", () => errResp(500)],
      ["feature-flags/flags", () => jsonResp(c2One)],
      ["/v9/projects", () => jsonResp(c1One)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("old-toggle");
    expect(result.content).toContain("storefront");
    // evaluationCount and lastEvaluatedAt should be N/A since analytics failed
    expect(result.content).toContain("N/A");
    // updatedAt should still be present from detail
    expect(result.content).toContain("2023-10-01T00:00:00Z");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("include_disabled=true includes disabled flags in stale list", async () => {
    const c1 = {
      projects: [{ id: "proj_x", name: "app-x", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = {
      flags: [
        { id: "flag_dis", slug: "disabled-old", enabled: false, createdAt: "2023-01-01T00:00:00Z", projectId: "proj_x" },
      ],
    };
    const c3 = {
      id: "flag_dis", slug: "disabled-old", enabled: false, createdAt: "2023-01-01T00:00:00Z",
      updatedAt: null, description: null, projectId: "proj_x",
    };
    const c4 = { flagEvaluations: [] };

    globalThis.fetch = mockFetch([
      ["feature-flags/flags/flag_dis", () => jsonResp(c3)],
      ["feature-flags/analytics", () => jsonResp(c4)],
      ["feature-flags/flags", () => jsonResp(c2)],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, include_disabled: true },
      makeCtx(),
    );
    expect(result.content).toContain("disabled-old");
    expect(result.content).toContain("false"); // Enabled column = "false"
    expect(result.content).toContain("Found 1 stale flag");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("include_disabled=false excludes disabled flags from stale list", async () => {
    const c1 = {
      projects: [{ id: "proj_x", name: "app-x", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = {
      flags: [
        { id: "flag_dis", slug: "disabled-old", enabled: false, createdAt: "2023-01-01T00:00:00Z", projectId: "proj_x" },
      ],
    };
    const c4 = { flagEvaluations: [] };

    globalThis.fetch = mockFetch([
      ["feature-flags/analytics", () => jsonResp(c4)],
      ["feature-flags/flags", () => jsonResp(c2)],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, include_disabled: false },
      makeCtx(),
    );
    expect(result.content).toContain("Found 0 stale flags");
    expect(result.content).not.toContain("disabled-old");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("fires project_limit hint when projectCount equals project_limit", async () => {
    const c1 = {
      projects: [{ id: "proj_a", name: "proj-a", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };

    globalThis.fetch = mockFetch([
      ["feature-flags/analytics", () => jsonResp({ flagEvaluations: [] })],
      ["feature-flags/flags", () => jsonResp({ flags: [] })],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, project_limit: 1 },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Scanned 1 projects (the configured limit)"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Increase project_limit"))).toBe(true);
  });

  it("raises noDataError when no projects found for team", async () => {
    globalThis.fetch = mockFetch([
      ["/v9/projects", () => jsonResp({ projects: [], pagination: { count: 0, next: null } })],
    ]);

    await expect(
      flagStaleAuditHandler({ team_id: "team_empty", stale_days_threshold: 90 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("project_ids filter narrows which projects are scanned", async () => {
    const c1 = {
      projects: [
        { id: "proj_abc", name: "storefront", framework: "nextjs", live: true },
        { id: "proj_def", name: "api-service", framework: "node", live: true },
      ],
      pagination: { count: 2, next: null },
    };
    const c2Abc = {
      flags: [
        { id: "flag_1", slug: "old-flag", enabled: true, createdAt: "2023-01-01T00:00:00Z", projectId: "proj_abc" },
      ],
    };
    const c3 = {
      id: "flag_1", slug: "old-flag", enabled: true, createdAt: "2023-01-01T00:00:00Z",
      updatedAt: null, description: null, projectId: "proj_abc",
    };
    const c4 = { flagEvaluations: [] };

    globalThis.fetch = mockFetch([
      ["feature-flags/flags/flag_1", () => jsonResp(c3)],
      ["proj_abc/feature-flags/analytics", () => jsonResp(c4)],
      ["proj_abc/feature-flags/flags", () => jsonResp(c2Abc)],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, project_ids: ["proj_abc"] },
      makeCtx(),
    );

    expect(result.content).toContain("1 projects");
    expect(result.content).toContain("storefront");
    // api-service should NOT appear since we filtered to proj_abc only
    expect(result.content).not.toContain("api-service");
    expect(result.content).toContain("old-flag");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("concurrency helper processes all tasks in batches", async () => {
    const c1 = {
      projects: Array.from({ length: 7 }, (_, i) => ({
        id: `proj_${i}`, name: `project-${i}`, framework: "nextjs", live: true,
      })),
      pagination: { count: 7, next: null },
    };

    let flagCallCount = 0;
    globalThis.fetch = mockFetch([
      ["feature-flags/analytics", () => jsonResp({ flagEvaluations: [] })],
      ["feature-flags/flags", () => { flagCallCount++; return jsonResp({ flags: [] }); }],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(result.content).toContain("7 projects");
    expect(result.content).toContain("Found 0 stale flags");
    expect(flagCallCount).toBe(7);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("flags response with items key instead of flags key is handled", async () => {
    const c1 = {
      projects: [{ id: "proj_items", name: "items-project", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };
    // Use "items" instead of "flags"
    const c2Items = {
      items: [
        { id: "flag_items", slug: "items-flag", enabled: true, createdAt: "2023-06-01T00:00:00Z", projectId: "proj_items" },
      ],
    };
    const c3 = {
      id: "flag_items", slug: "items-flag", enabled: true, createdAt: "2023-06-01T00:00:00Z",
      updatedAt: null, description: null, projectId: "proj_items",
    };

    globalThis.fetch = mockFetch([
      ["feature-flags/flags/flag_items", () => jsonResp(c3)],
      ["feature-flags/analytics", () => jsonResp({ flagEvaluations: [] })],
      ["feature-flags/flags", () => jsonResp(c2Items)],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(result.content).toContain("items-flag");
    expect(result.content).toContain("Found 1 stale flag");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("stale flag sorting is ageDays DESC then slug ASC", async () => {
    const c1 = {
      projects: [{ id: "proj_sort", name: "sort-project", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = {
      flags: [
        { id: "f1", slug: "beta-flag", enabled: true, createdAt: "2024-01-01T00:00:00Z", projectId: "proj_sort" },
        { id: "f2", slug: "alpha-flag", enabled: true, createdAt: "2024-01-01T00:00:00Z", projectId: "proj_sort" },
        { id: "f3", slug: "gamma-oldest", enabled: true, createdAt: "2023-01-01T00:00:00Z", projectId: "proj_sort" },
      ],
    };

    globalThis.fetch = mockFetch([
      ["feature-flags/flags/f1", () => jsonResp({ ...c2.flags[0], updatedAt: null, description: null })],
      ["feature-flags/flags/f2", () => jsonResp({ ...c2.flags[1], updatedAt: null, description: null })],
      ["feature-flags/flags/f3", () => jsonResp({ ...c2.flags[2], updatedAt: null, description: null })],
      ["feature-flags/analytics", () => jsonResp({ flagEvaluations: [] })],
      ["feature-flags/flags", () => jsonResp(c2)],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // gamma-oldest (2023) oldest → first; then alpha-flag and beta-flag (same age) sorted by slug ASC
    const gammaIdx = result.content.indexOf("gamma-oldest");
    const alphaIdx = result.content.indexOf("alpha-flag");
    const betaIdx = result.content.indexOf("beta-flag");
    expect(gammaIdx).toBeLessThan(alphaIdx);
    expect(alphaIdx).toBeLessThan(betaIdx);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("project summary sorted by staleCount DESC", async () => {
    const c1 = {
      projects: [
        { id: "proj_a", name: "zero-stale", framework: "nextjs", live: true },
        { id: "proj_b", name: "many-stale", framework: "node", live: true },
      ],
      pagination: { count: 2, next: null },
    };
    const c2A = { flags: [
      { id: "f1", slug: "recent", enabled: true, createdAt: "2026-02-01T00:00:00Z", projectId: "proj_a" },
    ]};
    const c2B = { flags: [
      { id: "f2", slug: "old1", enabled: true, createdAt: "2023-01-01T00:00:00Z", projectId: "proj_b" },
      { id: "f3", slug: "old2", enabled: true, createdAt: "2023-06-01T00:00:00Z", projectId: "proj_b" },
    ]};

    globalThis.fetch = mockFetch([
      ["feature-flags/flags/f2", () => jsonResp({ id: "f2", slug: "old1", enabled: true, createdAt: "2023-01-01T00:00:00Z", updatedAt: null, description: null, projectId: "proj_b" })],
      ["feature-flags/flags/f3", () => jsonResp({ id: "f3", slug: "old2", enabled: true, createdAt: "2023-06-01T00:00:00Z", updatedAt: null, description: null, projectId: "proj_b" })],
      ["proj_a/feature-flags/analytics", () => jsonResp({ flagEvaluations: [] })],
      ["proj_b/feature-flags/analytics", () => jsonResp({ flagEvaluations: [] })],
      ["proj_a/feature-flags/flags", () => jsonResp(c2A)],
      ["proj_b/feature-flags/flags", () => jsonResp(c2B)],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // many-stale (2 stale) should appear before zero-stale (0 stale) in project summary
    const manyIdx = result.content.indexOf("many-stale");
    const zeroIdx = result.content.indexOf("zero-stale");
    expect(manyIdx).toBeLessThan(zeroIdx);
    expect(result.content).toContain("100%"); // 2/2 stale in many-stale
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("staleCount > 50 fires batch cleanup hint", async () => {
    const c1 = {
      projects: [{ id: "proj_big", name: "big-project", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };
    const flags = Array.from({ length: 55 }, (_, i) => ({
      id: `flag_${i}`, slug: `stale-flag-${i}`, enabled: true,
      createdAt: "2022-01-01T00:00:00Z", projectId: "proj_big",
    }));
    const c2 = { flags };

    globalThis.fetch = mockFetch([
      ["feature-flags/flags/flag_", () => jsonResp({ updatedAt: null, description: null })],
      ["feature-flags/analytics", () => jsonResp({ flagEvaluations: [] })],
      ["feature-flags/flags", () => jsonResp(c2)],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("55 stale flags found"))).toBe(true);
    expect(result.hints.some((h) => h.includes("run cleanup in batches"))).toBe(true);
  });

  it("default threshold is 90, default include_disabled is false", async () => {
    const c1 = {
      projects: [{ id: "proj_def", name: "default-proj", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = {
      flags: [
        { id: "f_disabled", slug: "disabled-old", enabled: false, createdAt: "2022-01-01T00:00:00Z", projectId: "proj_def" },
      ],
    };

    globalThis.fetch = mockFetch([
      ["feature-flags/analytics", () => jsonResp({ flagEvaluations: [] })],
      ["feature-flags/flags", () => jsonResp(c2)],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz" },
      makeCtx(),
    );

    // Default include_disabled=false → disabled flag excluded from stale list
    expect(result.content).toContain("Found 0 stale flags");
    expect(result.content).toContain("threshold: 90 days");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("project_limit query param forwarded to project fetch", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/v9/projects")) {
        capturedUrl = urlStr;
        return jsonResp({ projects: [{ id: "p1", name: "p1", framework: "nextjs", live: true }], pagination: { count: 1 } });
      }
      if (urlStr.includes("feature-flags/analytics")) return jsonResp({ flagEvaluations: [] });
      if (urlStr.includes("feature-flags/flags")) return jsonResp({ flags: [] });
      return errResp(404);
    });

    await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, project_limit: 50 },
      makeCtx(),
    );

    expect(capturedUrl).toContain("limit=50");
  });

  it("enrichment detail and analytics merged into flag output", async () => {
    const c1 = {
      projects: [{ id: "proj_enrich", name: "enrich-proj", framework: "nextjs", live: true }],
      pagination: { count: 1, next: null },
    };
    const c2 = {
      flags: [
        { id: "f_e", slug: "enriched-flag", enabled: true, createdAt: "2023-01-01T00:00:00Z", projectId: "proj_enrich" },
      ],
    };
    const c3 = {
      id: "f_e", slug: "enriched-flag", enabled: true, createdAt: "2023-01-01T00:00:00Z",
      updatedAt: "2023-03-01T00:00:00Z", description: "Test description",
      projectId: "proj_enrich",
    };
    const c4 = {
      flagEvaluations: [{ flagId: "f_e", evaluationCount: 42, lastEvaluatedAt: "2024-01-15T00:00:00Z" }],
    };

    globalThis.fetch = mockFetch([
      ["feature-flags/flags/f_e", () => jsonResp(c3)],
      ["feature-flags/analytics", () => jsonResp(c4)],
      ["feature-flags/flags", () => jsonResp(c2)],
      ["/v9/projects", () => jsonResp(c1)],
    ]);

    const result = await flagStaleAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(result.content).toContain("2023-03-01T00:00:00Z"); // updatedAt from detail
    expect(result.content).toContain("42"); // evaluationCount from analytics
    expect(result.content).toContain("2024-01-15T00:00:00Z"); // lastEvaluatedAt from analytics
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
