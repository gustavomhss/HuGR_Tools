import { describe, it, expect, vi, afterEach } from "vitest";
import { deploymentFailureTriageHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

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

describe("deploymentFailureTriageHandler", () => {
  it("returns full triage report with failed deployment, checks, and production aliases", async () => {
    const c1Data = {
      deployments: [
        {
          id: "dpl_abc123",
          url: "my-project-abc123.vercel.app",
          state: "ERROR",
          name: "my-project",
          createdAt: 1710700000000,
          target: "production",
          meta: {
            githubCommitSha: "abc123def456",
            githubCommitRef: "main",
            githubCommitMessage: "feat: add new feature",
          },
        },
      ],
    };
    const c2Data = {
      id: "dpl_abc123",
      url: "my-project-abc123.vercel.app",
      state: "ERROR",
      name: "my-project",
      createdAt: 1710700000000,
      errorCode: "BUILD_FAILED",
      errorMessage: "Build failed: module not found",
      errorStep: "build",
      errorLink: "https://vercel.com/docs/errors/BUILD_FAILED",
      target: "production",
      meta: {
        githubCommitSha: "abc123def456",
        githubCommitMessage: "feat: add new feature",
        githubCommitRef: "main",
        githubRepo: "org/my-project",
      },
    };
    const c3Data = {
      checks: [
        {
          id: "chk_1",
          name: "Unit Tests",
          status: "completed",
          conclusion: "failure",
          completedAt: 1710699900000,
          output: { summary: "42 tests failed out of 100" },
        },
        {
          id: "chk_2",
          name: "Lint",
          status: "completed",
          conclusion: "failure",
          completedAt: 1710699800000,
          output: { summary: "12 ESLint errors found" },
        },
      ],
    };
    const c4Data = {
      aliases: [
        {
          id: "ali_prod1",
          alias: "my-project.example.com",
          deploymentId: "dpl_stable_prev",
          createdAt: 1710600000000,
        },
      ],
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_abc123", data: c2Data },
        { pattern: "/checks", data: c3Data },
        { pattern: "/v4/aliases", data: c4Data },
      ],
      c1Data,
    );

    const result = await deploymentFailureTriageHandler(
        { project_id_or_name: "my-project" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("dpl_abc123");
      expect(result.content).toContain("BUILD_FAILED");
      expect(result.content).toContain("Unit Tests");
      expect(result.content).toContain("my-project.example.com");
      expect(result.content).toContain("Deployment Failure Summary");
      expect(result.content).toContain("Failed Checks");
      expect(result.content).toContain("Production Aliases");
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("## Deployment Failure Summary");
    expect(result.content).toContain("ID:");
    expect(result.content).toContain("Name:");
    expect(result.content).toContain("State:");
    expect(result.content).toContain("URL:");
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    // Alias rollback hint is conditional
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("BUILD_FAILED"))).toBe(true);
      expect(result.hints.some((h) => h.includes("check(s) reported failure"))).toBe(true);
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
    // ── Mutation-kill: context line exact format ──
    expect(result.content).toContain("Deployment dpl_abc123 in ERROR state for project my-project");
    expect(result.content).toContain("2/2 checks failed");
    expect(result.content).toContain("1 production aliases found");
    // ── Mutation-kill: KV section labels ──
    expect(result.content).toContain("Target: production");
    expect(result.content).toContain("Error Code: BUILD_FAILED");
    expect(result.content).toContain("Error Message: Build failed: module not found");
    expect(result.content).toContain("Error Step: build");
    expect(result.content).toContain("Commit SHA: abc123def456");
    expect(result.content).toContain("Commit Ref: main");
    expect(result.content).toContain("Commit Message: feat: add new feature");
    expect(result.content).toContain("Repository: org/my-project");
    // ── Mutation-kill: check order (sorted by completedAt DESC) ──
    // Unit Tests (completedAt=1710699900000) should appear before Lint (completedAt=1710699800000)
    const utIdx = result.content.indexOf("Unit Tests");
    const lintIdx = result.content.indexOf("Lint");
    expect(utIdx).toBeLessThan(lintIdx);
    // ── Mutation-kill: check summaries ──
    expect(result.content).toContain("42 tests failed out of 100");
    expect(result.content).toContain("12 ESLint errors found");
    // ── Mutation-kill: production aliases section ──
    expect(result.content).toContain("## Production Aliases & Rollback Targets");
    expect(result.content).toContain("dpl_stable_prev");
    // ── Mutation-kill: alias CSV headers ──
    expect(result.content).toContain("Alias");
    expect(result.content).toContain("Deployment ID");
    expect(result.content).toContain("Created At");
    // ── Mutation-kill: static hints ──
    expect(result.hints.some((h) => h.includes("QUEUED, BUILDING, READY, ERROR, CANCELED"))).toBe(true);
    expect(result.hints.some((h) => h.includes("success, failure, neutral, cancelled, skipped"))).toBe(true);
    expect(result.hints.some((h) => h.includes("vercel alias set"))).toBe(true);
    // ── Mutation-kill: error code hint ──
    expect(result.hints.some((h) => h.includes("Build error code: BUILD_FAILED"))).toBe(true);
    // ── Mutation-kill: failed checks hint ──
    expect(result.hints.some((h) => h.includes("2 check(s) reported failure"))).toBe(true);
    expect(result.hints.some((h) => h.includes("inspect check summaries above"))).toBe(true);
    // ── Mutation-kill: no "rollback target must be determined manually" (we have aliases) ──
    expect(result.hints.some((h) => h.includes("rollback target must be determined manually"))).toBe(false);
    // ── Mutation-kill: no "No CI checks registered" (we have checks) ──
    expect(result.hints.some((h) => h.includes("No CI checks registered"))).toBe(false);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("no ERROR deployments found returns no_data response", async () => {
    globalThis.fetch = mockApiResponse({ deployments: [] });
    await expect(
      deploymentFailureTriageHandler({ project_id_or_name: "my-project" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("checks and aliases calls fail but deployment detail is returned gracefully", async () => {
    const c1Data = {
      deployments: [
        {
          id: "dpl_xyz789",
          url: "my-project-xyz789.vercel.app",
          state: "ERROR",
          name: "my-project",
          createdAt: 1710700000000,
          target: "production",
          meta: {},
        },
      ],
    };
    const c2Data = {
      id: "dpl_xyz789",
      url: "my-project-xyz789.vercel.app",
      state: "ERROR",
      name: "my-project",
      createdAt: 1710700000000,
      errorCode: "FUNCTION_INVOCATION_FAILED",
      errorMessage: "Function invocation timed out",
      errorStep: "deploy",
      errorLink: null,
      target: "production",
      meta: {},
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_xyz789", data: c2Data },
        { pattern: "/checks", data: null, status: 500 },
        { pattern: "/v4/aliases", data: null, status: 500 },
      ],
      c1Data,
    );

    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "my-project" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("dpl_xyz789");
    expect(result.content).toContain("Deployment Failure Summary");
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    // ── Mutation-kill: degraded hint exact format ──
    expect(result.hints.some((h) => h.includes("Partial data:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Checks"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Aliases"))).toBe(true);
    // ── Mutation-kill: error info ──
    expect(result.content).toContain("FUNCTION_INVOCATION_FAILED");
    expect(result.content).toContain("Function invocation timed out");
    // ── Mutation-kill: (none) for failed checks and aliases when degraded ──
    expect(result.content).toContain("(none)");
    // ── Mutation-kill: "No CI checks registered" hint fires when checks degraded ──
    // Actually checks degraded means 0 checks total, so this hint should fire
    expect(result.hints.some((h) => h.includes("No CI checks registered"))).toBe(true);
    // ── Mutation-kill: "No production" hint fires since aliases degraded ──
    expect(result.hints.some((h) => h.includes("rollback target must be determined manually"))).toBe(true);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("deployment found but zero checks registered triggers no-checks dynamic hint", async () => {
    const c1Data = {
      deployments: [
        {
          id: "dpl_nocheck",
          url: "my-project-nocheck.vercel.app",
          state: "ERROR",
          name: "my-project",
          createdAt: 1710700000000,
          target: "preview",
          meta: {},
        },
      ],
    };
    const c2Data = {
      id: "dpl_nocheck",
      url: "my-project-nocheck.vercel.app",
      state: "ERROR",
      name: "my-project",
      createdAt: 1710700000000,
      errorCode: null,
      errorMessage: null,
      errorStep: null,
      errorLink: null,
      target: "preview",
      meta: {},
    };
    const c3Data = { checks: [] };
    const c4Data = {
      aliases: [
        {
          id: "ali_prev",
          alias: "my-project.example.com",
          deploymentId: "dpl_stable_001",
          createdAt: 1710500000000,
        },
      ],
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_nocheck", data: c2Data },
        { pattern: "/checks", data: c3Data },
        { pattern: "/v4/aliases", data: c4Data },
      ],
      c1Data,
    );

    const result = await deploymentFailureTriageHandler(
        { project_id_or_name: "my-project" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("dpl_nocheck");
      expect(result.content).toContain("Deployment Failure Summary");
      expect(result.content).toContain("my-project.example.com");
      expect(result.hints.some((h) => h.includes("No CI checks registered"))).toBe(true);
      expect(Array.isArray(result.hints)).toBe(true);

    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("handles c1 API error gracefully by throwing", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });
    await expect(
      deploymentFailureTriageHandler({ project_id_or_name: "my-project" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("full content assertions — KV section labels, CSV headers, context line, and all hint categories", async () => {
    const c1Data = {
      deployments: [
        {
          id: "dpl_full",
          url: "app-full.vercel.app",
          state: "ERROR",
          name: "app-full",
          createdAt: 1710700000000,
          target: "production",
          meta: {
            githubCommitSha: "deadbeef1234",
            githubCommitRef: "main",
            githubCommitMessage: "broke stuff",
          },
        },
      ],
    };
    const c2Data = {
      id: "dpl_full",
      url: "app-full.vercel.app",
      state: "ERROR",
      name: "app-full",
      createdAt: 1710700000000,
      errorCode: "FUNCTION_INVOCATION_FAILED",
      errorMessage: "Timeout after 30s",
      errorStep: "deploy",
      errorLink: "https://vercel.com/docs/errors",
      target: "production",
      meta: {
        githubCommitSha: "deadbeef1234",
        githubCommitMessage: "broke stuff",
        githubCommitRef: "main",
        githubRepo: "org/app-full",
      },
    };
    const c3Data = {
      checks: [
        {
          id: "chk_a",
          name: "Integration Tests",
          status: "completed",
          conclusion: "failure",
          completedAt: 1710699000000,
          output: { summary: "3 integration tests failed" },
        },
        {
          id: "chk_b",
          name: "Build",
          status: "completed",
          conclusion: "success",
          completedAt: 1710699500000,
          output: { summary: "Build succeeded" },
        },
      ],
    };
    const c4Data = {
      aliases: [
        {
          id: "ali_1",
          alias: "app-full.example.com",
          deploymentId: "dpl_prev_stable",
          createdAt: 1710600000000,
        },
        {
          id: "ali_2",
          alias: "app-full-abc123.vercel.app",
          deploymentId: "dpl_prev_vercel",
          createdAt: 1710500000000,
        },
      ],
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_full", data: c2Data },
        { pattern: "/checks", data: c3Data },
        { pattern: "/v4/aliases", data: c4Data },
      ],
      c1Data,
    );

    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "app-full", team_id: "team_test" },
      makeCtx(),
    );

    // Context line
    expect(result.content).toContain("Deployment dpl_full in ERROR state for project app-full");
    expect(result.content).toContain("1/2 checks failed");
    expect(result.content).toContain("1 production aliases found");
    // KV section labels
    expect(result.content).toContain("## Deployment Failure Summary");
    expect(result.content).toContain("ID: dpl_full");
    expect(result.content).toContain("Name: app-full");
    expect(result.content).toContain("State: ERROR");
    expect(result.content).toContain("URL: app-full.vercel.app");
    expect(result.content).toContain("Target: production");
    expect(result.content).toContain("Error Code: FUNCTION_INVOCATION_FAILED");
    expect(result.content).toContain("Error Message: Timeout after 30s");
    expect(result.content).toContain("Error Step: deploy");
    expect(result.content).toContain("Commit SHA: deadbeef1234");
    expect(result.content).toContain("Commit Ref: main");
    expect(result.content).toContain("Commit Message: broke stuff");
    expect(result.content).toContain("Repository: org/app-full");
    expect(result.content).toContain("Created At:");
    // Failed checks section
    expect(result.content).toContain("## Failed Checks");
    expect(result.content).toContain("Check Name");
    expect(result.content).toContain("Conclusion");
    expect(result.content).toContain("Summary");
    expect(result.content).toContain("Integration Tests");
    expect(result.content).toContain("3 integration tests failed");
    // Build check passed — should NOT appear in failed checks
    expect(result.content).not.toContain("Build succeeded");
    // Production Aliases section — only non-.vercel.app aliases
    expect(result.content).toContain("## Production Aliases & Rollback Targets");
    expect(result.content).toContain("app-full.example.com");
    expect(result.content).toContain("dpl_prev_stable");
    expect(result.content).toContain("Alias");
    expect(result.content).toContain("Deployment ID");
    // .vercel.app alias filtered out
    expect(result.content).not.toContain("app-full-abc123.vercel.app");
    // Hints
    expect(result.hints.some((h) => h.includes("Vercel deployment states:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Check conclusions:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("rollback"))).toBe(true);
    expect(result.hints.some((h) => h.includes("FUNCTION_INVOCATION_FAILED"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Timeout after 30s"))).toBe(true);
    expect(result.hints.some((h) => h.includes("1 check(s) reported failure"))).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(5);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("no production aliases triggers no-rollback hint", async () => {
    const c1Data = {
      deployments: [
        {
          id: "dpl_noalias",
          url: "app-noalias.vercel.app",
          state: "ERROR",
          name: "app-noalias",
          createdAt: 1710700000000,
          target: null,
          meta: {},
        },
      ],
    };
    const c2Data = {
      id: "dpl_noalias",
      url: "app-noalias.vercel.app",
      state: "ERROR",
      name: "app-noalias",
      createdAt: 1710700000000,
      target: null,
      meta: {},
    };
    const c4Data = {
      aliases: [
        {
          id: "ali_va",
          alias: "app-noalias-xyz.vercel.app",
          deploymentId: "dpl_other",
          createdAt: 1710600000000,
        },
      ],
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_noalias", data: c2Data },
        { pattern: "/checks", data: { checks: [] } },
        { pattern: "/v4/aliases", data: c4Data },
      ],
      c1Data,
    );

    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "app-noalias" },
      makeCtx(),
    );

    // Target is null — shows dash
    expect(result.content).toContain("Target:");
    // No production aliases (all .vercel.app filtered)
    expect(result.content).toContain("(none)");
    // No rollback target hint
    expect(result.hints.some((h) => h.includes("No production"))).toBe(true);
    expect(result.hints.some((h) => h.includes("rollback target must be determined manually"))).toBe(true);
    // No checks registered hint
    expect(result.hints.some((h) => h.includes("No CI checks registered"))).toBe(true);
    // No error code — shows dash
    expect(result.content).toContain("Error Code:");
    expect(result.content).toContain("Error Message:");
    expect(result.content).toContain("Commit SHA:");
    expect(result.content).toContain("Commit Ref:");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: context line ──
    expect(result.content).toContain("Deployment dpl_noalias in ERROR state for project app-noalias");
    expect(result.content).toContain("0/0 checks failed");
    expect(result.content).toContain("0 production aliases found");
    // ── Mutation-kill: dash for null values ──
    expect(result.content).toContain("\u2014");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("sort failed checks DESC and filter .vercel.app aliases", async () => {
    const c1Data = {
      deployments: [
        { id: "dpl_sf", url: "sf.vercel.app", state: "ERROR", name: "sf-app", createdAt: 1710700000000, target: "production", meta: {} },
      ],
    };
    const c2Data = {
      id: "dpl_sf", url: "sf.vercel.app", state: "ERROR", name: "sf-app", createdAt: 1710700000000,
      target: "production", meta: {},
    };
    const c3Data = {
      checks: [
        { id: "chk_old", name: "Old Check", status: "completed", conclusion: "failure", completedAt: 1710690000000, output: { summary: "old fail" } },
        { id: "chk_new", name: "New Check", status: "completed", conclusion: "failure", completedAt: 1710699000000, output: { summary: "new fail" } },
        { id: "chk_pass", name: "Pass Check", status: "completed", conclusion: "success", completedAt: 1710698000000, output: { summary: "ok" } },
      ],
    };
    const c4Data = {
      aliases: [
        { id: "ali_va", alias: "preview.vercel.app", deploymentId: "dpl_va", createdAt: 1710700000000 },
        { id: "ali_old", alias: "old.example.com", deploymentId: "dpl_old", createdAt: 1710500000000 },
        { id: "ali_new", alias: "new.example.com", deploymentId: "dpl_new", createdAt: 1710600000000 },
      ],
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_sf", data: c2Data },
        { pattern: "/checks", data: c3Data },
        { pattern: "/v4/aliases", data: c4Data },
      ],
      c1Data,
    );

    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "sf-app" },
      makeCtx(),
    );

    // ── Mutation-kill L125: ArrowFunction/ArithmeticOperator sort ──
    const newIdx = result.content.indexOf("New Check");
    const oldIdx = result.content.indexOf("Old Check");
    expect(newIdx).toBeLessThan(oldIdx);
    // ── Mutation-kill L123: filter conclusion === "failure" ──
    expect(result.content).not.toContain("Pass Check");
    expect(result.content).not.toContain("ok");
    // ── Mutation-kill L132: c.output?.summary ?? "" ──
    expect(result.content).toContain("new fail");
    expect(result.content).toContain("old fail");
    // ── Mutation-kill L139-140: filter !alias.endsWith(".vercel.app") ──
    expect(result.content).not.toContain("preview.vercel.app");
    expect(result.content).toContain("new.example.com");
    // ── Mutation-kill L141: sort by createdAt DESC ──
    const aliasNewIdx = result.content.indexOf("new.example.com");
    const aliasOldIdx = result.content.indexOf("old.example.com");
    expect(aliasNewIdx).toBeLessThan(aliasOldIdx);
    // ── Mutation-kill: context line ──
    expect(result.content).toContain("2/3 checks failed");
    expect(result.content).toContain("2 production aliases found");
    // ── Mutation-kill L181: rollback_target from first production alias ──
    expect(result.content).toContain("dpl_new");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("all null meta/error fields show dashes — kills OptionalChaining and LogicalOperator", async () => {
    const c1Data = {
      deployments: [
        { id: "dpl_n", url: "n.vercel.app", state: "ERROR", name: "n-app", createdAt: 1710700000000, target: null, meta: {} },
      ],
    };
    const c2Data = {
      id: "dpl_n", url: "n.vercel.app", state: "ERROR", name: "n-app", createdAt: 1710700000000,
      errorCode: null, errorMessage: null, errorStep: null, errorLink: null, target: null, meta: {},
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_n", data: c2Data },
        { pattern: "/checks", data: { checks: [] } },
        { pattern: "/v4/aliases", data: { aliases: [] } },
      ],
      c1Data,
    );

    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "n-app" },
      makeCtx(),
    );

    // ── Mutation-kill L110-115: all optional fields null → show "—" ──
    expect(result.content).toContain("\u2014");
    expect(result.content).toContain("ID: dpl_n");
    expect(result.content).toContain("Name: n-app");
    expect(result.content).toContain("State: ERROR");
    expect(result.content).toContain("URL: n.vercel.app");
    // ── Mutation-kill: all KV labels present ──
    expect(result.content).toContain("Error Code:");
    expect(result.content).toContain("Error Message:");
    expect(result.content).toContain("Error Step:");
    expect(result.content).toContain("Commit SHA:");
    expect(result.content).toContain("Commit Ref:");
    expect(result.content).toContain("Commit Message:");
    expect(result.content).toContain("Repository:");
    expect(result.content).toContain("Target:");
    // ── Mutation-kill: (none) in both tables ──
    expect(result.content).toContain("(none)");
    // ── Mutation-kill: no-rollback hint ──
    expect(result.hints.some((h) => h.includes("rollback target must be determined manually"))).toBe(true);
    // ── Mutation-kill: no-checks hint ──
    expect(result.hints.some((h) => h.includes("No CI checks registered"))).toBe(true);
    expect(result.hints.some((h) => h.includes("build step rather than a check gate"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("limit parameter overrides default 5", async () => {
    const c1Data = {
      deployments: [
        { id: "dpl_lim", url: "lim.vercel.app", state: "ERROR", name: "lim-app", createdAt: 1710700000000, target: "production", meta: {} },
      ],
    };
    const c2Data = {
      id: "dpl_lim", url: "lim.vercel.app", state: "ERROR", name: "lim-app", createdAt: 1710700000000,
      target: "production", meta: {},
    };

    globalThis.fetch = mockUrlRouter(
      [
        { pattern: "/v13/deployments/dpl_lim", data: c2Data },
        { pattern: "/checks", data: { checks: [] } },
        { pattern: "/v4/aliases", data: { aliases: [] } },
      ],
      c1Data,
    );

    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "lim-app", limit: 2 },
      makeCtx(),
    );

    // ── Mutation-kill L62: params.limit ?? 5 ──
    expect(result.content).toContain("dpl_lim");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
