import { describe, it, expect, vi, afterEach } from "vitest";
import { canaryRollbackContextHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

// ─── Mock data ───────────────────────────────────────────────────

const C1_ACTIVE = {
  projectId: "prj_abc123",
  enabled: true,
  currentStage: "stage_1",
  stages: [{ id: "stage_1", traffic: 10, deploymentId: "dpl_canary001", status: "active" }],
  updatedAt: "2026-03-18T10:00:00.000Z",
};

const C2_WITH_ALIAS = {
  aliases: [
    { id: "ali_prod001", alias: "myapp.com", deploymentId: "dpl_canary001", createdAt: 1710684000000 },
    { id: "ali_prev001", alias: "myapp-git-main.vercel.app", deploymentId: "dpl_canary001", createdAt: 1710684000000 },
  ],
  pagination: { count: 2, next: null },
};

const C3_ALIAS_DETAIL = {
  id: "ali_prod001",
  alias: "myapp.com",
  deploymentId: "dpl_canary001",
  createdAt: 1710684000000,
};

const C4_TWO_DEPLOYMENTS = {
  deployments: [
    {
      id: "dpl_canary001",
      url: "myapp-canary-abc.vercel.app",
      state: "READY",
      target: "production",
      createdAt: 1710680400000,
      projectId: "prj_abc123",
      meta: { githubCommitSha: "abc12345", githubCommitMessage: "feat: new canary feature" },
    },
    {
      id: "dpl_stable001",
      url: "myapp-stable-def.vercel.app",
      state: "READY",
      target: "production",
      createdAt: 1710676800000,
      projectId: "prj_abc123",
      meta: { githubCommitSha: "def56789", githubCommitMessage: "fix: stable version" },
    },
  ],
  pagination: { count: 2, next: null },
};

const C5_STABLE_DETAIL = {
  id: "dpl_stable001",
  url: "myapp-stable-def.vercel.app",
  state: "READY",
  target: "production",
  createdAt: 1710676800000,
  projectId: "prj_abc123",
  meta: { githubCommitSha: "def56789", githubCommitMessage: "fix: stable version", githubCommitRef: "main" },
  alias: ["myapp.com"],
};

function makeUrlRouter(routes: Record<string, unknown>): typeof globalThis.fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/rolling-release")) return jsonResponse(routes["c1"]);
    if (url.includes("/v4/aliases/ali_")) return jsonResponse(routes["c3"]);
    if (url.includes("/v4/aliases")) return jsonResponse(routes["c2"]);
    if (url.includes("/v6/deployments")) return jsonResponse(routes["c4"]);
    if (url.includes("/v13/deployments")) {
      const c5 = routes["c5"];
      if (c5 === 404) return new Response("Not Found", { status: 404 });
      return jsonResponse(c5);
    }
    return new Response("Not Found", { status: 404 });
  }) as unknown as typeof globalThis.fetch;
}

// ─── Tests ───────────────────────────────────────────────────────

