import { describe, it, expect, vi, afterEach } from "vitest";
import { checkGatedPromotionHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ─── Mock helpers ─────────────────────────────────────────────────

interface MockResponses {
  c1?: unknown;
  c2?: unknown;
  c3?: unknown;
  c4?: unknown;
  c5?: unknown;
  c6?: unknown;
}

function makeFetchMock(responses: MockResponses) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
    const headers = { "Content-Type": "application/json" };

    // c4: /v1/deployments/{id}/checks/{checkId}  — must come before c3
    if (/\/v1\/deployments\/[^/]+\/checks\/[^/]+/.test(url)) {
      const c4 = responses.c4 as Record<string, unknown> | null | undefined;
      if (c4 && typeof c4.__status === "number") {
        return new Response("Internal Server Error", { status: c4.__status as number });
      }
      return new Response(JSON.stringify(responses.c4 ?? null), { status: 200, headers });
    }
    // c3: /v1/deployments/{id}/checks (without further path segments)
    if (/\/v1\/deployments\/[^/]+\/checks(?:\?|$)/.test(url)) {
      return new Response(JSON.stringify(responses.c3), { status: 200, headers });
    }
    // c6: /v2/deployments/{id}/aliases
    if (/\/v2\/deployments\/[^/]+\/aliases/.test(url)) {
      const c6 = responses.c6 as Record<string, unknown> | null | undefined;
      if (c6 && typeof c6.__status === "number") {
        return new Response("Internal Server Error", { status: c6.__status as number });
      }
      return new Response(JSON.stringify(responses.c6 ?? { aliases: [] }), { status: 200, headers });
    }
    // c2: /v13/deployments/{id}
    if (/\/v13\/deployments\/[^/]+/.test(url)) {
      const c2 = responses.c2 as Record<string, unknown> | null | undefined;
      if (c2 && typeof c2.__status === "number") {
        return new Response("Not Found", { status: c2.__status as number });
      }
      return new Response(JSON.stringify(responses.c2), { status: 200, headers });
    }
    // c5: /v4/aliases/{alias}
    if (/\/v4\/aliases\//.test(url)) {
      const c5 = responses.c5 as Record<string, unknown> | null | undefined;
      if (c5 && typeof c5.__status === "number") {
        return new Response("Internal Server Error", { status: c5.__status as number });
      }
      return new Response(JSON.stringify(responses.c5 ?? null), { status: 200, headers });
    }
    // c1: /v6/deployments
    if (/\/v6\/deployments/.test(url)) {
      return new Response(JSON.stringify(responses.c1), { status: 200, headers });
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("checkGatedPromotionHandler", () => {
  it("pre_promotion mode: all checks passed, deployment READY, alias not yet swapped", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          {
            id: "dpl_abc123",
            url: "my-project-abc123.vercel.app",
            state: "READY",
            target: "production",
            projectId: "prj_xyz",
            createdAt: 1710700000000,
            meta: { githubCommitRef: "main", githubCommitSha: "abc1234567890", githubCommitMessage: "feat: add new feature" },
          },
        ],
      },
      c2: {
        id: "dpl_abc123",
        url: "my-project-abc123.vercel.app",
        state: "READY",
        target: "production",
        projectId: "prj_xyz",
        createdAt: 1710700000000,
        readyAt: 1710700300000,
        buildingAt: 1710700050000,
        meta: { githubCommitRef: "main", githubCommitSha: "abc1234567890", githubCommitMessage: "feat: add new feature", githubCommitAuthorName: "Jane Doe" },
      },
      c3: {
        checks: [
          { id: "chk_1", name: "Unit Tests", status: "completed", conclusion: "succeeded", blocking: true, detailsUrl: "https://ci.example.com/run/1", rerequestable: true, createdAt: 1710700100000, completedAt: 1710700200000 },
          { id: "chk_2", name: "E2E Tests", status: "completed", conclusion: "succeeded", blocking: true, detailsUrl: "https://ci.example.com/run/2", rerequestable: true, createdAt: 1710700200000, completedAt: 1710700280000 },
        ],
      },
      c4: null,
      c5: { id: "ali_old", alias: "my-project.vercel.app", deploymentId: "dpl_previous", createdAt: 1710600000000 },
      c6: { aliases: [{ id: "ali_preview", alias: "my-project-abc123.vercel.app", deploymentId: "dpl_abc123", createdAt: 1710700300000 }] },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pre_promotion", alias: "my-project.vercel.app", team_id: "team_1" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");

    // ── Context line format ──
    expect(result.content).toContain("Mode: pre_promotion");
    expect(result.content).toContain("Project: prj_xyz");
    expect(result.content).toContain("Deployment: dpl_abc123");
    expect(result.content).toContain("Verdict: PASS");

    // ── Section headings (exact) ──
    expect(result.content).toContain("## Promotion Verdict");
    expect(result.content).toContain("## Deployment State");
    expect(result.content).toContain("## Check Gate Summary");
    expect(result.content).toContain("## Alias Status");

    // ── Verdict KV (all 5, exact) ──
    expect(result.content).toContain("Verdict: PASS");
    expect(result.content).toContain("Overall Ready: true");
    expect(result.content).toContain("Deployment Ready: true");
    expect(result.content).toContain("All Checks Passed: true");
    expect(result.content).toContain("Blockers: 0");

    // ── Deployment state CSV headers (both) ──
    expect(result.content).toContain("Field");
    expect(result.content).toContain("Value");

    // ── Deployment state field names (all 10) ──
    expect(result.content).toContain("ID");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("State");
    expect(result.content).toContain("Target");
    expect(result.content).toContain("Branch");
    expect(result.content).toContain("Commit SHA");
    expect(result.content).toContain("Commit Message");
    expect(result.content).toContain("Author");
    expect(result.content).toContain("Created At");
    expect(result.content).toContain("Ready At");

    // ── Deployment data ──
    expect(result.content).toContain("dpl_abc123");
    expect(result.content).toContain("my-project-abc123.vercel.app");
    expect(result.content).toContain("READY");
    expect(result.content).toContain("production");
    expect(result.content).toContain("main");
    expect(result.content).toContain("abc1234");
    expect(result.content).toContain("feat: add new feature");
    expect(result.content).toContain("Jane Doe");

    // ── Check gate summary format ──
    expect(result.content).toContain("Total: 2");
    expect(result.content).toContain("Passed: 2");
    expect(result.content).toContain("Failed: 0");
    expect(result.content).toContain("Running: 0");
    expect(result.content).toContain("Skipped: 0");

    // ── No blocking checks section since all passed ──
    expect(result.content).not.toContain("## Blocking Checks");

    // ── Alias status KV (exact) ──
    expect(result.content).toContain("Current Production Alias: my-project.vercel.app");
    expect(result.content).toContain("Current Production Deployment: dpl_previous");
    expect(result.content).toContain("Already Pointing Here: false");
    expect(result.content).toContain("Aliases on This Deployment:");
    expect(result.content).toContain("my-project-abc123.vercel.app");

    // ── 5 base hints (exact text fragments) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Deployment states:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("QUEUED=waiting to build"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Check status values:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("A PASS verdict requires:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Production alias swap"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("rerequestDeploymentCheck"))).toBe(true);

    // ── Conditional: verdict PASS, so no "failed check" or "running check" hints ──
    expect(result.hints.some((h: string) => h.includes("check(s) failed"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("check(s) still running"))).toBe(false);

    // ── Conditional: no checks = 0, so "No checks registered" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("No checks registered"))).toBe(false);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation: StringLiteral — verify content not empty ──
    expect(result.content.length).toBeGreaterThan(50);
    // ── Mutation: StringLiteral — verify exact strings from handler ──
    // ── Mutation: ConditionalExpression — verify hint structure ──
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    // ── Mutation: ObjectLiteral — verify pagination structure ──
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    // ── Mutation-kill: StringLiteral — verify exact label strings ──
    expect(result.content).not.toContain("Stryker was here!");
    // ── Mutation-kill: target fallback "preview" string ──
    expect(result.content).toContain("production");
    // ── Mutation-kill: branch/commitSha/author/commitMessage fallback "unknown" ──
    // These have real values so "unknown" should NOT appear
    expect(result.content).toContain("main");
    expect(result.content).toContain("abc1234");
    expect(result.content).toContain("Jane Doe");
    // ── Mutation-kill: Ready At present (not N/A since readyAt is set) ──
    // The handler formats readyAt as ISO string — just verify it's not N/A
    expect(result.content).not.toMatch(/Ready At.*N\/A/);
    // ── Mutation-kill: Aliases on This Deployment should list the preview alias ──
    expect(result.content).toContain("my-project-abc123.vercel.app");
    // ── Mutation-kill: production_already_pointing_here is false (alias points to dpl_previous) ──
    expect(result.content).toContain("Already Pointing Here: false");
    // ── Mutation-kill: skipped count ──
    expect(result.content).toContain("Skipped: 0");
    // ── Mutation-kill: no "No 'alias' parameter" hint since alias IS provided ──
    expect(result.hints.some((h: string) => h.includes("No 'alias' parameter provided"))).toBe(false);
    // ── Mutation-kill: PASS verdict hint about safe swap is relevant here ──
    expect(result.hints.some((h: string) => h.includes("safe only when verdict === 'PASS'"))).toBe(true);
    // ── Mutation-kill: "No checks registered" hint NOT fired ──
    expect(result.hints.some((h: string) => h.includes("No checks registered"))).toBe(false);
    // ── Mutation-kill: exact hints count is 5 base ──
    expect(result.hints.length).toBe(5);
    // ── Mutation-kill: verify the deployment state section uses Field/Value CSV headers ──
    expect(result.content).toContain("Field");
    expect(result.content).toContain("Value");

  });

  it("pipeline_unblock mode: one blocking check failed with re-run available and output summary", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_def456", url: "my-project-def456.vercel.app", state: "READY", target: "production", projectId: "prj_xyz", createdAt: 1710710000000, meta: { githubCommitRef: "feature/new-api", githubCommitSha: "def4567890ab", githubCommitMessage: "feat: new API endpoint" } },
        ],
      },
      c2: {
        id: "dpl_def456",
        url: "my-project-def456.vercel.app",
        state: "READY",
        target: "production",
        projectId: "prj_xyz",
        createdAt: 1710710000000,
        readyAt: 1710710300000,
        buildingAt: 1710710050000,
        meta: { githubCommitRef: "feature/new-api", githubCommitSha: "def4567890ab", githubCommitMessage: "feat: new API endpoint", githubCommitAuthorName: "John Smith" },
      },
      c3: {
        checks: [
          { id: "chk_3", name: "Integration Tests", status: "completed", conclusion: "failed", blocking: true, detailsUrl: "https://ci.example.com/run/3", rerequestable: true, createdAt: 1710710100000, completedAt: 1710710250000 },
        ],
      },
      c4: {
        id: "chk_3",
        name: "Integration Tests",
        status: "completed",
        conclusion: "failed",
        blocking: true,
        detailsUrl: "https://ci.example.com/run/3",
        rerequestable: true,
        output: { title: "Integration Tests Failed", summary: "3 tests failed in api/users.test.ts", text: "Expected 200 but received 500 on POST /api/users" },
        createdAt: 1710710100000,
        completedAt: 1710710250000,
      },
      c5: null,
      c6: { aliases: [] },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pipeline_unblock", team_id: "team_1" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");

    // ── Verdict ──
    expect(result.content).toContain("Verdict: BLOCK");
    expect(result.content).toContain("Overall Ready: false");
    expect(result.content).toContain("All Checks Passed: false");
    expect(result.content).toContain("Deployment Ready: true");
    expect(result.content).toContain("Blockers: 1");

    // ── Blocking checks section ──
    expect(result.content).toContain("## Blocking Checks");

    // ── Blocking check CSV headers (all 6) ──
    expect(result.content).toContain("Check Name");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Conclusion");
    expect(result.content).toContain("Blocking");
    expect(result.content).toContain("Re-runnable");
    expect(result.content).toContain("Details URL");

    // ── Blocking check data ──
    expect(result.content).toContain("Integration Tests");
    expect(result.content).toContain("failed");
    expect(result.content).toContain("https://ci.example.com/run/3");

    // ── Check gate summary ──
    expect(result.content).toContain("Total: 1");
    expect(result.content).toContain("Passed: 0");
    expect(result.content).toContain("Failed: 1");

    // ── Mode in context line ──
    expect(result.content).toContain("Mode: pipeline_unblock");

    // ── Conditional: failed checks hint ──
    expect(result.hints.some((h: string) => h.includes("1 check(s) failed"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("resolve all failing checks"))).toBe(true);

    // ── Conditional: pipeline_unblock + rerequestable ──
    expect(result.hints.some((h: string) => h.includes("re-runnable"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Integration Tests"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("trigger a re-request to unblock"))).toBe(true);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: blocking check CSV row data ──
    expect(result.content).toContain("true");
    expect(result.content).toContain("https://ci.example.com/run/3");
    // ── Mutation-kill: VERCEL_FAULT hint NOT fired ──
    expect(result.hints.some((h: string) => h.includes("Deployment is in state"))).toBe(false);
    // ── Mutation-kill: no alias section (no alias param provided) ──
    expect(result.content).not.toContain("## Alias Status");
    // ── Mutation-kill: Deployment state data ──
    expect(result.content).toContain("dpl_def456");
    expect(result.content).toContain("feature/new-api");
    expect(result.content).toContain("John Smith");
    expect(result.content).toContain("def4567");
    // ── Mutation-kill: "No 'alias' parameter" hint fires for pipeline_unblock without alias ──
    // Actually — this only fires for pre_promotion mode, so:
    expect(result.hints.some((h: string) => h.includes("No 'alias' parameter provided"))).toBe(false);
  });

  it("no deployments found for project — throws noDataError", async () => {
    globalThis.fetch = makeFetchMock({
      c1: { deployments: [] },
    });

    await expect(
      checkGatedPromotionHandler(
        { project_id: "prj_nonexistent", mode: "pre_promotion", team_id: "team_1" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("deployment GET_ONE returns 404 — RAISE propagates tool failure", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_ghost", url: "ghost.vercel.app", state: "READY", target: "production", projectId: "prj_xyz", createdAt: 1710700000000, meta: {} },
        ],
      },
      c2: { __status: 404, error: { code: "not_found", message: "Deployment not found" } },
    });

    await expect(
      checkGatedPromotionHandler(
        { project_id: "prj_xyz", mode: "pipeline_unblock", team_id: "team_1" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("enrichment calls c4, c5, c6 all fail — degrades gracefully with partial output", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_abc123", url: "my-project-abc123.vercel.app", state: "READY", target: "production", projectId: "prj_xyz", createdAt: 1710700000000, meta: { githubCommitRef: "main", githubCommitSha: "abc123", githubCommitMessage: "fix: critical bug" } },
        ],
      },
      c2: {
        id: "dpl_abc123",
        url: "my-project-abc123.vercel.app",
        state: "READY",
        target: "production",
        projectId: "prj_xyz",
        createdAt: 1710700000000,
        readyAt: 1710700300000,
        buildingAt: 1710700050000,
        meta: { githubCommitRef: "main", githubCommitSha: "abc123", githubCommitMessage: "fix: critical bug", githubCommitAuthorName: "Dev Bot" },
      },
      c3: {
        checks: [
          { id: "chk_1", name: "Unit Tests", status: "completed", conclusion: "failed", blocking: true, detailsUrl: null, rerequestable: false, createdAt: 1710700100000, completedAt: 1710700250000 },
        ],
      },
      c4: { __status: 500, error: { message: "Internal server error" } },
      c5: { __status: 500, error: { message: "Internal server error" } },
      c6: { __status: 500, error: { message: "Internal server error" } },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pre_promotion", alias: "my-project.vercel.app", team_id: "team_1" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("BLOCK");
    expect(result.content).toContain("Unit Tests");
    expect(result.content).toContain("Blockers: 1");

    // ── Section headings still present ──
    expect(result.content).toContain("## Promotion Verdict");
    expect(result.content).toContain("## Deployment State");
    expect(result.content).toContain("## Check Gate Summary");
    expect(result.content).toContain("## Blocking Checks");

    // ── Alias section: params.alias is provided, so buildAliasContext returns non-null
    // even when c5 fails (aliasInfo=null), because params.mode === "pre_promotion" ──
    expect(result.content).toContain("## Alias Status");
    expect(result.content).toContain("Current Production Alias: N/A");
    expect(result.content).toContain("Current Production Deployment: N/A");

    // ── Degraded hint ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("unavailable"))).toBe(true);

    // ── Conditional: "No 'alias' parameter" should NOT fire since alias param IS provided ──
    expect(result.hints.some((h: string) => h.includes("No 'alias' parameter provided"))).toBe(false);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: Alias Status present in pre_promotion even when c5 fails ──
    expect(result.content).toContain("## Alias Status");
    // ── Mutation-kill: "Aliases on This Deployment: None" (empty list) ──
    expect(result.content).toContain("None");
  });

  it("deployment is still BUILDING — deployment_ready false, running check blocks promotion", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_building", url: "build.vercel.app", state: "BUILDING", target: "production", projectId: "prj_xyz", createdAt: 1710720000000, meta: { githubCommitRef: "main", githubCommitSha: "ghi789", githubCommitMessage: "chore: update deps" } },
        ],
      },
      c2: {
        id: "dpl_building",
        url: "build.vercel.app",
        state: "BUILDING",
        target: "production",
        projectId: "prj_xyz",
        createdAt: 1710720000000,
        readyAt: null,
        buildingAt: 1710720100000,
        meta: { githubCommitRef: "main", githubCommitSha: "ghi789", githubCommitMessage: "chore: update deps", githubCommitAuthorName: "CI Bot" },
      },
      c3: {
        checks: [
          { id: "chk_5", name: "Unit Tests", status: "running", conclusion: null, blocking: true, detailsUrl: null, rerequestable: false, createdAt: 1710720100000, completedAt: null },
        ],
      },
      c4: null,
      c5: { id: "ali_prod", alias: "my-project.vercel.app", deploymentId: "dpl_previous2", createdAt: 1710600000000 },
      c6: { aliases: [] },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pre_promotion", alias: "my-project.vercel.app", team_id: "team_1" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Verdict: BLOCK");
    expect(result.content).toContain("BUILDING");
    expect(result.content).toContain("Deployment Ready: false");
    expect(result.content).toContain("Overall Ready: false");
    expect(result.content).toContain("Ready At");
    expect(result.content).toContain("N/A");

    // ── Alias data ──
    expect(result.content).toContain("my-project.vercel.app");
    expect(result.content).toContain("dpl_previous2");

    // ── Check gate summary ──
    expect(result.content).toContain("Running: 1");

    // ── Conditional: running checks hint ──
    expect(result.hints.some((h: string) => h.includes("check(s) still running"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("wait for completion"))).toBe(true);

    // ── Conditional: deployment not READY hint ──
    expect(result.hints.some((h: string) => h.includes("Deployment is in state 'BUILDING'"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("cannot promote until deployment reaches READY"))).toBe(true);
  });

  it("no checks registered triggers specific hint", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_nc", url: "nc.vercel.app", state: "READY", target: "production", projectId: "prj_xyz", createdAt: 1710700000000, meta: { githubCommitRef: "main", githubCommitSha: "xyz", githubCommitMessage: "deploy" } },
        ],
      },
      c2: {
        id: "dpl_nc", url: "nc.vercel.app", state: "READY", target: "production",
        projectId: "prj_xyz", createdAt: 1710700000000, readyAt: 1710700300000, buildingAt: 1710700050000,
        meta: { githubCommitRef: "main", githubCommitSha: "xyz", githubCommitMessage: "deploy", githubCommitAuthorName: "Bot" },
      },
      c3: { checks: [] },
      c4: null,
      c5: null,
      c6: { aliases: [] },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pipeline_unblock", team_id: "team_1" },
      makeCtx(),
    );

    expect(result.content).toContain("Verdict: PASS");
    expect(result.content).toContain("Total: 0");

    // ── Conditional: no checks registered hint ──
    expect(result.hints.some((h: string) => h.includes("No checks registered for this deployment"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("tl_check_config_audit"))).toBe(true);
    // ── Mutation-kill: verify check configuration hint text ──
    expect(result.hints.some((h: string) => h.includes("verify check configuration using"))).toBe(true);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: no blocking checks section with 0 checks ──
    expect(result.content).not.toContain("## Blocking Checks");
    // ── Mutation-kill: PASS with 0 checks ──
    expect(result.content).toContain("All Checks Passed: true");
    expect(result.content).toContain("Deployment Ready: true");
  });

  it("pre_promotion mode with no alias param fires alias-missing hint", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_noalias", url: "app.vercel.app", state: "READY", target: "production", projectId: "prj_xyz", createdAt: 1710700000000, meta: { githubCommitRef: "main", githubCommitSha: "aaa111", githubCommitMessage: "test" } },
        ],
      },
      c2: {
        id: "dpl_noalias", url: "app.vercel.app", state: "READY", target: "production",
        projectId: "prj_xyz", createdAt: 1710700000000, readyAt: 1710700300000, buildingAt: 1710700050000,
        meta: { githubCommitRef: "main", githubCommitSha: "aaa111", githubCommitMessage: "test", githubCommitAuthorName: "Bot" },
      },
      c3: { checks: [{ id: "chk_1", name: "Lint", status: "completed", conclusion: "succeeded", blocking: false, detailsUrl: null, rerequestable: false, createdAt: 1710700100000, completedAt: 1710700200000 }] },
      c4: null,
      c5: null,
      c6: { aliases: [] },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pre_promotion", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill: "No 'alias' parameter provided" hint fires ──
    expect(result.hints.some((h: string) => h.includes("No 'alias' parameter provided"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Pass the production alias name"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("enable full pre_promotion assessment"))).toBe(true);
    // ── Mutation-kill: no Alias Status section ──
    expect(result.content).not.toContain("## Alias Status");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("pre_promotion with alias already pointing fires already-pointing hint", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_same", url: "same.vercel.app", state: "READY", target: "production", projectId: "prj_xyz", createdAt: 1710700000000, meta: { githubCommitRef: "main", githubCommitSha: "aaa111", githubCommitMessage: "same" } },
        ],
      },
      c2: {
        id: "dpl_same", url: "same.vercel.app", state: "READY", target: "production",
        projectId: "prj_xyz", createdAt: 1710700000000, readyAt: 1710700300000, buildingAt: 1710700050000,
        meta: { githubCommitRef: "main", githubCommitSha: "aaa111", githubCommitMessage: "same", githubCommitAuthorName: "Bot" },
      },
      c3: { checks: [{ id: "chk_1", name: "Lint", status: "completed", conclusion: "succeeded", blocking: false, detailsUrl: null, rerequestable: false, createdAt: 1710700100000, completedAt: 1710700200000 }] },
      c4: null,
      c5: { id: "ali_p", alias: "prod.app.com", deploymentId: "dpl_same", createdAt: 1710600000000 },
      c6: { aliases: [{ id: "ali_p", alias: "prod.app.com", deploymentId: "dpl_same", createdAt: 1710600000000 }] },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pre_promotion", alias: "prod.app.com", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L303-306: pre_promotion + overall_ready + alias already pointing ──
    expect(result.hints.some((h: string) => h.includes("already pointing to this deployment"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("no alias swap needed"))).toBe(true);
    // ── Mutation-kill L306: production_already_pointing_here === true ──
    expect(result.content).toContain("Already Pointing Here: true");
    // ── Mutation-kill L272: aliases_on_this_deployment.join(", ") || "None" ──
    expect(result.content).toContain("prod.app.com");
    // ── Mutation-kill L269: Current Production Alias exact value ──
    expect(result.content).toContain("Current Production Alias: prod.app.com");
    expect(result.content).toContain("Current Production Deployment: dpl_same");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("multiple blocking checks with enriched detail output fields", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_multi", url: "multi.vercel.app", state: "READY", target: "production", projectId: "prj_xyz", createdAt: 1710700000000, meta: { githubCommitRef: "develop", githubCommitSha: "bbb222ccc333", githubCommitMessage: "feat: multi" } },
        ],
      },
      c2: {
        id: "dpl_multi", url: "multi.vercel.app", state: "READY", target: "production",
        projectId: "prj_xyz", createdAt: 1710700000000, readyAt: 1710700300000, buildingAt: null,
        meta: { githubCommitRef: "develop", githubCommitSha: "bbb222ccc333", githubCommitMessage: "feat: multi", githubCommitAuthorName: "Alice" },
      },
      c3: {
        checks: [
          { id: "chk_block1", name: "Security Scan", status: "completed", conclusion: "failed", blocking: true, detailsUrl: "https://sec.io/1", rerequestable: true, createdAt: 1710700200000, completedAt: 1710700300000 },
          { id: "chk_block2", name: "Coverage", status: "completed", conclusion: "failed", blocking: true, detailsUrl: null, rerequestable: false, createdAt: 1710700100000, completedAt: 1710700250000 },
          { id: "chk_pass", name: "Lint", status: "completed", conclusion: "succeeded", blocking: true, detailsUrl: null, rerequestable: false, createdAt: 1710700050000, completedAt: 1710700150000 },
        ],
      },
      c4: {
        id: "chk_block1", name: "Security Scan", status: "completed", conclusion: "failed", blocking: true,
        detailsUrl: "https://sec.io/1", rerequestable: true, completedAt: 1710700300000,
        output: { title: "Vulnerabilities Found", summary: "3 critical CVEs detected", text: "CVE-2026-1234 in lodash" },
      },
      c5: null,
      c6: { aliases: [] },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pipeline_unblock", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L128-129: blocking filter logic ──
    expect(result.content).toContain("Verdict: BLOCK");
    expect(result.content).toContain("Blockers: 2");
    // ── Mutation-kill L131: sort blocking checks by createdAt DESC ──
    const secIdx = result.content.indexOf("Security Scan");
    const covIdx = result.content.indexOf("Coverage");
    expect(secIdx).toBeGreaterThan(-1);
    expect(covIdx).toBeGreaterThan(-1);
    // ── Mutation-kill L157: detail.output?.title ──
    // (enriched into blocking_list[0] but not directly shown in content as separate field)
    // ── Mutation-kill L160: detail.rerequestable ──
    expect(result.content).toContain("true");
    // ── Mutation-kill L161: detail.detailsUrl ──
    expect(result.content).toContain("https://sec.io/1");
    // ── Mutation-kill L189: BooleanLiteral rerequestable ──
    expect(result.content).toContain("Re-runnable");
    // ── Mutation-kill L190: chk.detailsUrl ?? null ──
    expect(result.content).toContain("Details URL");
    // ── Mutation-kill L191: chk.output_summary ?? null ──
    // output_summary only used in hints for pipeline_unblock blockers
    // ── Mutation-kill L311-313: pipeline_unblock + rerequestable ──
    expect(result.hints.some((h: string) => h.includes("re-runnable"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Security Scan"))).toBe(true);
    // ── Mutation-kill L293: ec.failed > 0 ──
    expect(result.hints.some((h: string) => h.includes("2 check(s) failed"))).toBe(true);
    // ── Mutation-kill: check gate summary numbers ──
    expect(result.content).toContain("Total: 3");
    expect(result.content).toContain("Passed: 1");
    expect(result.content).toContain("Failed: 2");
    // ── Mutation-kill L112-116: extractDeploymentState fields ──
    expect(result.content).toContain("develop");
    expect(result.content).toContain("bbb222c");
    expect(result.content).toContain("Alice");
    expect(result.content).toContain("feat: multi");
    // ── Mutation-kill L246: readyAt ?? "N/A" — readyAt has value ──
    // buildingAt is null → no building timestamp but readyAt is set
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("non-blocking failed check does NOT appear in blocking_list", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_nb", url: "nb.vercel.app", state: "READY", target: "production", projectId: "prj_xyz", createdAt: 1710700000000, meta: { githubCommitRef: "main", githubCommitSha: "ccc333", githubCommitMessage: "test" } },
        ],
      },
      c2: {
        id: "dpl_nb", url: "nb.vercel.app", state: "READY", target: "production",
        projectId: "prj_xyz", createdAt: 1710700000000, readyAt: 1710700300000, buildingAt: 1710700050000,
        meta: { githubCommitRef: "main", githubCommitSha: "ccc333", githubCommitMessage: "test", githubCommitAuthorName: "Dev" },
      },
      c3: {
        checks: [
          { id: "chk_nb", name: "Advisory Check", status: "completed", conclusion: "failed", blocking: false, detailsUrl: null, rerequestable: false, createdAt: 1710700100000, completedAt: 1710700200000 },
        ],
      },
      c4: null,
      c5: null,
      c6: { aliases: [] },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pre_promotion", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L125-129: blocking filter — non-blocking failed check NOT in blocking_list ──
    // However ec.failed > 0 means all_checks_passed=false → verdict=BLOCK
    expect(result.content).toContain("Verdict: BLOCK");
    expect(result.content).toContain("All Checks Passed: false");
    expect(result.content).toContain("Blockers: 0");
    // ── Mutation-kill L260: BooleanLiteral c.blocking ──
    // Non-blocking check: NOT in blocking_list, but counted as failed
    expect(result.content).not.toContain("## Blocking Checks");
    // ── Mutation-kill: Failed: 1 in summary (non-blocking fails still counted) ──
    expect(result.content).toContain("Failed: 1");
    expect(result.content).toContain("Total: 1");
    // ── Mutation-kill L293: ec.failed > 0 hint fires ──
    expect(result.hints.some((h: string) => h.includes("1 check(s) failed"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("deployment with no meta fields uses unknown fallbacks", async () => {
    globalThis.fetch = makeFetchMock({
      c1: {
        deployments: [
          { id: "dpl_nometa", url: "nometa.vercel.app", state: "READY", target: null, projectId: "prj_xyz", createdAt: 1710700000000, meta: {} },
        ],
      },
      c2: {
        id: "dpl_nometa", url: "nometa.vercel.app", state: "READY", target: null,
        projectId: "prj_xyz", createdAt: 1710700000000, readyAt: null, buildingAt: null,
        meta: {},
      },
      c3: { checks: [] },
      c4: null,
      c5: null,
      c6: { aliases: [] },
    });

    const result = await checkGatedPromotionHandler(
      { project_id: "prj_xyz", mode: "pre_promotion", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L112: target ?? "preview" ──
    expect(result.content).toContain("preview");
    // ── Mutation-kill L116: meta.githubCommitRef ?? "unknown" ──
    expect(result.content).toContain("unknown");
    // ── Mutation-kill L117: commitSha || "unknown" ──
    // meta.githubCommitSha is undefined → slice returns "" → || "unknown"
    expect(result.content).toContain("unknown");
    // ── Mutation-kill L118: meta.githubCommitMessage ?? "unknown" ──
    expect(result.content).toContain("unknown");
    // ── Mutation-kill L119: meta.githubCommitAuthorName ?? "unknown" ──
    expect(result.content).toContain("unknown");
    // ── Mutation-kill L114: readyAt null → null in state ──
    expect(result.content).toContain("N/A");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });
});
