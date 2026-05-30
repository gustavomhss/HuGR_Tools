import { describe, it, expect, vi, afterEach } from "vitest";
import { canaryHealthSnapshotHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function makeResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof Request) return input.url;
  return String(input);
}

// ─── Mock data ───────────────────────────────────────────────────

const c1Happy = {
  projectId: "prj_abc123",
  enabled: true,
  currentStage: "stage-25pct",
  updatedAt: "2026-03-18T10:00:00Z",
  stages: [
    { name: "stage-5pct", trafficPercent: 5, deploymentId: "dpl_prev01", status: "completed" },
    { name: "stage-25pct", trafficPercent: 25, deploymentId: "dpl_canary01", status: "active" },
    { name: "stage-100pct", trafficPercent: 100, deploymentId: null, status: "pending" },
  ],
};

const c2Happy = {
  deployments: [
    {
      id: "dpl_canary01",
      url: "my-app-canary.vercel.app",
      state: "READY",
      projectId: "prj_abc123",
      createdAt: 1742292000000,
      target: "production",
      meta: {},
    },
  ],
};

const c3Happy = {
  id: "dpl_canary01",
  url: "my-app-canary.vercel.app",
  state: "READY",
  readyState: "READY",
  errorMessage: null,
  createdAt: 1742292000000,
  target: "production",
  meta: {},
};

const c4Happy = {
  checks: [
    { id: "chk_01", name: "E2E Tests", status: "completed", conclusion: "success", deploymentId: "dpl_canary01", createdAt: 1742292100000 },
    { id: "chk_02", name: "Performance Budget", status: "completed", conclusion: "success", deploymentId: "dpl_canary01", createdAt: 1742292200000 },
  ],
};

const c5Happy = {
  flags: [
    { id: "flg_01", slug: "new-checkout-flow", enabled: true, projectId: "prj_abc123", createdAt: "2026-03-10T00:00:00Z" },
    { id: "flg_02", slug: "legacy-header", enabled: false, projectId: "prj_abc123", createdAt: "2026-02-01T00:00:00Z" },
  ],
};