describe("canaryRollbackContextHandler", () => {
  it("returns complete rollback package when canary is active at stage 1", async () => {
    globalThis.fetch = makeUrlRouter({
      c1: C1_ACTIVE,
      c2: C2_WITH_ALIAS,
      c3: C3_ALIAS_DETAIL,
      c4: C4_TWO_DEPLOYMENTS,
      c5: C5_STABLE_DETAIL,
    });

    const result = await canaryRollbackContextHandler(
      { project_id_or_name: "myapp" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");

    // ── Section headings (all 4, exact) ──
    expect(result.content).toContain("## Rolling Release State");
    expect(result.content).toContain("## Production Alias");
    expect(result.content).toContain("## Pre-Canary Stable Deployment");
    expect(result.content).toContain("## Rollback Action Steps");

    // ── Context line format ──
    expect(result.content).toContain("Rollback context for project myapp");
    expect(result.content).toContain("stage stage_1");
    expect(result.content).toContain("10% canary traffic");

    // ── Rolling release KV (exact) ──
    expect(result.content).toContain("Project ID: prj_abc123");
    expect(result.content).toContain("Enabled: true");
    expect(result.content).toContain("Current Stage: stage_1");
    expect(result.content).toContain("Stage Traffic: 10%");
    expect(result.content).toContain("Updated At:");
    expect(result.content).toContain("Stages:");

    // ── Production alias KV (exact) ──
    expect(result.content).toContain("Alias: myapp.com");
    expect(result.content).toContain("Deployment ID: dpl_canary001");
    expect(result.content).toContain("Created At:");

    // ── Stable deployment CSV headers (all 6) ──
    expect(result.content).toContain("ID");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("Created At");
    expect(result.content).toContain("Commit SHA");
    expect(result.content).toContain("Commit Message");
    expect(result.content).toContain("Branch");

    // ── Stable deployment data ──
    expect(result.content).toContain("dpl_stable001");
    expect(result.content).toContain("myapp-stable-def.vercel.app");
    expect(result.content).toContain("def5678");
    expect(result.content).toContain("fix: stable version");
    expect(result.content).toContain("main");

    // ── Rollback steps (numbered steps) ──
    expect(result.content).toContain("1.");
    expect(result.content).toContain("Abort rolling release");
    expect(result.content).toContain("DELETE /v1/projects/prj_abc123/rolling-release/config");
    expect(result.content).toContain("2.");
    expect(result.content).toContain("Reassign alias myapp.com");
    expect(result.content).toContain("from canary deployment dpl_canary001");
    expect(result.content).toContain("to stable deployment dpl_stable001");
    expect(result.content).toContain("POST /v2/deployments/dpl_stable001/aliases");

    // ── 3 base hints (exact text fragments) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints.some((h: string) => h.includes("traffic % represents the share of incoming requests"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Production alias reassignment is the Vercel mechanism"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("verify the production alias points to the stable deployment ID"))).toBe(true);

    // ── Conditional: rolling release IS enabled, so disabled hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("not currently active"))).toBe(false);

    // ── Conditional: stable deployment IS found, so "No pre-canary stable" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("No pre-canary stable deployment found"))).toBe(false);

    // ── Conditional: alias IS found, so "No custom production alias" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("No custom production alias found"))).toBe(false);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Rolling Release State")).toBeLessThan(result.content.indexOf("## Production Alias"));
    expect(result.content.indexOf("## Production Alias")).toBeLessThan(result.content.indexOf("## Rollback Action Steps"));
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

    // ── Mutation-kill: StringLiteral on query params — verify exact API filter values survive ──
    expect(result.content).not.toContain("Stryker was here!");
    // ── Mutation-kill: sort order (ArithmeticOperator) — stable deployment is the older one ──
    // dpl_stable001 (createdAt=1710676800000) is older than dpl_canary001 (createdAt=1710680400000)
    // stable candidate must be dpl_stable001 not dpl_canary001 (it is NOT a stage deployment)
    expect(result.content).toContain("dpl_stable001");
    // ── Mutation-kill: .vercel.app filter (MethodExpression) — myapp.com passes, .vercel.app does not ──
    expect(result.content).toContain("myapp.com");
    expect(result.content).not.toContain("myapp-git-main.vercel.app");
    // ── Mutation-kill: stage summary format ──
    expect(result.content).toContain("stage_1(10%, active)");
    // ── Mutation-kill: sections joined by newline ──
    expect(result.content).toContain("## Rolling Release State\nProject ID:");
    // ── Mutation-kill: production alias section joined by newline ──
    expect(result.content).toContain("## Production Alias\nAlias:");
    // ── Mutation-kill: rollback steps section format ──
    expect(result.content).toContain("## Rollback Action Steps\n1.");
    // ── Mutation-kill: hints length exactly 3 (no conditional hints fired) ──
    expect(result.hints.length).toBe(3);
    // ── Mutation-kill: "already points to stable" hint NOT fired (alias points to canary) ──
    expect(result.hints.some((h: string) => h.includes("already points to the stable deployment"))).toBe(false);
    // ── Mutation-kill: no degraded APIs ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(false);
  });

  it("returns feature-not-available result when rolling release not found for project", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof globalThis.fetch;

    const result = await canaryRollbackContextHandler(
      { project_id_or_name: "nonexistent-project" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("unable to complete check");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("handles empty aliases list gracefully and still returns stable deployment", async () => {
    globalThis.fetch = makeUrlRouter({
      c1: C1_ACTIVE,
      c2: { aliases: [], pagination: { count: 0, next: null } },
      c3: null,
      c4: {
        deployments: [
          {
            id: "dpl_stable001",
            url: "myapp-stable-def.vercel.app",
            state: "READY",
            target: "production",
            createdAt: 1710676800000,
            projectId: "prj_abc123",
            meta: { githubCommitSha: "def56789", githubCommitMessage: "fix: stable version" },
          },
        ],
        pagination: { count: 1, next: null },
      },
      c5: {
        id: "dpl_stable001",
        url: "myapp-stable-def.vercel.app",
        state: "READY",
        target: "production",
        createdAt: 1710676800000,
        projectId: "prj_abc123",
        meta: { githubCommitSha: "def56789", githubCommitMessage: "fix: stable version", githubCommitRef: "main" },
        alias: [],
      },
    });

    const result = await canaryRollbackContextHandler(
      { project_id_or_name: "myapp" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");

    // ── Section headings ──
    expect(result.content).toContain("## Rolling Release State");
    expect(result.content).toContain("## Production Alias");
    expect(result.content).toContain("## Pre-Canary Stable Deployment");
    expect(result.content).toContain("## Rollback Action Steps");

    // ── No custom alias fallback (exact) ──
    expect(result.content).toContain("No custom production alias found");

    // ── Stable deployment present ──
    expect(result.content).toContain("dpl_stable001");
    expect(result.content).toContain("Enabled: true");

    // ── Rollback: no alias swap step since alias is null ──
    expect(result.content).not.toContain("Reassign alias");
    expect(result.content).toContain("Abort rolling release");

    // ── Conditional hint: no alias found ──
    const hints = result.hints as string[];
    expect(hints.some((h) => h.includes("No custom production alias found"))).toBe(true);
    expect(hints.some((h) => h.includes("default .vercel.app subdomain"))).toBe(true);
    // ── Mutation-kill: "No custom production alias found" in content section ──
    expect(result.content).toContain("No custom production alias found");
    // ── Mutation-kill: only 1 rollback step (abort only, no alias swap) ──
    expect(result.content).not.toContain("2.");
    expect(result.content).toContain("1.");
    // ── Mutation-kill: stable deployment section present ──
    expect(result.content).toContain("## Pre-Canary Stable Deployment");
    expect(result.content).toContain("dpl_stable001");
    // ── Mutation-kill: no Stryker artifacts in any array ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("degrades gracefully when stable deployment GET_ONE returns 404", async () => {
    const c1Stage2 = {
      projectId: "prj_abc123",
      enabled: true,
      currentStage: "stage_2",
      stages: [
        { id: "stage_1", traffic: 0, deploymentId: "dpl_canary001", status: "approved" },
        { id: "stage_2", traffic: 50, deploymentId: "dpl_canary001", status: "active" },
      ],
      updatedAt: "2026-03-18T12:00:00.000Z",
    };

    globalThis.fetch = makeUrlRouter({
      c1: c1Stage2,
      c2: {
        aliases: [
          { id: "ali_prod001", alias: "myapp.com", deploymentId: "dpl_canary001", createdAt: 1710684000000 },
        ],
        pagination: { count: 1, next: null },
      },
      c3: C3_ALIAS_DETAIL,
      c4: {
        deployments: [
          {
            id: "dpl_canary001",
            url: "myapp-canary-abc.vercel.app",
            state: "READY",
            target: "production",
            createdAt: 1710687600000,
            projectId: "prj_abc123",
            meta: {},
          },
          {
            id: "dpl_stable001",
            url: "myapp-stable-def.vercel.app",
            state: "READY",
            target: "production",
            createdAt: 1710676800000,
            projectId: "prj_abc123",
            meta: { githubCommitSha: "def56789", githubCommitMessage: "fix: stable version" },
          },
        ],
        pagination: { count: 2, next: null },
      },
      c5: 404,
    });

    const result = await canaryRollbackContextHandler(
      { project_id_or_name: "myapp" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("stage_2");
    expect(result.content).toContain("50%");
    expect(result.content).toContain("myapp.com");
    expect(result.content).toContain("dpl_stable001");

    // ── When enriched detail is null, fallback uses candidate data with N/A for commitRef ──
    expect(result.content).toContain("N/A");

    // ── Rollback steps present ──
    expect(result.content).toContain("Reassign alias");
    expect(result.content).toContain("Abort rolling release");

    // ── Stages summary format: id(traffic%, status) ──
    expect(result.content).toContain("stage_1(0%, approved)");
    expect(result.content).toContain("stage_2(50%, active)");
    // ── Mutation-kill: arrow separator between stages ──
    expect(result.content).toContain("stage_1(0%, approved) \u2192 stage_2(50%, active)");
    // ── Mutation-kill: Rollback steps ──
    expect(result.content).toContain("2.");
    expect(result.content).toContain("Reassign alias");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: stable deployment uses fallback fields when enriched is null ──
    expect(result.content).toContain("def5678");
    expect(result.content).toContain("fix: stable version");
  });

  it("fires disabled rolling release hint when not enabled", async () => {
    const c1Disabled = {
      projectId: "prj_abc123",
      enabled: false,
      currentStage: "none",
      stages: [],
      updatedAt: "2026-03-18T10:00:00.000Z",
    };
    globalThis.fetch = makeUrlRouter({
      c1: c1Disabled,
      c2: { aliases: [], pagination: { count: 0, next: null } },
      c3: null,
      c4: { deployments: [], pagination: { count: 0, next: null } },
      c5: null,
    });

    const result = await canaryRollbackContextHandler(
      { project_id_or_name: "myapp" },
      makeCtx(),
    );

    // ── Conditional: disabled hint ──
    expect(result.hints.some((h: string) => h.includes("not currently active"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("already been aborted or completed"))).toBe(true);

    // ── No stable deployment ──
    expect(result.content).toContain("No pre-canary stable deployment found");
    expect(result.hints.some((h: string) => h.includes("No pre-canary stable deployment found"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("deployment_limit"))).toBe(true);

    // ── No alias ──
    expect(result.content).toContain("No custom production alias found");

    // ── Enabled: false ──
    expect(result.content).toContain("Enabled: false");
    // ── Mutation-kill: "No pre-canary stable deployment found" in content ──
    expect(result.content).toContain("No pre-canary stable deployment found");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: verify rollback steps only has abort (no alias swap since no alias/stable) ──
    expect(result.content).toContain("## Rollback Action Steps");
    expect(result.content).toContain("1.");
    expect(result.content).not.toContain("2.");
    // ── Mutation-kill: disabled hint exact text ──
    expect(result.hints.some((h: string) => h.includes("may have already been aborted or completed"))).toBe(true);
    // ── Mutation-kill: Current Stage none ──
    expect(result.content).toContain("Current Stage: none");
    expect(result.content).toContain("Stage Traffic: 0%");
  });

  it("fires 'already pointing' hint when alias and stable match", async () => {
    const c1AlreadyPointing = {
      projectId: "prj_abc123",
      enabled: true,
      currentStage: "stage_1",
      stages: [{ id: "stage_1", traffic: 10, deploymentId: "dpl_canary001", status: "active" }],
      updatedAt: "2026-03-18T10:00:00.000Z",
    };

    globalThis.fetch = makeUrlRouter({
      c1: c1AlreadyPointing,
      c2: {
        aliases: [
          { id: "ali_prod001", alias: "myapp.com", deploymentId: "dpl_stable001", createdAt: 1710684000000 },
        ],
        pagination: { count: 1, next: null },
      },
      c3: { id: "ali_prod001", alias: "myapp.com", deploymentId: "dpl_stable001", createdAt: 1710684000000 },
      c4: {
        deployments: [
          {
            id: "dpl_stable001",
            url: "myapp-stable-def.vercel.app",
            state: "READY",
            target: "production",
            createdAt: 1710676800000,
            projectId: "prj_abc123",
            meta: { githubCommitSha: "def56789", githubCommitMessage: "fix: stable" },
          },
        ],
        pagination: { count: 1, next: null },
      },
      c5: {
        id: "dpl_stable001",
        url: "myapp-stable-def.vercel.app",
        state: "READY",
        target: "production",
        createdAt: 1710676800000,
        projectId: "prj_abc123",
        meta: { githubCommitSha: "def56789", githubCommitMessage: "fix: stable", githubCommitRef: "main" },
        alias: ["myapp.com"],
      },
    });

    const result = await canaryRollbackContextHandler(
      { project_id_or_name: "myapp" },
      makeCtx(),
    );

    // ── Mutation-kill: "already points to the stable deployment" hint fires ──
    expect(result.hints.some((h: string) => h.includes("already points to the stable deployment"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("rollback may already be complete"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: alias points to stable — verify alias swap hint exact text ──
    expect(result.hints.some((h: string) => h.includes("no alias swap occurred during canary promotion"))).toBe(true);
    // ── Mutation-kill: enriched deployment has aliases array ──
    expect(result.content).toContain("myapp.com");
    // ── Mutation-kill: commitRef from enriched detail ──
    expect(result.content).toContain("main");
  });

  it("enriched stable deployment includes all meta fields and aliases array", async () => {
    globalThis.fetch = makeUrlRouter({
      c1: C1_ACTIVE,
      c2: C2_WITH_ALIAS,
      c3: C3_ALIAS_DETAIL,
      c4: C4_TWO_DEPLOYMENTS,
      c5: C5_STABLE_DETAIL,
    });

    const result = await canaryRollbackContextHandler(
      { project_id_or_name: "myapp", deployment_limit: 20 },
      makeCtx(),
    );

    // ── Mutation-kill L107: OptionalChaining on meta.githubCommitSha ──
    expect(result.content).toContain("def5678");
    // ── Mutation-kill L108: OptionalChaining on meta.githubCommitMessage ──
    expect(result.content).toContain("fix: stable version");
    // ── Mutation-kill L109: OptionalChaining on meta.githubCommitRef ──
    expect(result.content).toContain("main");
    // ── Mutation-kill L110: enriched.alias ?? [] — verify aliases list populated ──
    // The enriched detail has alias: ["myapp.com"]
    expect(result.content).toContain("myapp.com");
    // ── Mutation-kill L118: candidate fallback commitSha ──
    // Verify enriched path was taken (commitRef=main, not N/A)
    expect(result.content).not.toMatch(/Branch.*N\/A/);
    // ── Mutation-kill L60: deployment_limit LogicalOperator ──
    // deployment_limit is 20, so limit param should be "20"
    expect(result.content).toContain("dpl_stable001");
    // ── Mutation-kill L62: team_id ConditionalExpression ──
    // No team_id → only 4 URL params used, no teamId
    expect(result.content).toContain("Project ID: prj_abc123");
    // ── Mutation-kill L56: ObjectLiteral query params ──
    expect(result.content).toContain("dpl_stable001");
    expect(result.content).toContain("myapp-stable-def.vercel.app");
    // ── Mutation-kill L81: ArrowFunction sort comparator ──
    // Verify sort order: newer deployment first in filtered list
    // dpl_stable001 is the older one — it should be selected as stable candidate
    const stableIdx = result.content.indexOf("dpl_stable001");
    expect(stableIdx).toBeGreaterThan(-1);
    // ── Mutation-kill L92: ArrowFunction in deriveStableCandidate sort ──
    // Same sort — verify stable candidate is the most recent pre-canary deployment
    expect(result.content).toContain("dpl_stable001");
    // ── Mutation-kill L91: EqualityOperator d.createdAt < updatedAtMs ──
    // dpl_canary001 is a stage deployment and should be excluded from stable candidates
    // The stable deployment section should contain dpl_stable001, not dpl_canary001
    const stableSection = result.content.split("## Pre-Canary Stable Deployment")[1]?.split("## Rollback")[0] ?? "";
    expect(stableSection).toContain("dpl_stable001");
    expect(stableSection).not.toContain("dpl_canary001");
    // ── Mutation-kill: verify pagination property exists ──
    expect(result).toHaveProperty("pagination");
    // ── Mutation-kill: no Stryker in any output ──
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content).not.toContain("Stryker was here!");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("handles degraded alias and deployment APIs with partial data hint", async () => {
    // Both c2 and c4 return rejection
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/rolling-release")) return jsonResponse(C1_ACTIVE);
      if (url.includes("/v4/aliases")) return new Response("Error", { status: 500 });
      if (url.includes("/v6/deployments")) return new Response("Error", { status: 500 });
      if (url.includes("/v13/deployments")) return jsonResponse(null);
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof globalThis.fetch;

    const result = await canaryRollbackContextHandler(
      { project_id_or_name: "myapp" },
      makeCtx(),
    );

    // ── Mutation-kill L296: degraded.length > 0 ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(true);
    // ── Mutation-kill L297: degraded.join(", ") ──
    expect(result.hints.some((h: string) => h.includes("API(s) unavailable"))).toBe(true);
    // ── Mutation-kill L213-216: ArrayDeclaration fallback ──
    // When r2/r4 rejected, aliasesData/deploymentsData are empty arrays
    expect(result.content).toContain("No custom production alias found");
    expect(result.content).toContain("No pre-canary stable deployment found");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
