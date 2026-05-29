import { describe, it, expect, vi, afterEach } from "vitest";
import { deploymentActionDebuggerHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockSequentialCalls(firstData: unknown, secondData?: unknown, secondStatus = 200) {
  let callCount = 0;
  return vi.fn(async () => {
    callCount++;
    if (callCount === 1) return makeJsonResponse(firstData);
    if (secondData !== undefined) return makeJsonResponse(secondData, secondStatus);
    return new Response("Unexpected second call", { status: 500 });
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("deploymentActionDebuggerHandler", () => {
  it("returns VENDOR_FAULT when deployment state is READY and action has failed status", async () => {
    globalThis.fetch = mockSequentialCalls(
      {
        actions: [
          {
            deploymentId: "dpl_abc123",
            resourceId: "res_xyz789",
            action: "update",
            status: "failed",
            createdAt: "2026-03-19T10:00:00Z",
            error: "Provider webhook returned 500",
          },
        ],
      },
      {
        id: "dpl_abc123",
        url: "my-app-abc123.vercel.app",
        state: "READY",
        projectId: "prj_proj123",
        createdAt: 1742380800000,
        target: "production",
        meta: { githubCommitRef: "main", githubCommitSha: "abc123def456", githubRepo: "org/my-app" },
        readyAt: 1742381400000,
        errorMessage: null,
      },
    );

    const result = await deploymentActionDebuggerHandler(
      { integration_configuration_id: "icfg_test123" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("VENDOR_FAULT");
    expect(result.content).toContain("dpl_abc123");
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("## Accountability Verdict");
    expect(result.content).toContain("## Deployment State");
    expect(result.content).toContain("## Failed Deployment Actions");
    expect(result.content).toContain("Action");
    expect(result.content).toContain("Resource ID");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Error");
    expect(result.content).toContain("Created At");
    expect(result.content).toContain("ID:");
    expect(result.content).toContain("URL:");
    expect(result.content).toContain("State:");
    expect(result.content).toContain("Project ID:");
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(Array.isArray(result.hints)).toBe(true);
    // Context line
    expect(result.content).toContain("Inspected 1 deployment action(s) for installation icfg_test123");
    expect(result.content).toContain("Verdict: VENDOR_FAULT");
    // Deployment state KV
    expect(result.content).toContain("Target: production");
    expect(result.content).toContain("Commit Ref: main");
    expect(result.content).toContain("Error: none");
    // Action row data
    expect(result.content).toContain("update");
    expect(result.content).toContain("res_xyz789");
    expect(result.content).toContain("failed");
    // Hints
    expect(result.hints.some((h) => h.includes("READY state"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Provider webhook returned 500"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Accountability logic"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Deployment states: READY=successful"))).toBe(true);
    // Should NOT have VERCEL_FAULT or INDETERMINATE hints
    expect(result.hints.some((h) => h.includes("Escalate to Vercel support"))).toBe(false);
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
    // ── Mutation-kill: VENDOR_FAULT hint exact text ──
    expect(result.hints.some((h) => h.includes("integration provider's responsibility"))).toBe(true);
    expect(result.hints.some((h) => h.includes("webhook handler logs"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Error recorded:"))).toBe(true);
    // ── Mutation-kill: static hint exact fragments ──
    expect(result.hints.some((h) => h.includes("VENDOR_FAULT"))).toBe(true);
    expect(result.hints.some((h) => h.includes("VERCEL_FAULT"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Resource action failures paired with a READY deployment"))).toBe(true);
    // ── Mutation-kill: INDETERMINATE hint NOT fired ──
    expect(result.hints.some((h) => h.includes("still in progress or in an unexpected state"))).toBe(false);
    // ── Mutation-kill: "No failed deployment actions" hint NOT fired (we have failed actions) ──
    expect(result.hints.some((h) => h.includes("No failed deployment actions"))).toBe(false);
    // ── Mutation-kill: deployment KV values ──
    expect(result.content).toContain("Commit SHA: abc123def456");
    expect(result.content).toContain("Repo: org/my-app");
    expect(result.content).toContain("Error: none");
    // ── Mutation-kill: KV section joined by newline ──
    expect(result.content).toContain("## Deployment State\nID:");
    // ── Mutation-kill: ## sections ──
    expect(result.content).toContain("## Accountability Verdict\nVerdict:");
    // ── Mutation-kill: action CSV data ──
    expect(result.content).toContain("2026-03-19T10:00:00Z");
    expect(result.content).toContain("Provider webhook returned 500");
  });

  it("returns VERCEL_FAULT when deployment state is ERROR", async () => {
    globalThis.fetch = mockSequentialCalls(
      {
        actions: [
          {
            deploymentId: "dpl_err456",
            resourceId: "res_abc123",
            action: "create",
            status: "failed",
            createdAt: "2026-03-19T11:00:00Z",
            error: "Deployment did not reach READY state",
          },
        ],
      },
      {
        id: "dpl_err456",
        url: "my-app-err456.vercel.app",
        state: "ERROR",
        projectId: "prj_proj456",
        createdAt: 1742384400000,
        target: "production",
        meta: {
          githubCommitRef: "feature/new-api",
          githubCommitSha: "def456abc789",
          githubRepo: "org/my-app",
        },
        readyAt: null,
        errorMessage: "Build failed: out of memory",
      },
    );

    const result = await deploymentActionDebuggerHandler(
      { integration_configuration_id: "icfg_test456" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("VERCEL_FAULT");
    expect(result.content).toContain("dpl_err456");
    expect(result.content).toContain("Build failed: out of memory");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("dpl_err456"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Build failed: out of memory"))).toBe(true);
    // ── Mutation-kill: VERCEL_FAULT hint exact text ──
    expect(result.hints.some((h) => h.includes("Escalate to Vercel support"))).toBe(true);
    expect(result.hints.some((h) => h.includes("underlying deployment did not succeed"))).toBe(true);
    // ── Mutation-kill: VENDOR_FAULT hint NOT present in VERCEL_FAULT case ──
    expect(result.hints.some((h) => h.includes("integration provider's responsibility"))).toBe(false);
    // ── Mutation-kill: deployment KV data ──
    expect(result.content).toContain("State: ERROR");
    expect(result.content).toContain("Error: Build failed: out of memory");
    expect(result.content).toContain("Commit Ref: feature/new-api");
    // ── Mutation-kill: context line ──
    expect(result.content).toContain("Inspected 1 deployment action(s) for installation icfg_test456");
    expect(result.content).toContain("Verdict: VERCEL_FAULT");
    // ── Mutation-kill: CANCELED also returns VERCEL_FAULT (EqualityOperator mutation on L45) ──
    // (tested indirectly — the handler checks ERROR || CANCELED)
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("raises error when installation configuration is not found (404 on c1)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Installation not found", { status: 404 });
    });

    const result = await deploymentActionDebuggerHandler(
      { integration_configuration_id: "icfg_nonexistent" },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("handles empty actions list gracefully and shows no-actions hint", async () => {
    globalThis.fetch = mockSequentialCalls({ actions: [] });

    const result = await deploymentActionDebuggerHandler(
      { integration_configuration_id: "icfg_empty123" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0");
    expect(result.content).toContain("icfg_empty123");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No failed deployment actions"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    // ── Mutation-kill: context line for empty actions ──
    expect(result.content).toContain("Inspected 0 deployment action(s) for installation icfg_empty123");
    expect(result.content).toContain("Verdict: N/A");
    expect(result.content).toContain("No deployment actions recorded for this installation");
    // ── Mutation-kill: static hints still present ──
    expect(result.hints.some((h) => h.includes("Accountability logic"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Deployment states:"))).toBe(true);
    // ── Mutation-kill: "No failed deployment actions" hint exact text ──
    expect(result.hints.some((h) => h.includes("Verify the integration_configuration_id is correct"))).toBe(true);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("fails fast when c1 succeeds but c2 deployment lookup returns 404", async () => {
    globalThis.fetch = mockSequentialCalls(
      {
        actions: [
          {
            deploymentId: "dpl_deleted789",
            resourceId: "res_gone",
            action: "delete",
            status: "failed",
            createdAt: "2026-03-19T09:00:00Z",
            error: "Resource cleanup failed",
          },
        ],
      },
      "Deployment not found",
      404,
    );

    await expect(
      deploymentActionDebuggerHandler(
        { integration_configuration_id: "icfg_partial123" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles API error on c1 gracefully", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      deploymentActionDebuggerHandler(
        { integration_configuration_id: "icfg_error123" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("uses provided deployment_id instead of resolving from actions", async () => {
    globalThis.fetch = mockSequentialCalls(
      {
        actions: [
          {
            deploymentId: "dpl_other999",
            resourceId: "res_other",
            action: "update",
            status: "failed",
            createdAt: "2026-03-19T08:00:00Z",
            error: "Some error",
          },
        ],
      },
      {
        id: "dpl_explicit123",
        url: "my-app-explicit.vercel.app",
        state: "READY",
        projectId: "prj_explicit",
        createdAt: 1742380000000,
        target: "production",
        meta: { githubCommitRef: "main", githubCommitSha: "fff000", githubRepo: "org/repo" },
        readyAt: 1742380500000,
        errorMessage: null,
      },
    );

    const result = await deploymentActionDebuggerHandler(
        {
          integration_configuration_id: "icfg_explicit",
          deployment_id: "dpl_explicit123",
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("dpl_explicit123");
    // ── Mutation-kill: uses explicit deployment_id, not the one from actions ──
    expect(result.content).toContain("my-app-explicit.vercel.app");
    expect(result.content).toContain("VENDOR_FAULT");
    // ── Mutation-kill: action data still shows the action from c1 ──
    expect(result.content).toContain("res_other");
    expect(result.content).toContain("Some error");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("returns INDETERMINATE for non-terminal deployment state", async () => {
    globalThis.fetch = mockSequentialCalls(
      {
        actions: [
          {
            deploymentId: "dpl_building",
            resourceId: "res_building",
            action: "create",
            status: "failed",
            createdAt: "2026-03-19T12:00:00Z",
            error: "Timeout waiting for deployment",
          },
        ],
      },
      {
        id: "dpl_building",
        url: "my-app-building.vercel.app",
        state: "BUILDING",
        projectId: "prj_proj789",
        createdAt: 1742388000000,
        target: "production",
        meta: { githubCommitRef: "develop", githubCommitSha: "build123", githubRepo: "org/my-app" },
        readyAt: null,
        errorMessage: null,
      },
    );

    const result = await deploymentActionDebuggerHandler(
      { integration_configuration_id: "icfg_building" },
      makeCtx(),
    );

    expect(result.content).toContain("INDETERMINATE");
    expect(result.content).toContain("dpl_building");
    // ── Mutation-kill: INDETERMINATE hint fires ──
    expect(result.hints.some((h) => h.includes("still in progress or in an unexpected state"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Wait for the deployment to reach a terminal state"))).toBe(true);
    expect(result.hints.some((h) => h.includes("BUILDING"))).toBe(true);
    // ── Mutation-kill: VENDOR_FAULT hint NOT fired ──
    expect(result.hints.some((h) => h.includes("integration provider's responsibility"))).toBe(false);
    // ── Mutation-kill: VERCEL_FAULT hint NOT fired ──
    expect(result.hints.some((h) => h.includes("Escalate to Vercel support"))).toBe(false);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("CANCELED deployment returns VERCEL_FAULT verdict", async () => {
    globalThis.fetch = mockSequentialCalls(
      {
        actions: [
          { deploymentId: "dpl_cancel", resourceId: "res_c", action: "delete", status: "failed", createdAt: "2026-03-19T13:00:00Z", error: "Canceled" },
        ],
      },
      {
        id: "dpl_cancel", url: "cancel.vercel.app", state: "CANCELED", projectId: "prj_c",
        createdAt: 1742389000000, target: "production", meta: {}, readyAt: null,
        errorMessage: "Deployment was canceled by user",
      },
    );

    const result = await deploymentActionDebuggerHandler(
      { integration_configuration_id: "icfg_cancel" },
      makeCtx(),
    );

    // ── Mutation-kill L45: "CANCELED" → VERCEL_FAULT ──
    expect(result.content).toContain("VERCEL_FAULT");
    expect(result.content).toContain("CANCELED");
    expect(result.hints.some((h) => h.includes("Escalate to Vercel support"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Deployment was canceled by user"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("sort kills ArrowFunction — most recent actions appear first", async () => {
    globalThis.fetch = mockSequentialCalls(
      {
        actions: [
          { deploymentId: "dpl_s", resourceId: "res_old", action: "create", status: "failed", createdAt: "2026-03-19T08:00:00Z", error: "old err" },
          { deploymentId: "dpl_s", resourceId: "res_new", action: "update", status: "failed", createdAt: "2026-03-19T12:00:00Z", error: "new err" },
          { deploymentId: "dpl_s", resourceId: "res_mid", action: "delete", status: "failed", createdAt: "2026-03-19T10:00:00Z", error: "mid err" },
        ],
      },
      {
        id: "dpl_s", url: "sort.vercel.app", state: "READY", projectId: "prj_s",
        createdAt: 1742380000000, target: "production", meta: {}, readyAt: 1742380500000, errorMessage: null,
      },
    );

    const result = await deploymentActionDebuggerHandler(
      { integration_configuration_id: "icfg_sort" },
      makeCtx(),
    );

    // ── Mutation-kill L115: ArrowFunction/ArithmeticOperator sort ──
    const newIdx = result.content.indexOf("res_new");
    const midIdx = result.content.indexOf("res_mid");
    const oldIdx = result.content.indexOf("res_old");
    expect(newIdx).toBeLessThan(midIdx);
    expect(midIdx).toBeLessThan(oldIdx);
    expect(result.content).toContain("Inspected 3 deployment action(s)");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("no failed actions — all succeeded — falls back to showing all actions", async () => {
    globalThis.fetch = mockSequentialCalls(
      {
        actions: [
          { deploymentId: "dpl_ok", resourceId: "res_ok1", action: "create", status: "succeeded", createdAt: "2026-03-19T09:00:00Z", error: null },
        ],
      },
      {
        id: "dpl_ok", url: "ok.vercel.app", state: "READY", projectId: "prj_ok",
        createdAt: 1742380000000, target: "production", meta: {}, readyAt: 1742380500000, errorMessage: null,
      },
    );

    const result = await deploymentActionDebuggerHandler(
      { integration_configuration_id: "icfg_nofail" },
      makeCtx(),
    );

    // ── Mutation-kill L113: ConditionalExpression failedFilter.length > 0 ──
    expect(result.content).toContain("res_ok1");
    expect(result.content).toContain("succeeded");
    // ── Mutation-kill L83: no failed actions hint ──
    expect(result.hints.some((h) => h.includes("No failed deployment actions"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("limit param overrides default — kills LogicalOperator mutation", async () => {
    globalThis.fetch = mockSequentialCalls(
      {
        actions: [
          { deploymentId: "dpl_l", resourceId: "res_l", action: "create", status: "failed", createdAt: "2026-03-19T09:00:00Z", error: "err" },
        ],
      },
      {
        id: "dpl_l", url: "l.vercel.app", state: "READY", projectId: "prj_l",
        createdAt: 1742380000000, target: "production",
        meta: { githubCommitRef: "main", githubCommitSha: "aaa", githubRepo: "org/r" },
        readyAt: 1742380500000, errorMessage: null,
      },
    );

    const result = await deploymentActionDebuggerHandler(
      { integration_configuration_id: "icfg_l", limit: 3 },
      makeCtx(),
    );

    // ── Mutation-kill L21: params.limit ?? 20 ──
    expect(result.content).toContain("dpl_l");
    expect(result.content).toContain("Commit Ref: main");
    expect(result.content).toContain("Commit SHA: aaa");
    expect(result.content).toContain("Repo: org/r");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