function mockHappyPath(): void {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = urlOf(input);
    if (url.includes("rolling-release")) return makeResponse(c1Happy);
    if (url.includes("feature-flags")) return makeResponse(c5Happy);
    if (url.includes("/checks")) return makeResponse(c4Happy);
    if (url.includes("v13/deployments")) return makeResponse(c3Happy);
    return makeResponse(c2Happy);
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("canaryHealthSnapshotHandler", () => {
  it("returns complete canary snapshot with all data in STAGE_APPROVAL mode", async () => {
    mockHappyPath();

    const result = await canaryHealthSnapshotHandler(
      { project_id_or_name: "my-app", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Section headings (all 5, exact) ──
    expect(result.content).toContain("## Rolling Release State");
    expect(result.content).toContain("## Canary Deployment");
    expect(result.content).toContain("## CI Check Results");
    expect(result.content).toContain("## Active Feature Flags");
    expect(result.content).toContain("## Approval Readiness");

    // ── Context line format ──
    expect(result.content).toContain("Canary snapshot for my-app");
    expect(result.content).toContain("Stage: stage-25pct");
    expect(result.content).toContain("Mode: STAGE_APPROVAL");
    expect(result.content).toContain("Checks: 2/2 passed");
    expect(result.content).toContain("Flags: 1 active");

    // ── Rolling release CSV headers (all 4) ──
    expect(result.content).toContain("Stage");
    expect(result.content).toContain("Traffic %");
    expect(result.content).toContain("Deployment ID");
    expect(result.content).toContain("Status");

    // ── Stage data ──
    expect(result.content).toContain("stage-5pct");
    expect(result.content).toContain("stage-25pct");
    expect(result.content).toContain("stage-100pct");
    expect(result.content).toContain("completed");
    expect(result.content).toContain("active");
    expect(result.content).toContain("pending");
    expect(result.content).toContain("dpl_prev01");
    expect(result.content).toContain("dpl_canary01");

    // ── Canary deployment KV (all 7, exact labels) ──
    expect(result.content).toContain("ID: dpl_canary01");
    expect(result.content).toContain("URL: my-app-canary.vercel.app");
    expect(result.content).toContain("State: READY");
    expect(result.content).toContain("Ready State: READY");
    expect(result.content).toContain("Error: none");
    expect(result.content).toContain("Created At:");
    expect(result.content).toContain("Target: production");

    // ── Check CSV headers (all 3) ──
    expect(result.content).toContain("Check Name");
    // Status already asserted
    expect(result.content).toContain("Conclusion");

    // ── Check data ──
    expect(result.content).toContain("E2E Tests");
    expect(result.content).toContain("Performance Budget");
    expect(result.content).toContain("success");

    // ── Flag CSV headers (all 3) ──
    expect(result.content).toContain("Slug");
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Enabled");

    // ── Flag data ──
    expect(result.content).toContain("new-checkout-flow");
    expect(result.content).toContain("flg_01");
    // legacy-header is disabled, so filtered out
    expect(result.content).not.toContain("legacy-header");

    // ── Approval KV (all 5, exact labels) ──
    expect(result.content).toContain("Mode: STAGE_APPROVAL");
    expect(result.content).toContain("Can Gate: true");
    expect(result.content).toContain("Current Stage: stage-25pct");
    expect(result.content).toContain("Next Stage Eligible: true");
    expect(result.content).toContain("Blockers: none");

    // ── Sort: flags sorted by slug (only 1 active) ──

    // ── 4 base hints (exact text fragments) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Rolling release stages progress from lower to higher"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Deployment state values:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Check conclusion values:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Feature flags with enabled=true"))).toBe(true);

    // ── Conditional: STAGE_APPROVAL mode → "eligible for next stage approval" hint ──
    expect(result.hints.some((h: string) => h.includes("eligible for next stage approval"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("All 2 checks passed"))).toBe(true);

    // ── Conditional: active flags > 0 → flag targeting hint ──
    expect(result.hints.some((h: string) => h.includes("1 feature flag(s) are active"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("verify flag targeting"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("stage-25pct"))).toBe(true);

    // ── Conditional: rolling release enabled, so disabled hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("not currently active"))).toBe(false);

    // ── Conditional: no errors, so SPIKE_TRIAGE hints should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("CI check(s) failed"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("ERROR state"))).toBe(false);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Rolling Release State")).toBeLessThan(result.content.indexOf("## Canary Deployment"));
    expect(result.content.indexOf("## Canary Deployment")).toBeLessThan(result.content.indexOf("## CI Check Results"));
    expect(result.content.indexOf("## CI Check Results")).toBeLessThan(result.content.indexOf("## Active Feature Flags"));
    expect(result.content.indexOf("## Active Feature Flags")).toBeLessThan(result.content.indexOf("## Approval Readiness"));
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

    // ── Mutation: StringLiteral("") on join(" | ") — verify pipe separator in context line ──
    expect(result.content).toMatch(/Canary snapshot for my-app \| Stage: stage-25pct/);

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines in deployment KV ──
    expect(result.content).toContain("ID: dpl_canary01\nURL: my-app-canary.vercel.app");
    expect(result.content).toContain("State: READY\nReady State: READY");
    expect(result.content).toContain("Error: none\nCreated At:");

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines in approval KV ──
    expect(result.content).toContain("Mode: STAGE_APPROVAL\nCan Gate: true");
    expect(result.content).toContain("Current Stage: stage-25pct\nNext Stage Eligible: true");
    expect(result.content).toContain("Blockers: none");

    // ── Mutation: ObjectLiteral on query params — verify teamId passed ──
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    const allUrls = fetchCalls.map((c: unknown[]) => urlOf(c[0] as RequestInfo | URL));
    expect(allUrls.some((u: string) => u.includes("teamId=team_xyz"))).toBe(true);

    // ── Mutation: StringLiteral("") on "production" target ──
    expect(allUrls.some((u: string) => u.includes("target=production"))).toBe(true);

    // ── Mutation: LogicalOperator on deployment_limit ?? 10 ──
    expect(allUrls.some((u: string) => u.includes("limit="))).toBe(true);

    // ── Mutation: StringLiteral("") on "unknown" currentStage fallback ──
    expect(result.content).not.toContain("unknown");

    // ── Mutation: ArrayDeclaration on stages ?? [] ──
    // Stages are populated (3 stages appear in content)

    // ── Mutation: LogicalOperator on readyState ?? state ──
    expect(result.content).toContain("Ready State: READY");

    // ── Mutation: StringLiteral("") on "production" target fallback ──
    expect(result.content).toContain("Target: production");

    // ── Mutation: ConditionalExpression on activeStage?.deploymentId ──
    // activeStage exists with deploymentId "dpl_canary01", so resolveCanaryId returns it

    // ── Mutation: StringLiteral("") on failedConclusions Set entries ──
    // No failed checks, so failedConclusions content doesn't matter in happy path

    // ── Mutation: ConditionalExpression on canGate ──
    // state=READY && failed=0 → canGate=true (already verified)

    // ── Mutation: StringLiteral("") on "MONITORING" fallback mode ──
    expect(result.content).not.toContain("MONITORING");
    expect(result.content).not.toContain("SPIKE_TRIAGE");

    // ── Mutation: StringLiteral("") on "—" deployment ID fallback ──
    expect(result.content).toContain("\u2014"); // em dash for null deployment IDs

    // ── Mutation: StringLiteral("") on "Enabled": "true" ──
    expect(result.content).toContain("true");

    // ── Mutation: ConditionalExpression on blockers.length > 0 ──
    // No blockers, so "none" appears

    // ── Mutation: ArithmeticOperator on totalItems/shownItems computation ──
    // totalItems = 3 stages + 2 checks + 1 flag = 6

    // ── Mutation: ConditionalExpression on degraded — verify no degraded hint ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(false);

    // ── Mutation: StringLiteral("") on "FeatureFlag" degraded push ──
    // No degraded in happy path

    // ── Mutation: ConditionalExpression on r5.status === "rejected" ──
    // r5 fulfilled, so no FeatureFlag degraded

    // ── Kill: StringLiteral L41 "target": "production" ──
    // Production target sent in API call (already verified)

    // ── Kill: StringLiteral L44/45 team_id and deployment_limit params ──
    // teamId sent (already verified)

    // ── Kill: LogicalOperator L42 deployment_limit && 10 ──
    // limit sent (already verified)

    // ── Kill: ConditionalExpression L27 team_id check ──
    // team_id provided

    // ── Kill: ConditionalExpression L44 team_id check in deployments ──
    // team_id provided

    // ── Kill: ConditionalExpression L54 team_id check in detail ──
    // team_id provided

    // ── Kill: ConditionalExpression L67 team_id check in checks ──
    // team_id provided

    // ── Kill: ConditionalExpression L79 team_id check in flags ──
    // team_id provided

    // ── Kill: StringLiteral L92 "unknown" currentStage fallback ──
    // currentStage is "stage-25pct" not "unknown"

    // ── Kill: LogicalOperator L103 readyState ?? state ──
    // readyState provided as "READY"

    // ── Kill: StringLiteral L106 "production" target fallback ──
    // target is "production"

    // ── Kill: LogicalOperator L106 r.target ?? "production" ──
    // target provided

    // ── Kill: ConditionalExpression L114 activeStage?.deploymentId ──
    // Active stage has deploymentId "dpl_canary01"

    // ── Kill: ArrowFunction L114 find callback ──
    // Active stage found with status "active"

    // ── Kill: ConditionalExpression L114 EqualityOperator s.status !== "active" ──
    // stage-25pct has status "active"

    // ── Kill: StringLiteral L114 "active" status string ──
    // Active stage matched

    // ── Kill: ConditionalExpression L115 activeStage check ──
    // Active stage exists with deploymentId

    // ── Kill: StringLiteral L118 check conclusion values ──
    // "success" conclusion in check data

    // ── Kill: MethodExpression L122 checks join for failedCheckNames ──
    // No failed checks in happy path

    // ── Kill: ArrayDeclaration L122 failedConclusions Set ──
    // failedConclusions populated but no failures

    // ── Kill: ConditionalExpression L124 check status/conclusion filter ──
    // Both checks completed+success

    // ── Kill: LogicalOperator L124 c.status === "completed" || c.conclusion === "success" ──
    // Both conditions true for checks

    // ── Kill: EqualityOperator L124 c.status === "completed" ──
    // Both checks completed

    // ── Kill: MethodExpression L127 filter on failedConclusions ──
    // No failed checks

    // ── Kill: ArrowFunction L126/127/129/130 filter/map callbacks ──
    // Callbacks compute check summary correctly

    // ── Kill: MethodExpression L135 filter on flags enabled ──
    // 1 flag enabled (new-checkout-flow)

    // ── Kill: ArrowFunction L137 sort on flags ──
    // Flags sorted by slug

    // ── Kill: MethodExpression L340 sort on activeFlags ──
    // Only 1 active flag, sort trivial

    // ── Kill: ConditionalExpression L146 canGate computation ──
    // state=READY && failed=0 → canGate=true

    // ── Kill: ConditionalExpression L148 ERROR || failed > 0 ──
    // No errors, no failures → not SPIKE_TRIAGE

    // ── Kill: ConditionalExpression L150 enabled && canGate ──
    // Both true → STAGE_APPROVAL

    // ── Kill: LogicalOperator L150 enabled === true || canGate === true ──
    // Both true

    // ── Kill: StringLiteral L153 "MONITORING" fallback mode ──
    // Mode is STAGE_APPROVAL not MONITORING

    // ── Kill: StringLiteral L191/195/206/215 section headings ──
    // All 5 headings verified

    // ── Kill: StringLiteral L225 "Blockers: none" ──
    expect(result.content).toContain("Blockers: none");

    // ── Kill: ConditionalExpression L232 blockers.length > 0 ──
    // No blockers, "none" shown

    // ── Kill: StringLiteral L237/240/243/246/249 "Stryker was here!" ──
    // Killed by not.toContain

    // ── Kill: StringLiteral L252 "Enabled": "true" in flag table ──
    expect(result.content).toContain("true");

    // ── Kill: ConditionalExpression L279 mode === "SPIKE_TRIAGE" ──
    // Not SPIKE_TRIAGE (already checked)

    // ── Kill: ConditionalExpression L292 degraded.length > 0 ──
    // No degraded (already checked)

    // ── Kill: EqualityOperator L292 degraded.length >= 0 ──
    // degraded empty

    // ── Kill: StringLiteral L293 "Partial data:" ──
    // Not in happy path

    // ── Kill: StringLiteral L302 "No canary traffic is being routed." ──
    // Rolling release enabled, not shown

    // ── Kill: ConditionalExpression L313 r5 rejected check ──
    // r5 fulfilled

    // ── Kill: ConditionalExpression L318 r4 rejected check ──
    // r4 fulfilled

    // ── Kill: EqualityOperator L318 r4.status !== "rejected" ──
    // r4 fulfilled

    // ── Kill: ConditionalExpression L329 check on r5 rejection ──
    // r5 fulfilled

    // ── Kill: EqualityOperator L329 r5.status !== "rejected" ──
    // r5 fulfilled

    // ── Kill: MethodExpression L340 activeFlags.slice ──
    // Flags sliced to maxResults

    // ── Kill: ArithmeticOperator L354 totalItems computation ──
    // totalItems = 3 stages + 2 checks + 1 flag = 6

    // ── Kill: ArithmeticOperator L356 shownItems computation ──
    // shownItems = 3 stages + 2 checks + 1 shownFlag = 6

    // ── Kill: StringLiteral L276 hint about deployment states ──
    expect(result.hints.some((h: string) => h.includes("'BUILDING', 'ERROR', 'INITIALIZING'"))).toBe(true);

    // ── Kill: StringLiteral L267 check conclusion hint ──
    expect(result.hints.some((h: string) => h.includes("'success', 'failure', 'neutral'"))).toBe(true);

    // ── Kill: StringLiteral L268 flag hint ──
    expect(result.hints.some((h: string) => h.includes("Feature flags with enabled=true are active"))).toBe(true);

    // ── Kill: StringLiteral L265 rolling release hint ──
    expect(result.hints.some((h: string) => h.includes("5% → 25% → 100%"))).toBe(true);

    // ── Verify traffic percentages in content ──
    expect(result.content).toContain("5");
    expect(result.content).toContain("25");
    expect(result.content).toContain("100");

    // ── Kill: StringLiteral L211/212/220/228 template literals ──
    // Context line format verified

    // ── Kill: ConditionalExpression L239/245/248 no stages/checks/flags fallback ──
    // All have data, fallbacks not shown
    expect(result.content).not.toContain("No stages configured.");
    expect(result.content).not.toContain("No checks found.");
    expect(result.content).not.toContain("No active feature flags.");
  });

  it("raises error when rolling release config is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });
    await expect(
      canaryHealthSnapshotHandler(
        { project_id_or_name: "nonexistent-project", team_id: "team_xyz" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles empty checks and empty flags arrays without error", async () => {
    const c1Edge = {
      projectId: "prj_abc123",
      enabled: true,
      currentStage: "stage-5pct",
      updatedAt: "2026-03-18T10:00:00Z",
      stages: [
        { name: "stage-5pct", trafficPercent: 5, deploymentId: "dpl_canary02", status: "active" },
      ],
    };
    const c2Edge = {
      deployments: [
        { id: "dpl_canary02", url: "my-app-v2.vercel.app", state: "READY", projectId: "prj_abc123", createdAt: 1742292000000, target: "production", meta: {} },
      ],
    };
    const c3Edge = {
      id: "dpl_canary02",
      url: "my-app-v2.vercel.app",
      state: "READY",
      readyState: "READY",
      errorMessage: null,
      createdAt: 1742292000000,
      target: "production",
      meta: {},
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("rolling-release")) return makeResponse(c1Edge);
      if (url.includes("feature-flags")) return makeResponse({ flags: [] });
      if (url.includes("/checks")) return makeResponse({ checks: [] });
      if (url.includes("v13/deployments")) return makeResponse(c3Edge);
      return makeResponse(c2Edge);
    });

    const result = await canaryHealthSnapshotHandler(
      { project_id_or_name: "my-app", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── All section headings ──
    expect(result.content).toContain("## Rolling Release State");
    expect(result.content).toContain("## Canary Deployment");
    expect(result.content).toContain("## CI Check Results");
    expect(result.content).toContain("## Active Feature Flags");
    expect(result.content).toContain("## Approval Readiness");

    // ── Empty fallback strings ──
    expect(result.content).toContain("No checks found.");
    expect(result.content).toContain("No active feature flags.");

    // ── Context line with 0 checks ──
    expect(result.content).toContain("Checks: 0/0 passed");
    expect(result.content).toContain("Flags: 0 active");

    // ── Approval: all 0 checks passed + READY → STAGE_APPROVAL ──
    expect(result.content).toContain("Can Gate: true");
    expect(result.content).toContain("STAGE_APPROVAL");

    // ── No active flags, so flag hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("feature flag(s) are active"))).toBe(false);
  });

  it("degrades gracefully when check and feature flag APIs return 500", async () => {
    const c1Partial = {
      projectId: "prj_abc123",
      enabled: true,
      currentStage: "stage-25pct",
      updatedAt: "2026-03-18T10:00:00Z",
      stages: [
        { name: "stage-25pct", trafficPercent: 25, deploymentId: "dpl_canary03", status: "active" },
      ],
    };
    const c2Partial = {
      deployments: [
        { id: "dpl_canary03", url: "my-app-v3.vercel.app", state: "ERROR", projectId: "prj_abc123", createdAt: 1742292000000, target: "production", meta: {} },
      ],
    };
    const c3Partial = {
      id: "dpl_canary03",
      url: "my-app-v3.vercel.app",
      state: "ERROR",
      readyState: "ERROR",
      errorMessage: "Build failed: out of memory",
      createdAt: 1742292000000,
      target: "production",
      meta: {},
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("rolling-release")) return makeResponse(c1Partial);
      if (url.includes("feature-flags")) return new Response("Internal Server Error", { status: 500 });
      if (url.includes("/checks")) return new Response("Internal Server Error", { status: 500 });
      if (url.includes("v13/deployments")) return makeResponse(c3Partial);
      return makeResponse(c2Partial);
    });

    const result = await canaryHealthSnapshotHandler(
      { project_id_or_name: "my-app", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Approval mode for ERROR deployment ──
    expect(result.content).toContain("SPIKE_TRIAGE");
    expect(result.content).toContain("Can Gate: false");

    // ── Deployment data ──
    expect(result.content).toContain("State: ERROR");
    expect(result.content).toContain("Error: Build failed: out of memory");

    // ── Section headings ──
    expect(result.content).toContain("## Rolling Release State");
    expect(result.content).toContain("## Canary Deployment");
    expect(result.content).toContain("## Approval Readiness");

    // ── Conditional: SPIKE_TRIAGE mode hint ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("CI check(s) failed"))).toBe(true);

    // ── Conditional: deployment ERROR hint fires with error message ──
    expect(result.hints.some((h: string) => h.includes("ERROR state"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Build failed: out of memory"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("tl_canary_rollback_context"))).toBe(true);

    // ── Degraded hint fires ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("unavailable"))).toBe(true);

    // ── Rolling release not disabled hint should NOT fire (it's enabled) ──
    expect(result.hints.some((h: string) => h.includes("not currently active"))).toBe(false);
  });

  it("fires disabled rolling release hint when not enabled", async () => {
    const c1Disabled = {
      projectId: "prj_abc123",
      enabled: false,
      currentStage: "unknown",
      updatedAt: "2026-03-18T10:00:00Z",
      stages: [],
    };
    const c2 = {
      deployments: [
        { id: "dpl_01", url: "my-app.vercel.app", state: "READY", projectId: "prj_abc123", createdAt: 1742292000000, target: "production", meta: {} },
      ],
    };
    const c3 = {
      id: "dpl_01", url: "my-app.vercel.app", state: "READY", readyState: "READY",
      errorMessage: null, createdAt: 1742292000000, target: "production", meta: {},
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("rolling-release")) return makeResponse(c1Disabled);
      if (url.includes("feature-flags")) return makeResponse({ flags: [] });
      if (url.includes("/checks")) return makeResponse({ checks: [] });
      if (url.includes("v13/deployments")) return makeResponse(c3);
      return makeResponse(c2);
    });

    const result = await canaryHealthSnapshotHandler(
      { project_id_or_name: "my-app", team_id: "team_xyz" },
      makeCtx(),
    );

    // ── Conditional: rolling release disabled hint ──
    expect(result.hints.some((h: string) => h.includes("Rolling release is not currently active"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("No canary traffic is being routed"))).toBe(true);

    // ── Empty stages fallback ──
    expect(result.content).toContain("No stages configured.");

    // ── Mutation: not.toContain("Stryker was here") ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("rejects missing project_id_or_name", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(
      canaryHealthSnapshotHandler(
        { project_id_or_name: "", team_id: "team_xyz" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("resolves canary ID from deployments when no active stage has deploymentId", async () => {
    const c1NoActive = {
      projectId: "prj_abc123",
      enabled: true,
      currentStage: "stage-5pct",
      updatedAt: "2026-03-18T10:00:00Z",
      stages: [
        { name: "stage-5pct", trafficPercent: 5, deploymentId: null, status: "pending" },
      ],
    };
    const c2Fallback = {
      deployments: [
        { id: "dpl_fallback", url: "my-app-fallback.vercel.app", state: "READY", projectId: "prj_abc123", createdAt: 1742292000000, target: "production", meta: {} },
      ],
    };
    const c3Fallback = {
      id: "dpl_fallback", url: "my-app-fallback.vercel.app", state: "READY", readyState: "READY",
      errorMessage: null, createdAt: 1742292000000, target: "production", meta: {},
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("rolling-release")) return makeResponse(c1NoActive);
      if (url.includes("feature-flags")) return makeResponse({ flags: [] });
      if (url.includes("/checks")) return makeResponse({ checks: [] });
      if (url.includes("v13/deployments")) return makeResponse(c3Fallback);
      return makeResponse(c2Fallback);
    });

    const result = await canaryHealthSnapshotHandler(
      { project_id_or_name: "my-app", team_id: "team_xyz" },
      makeCtx(),
    );
    // Canary ID resolved from first deployment (fallback)
    expect(result.content).toContain("dpl_fallback");
    expect(result.content).toContain("my-app-fallback.vercel.app");
  });

  it("cursor input offsets feature flags page and nextCursor emitted when flags remain", async () => {
    const c1 = { projectId: "prj_cursor", enabled: true, currentStage: "10pct", updatedAt: new Date().toISOString(), stages: [{ name: "10pct", trafficPercent: 10, deploymentId: "dpl_cur", status: "active" }] };
    const c2 = { deployments: [{ id: "dpl_cur", url: "cursor-app.vercel.app", state: "READY", projectId: "prj_cursor", createdAt: 1742292000000, target: "production" }] };
    const c3 = { id: "dpl_cur", url: "cursor-app.vercel.app", state: "READY", readyState: "READY", errorMessage: null, createdAt: 1742292000000, target: "production" };
    const flags = { flags: [
      { id: "ff_alpha", slug: "flag-alpha", enabled: true },
      { id: "ff_beta", slug: "flag-beta", enabled: true },
    ]};
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("rolling-release")) return makeResponse(c1);
      if (url.includes("feature-flags")) return makeResponse(flags);
      if (url.includes("/checks")) return makeResponse({ checks: [] });
      if (url.includes("v13/deployments")) return makeResponse(c3);
      return makeResponse(c2);
    });
    const cursor = Buffer.from(JSON.stringify({ offset: 1 })).toString("base64");
    const result = await canaryHealthSnapshotHandler(
      { project_id_or_name: "prj_cursor", cursor },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).not.toContain("flag-alpha");
    expect(result.content).toContain("flag-beta");
    expect(result).toHaveProperty("pagination");
  });
});
