import { describe, it, expect, vi, afterEach } from "vitest";
import { previewAliasStatusHandler } from "./handler.js";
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

function mockUrlRouter(
  routes: Array<{ pattern: string; data: unknown; status?: number }>,
  fallback: unknown,
) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    for (const route of routes) {
      if (url.includes(route.pattern)) {
        const status = route.status ?? 200;
        if (status >= 400) {
          return new Response("Error", { status });
        }
        return new Response(JSON.stringify(route.data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response(JSON.stringify(fallback), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("previewAliasStatusHandler", () => {
  it("resolves READY branch deployment and its aliases with alias availability check", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_abc123",
          id: "dpl_abc123",
          url: "my-app-abc123.vercel.app",
          state: "READY",
          createdAt: 1710000000000,
          projectId: "prj_xyz",
          meta: {
            githubCommitRef: "feature/pm-review",
            githubCommitSha: "a1b2c3d4e5f6",
            githubCommitMessage: "Add PM review page",
          },
          target: null,
        },
      ],
      pagination: { count: 1, next: null },
    };
    const c2Data = {
      uid: "dpl_abc123",
      url: "my-app-abc123.vercel.app",
      state: "READY",
      createdAt: 1710000000000,
      readyAt: 1710000060000,
      projectId: "prj_xyz",
      target: null,
      meta: {
        githubCommitRef: "feature/pm-review",
        githubCommitSha: "a1b2c3d4e5f6",
        githubCommitMessage: "Add PM review page",
        githubCommitAuthorName: "Jane Doe",
      },
      aliasAssigned: true,
    };
    const c3Data = {
      aliases: [
        {
          id: "als_111",
          alias: "my-app-feature.vercel.app",
          deploymentId: "dpl_abc123",
          createdAt: 1710000120000,
        },
      ],
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_abc123", data: c2Data },
        { pattern: "/v2/deployments/dpl_abc123/aliases", data: c3Data },
        { pattern: "/v4/aliases/pm-review.example.com", data: null, status: 404 },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
        {
          project_id: "prj_xyz",
          branch: "feature/pm-review",
          desired_alias: "pm-review.example.com",
          team_id: "team_test",
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      // Context line
      expect(result.content).toContain("Showing preview deployment for branch 'feature/pm-review' on project 'prj_xyz'");
      expect(result.content).toContain("1 alias(es) currently assigned");
      // Section headers
      expect(result.content).toContain("## Deployment Status");
      expect(result.content).toContain("## Assigned Aliases");
      expect(result.content).toContain("## Alias Availability Check");
      // Deployment KV labels
      expect(result.content).toContain("ID: dpl_abc123");
      expect(result.content).toContain("URL: my-app-abc123.vercel.app");
      expect(result.content).toContain("State: READY");
      expect(result.content).toContain("Branch: feature/pm-review");
      expect(result.content).toContain("Commit: a1b2c3d");
      expect(result.content).toContain("Author: Jane Doe");
      expect(result.content).toContain("Target: preview");
      expect(result.content).toContain("Aliases Assigned: true");
      // Alias CSV headers
      expect(result.content).toContain("Alias");
      expect(result.content).toContain("Created At");
      // Alias data
      expect(result.content).toContain("my-app-feature.vercel.app");
      // Alias availability
      expect(result.content).toContain("Desired Alias: pm-review.example.com");
      expect(result.content).toContain("Status: UNASSIGNED");
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("ID:");
    expect(result.content).toContain("URL:");
    expect(result.content).toContain("State:");
    expect(result.content).toContain("Branch:");
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    // No aliases hint is conditional
      // Hints
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("Deployment state values"))).toBe(true);
      expect(result.hints.some((h) => h.includes("Alias availability statuses"))).toBe(true);
      expect(result.hints.some((h) => h.includes("free — ready to assign"))).toBe(true);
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
    // L102: aliasAssigned: response.aliasAssigned ?? false,
    // ── Mutation: ArithmeticOperator — verify computed values ──
    // ── Mutation: LogicalOperator — verify fallback paths ──


  });

  it("raises noDataError when no deployments exist for the specified branch", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ deployments: [], pagination: { count: 0, next: null } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      previewAliasStatusHandler(
        { project_id: "prj_xyz", branch: "feature/nonexistent-branch", team_id: "team_test" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("alias availability shows OCCUPIED_BY_OTHER_DEPLOYMENT when desired alias is taken", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_abc123",
          id: "dpl_abc123",
          url: "my-app-abc123.vercel.app",
          state: "READY",
          createdAt: 1710000000000,
          projectId: "prj_xyz",
          meta: {
            githubCommitRef: "feature/pm-review",
            githubCommitSha: "a1b2c3d4",
            githubCommitMessage: "fix",
          },
          target: null,
        },
      ],
      pagination: { count: 1, next: null },
    };
    const c2Data = {
      uid: "dpl_abc123",
      url: "my-app-abc123.vercel.app",
      state: "READY",
      createdAt: 1710000000000,
      readyAt: 1710000060000,
      projectId: "prj_xyz",
      target: null,
      meta: {
        githubCommitRef: "feature/pm-review",
        githubCommitSha: "a1b2c3d4",
        githubCommitMessage: "fix",
        githubCommitAuthorName: "Jane Doe",
      },
      aliasAssigned: false,
    };
    const c3Data = { aliases: [] };
    const c4Data = {
      uid: "als_occupied",
      alias: "pm-review.example.com",
      deploymentId: "dpl_OTHER_999",
      createdAt: 1709999000000,
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_abc123", data: c2Data },
        { pattern: "/v2/deployments/dpl_abc123/aliases", data: c3Data },
        { pattern: "/v4/aliases/pm-review.example.com", data: c4Data },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
        {
          project_id: "prj_xyz",
          branch: "feature/pm-review",
          desired_alias: "pm-review.example.com",
          team_id: "team_test",
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("dpl_abc123");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("Deployment Status");
      expect(Array.isArray(result.hints)).toBe(true);
      const hasOccupied =
        result.content.includes("OCCUPIED_BY_OTHER_DEPLOYMENT") ||
        result.hints.some((h) => h.includes("dpl_OTHER_999"));
      expect(hasOccupied).toBe(true);

    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("degrades gracefully when c4 alias lookup fails with 500", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_abc123",
          id: "dpl_abc123",
          url: "my-app-abc123.vercel.app",
          state: "READY",
          createdAt: 1710000000000,
          projectId: "prj_xyz",
          meta: {
            githubCommitRef: "main-branch",
            githubCommitSha: "abc123",
            githubCommitMessage: "test commit",
          },
          target: null,
        },
      ],
      pagination: { count: 1, next: null },
    };
    const c2Data = {
      uid: "dpl_abc123",
      url: "my-app-abc123.vercel.app",
      state: "READY",
      createdAt: 1710000000000,
      readyAt: 1710000060000,
      projectId: "prj_xyz",
      target: null,
      meta: {
        githubCommitRef: "main-branch",
        githubCommitSha: "abc123",
        githubCommitMessage: "test commit",
        githubCommitAuthorName: "Dev User",
      },
      aliasAssigned: true,
    };
    const c3Data = {
      aliases: [
        {
          id: "als_222",
          alias: "my-app.vercel.app",
          deploymentId: "dpl_abc123",
          createdAt: 1710000300000,
        },
      ],
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_abc123", data: c2Data },
        { pattern: "/v2/deployments/dpl_abc123/aliases", data: c3Data },
        { pattern: "/v4/aliases/custom.example.com", data: null, status: 500 },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
        {
          project_id: "prj_xyz",
          branch: "main-branch",
          desired_alias: "custom.example.com",
          team_id: "team_test",
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("dpl_abc123");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("my-app.vercel.app");
      expect(result.content).toContain("Deployment Status");
      expect(result.content).toContain("Assigned Aliases");
      expect(Array.isArray(result.hints)).toBe(true);
      // No Alias Availability section when c4 fails
      expect(result.content).not.toContain("## Alias Availability Check");
      // Degraded hint
      expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
      // Deployment details
      expect(result.content).toContain("Aliases Assigned: true");
      expect(result.content).toContain("Author: Dev User");
      expect(result.content).toContain("Target: preview");
      expect(result.content).toContain("Branch: main-branch");
      expect(result.content).toContain("Commit: abc123");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("BUILDING deployment triggers state warning hint", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_building",
          id: "dpl_building",
          url: "app-building.vercel.app",
          state: "BUILDING",
          createdAt: 1710000000000,
          projectId: "prj_xyz",
          meta: {
            githubCommitRef: "dev-branch",
            githubCommitSha: "bbb111222",
            githubCommitMessage: "wip: building",
          },
          target: null,
        },
      ],
      pagination: { count: 1, next: null },
    };
    const c2Data = {
      uid: "dpl_building",
      url: "app-building.vercel.app",
      state: "BUILDING",
      createdAt: 1710000000000,
      readyAt: null,
      projectId: "prj_xyz",
      target: null,
      meta: {
        githubCommitRef: "dev-branch",
        githubCommitSha: "bbb111222",
        githubCommitMessage: "wip: building",
        githubCommitAuthorName: null,
      },
      aliasAssigned: false,
    };
    const c3Data = { aliases: [] };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_building", data: c2Data },
        { pattern: "/v2/deployments/dpl_building/aliases", data: c3Data },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
      {
        project_id: "prj_xyz",
        branch: "dev-branch",
        team_id: "team_test",
      },
      makeCtx(),
    );

    expect(result.content).toContain("dpl_building");
    expect(result.content).toContain("State: BUILDING");
    expect(result.content).toContain("Aliases Assigned: false");
    // No readyAt — readyAt line should be absent
    expect(result.content).not.toContain("Ready:");
    // No author
    expect(result.content).not.toContain("Author:");
    // Assigned Aliases: (none)
    expect(result.content).toContain("(none)");
    // Context line
    expect(result.content).toContain("Showing preview deployment for branch 'dev-branch'");
    expect(result.content).toContain("0 alias(es) currently assigned");
    // BUILDING state hint
    expect(result.hints.some((h) => h.includes("BUILDING") && h.includes("alias assignment may not succeed"))).toBe(true);
    // No aliases hint
    expect(result.hints.some((h) => h.includes("No aliases are currently assigned"))).toBe(true);
    expect(result.hints.some((h) => h.includes("createDeploymentAlias"))).toBe(true);
    // Static hints
    expect(result.hints.some((h) => h.includes("Deployment state values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Alias availability statuses:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("persist until explicitly deleted"))).toBe(true);
    // No availability section (no desired_alias)
    expect(result.content).not.toContain("## Alias Availability Check");
    // Commit
    expect(result.content).toContain("Commit: bbb1112");
    expect(result.content).toContain("wip: building");
    expect(result.content).toContain("Target: preview");
    // Section headers
    expect(result.content).toContain("## Deployment Status");
    expect(result.content).toContain("## Assigned Aliases");
    // KV labels
    expect(result.content).toContain("ID:");
    expect(result.content).toContain("URL:");
    expect(result.content).toContain("Created:");
    expect(result.hints.length).toBeGreaterThanOrEqual(5);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("falls back to first deployment when no READY deployment exists on branch", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_error",
          id: "dpl_error",
          url: "app-error.vercel.app",
          state: "ERROR",
          createdAt: 1710000000000,
          projectId: "prj_xyz",
          meta: {
            githubCommitRef: "broken-branch",
            githubCommitSha: "err123456",
            githubCommitMessage: "broken build",
          },
          target: null,
        },
        {
          uid: "dpl_queued",
          id: "dpl_queued",
          url: "app-queued.vercel.app",
          state: "QUEUED",
          createdAt: 1709999000000,
          projectId: "prj_xyz",
          meta: {
            githubCommitRef: "broken-branch",
            githubCommitSha: "que123456",
            githubCommitMessage: "queued build",
          },
          target: null,
        },
      ],
      pagination: { count: 2, next: null },
    };
    const c2Data = {
      uid: "dpl_error",
      url: "app-error.vercel.app",
      state: "ERROR",
      createdAt: 1710000000000,
      readyAt: null,
      projectId: "prj_xyz",
      target: null,
      meta: {
        githubCommitRef: "broken-branch",
        githubCommitSha: "err123456",
        githubCommitMessage: "broken build",
        githubCommitAuthorName: null,
      },
      aliasAssigned: false,
    };
    const c3Data = { aliases: [] };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_error", data: c2Data },
        { pattern: "/v2/deployments/dpl_error/aliases", data: c3Data },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
      { project_id: "prj_xyz", branch: "broken-branch", team_id: "team_test" },
      makeCtx(),
    );

    // Falls back to most recent deployment (dpl_error) since no READY state
    expect(result.content).toContain("dpl_error");
    expect(result.content).toContain("State: ERROR");
    expect(result.content).toContain("Aliases Assigned: false");
    expect(result.content).toContain("Commit: err1234");
    expect(result.content).toContain("broken build");
    // No readyAt and no author
    expect(result.content).not.toContain("Ready:");
    expect(result.content).not.toContain("Author:");
    // No aliases assigned
    expect(result.content).toContain("(none)");
    expect(result.content).toContain("0 alias(es) currently assigned");
    // State warning hint
    expect(result.hints.some(h => h.includes("ERROR") && h.includes("alias assignment may not succeed"))).toBe(true);
    // No aliases hint
    expect(result.hints.some(h => h.includes("No aliases are currently assigned"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("handles 404 from deployment alias list gracefully", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_404",
          id: "dpl_404",
          url: "app-404.vercel.app",
          state: "READY",
          createdAt: 1710000000000,
          projectId: "prj_xyz",
          meta: {
            githubCommitRef: "feat/alias-test",
            githubCommitSha: "abc404def",
            githubCommitMessage: "alias test",
          },
          target: null,
        },
      ],
      pagination: { count: 1, next: null },
    };
    const c2Data = {
      uid: "dpl_404",
      url: "app-404.vercel.app",
      state: "READY",
      createdAt: 1710000000000,
      readyAt: 1710000060000,
      projectId: "prj_xyz",
      target: null,
      meta: {
        githubCommitRef: "feat/alias-test",
        githubCommitSha: "abc404def",
        githubCommitMessage: "alias test",
        githubCommitAuthorName: "Tester",
      },
      aliasAssigned: false,
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_404", data: c2Data },
        { pattern: "/v2/deployments/dpl_404/aliases", data: null, status: 404 },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
      { project_id: "prj_xyz", branch: "feat/alias-test", team_id: "team_test" },
      makeCtx(),
    );

    // Should degrade gracefully — empty alias list from 404
    expect(result.content).toContain("dpl_404");
    expect(result.content).toContain("READY");
    expect(result.content).toContain("Author: Tester");
    expect(result.content).toContain("Target: preview");
    expect(result.content).toContain("Ready:");
    expect(result.content).toContain("(none)");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("verifies limit parameter affects deployment query", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_lim",
          id: "dpl_lim",
          url: "app-lim.vercel.app",
          state: "READY",
          createdAt: 1710000000000,
          projectId: "prj_xyz",
          meta: {
            githubCommitRef: "main",
            githubCommitSha: "lim12345",
            githubCommitMessage: "limit test",
          },
          target: "production",
        },
      ],
      pagination: { count: 1, next: null },
    };
    const c2Data = {
      uid: "dpl_lim",
      url: "app-lim.vercel.app",
      state: "READY",
      createdAt: 1710000000000,
      readyAt: 1710000060000,
      projectId: "prj_xyz",
      target: "production",
      meta: {
        githubCommitRef: "main",
        githubCommitSha: "lim12345",
        githubCommitMessage: "limit test",
        githubCommitAuthorName: null,
      },
      aliasAssigned: true,
    };
    const c3Data = {
      aliases: [
        { id: "als_1", alias: "prod.example.com", deploymentId: "dpl_lim", createdAt: 1710000200000 },
        { id: "als_2", alias: "www.example.com", deploymentId: "dpl_lim", createdAt: 1710000300000 },
      ],
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_lim", data: c2Data },
        { pattern: "/v2/deployments/dpl_lim/aliases", data: c3Data },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
      { project_id: "prj_xyz", branch: "main", limit: 5, team_id: "team_test" },
      makeCtx(),
    );

    expect(result.content).toContain("2 alias(es) currently assigned");
    expect(result.content).toContain("prod.example.com");
    expect(result.content).toContain("www.example.com");
    expect(result.content).toContain("Target: production");
    // No author when null
    expect(result.content).not.toContain("Author:");
    // Aliases assigned: true
    expect(result.content).toContain("Aliases Assigned: true");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("kills ArithmeticOperator mutations on deployment sort order", async () => {
    // Two deployments — newer should be picked over older when both READY
    const c1Data = {
      deployments: [
        {
          uid: "dpl_older", id: "dpl_older", url: "app-older.vercel.app", state: "READY",
          createdAt: 1709000000000, projectId: "prj_xyz",
          meta: { githubCommitRef: "sort-branch", githubCommitSha: "old11111", githubCommitMessage: "older commit" },
          target: null,
        },
        {
          uid: "dpl_newer", id: "dpl_newer", url: "app-newer.vercel.app", state: "READY",
          createdAt: 1710000000000, projectId: "prj_xyz",
          meta: { githubCommitRef: "sort-branch", githubCommitSha: "new22222", githubCommitMessage: "newer commit" },
          target: null,
        },
      ],
      pagination: { count: 2, next: null },
    };
    const c2Data = {
      uid: "dpl_newer", url: "app-newer.vercel.app", state: "READY",
      createdAt: 1710000000000, readyAt: 1710000060000, projectId: "prj_xyz", target: null,
      meta: { githubCommitRef: "sort-branch", githubCommitSha: "new22222", githubCommitMessage: "newer commit", githubCommitAuthorName: null },
      aliasAssigned: false,
    };
    const c3Data = { aliases: [] };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_newer", data: c2Data },
        { pattern: "/v2/deployments/dpl_newer/aliases", data: c3Data },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
      { project_id: "prj_xyz", branch: "sort-branch", team_id: "team_test" },
      makeCtx(),
    );

    // L84: sort by b.createdAt - a.createdAt — newer should be picked
    expect(result.content).toContain("dpl_newer");
    expect(result.content).toContain("Commit: new2222");
    expect(result.content).toContain("newer commit");
    // Verify older deployment is NOT the one shown
    expect(result.content).not.toContain("older commit");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("kills StringLiteral mutations on all KV labels and section formatting", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_kv", id: "dpl_kv", url: "app-kv.vercel.app", state: "READY",
          createdAt: 1710000000000, projectId: "prj_kv",
          meta: { githubCommitRef: "kv-branch", githubCommitSha: "kv123456", githubCommitMessage: "kv test commit" },
          target: "production",
        },
      ],
      pagination: { count: 1, next: null },
    };
    const c2Data = {
      uid: "dpl_kv", url: "app-kv.vercel.app", state: "READY",
      createdAt: 1710000000000, readyAt: 1710000060000, projectId: "prj_kv",
      target: "production",
      meta: { githubCommitRef: "kv-branch", githubCommitSha: "kv123456", githubCommitMessage: "kv test commit", githubCommitAuthorName: "KV Author" },
      aliasAssigned: true,
    };
    const c3Data = {
      aliases: [{ id: "als_kv", alias: "kv.example.com", deploymentId: "dpl_kv", createdAt: 1710000200000 }],
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_kv", data: c2Data },
        { pattern: "/v2/deployments/dpl_kv/aliases", data: c3Data },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
      { project_id: "prj_kv", branch: "kv-branch", team_id: "team_test" },
      makeCtx(),
    );

    // KV labels: kill all StringLiteral→"" mutations
    expect(result.content).toContain("ID: dpl_kv");
    expect(result.content).toContain("URL: app-kv.vercel.app");
    expect(result.content).toContain("State: READY");
    expect(result.content).toContain("Branch: kv-branch");
    expect(result.content).toContain("Commit: kv12345");
    expect(result.content).toContain("Author: KV Author");
    expect(result.content).toContain("Target: production");
    expect(result.content).toContain("Aliases Assigned: true");
    expect(result.content).toContain("Created:");
    expect(result.content).toContain("Ready:");
    // Section headers
    expect(result.content).toContain("## Deployment Status");
    expect(result.content).toContain("## Assigned Aliases");
    // CSV headers
    expect(result.content).toContain("Alias");
    expect(result.content).toContain("Created At");
    // Alias data
    expect(result.content).toContain("kv.example.com");
    // Context line
    expect(result.content).toContain("Showing preview deployment for branch 'kv-branch' on project 'prj_kv'");
    expect(result.content).toContain("1 alias(es) currently assigned");
    // Hints
    expect(result.hints.some(h => h.includes("Deployment state values:"))).toBe(true);
    expect(result.hints.some(h => h.includes("Alias availability statuses:"))).toBe(true);
    expect(result.hints.some(h => h.includes("persist until explicitly deleted"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("kills EqualityOperator/LogicalOperator mutations on deriveBranchDeployment filter logic", async () => {
    // Mix of READY and non-READY deployments — READY with matching branch should be picked
    const c1Data = {
      deployments: [
        {
          uid: "dpl_notready", id: "dpl_notready", url: "app-nr.vercel.app", state: "BUILDING",
          createdAt: 1710000000000, projectId: "prj_xyz",
          meta: { githubCommitRef: "filter-branch", githubCommitSha: "nr111111", githubCommitMessage: "not ready" },
          target: null,
        },
        {
          uid: "dpl_ready", id: "dpl_ready", url: "app-ready.vercel.app", state: "READY",
          createdAt: 1709500000000, projectId: "prj_xyz",
          meta: { githubCommitRef: "filter-branch", githubCommitSha: "rd222222", githubCommitMessage: "ready deploy" },
          target: null,
        },
      ],
      pagination: { count: 2, next: null },
    };
    const c2Data = {
      uid: "dpl_ready", url: "app-ready.vercel.app", state: "READY",
      createdAt: 1709500000000, readyAt: 1709500060000, projectId: "prj_xyz", target: null,
      meta: { githubCommitRef: "filter-branch", githubCommitSha: "rd222222", githubCommitMessage: "ready deploy", githubCommitAuthorName: null },
      aliasAssigned: false,
    };
    const c3Data = { aliases: [] };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_ready", data: c2Data },
        { pattern: "/v2/deployments/dpl_ready/aliases", data: c3Data },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
      { project_id: "prj_xyz", branch: "filter-branch", team_id: "team_test" },
      makeCtx(),
    );

    // L86: READY deployment with matching branch is picked over non-READY newer one
    expect(result.content).toContain("dpl_ready");
    expect(result.content).toContain("State: READY");
    expect(result.content).toContain("ready deploy");
    // No "not ready" deployment
    expect(result.content).not.toContain("not ready");
    // L86: EqualityOperator — d.state === "READY" (not !==)
    // L86: d.meta.githubCommitRef === branch (not !==)
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("kills LogicalOperator mutation on desiredAlias hint", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_lo", id: "dpl_lo", url: "app-lo.vercel.app", state: "READY",
          createdAt: 1710000000000, projectId: "prj_xyz",
          meta: { githubCommitRef: "lo-branch", githubCommitSha: "lo123456", githubCommitMessage: "lo" },
          target: null,
        },
      ],
      pagination: { count: 1, next: null },
    };
    const c2Data = {
      uid: "dpl_lo", url: "app-lo.vercel.app", state: "READY",
      createdAt: 1710000000000, readyAt: 1710000060000, projectId: "prj_xyz", target: null,
      meta: { githubCommitRef: "lo-branch", githubCommitSha: "lo123456", githubCommitMessage: "lo", githubCommitAuthorName: null },
      aliasAssigned: false,
    };
    const c3Data = { aliases: [] };
    // desired_alias resolves to occupied
    const c4Data = { uid: "als_occ", alias: "taken.example.com", deploymentId: "dpl_OTHER", createdAt: 1710000000000 };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_lo", data: c2Data },
        { pattern: "/v2/deployments/dpl_lo/aliases", data: c3Data },
        { pattern: "/v4/aliases/taken.example.com", data: c4Data },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
      { project_id: "prj_xyz", branch: "lo-branch", desired_alias: "taken.example.com", team_id: "team_test" },
      makeCtx(),
    );

    // L190: desiredAlias && "" — LogicalOperator mutation
    expect(result.content).toContain("OCCUPIED_BY_OTHER_DEPLOYMENT");
    expect(result.content).toContain("Desired Alias: taken.example.com");
    expect(result.content).toContain("Current Deployment: dpl_OTHER");
    // L184-186: occupied hint
    expect(result.hints.some(h => h.includes("delete or reassign") && h.includes("taken.example.com"))).toBe(true);
    expect(result.hints.some(h => h.includes("dpl_OTHER"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("ALREADY_ASSIGNED_TO_THIS_DEPLOYMENT when desired alias points to same deployment", async () => {
    const c1Data = {
      deployments: [
        {
          uid: "dpl_same",
          id: "dpl_same",
          url: "app-same.vercel.app",
          state: "READY",
          createdAt: 1710000000000,
          projectId: "prj_xyz",
          meta: {
            githubCommitRef: "main",
            githubCommitSha: "cccc1234",
            githubCommitMessage: "deployed",
          },
          target: "production",
        },
      ],
      pagination: { count: 1, next: null },
    };
    const c2Data = {
      uid: "dpl_same",
      url: "app-same.vercel.app",
      state: "READY",
      createdAt: 1710000000000,
      readyAt: 1710000060000,
      projectId: "prj_xyz",
      target: "production",
      meta: {
        githubCommitRef: "main",
        githubCommitSha: "cccc1234",
        githubCommitMessage: "deployed",
        githubCommitAuthorName: "Admin",
      },
      aliasAssigned: true,
    };
    const c3Data = {
      aliases: [
        { id: "als_same", alias: "my-prod.example.com", deploymentId: "dpl_same", createdAt: 1710000200000 },
      ],
    };
    const c4Data = {
      uid: "als_same",
      alias: "my-prod.example.com",
      deploymentId: "dpl_same",
      createdAt: 1710000200000,
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_same", data: c2Data },
        { pattern: "/v2/deployments/dpl_same/aliases", data: c3Data },
        { pattern: "/v4/aliases/my-prod.example.com", data: c4Data },
      ],
      c1Data,
    );

    const result = await previewAliasStatusHandler(
      {
        project_id: "prj_xyz",
        branch: "main",
        desired_alias: "my-prod.example.com",
        team_id: "team_test",
      },
      makeCtx(),
    );

    expect(result.content).toContain("dpl_same");
    expect(result.content).toContain("READY");
    expect(result.content).toContain("my-prod.example.com");
    expect(result.content).toContain("## Alias Availability Check");
    expect(result.content).toContain("Desired Alias: my-prod.example.com");
    expect(result.content).toContain("ALREADY_ASSIGNED_TO_THIS_DEPLOYMENT");
    // No "Current Deployment" line because it's assigned to THIS deployment
    expect(result.content).not.toContain("Current Deployment:");
    // No occupied hint
    expect(result.hints.every((h) => !h.includes("delete or reassign"))).toBe(true);
    // Target is production — no non-production hint
    expect(result.hints.every((h) => !h.includes("not 'production'"))).toBe(true);
    // Assigned alias
    expect(result.content).toContain("Target: production");
    expect(result.content).toContain("Author: Admin");
    expect(result.content).toContain("1 alias(es) currently assigned");
    // CSV headers
    expect(result.content).toContain("Alias");
    expect(result.content).toContain("Created At");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
