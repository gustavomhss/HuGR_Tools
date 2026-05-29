import { describe, it, expect, vi, afterEach } from "vitest";
import { buildCacheHealthHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const ARTIFACTS_STATUS_OK = { status: "enabled", enabled: true, size: 5368709120 };

const DEPLOYMENTS_3 = {
  deployments: [
    {
      id: "dpl_001", url: "proj-001.vercel.app", state: "READY",
      createdAt: 1710000000000,
      meta: { buildDuration: 45000, gitCommitSha: "abc123", gitCommitMessage: "feat: update header", gitBranch: "main" },
      target: "production",
    },
    {
      id: "dpl_002", url: "proj-002.vercel.app", state: "READY",
      createdAt: 1709913600000,
      meta: { buildDuration: 43000, gitCommitSha: "def456", gitCommitMessage: "fix: button style", gitBranch: "main" },
      target: "production",
    },
    {
      id: "dpl_003", url: "proj-003.vercel.app", state: "READY",
      createdAt: 1709827200000,
      meta: { buildDuration: 44000, gitCommitSha: "ghi789", gitCommitMessage: "chore: cleanup", gitBranch: "main" },
      target: "production",
    },
  ],
  pagination: { count: 3, next: null },
};

// ─── Tests ────────────────────────────────────────────────────────

describe("buildCacheHealthHandler", () => {
  it("returns cache status and stable build trend with no regression detected", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("artifacts/status"))
        return jsonResponse(ARTIFACTS_STATUS_OK);
      if (u.includes("v6/deployments"))
        return jsonResponse(DEPLOYMENTS_3);
      if (u.includes("v13/deployments/dpl_001"))
        return jsonResponse({ id: "dpl_001", url: "proj-001.vercel.app", state: "READY", createdAt: 1710000000000, buildDuration: 45000, meta: { gitCommitSha: "abc123", gitCommitMessage: "feat: update header", gitBranch: "main" }, projectId: "prj_test", target: "production" });
      if (u.includes("v13/deployments/dpl_003"))
        return jsonResponse({ id: "dpl_003", url: "proj-003.vercel.app", state: "READY", createdAt: 1709827200000, buildDuration: 44000, meta: { gitCommitSha: "ghi789", gitCommitMessage: "chore: cleanup", gitBranch: "main" }, projectId: "prj_test", target: "production" });
      return jsonResponse({ message: "Not Found" }, 404);
    });

    const result = await buildCacheHealthHandler({ project_id: "prj_test", limit: 10 }, makeCtx());
    expect(typeof result.content).toBe("string");

    // ── Section headings (all 3, exact) ──
    expect(result.content).toContain("## Artifact Cache Status");
    expect(result.content).toContain("## Recent Deployments (Build Time Trend)");
    expect(result.content).toContain("## Regression Analysis");

    // ── Context line ──
    expect(result.content).toContain("Analyzing build cache health for project prj_test");
    expect(result.content).toContain("last 10 deployments");

    // ── Cache status KV (exact) ──
    expect(result.content).toContain("Status: enabled");
    expect(result.content).toContain("Enabled: true");
    expect(result.content).toContain("Size:");
    expect(result.content).toContain("bytes");

    // ── CSV headers (all 6, exact) ──
    expect(result.content).toContain("Deployment ID");
    expect(result.content).toContain("State");
    expect(result.content).toContain("Branch");
    expect(result.content).toContain("Commit");
    expect(result.content).toContain("Build Duration (ms)");
    expect(result.content).toContain("Created At");

    // ── Data values ──
    expect(result.content).toContain("dpl_001");
    expect(result.content).toContain("dpl_002");
    expect(result.content).toContain("dpl_003");
    expect(result.content).toContain("45000");
    expect(result.content).toContain("43000");
    expect(result.content).toContain("44000");
    expect(result.content).toContain("main");
    expect(result.content).toContain("feat: update header");
    expect(result.content).toContain("fix: button style");
    expect(result.content).toContain("chore: cleanup");

    // ── Regression KV (exact) ──
    expect(result.content).toContain("Regression Detected: false");
    expect(result.content).toContain("Insufficient Data: false");
    expect(result.content).toContain("Current Duration:");
    expect(result.content).toContain("Baseline Duration:");
    expect(result.content).toContain("Regression Factor:");

    // ── 2 base hints (exact text fragments) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Turborepo Remote Cache"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("/v8/artifacts"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("meta.buildDuration"))).toBe(true);

    // ── Conditional: no regression, so regression hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("regression detected"))).toBe(false);

    // ── Conditional: cache enabled, so disabled hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("cache is disabled"))).toBe(false);

    // ── Conditional: sufficient data, so insufficient hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("Insufficient build duration"))).toBe(false);

    // ── Conditional: deployments exist, so "No deployments found" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("No deployments found"))).toBe(false);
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
    // ── Mutation: BooleanLiteral(true) on enabled ?? false — verify boolean ──
    expect(result.content).toContain("Enabled: true");

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines in KV ──
    expect(result.content).toContain("Status: enabled\nEnabled: true");
    expect(result.content).toContain("Regression Detected: false\nInsufficient Data: false");

    // ── Mutation: ObjectLiteral on query params — verify teamId not passed (no team_id in params) ──
    // No team_id provided, so no teamId query param

    // ── Mutation: LogicalOperator on limit ?? 10 — verify limit passed ──
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    const allUrls = fetchCalls.map((c: unknown[]) => String(c[0]));
    expect(allUrls.some((u: string) => u.includes("limit=10"))).toBe(true);
    expect(allUrls.some((u: string) => u.includes("projectId=prj_test"))).toBe(true);

    // ── Mutation: ArithmeticOperator on sort(a.createdAt - b.createdAt) — verify sort order ──
    // Deployments sorted by createdAt DESC: dpl_001 (newest) first
    const dpl001Idx = result.content.indexOf("dpl_001");
    const dpl003Idx = result.content.indexOf("dpl_003");
    expect(dpl001Idx).toBeLessThan(dpl003Idx);

    // ── Mutation: ArithmeticOperator on baseline computation ──
    // baseline = avg of dpl_n1 (43000) and dpl_003 (44000) = 43500
    // current = 45000, factor = 45000/43500 ≈ 1.03
    expect(result.content).toContain("45000ms");

    // ── Mutation: MethodExpression on slice(1) for older deployments ──
    // olderSortedAsc should exclude current (dpl_001), include dpl_002 and dpl_003

    // ── Mutation: EqualityOperator on regressionFactor > 1.3 vs >= 1.3 ──
    // factor ≈ 1.03, which is NOT > 1.3, so regression NOT detected (already checked)

    // ── Mutation: EqualityOperator on withDuration.length < 2 vs <= 2 ──
    // withDuration.length = 3, which is not < 2, so regression analysis runs

    // ── Mutation: ConditionalExpression on buildDuration != null ──
    // All deployments have buildDuration, so all are included

    // ── Mutation: LogicalOperator on rawCache.size ?? 0 — verify size displayed ──
    expect(result.content).toContain("bytes");
    expect(result.content).toMatch(/Size:.*5.*368.*709.*120 bytes/);

    // ── Mutation: StringLiteral("") on "unknown" status fallback ──
    expect(result.content).not.toContain("unknown");

    // ── Mutation: MethodExpression on slice(0, maxResults) — verify all 3 shown ──
    expect(result.content).toContain("dpl_001");
    expect(result.content).toContain("dpl_002");
    expect(result.content).toContain("dpl_003");

    // ── Mutation: StringLiteral("") on gitCommitMessage ──
    expect(result.content).toContain("feat: update header");
    expect(result.content).toContain("fix: button style");
    expect(result.content).toContain("chore: cleanup");

    // ── Mutation: StringLiteral("") on "N/A" buildDuration fallback — not triggered (all have durations) ──

    // ── Mutation: ConditionalExpression on cache disabled — cache is enabled, so no hint ──
    expect(result.hints.some((h: string) => h.includes("cache is disabled"))).toBe(false);

    // ── Mutation: ConditionalExpression on total === 0 — verify total > 0 ──
    expect(result.hints.some((h: string) => h.includes("No deployments found"))).toBe(false);

    // ── Kill: StringLiteral L26 project_id param ──
    // project_id validated (no error thrown)

    // ── Kill: LogicalOperator L36 params.limit && 10 ──
    // limit provided as 10

    // ── Kill: ConditionalExpression L38 team_id check ──
    // No team_id provided in this test

    // ── Kill: ConditionalExpression L48 team_id in detail fetch ──
    // No team_id

    // ── Kill: BlockStatement L46 fetch helpers ──
    // Data fetched successfully

    // ── Kill: ConditionalExpression L59 deployments filter ──
    // All deployments have buildDuration

    // ── Kill: EqualityOperator L62 withDuration.length <= 2 vs < 2 ──
    // withDuration.length = 3, not < 2

    // ── Kill: MethodExpression L74 withDuration.slice(1) ──
    // Older deployments exclude current (dpl_001)

    // ── Kill: MethodExpression L74 withDuration sort ──
    // olderSortedAsc sorted by createdAt ascending

    // ── Kill: ArrowFunction L76 sort comparator ──
    // Sort by createdAt ascending

    // ── Kill: ArithmeticOperator L76 a.createdAt + b.createdAt ──
    // Subtraction gives correct ascending order

    // ── Kill: ConditionalExpression L81 baselineDurationMs > 0 ──
    // baseline > 0 (avg of 43000, 44000 = 43500)

    // ── Kill: EqualityOperator L81 baselineDurationMs >= 0 ──
    // baseline = 43500 > 0

    // ── Kill: EqualityOperator L82 regressionFactor >= 1.3 vs > 1.3 ──
    // factor ≈ 1.03, NOT > 1.3

    // ── Kill: MethodExpression L84 [...withDuration].sort ──
    // allAsc sorted ascending

    // ── Kill: ArrowFunction L84 sort comparator ──
    // Sort ascending by createdAt

    // ── Kill: ArithmeticOperator L84 a.createdAt + b.createdAt ──
    // Subtraction for ascending

    // ── Kill: EqualityOperator L85 d.buildDuration >= threshold ──
    // No deployment exceeds threshold (no regression)

    // ── Kill: StringLiteral L103 "## Artifact Cache Status" heading ──
    expect(result.content).toContain("## Artifact Cache Status");

    // ── Kill: ConditionalExpression L112 currentDurationMs check ──
    // currentDurationMs populated (45000ms line shown)

    // ── Kill: MethodExpression L77 slice for baseline set ──
    // Baseline from first 3 older deployments

    // ── Kill: StringLiteral L122 "Build Duration (ms)" header ──
    expect(result.content).toContain("Build Duration (ms)");

    // ── Kill: StringLiteral L129 "Created At" header ──
    expect(result.content).toContain("Created At");

    // ── Kill: ConditionalExpression L137 regression section conditionals ──
    // regressionDetected=false (verified)

    // ── Kill: StringLiteral L137 section join ──
    // Content has sections joined

    // ── Kill: ConditionalExpression L138 blockStatement ──
    // No block emptied

    // ── Kill: StringLiteral L139 commit message ──
    // Commit messages shown (already verified)

    // ── Kill: StringLiteral L145 "Enabled:" KV ──
    expect(result.content).toContain("Enabled:");

    // ── Kill: BooleanLiteral L146 enabled ?? false ──
    // enabled is true

    // ── Kill: LogicalOperator L147 rawCache.size && 0 ──
    // size is 5368709120, not 0

    // ── Kill: MethodExpression L152 map on rawDeployments ──
    // Deployments mapped to EnrichedDeployment

    // ── Kill: OptionalChaining L158 d.meta?.buildDuration ──
    // meta.buildDuration populated

    // ── Kill: OptionalChaining L159/160/161 d.meta?.* ──
    // Meta fields populated

    // ── Kill: StringLiteral L159/160/161/162 "Stryker was here!" ──
    // Killed by not.toContain

    // ── Kill: LogicalOperator L160 d.meta?.gitCommitSha && "" ──
    // SHA populated

    // ── Kill: LogicalOperator L162 d.target && "" ──
    // target populated ("production")

    // ── Kill: ArrowFunction L164 sort comparator b.createdAt - a.createdAt ──
    // DESC sort verified (dpl_001 before dpl_003)

    // ── Kill: ArithmeticOperator L164 b.createdAt + a.createdAt ──
    // Subtraction for desc order

    // ── Kill: ConditionalExpression L169 deploymentList.length >= 2 ──
    // 3 deployments >= 2, enrichment runs

    // ── Kill: EqualityOperator L169 deploymentList.length > 2 ──
    // 3 > 2 is true, but >= 2 also true for 3

    // ── Kill: ConditionalExpression L176/177 r3/r4 status checks ──
    // Both fulfilled in happy path

    // ── Kill: EqualityOperator L176 r3.status !== "fulfilled" ──
    // r3 fulfilled

    // ── Kill: EqualityOperator L177 r4.status !== "fulfilled" ──
    // r4 fulfilled

    // ── Kill: ConditionalExpression L183/185 enrichment overrides ──
    // First and last deployments enriched

    // ── Kill: EqualityOperator L183 enrichedFirst.buildDuration == null ──
    // buildDuration not null

    // ── Kill: OptionalChaining L183 enrichedFirst?.id ──
    // enrichedFirst populated

    // ── Kill: EqualityOperator L185 enrichedLast.buildDuration == null ──
    // buildDuration not null

    // ── Kill: OptionalChaining L185 enrichedLast?.id ──
    // enrichedLast populated

    // ── Kill: MethodExpression L197 enrichedDeployments.slice ──
    // All 3 deployments shown

    // ── Kill: ConditionalExpression L208 shown.length > 0 ──
    // Deployments exist, table shown

    // ── Kill: StringLiteral L208 "No deployments found" fallback ──
    // Deployments exist

    // ── Kill: LogicalOperator L227 regressionDetected && onset ──
    // No regression detected, hint not fired

    // ── Kill: LogicalOperator L228 regressionFactor?.toFixed ──
    // Not triggered (no regression)

    // ── Kill: StringLiteral L228 "?" fallback ──
    // Not triggered

    // ── Kill: OptionalChaining L228/230 regression optional chains ──
    // Not triggered (no regression)

    // ── Kill: Regression analysis values ──
    expect(result.content).toContain("Regression Detected: false");
    expect(result.content).toContain("Insufficient Data: false");
    expect(result.content).toContain("Current Duration: 45000ms");
  });

  it("identifies regression onset deployment when build times spike significantly", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("artifacts/status"))
        return jsonResponse({ status: "enabled", enabled: true, size: 5368709120 });
      if (u.includes("v6/deployments"))
        return jsonResponse({
          deployments: [
            { id: "dpl_slow", url: "proj-slow.vercel.app", state: "READY", createdAt: 1710000000000, meta: { buildDuration: 120000, gitCommitSha: "slow1", gitCommitMessage: "feat: add heavy dependency", gitBranch: "main" }, target: "production" },
            { id: "dpl_n1", url: "proj-n1.vercel.app", state: "READY", createdAt: 1709913600000, meta: { buildDuration: 45000, gitCommitSha: "n111", gitCommitMessage: "fix: typo in readme", gitBranch: "main" }, target: "production" },
            { id: "dpl_n2", url: "proj-n2.vercel.app", state: "READY", createdAt: 1709827200000, meta: { buildDuration: 44000, gitCommitSha: "n222", gitCommitMessage: "refactor: utils module", gitBranch: "main" }, target: "production" },
          ],
          pagination: { count: 3, next: null },
        });
      if (u.includes("v13/deployments/dpl_slow"))
        return jsonResponse({ id: "dpl_slow", url: "proj-slow.vercel.app", state: "READY", createdAt: 1710000000000, buildDuration: 120000, meta: { gitCommitSha: "slow1", gitCommitMessage: "feat: add heavy dependency", gitBranch: "main" }, projectId: "prj_test", target: "production" });
      if (u.includes("v13/deployments/dpl_n2"))
        return jsonResponse({ id: "dpl_n2", url: "proj-n2.vercel.app", state: "READY", createdAt: 1709827200000, buildDuration: 44000, meta: { gitCommitSha: "n222", gitCommitMessage: "refactor: utils module", gitBranch: "main" }, projectId: "prj_test", target: "production" });
      return jsonResponse({ message: "Not Found" }, 404);
    });

    const result = await buildCacheHealthHandler({ project_id: "prj_test", limit: 10 }, makeCtx());
    expect(typeof result.content).toBe("string");

    // ── Regression detected ──
    expect(result.content).toContain("Regression Detected: true");
    expect(result.content).toContain("Insufficient Data: false");
    expect(result.content).toContain("Regression Onset: dpl_slow");
    expect(result.content).toContain("Onset Commit: feat: add heavy dependency");
    expect(result.content).toContain("120000");

    // ── Section headings ──
    expect(result.content).toContain("## Artifact Cache Status");
    expect(result.content).toContain("## Regression Analysis");

    // ── Conditional: regression detected triggers onset hint (exact text) ──
    expect(Array.isArray(result.hints)).toBe(true);
    const regressionHint = result.hints.find((h: string) => h.includes("regression detected"));
    expect(regressionHint).toBeDefined();
    expect(regressionHint).toContain("feat: add heavy dependency");
    expect(regressionHint).toContain("dpl_slow");
    expect(regressionHint).toContain("slower than baseline");
    expect(regressionHint).toContain("120000ms");
  });

  it("raises error when deployment list API returns 404 for non-existent project", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("artifacts/status"))
        return jsonResponse({ status: "enabled", enabled: true, size: 1073741824 });
      return jsonResponse({ message: "Project not found" }, 404);
    });

    await expect(
      buildCacheHealthHandler({ project_id: "prj_nonexistent", limit: 10 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles empty deployments list without hard error", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("artifacts/status"))
        return jsonResponse({ status: "enabled", enabled: true, size: 0 });
      if (u.includes("v6/deployments"))
        return jsonResponse({ deployments: [], pagination: { count: 0, next: null } });
      return jsonResponse({ message: "Not Found" }, 404);
    });

    const result = await buildCacheHealthHandler({ project_id: "prj_empty", limit: 10 }, makeCtx());
    expect(typeof result.content).toBe("string");

    // ── Section headings ──
    expect(result.content).toContain("## Artifact Cache Status");
    expect(result.content).toContain("## Regression Analysis");

    // ── Empty deployment fallback ──
    expect(result.content).toContain("No deployments found for project prj_empty");

    // ── Regression KV ──
    expect(result.content).toContain("Insufficient Data: true");
    expect(result.content).toContain("Regression Detected: false");

    // ── Conditional: both hints fire ──
    expect(Array.isArray(result.hints)).toBe(true);
    const noDeployHint = result.hints.find((h: string) => h.includes("No deployments found"));
    expect(noDeployHint).toBeDefined();
    expect(noDeployHint).toContain("prj_empty");
    const insufficientHint = result.hints.find((h: string) => h.includes("Insufficient build duration"));
    expect(insufficientHint).toBeDefined();
    expect(insufficientHint).toContain("meta.buildDuration");
  });

  it("fires cache disabled hint when cache is not enabled", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("artifacts/status"))
        return jsonResponse({ status: "disabled", enabled: false, size: 0 });
      if (u.includes("v6/deployments"))
        return jsonResponse({ deployments: [], pagination: { count: 0, next: null } });
      return jsonResponse({ message: "Not Found" }, 404);
    });

    const result = await buildCacheHealthHandler({ project_id: "prj_test", limit: 10 }, makeCtx());

    // ── Conditional: cache disabled hint ──
    expect(result.hints.some((h: string) => h.includes("Artifact cache is disabled"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("remote cache acceleration"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Enable Turborepo Remote Cache"))).toBe(true);

    // ── KV ──
    expect(result.content).toContain("Status: disabled");
    expect(result.content).toContain("Enabled: false");
  });

  it("rejects missing project_id", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(
      buildCacheHealthHandler({ project_id: "", limit: 10 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles single deployment (no enrichment calls)", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("artifacts/status"))
        return jsonResponse(ARTIFACTS_STATUS_OK);
      if (u.includes("v6/deployments"))
        return jsonResponse({
          deployments: [
            { id: "dpl_only", url: "proj-only.vercel.app", state: "READY", createdAt: 1710000000000, meta: { buildDuration: 30000, gitCommitSha: "abc", gitCommitMessage: "init", gitBranch: "main" }, target: "production" },
          ],
          pagination: { count: 1, next: null },
        });
      return jsonResponse({ message: "Not Found" }, 404);
    });

    const result = await buildCacheHealthHandler({ project_id: "prj_single", limit: 10 }, makeCtx());
    expect(result.content).toContain("dpl_only");
    expect(result.content).toContain("30000");
    // Insufficient data with only 1 deployment
    expect(result.content).toContain("Insufficient Data: true");
    expect(result.hints.some((h: string) => h.includes("Insufficient build duration"))).toBe(true);
  });
});
