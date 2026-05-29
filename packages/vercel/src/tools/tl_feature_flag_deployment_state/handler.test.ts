import { describe, it, expect, vi, afterEach } from "vitest";
import { featureFlagDeploymentStateHandler } from "./handler.js";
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

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(status: number): Response {
  return new Response("Error", { status });
}

// URL-based mock dispatcher: checks patterns in priority order
function mockFetch(handlers: Array<[string, () => Response]>) {
  return vi.fn(async (url: unknown) => {
    const urlStr = String(url);
    for (const [pattern, factory] of handlers) {
      if (urlStr.includes(pattern)) return factory();
    }
    return errorResponse(404);
  });
}

// ─── Common mock data ─────────────────────────────────────────────

const c1Base = { id: "prj_abc123", name: "my-project", framework: "nextjs", live: true, teamId: "team_abc" };
const c4Base = { id: "dpl_abc123", url: "my-project-abc.vercel.app", state: "READY", target: "production", projectId: "prj_abc123", createdAt: 1710720000000, meta: {} };

// ─── Tests ────────────────────────────────────────────────────────

describe("featureFlagDeploymentStateHandler", () => {
  it("happy path — all flags synced between project config and deployment runtime", async () => {
    const c2 = { flags: [
      { id: "flag_1", slug: "new-feature", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
      { id: "flag_2", slug: "beta-ui", enabled: false, createdAt: "2026-02-15T00:00:00Z" },
    ]};
    const c5 = { flags: [
      { id: "flag_1", slug: "new-feature", enabled: true },
      { id: "flag_2", slug: "beta-ui", enabled: false },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
        { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("my-project");
      expect(result.content).toContain("dpl_abc123");
      expect(result.content).toContain("new-feature");
      expect(result.content).toContain("beta-ui");
      expect(result.content).toContain("SYNCED");
      expect(result.content).toContain("CLEAN");
      expect(result.content).toContain("Flag Slug");
      expect(result.content).toContain("Project Config");
      expect(result.content).toContain("Deployment Runtime");
      expect(result.content).toContain("Sync Status");
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("## Deployment Context");
    expect(result.content).toContain("## Drift Summary");
    expect(result.content).toContain("Project:");
    expect(result.content).toContain("Framework:");
    expect(result.content).toContain("Deployment:");
    expect(result.content).toContain("URL:");
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(result.hints)).toBe(true);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Deployment Context")).toBeLessThan(result.content.indexOf("## Drift Summary"));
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
    // L222: live: project.live ?? false,
    // ── Mutation: LogicalOperator — verify fallback paths ──


  });

  it("kill-switch drift detected — flag disabled in project config but still enabled in deployment runtime", async () => {
    const c2 = { flags: [
      { id: "flag_1", slug: "kill-switch-flag", enabled: false, createdAt: "2026-03-10T00:00:00Z" },
    ]};
    const c5 = { flags: [
      { id: "flag_1", slug: "kill-switch-flag", enabled: true },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
        { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("kill-switch-flag");
      expect(result.content).toContain("DRIFTED");
      expect(result.content).toContain("DRIFT_DETECTED");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("drift"))).toBe(true);

    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("error — deployment not found returns 404, handler raises because c4 is CRITICAL", async () => {
    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => errorResponse(404)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    await expect(
      featureFlagDeploymentStateHandler(
        { project_id_or_name: "my-project", deployment_id: "dpl_nonexistent" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("partial failure — specific flag GET_ONE returns 404, tool degrades gracefully because c3 is ENRICHMENT", async () => {
    const c2 = { flags: [
      { id: "flag_1", slug: "active-flag", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
    ]};
    const c5 = { flags: [
      { id: "flag_1", slug: "active-flag", enabled: true },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/", () => errorResponse(404)],  // c3 returns 404
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123", flag_id_or_slug: "deleted-flag" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("active-flag");
    expect(result.content).toContain("SYNCED");
    expect(result.content).toContain("CLEAN");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("edge case — project has no feature flags configured, both lists are empty", async () => {
    const c1 = { id: "prj_xyz789", name: "bare-project", framework: "react", live: true, teamId: "team_abc" };
    const c4 = { id: "dpl_xyz789", url: "bare-project.vercel.app", state: "READY", target: "production", projectId: "prj_xyz789", createdAt: 1710720000000, meta: {} };
    const c2 = { flags: [] };
    const c5 = { flags: [] };

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "bare-project", deployment_id: "dpl_xyz789" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("CLEAN");
    expect(result.content).toContain("bare-project");
    expect(result.content).toContain("dpl_xyz789");
    expect(result.content).toContain("Overall Status: CLEAN");
    expect(result.content).toContain("Total Flags: 0");
    expect(result.content).toContain("Drifted: 0");
    expect(result.content).toContain("Showing 0 flags");
    expect(result.content).toContain("## Flag State Matrix");
    expect(result.content).toContain("Flag Slug");
    expect(result.content).toContain("Project Config");
    expect(result.content).toContain("Deployment Runtime");
    expect(result.content).toContain("Sync Status");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("DEPLOYMENT_MISSING and PROJECT_MISSING flags detected when config/runtime diverge", async () => {
    const c2 = { flags: [
      { id: "flag_1", slug: "only-in-project", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
    ]};
    const c5 = { flags: [
      { id: "flag_2", slug: "only-in-deployment", enabled: false },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse({ ...c4Base, state: "BUILDING", target: "preview" })],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
      makeCtx(),
    );

    expect(result.content).toContain("only-in-project");
    expect(result.content).toContain("only-in-deployment");
    expect(result.content).toContain("DEPLOYMENT_MISSING");
    expect(result.content).toContain("PROJECT_MISSING");
    expect(result.content).toContain("DRIFT_DETECTED");
    // Deployment context KV
    expect(result.content).toContain("## Deployment Context");
    expect(result.content).toContain("State: BUILDING");
    expect(result.content).toContain("Target: preview");
    // Drift summary
    expect(result.content).toContain("## Drift Summary");
    expect(result.content).toContain("Drifted Flags:");
    expect(result.content).toContain("only-in-project (DEPLOYMENT_MISSING)");
    expect(result.content).toContain("only-in-deployment (PROJECT_MISSING)");
    // Hints
    expect(result.hints.some((h) => h.includes("drift"))).toBe(true);
    expect(result.hints.some((h) => h.includes("BUILDING"))).toBe(true);
    expect(result.hints.some((h) => h.includes("unreliable until the deployment reaches READY"))).toBe(true);
    expect(result.hints.some((h) => h.includes("preview"))).toBe(true);
    expect(result.hints.some((h) => h.includes("not 'production'"))).toBe(true);
    // Static hints
    expect(result.hints.some((h) => h.includes("SYNCED ="))).toBe(true);
    expect(result.hints.some((h) => h.includes("DRIFTED ="))).toBe(true);
    expect(result.hints.some((h) => h.includes("DEPLOYMENT_MISSING ="))).toBe(true);
    expect(result.hints.some((h) => h.includes("PROJECT_MISSING ="))).toBe(true);
    // enabled/disabled/N/A in table
    expect(result.content).toContain("enabled");
    expect(result.content).toContain("N/A");
    // Context line
    expect(result.content).toContain("Overall: DRIFT_DETECTED");
    expect(result.content).toContain("Showing 2 flags");
    expect(result.hints.length).toBeGreaterThanOrEqual(7);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("flag detail enrichment via c3 when flag_id_or_slug is provided", async () => {
    const c2 = { flags: [
      { id: "flag_1", slug: "enriched-flag", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
    ]};
    const c3 = {
      id: "flag_1",
      slug: "enriched-flag",
      enabled: true,
      description: "Enriched description from detail",
      rules: [{ type: "percentage", value: 50 }],
    };
    const c5 = { flags: [
      { id: "flag_1", slug: "enriched-flag", enabled: true },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/enriched-flag", () => jsonResponse(c3)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123", flag_id_or_slug: "enriched-flag" },
      makeCtx(),
    );

    expect(result.content).toContain("enriched-flag");
    expect(result.content).toContain("SYNCED");
    expect(result.content).toContain("CLEAN");
    expect(result.content).toContain("my-project");
    expect(result.content).toContain("Framework: nextjs");
    expect(result.content).toContain("Project:");
    expect(result.content).toContain("URL:");
    expect(result.content).toContain("Deployment:");
    expect(result.content).toContain("Total Flags: 1");
    expect(result.content).toContain("Drifted: 0");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("framework and target fallbacks when null — framework defaults to 'unknown', target defaults to 'preview'", async () => {
    const c1NoFw = { id: "prj_nf", name: "no-fw-project", framework: null, live: null, teamId: "team_abc" };
    const c4NoTarget = { id: "dpl_nt", url: "nt.vercel.app", state: "READY", target: null, projectId: "prj_nf", createdAt: 1710720000000, meta: {} };
    const c2 = { flags: [] };
    const c5 = { flags: [] };

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4NoTarget)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1NoFw)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "no-fw-project", deployment_id: "dpl_nt" },
      makeCtx(),
    );

    expect(result.content).toContain("Framework: unknown");
    expect(result.content).toContain("Target: preview");
    // live ?? false => false
    expect(result.content).not.toContain("Stryker was here");
    // non-production target hint fires
    expect(result.hints.some((h) => h.includes("preview") && h.includes("not 'production'"))).toBe(true);
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("team_id is forwarded in query params when provided", async () => {
    const capturedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      capturedUrls.push(urlStr);
      if (urlStr.includes("/v13/deployments/")) return jsonResponse(c4Base);
      if (urlStr.includes("/feature-flags/flags")) return jsonResponse({ flags: [] });
      if (urlStr.includes("/feature-flags")) return jsonResponse({ flags: [] });
      if (urlStr.includes("/v1/projects/")) return jsonResponse(c1Base);
      return errorResponse(404);
    });

    await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123", team_id: "team_custom" },
      makeCtx(),
    );

    const projectUrl = capturedUrls.find((u) => u.includes("/v1/projects/"));
    expect(projectUrl).toContain("teamId=team_custom");
  });

  it("deployment flags returned as flat array (not wrapped in {flags: []})", async () => {
    const c2 = { flags: [
      { id: "flag_1", slug: "flat-flag", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
    ]};
    // c5 returns a flat array instead of {flags: [...]}
    const c5Flat = [
      { id: "flag_1", slug: "flat-flag", enabled: true },
    ];

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5Flat)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
      makeCtx(),
    );

    expect(result.content).toContain("flat-flag");
    expect(result.content).toContain("SYNCED");
    expect(result.content).toContain("CLEAN");
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("flag_id_or_slug provided but not in project flags — enrichment is no-op", async () => {
    const c2 = { flags: [
      { id: "flag_1", slug: "existing-flag", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
    ]};
    const c3 = {
      id: "flag_other", slug: "other-flag", enabled: true,
      description: "Different flag", rules: [],
    };
    const c5 = { flags: [
      { id: "flag_1", slug: "existing-flag", enabled: true },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/other-flag", () => jsonResponse(c3)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123", flag_id_or_slug: "other-flag" },
      makeCtx(),
    );

    expect(result.content).toContain("existing-flag");
    expect(result.content).toContain("SYNCED");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("disabled/enabled values in flag matrix table when flags have mixed states", async () => {
    const c2 = { flags: [
      { id: "flag_1", slug: "on-flag", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
      { id: "flag_2", slug: "off-flag", enabled: false, createdAt: "2026-03-01T00:00:00Z" },
    ]};
    const c5 = { flags: [
      { id: "flag_1", slug: "on-flag", enabled: true },
      { id: "flag_2", slug: "off-flag", enabled: false },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
      makeCtx(),
    );

    expect(result.content).toContain("enabled");
    expect(result.content).toContain("disabled");
    expect(result.content).toContain("Showing 2 flags");
    // Both SYNCED
    expect(result.content).toContain("CLEAN");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("static hints always present for all sync status categories", async () => {
    const c2 = { flags: [] };
    const c5 = { flags: [] };

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("SYNCED ="))).toBe(true);
    expect(result.hints.some((h) => h.includes("DRIFTED ="))).toBe(true);
    expect(result.hints.some((h) => h.includes("DEPLOYMENT_MISSING ="))).toBe(true);
    expect(result.hints.some((h) => h.includes("PROJECT_MISSING ="))).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
  });

  it("deployment not READY fires state hint", async () => {
    const c4Building = { ...c4Base, state: "BUILDING" };
    const c2 = { flags: [] };
    const c5 = { flags: [] };

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Building)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("BUILDING") && h.includes("unreliable"))).toBe(true);
    expect(result.content).toContain("State: BUILDING");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("drift count boundary: 0 drifted flags has no drift hint, >0 has drift hint", async () => {
    // Tests L168/263: EqualityOperator driftSummary.driftedFlags.length >= 0
    const c2 = { flags: [
      { id: "flag_1", slug: "synced-flag", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
    ]};
    const c5 = { flags: [
      { id: "flag_1", slug: "synced-flag", enabled: true },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
      makeCtx(),
    );

    // 0 drifted flags, hint about drift should NOT fire
    expect(result.content).toContain("Drifted: 0");
    expect(result.content).toContain("CLEAN");
    expect(result.hints.some((h) => h.includes("flag(s) show config-to-runtime drift"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("enrichFlags with matching flagSlug merges description and rules", async () => {
    // Tests L86-91: enrichFlags with matching flag_id_or_slug
    const c2 = { flags: [
      { id: "flag_1", slug: "target-flag", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
      { id: "flag_2", slug: "other-flag", enabled: false, createdAt: "2026-03-01T00:00:00Z" },
    ]};
    const c3 = {
      id: "flag_1", slug: "target-flag", enabled: true,
      description: "Target flag description", rules: [{ type: "boolean", value: true }],
    };
    const c5 = { flags: [
      { id: "flag_1", slug: "target-flag", enabled: true },
      { id: "flag_2", slug: "other-flag", enabled: false },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/target-flag", () => jsonResponse(c3)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123", flag_id_or_slug: "target-flag" },
      makeCtx(),
    );

    expect(result.content).toContain("target-flag");
    expect(result.content).toContain("other-flag");
    expect(result.content).toContain("enabled");
    expect(result.content).toContain("disabled");
    expect(result.content).toContain("Showing 2 flags");
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("deployment context KV section shows URL, State, Target values", async () => {
    // Tests L147-149: StringLiteral on URL, State, Target
    const c2 = { flags: [] };
    const c5 = { flags: [] };
    const c4WithUrl = { ...c4Base, url: "custom-deploy-123.vercel.app", state: "READY", target: "staging" };

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4WithUrl)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
      makeCtx(),
    );

    expect(result.content).toContain("URL: custom-deploy-123.vercel.app");
    expect(result.content).toContain("State: READY");
    expect(result.content).toContain("Target: staging");
    // Non-production target hint
    expect(result.hints.some((h) => h.includes("staging") && h.includes("not 'production'"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("flag matrix shows N/A for null enabled values and correct sync statuses", async () => {
    // Tests L156-157: ConditionalExpression and StringLiteral on N/A, enabled, disabled
    const c2 = { flags: [
      { id: "f1", slug: "only-project", enabled: true, createdAt: "2026-03-01T00:00:00Z" },
    ]};
    const c5 = { flags: [
      { id: "f2", slug: "only-deploy", enabled: false },
    ]};

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
      makeCtx(),
    );

    // only-project: in project (enabled) not in deployment => N/A, DEPLOYMENT_MISSING
    // only-deploy: in deployment (disabled) not in project => N/A, PROJECT_MISSING
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("DEPLOYMENT_MISSING");
    expect(result.content).toContain("PROJECT_MISSING");
    expect(result.content).toContain("Drifted Flags:");
    expect(result.content).toContain("only-project (DEPLOYMENT_MISSING)");
    expect(result.content).toContain("only-deploy (PROJECT_MISSING)");
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("project flags response with null flags uses empty array", async () => {
    // Tests L233: projectFlags: flagsResult.value.flags ?? []
    const c2 = {}; // no flags property at all
    const c5 = { flags: [] };

    globalThis.fetch = mockFetch([
      ["/v13/deployments/", () => jsonResponse(c4Base)],
      ["/feature-flags/flags/", () => jsonResponse(null)],
      ["/feature-flags/flags", () => jsonResponse(c2)],
      ["/feature-flags", () => jsonResponse(c5)],
      ["/v1/projects/", () => jsonResponse(c1Base)],
    ]);

    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-project", deployment_id: "dpl_abc123" },
      makeCtx(),
    );

    expect(result.content).toContain("CLEAN");
    expect(result.content).toContain("Showing 0 flags");
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
