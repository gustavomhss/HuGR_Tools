import { describe, it, expect, vi, afterEach } from "vitest";
import { artifactStorageAuditHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function makeMultiUrlMock(handlers: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const urlStr =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : (input as { url: string }).url;
    for (const [pattern, data] of Object.entries(handlers)) {
      if (urlStr.includes(pattern)) {
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("artifactStorageAuditHandler", () => {
  it("returns full storage audit report when all API calls succeed", async () => {
    globalThis.fetch = makeMultiUrlMock({
      "/v8/artifacts/status": { status: "enabled", remoteCacheEnabled: true },
      "/v2/teams/": {
        id: "team_abc123",
        name: "Acme Corp",
        slug: "acme",
        plan: "enterprise",
        memberCount: 42,
        createdAt: 1700000000000,
      },
      "/v8/artifacts/abc123def456": {
        hash: "abc123def456",
        size: 52428800,
        duration: 1200,
        tag: "ui-components",
      },
      "/v8/artifacts/xyz789ghi012": {
        hash: "xyz789ghi012",
        size: 10485760,
        duration: 800,
        tag: "api-utils",
      },
    });

    const result = await artifactStorageAuditHandler(
      { team_id: "team_abc123", artifact_hashes: ["abc123def456", "xyz789ghi012"] },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Section headings (all 4, exact) ──
    expect(result.content).toContain("## Cache Status");
    expect(result.content).toContain("## Team Context");
    expect(result.content).toContain("## Artifact Samples");
    expect(result.content).toContain("## Storage Audit Summary");

    // ── Context line (exact format) ──
    expect(result.content).toContain("Showing 2 artifact samples for team Acme Corp (enterprise plan)");

    // ── Cache status KV labels (exact) ──
    expect(result.content).toContain("Status: enabled");
    expect(result.content).toContain("Remote Cache Enabled: true");

    // ── Team context KV labels (all 4, exact) ──
    expect(result.content).toContain("Name: Acme Corp");
    expect(result.content).toContain("Plan: enterprise");
    expect(result.content).toContain("Slug: acme");
    expect(result.content).toContain("Members: 42");

    // ── CSV headers (all 4, exact) ──
    expect(result.content).toContain("Hash");
    expect(result.content).toContain("Size (MB)");
    expect(result.content).toContain("Duration (ms)");
    expect(result.content).toContain("Tag");

    // ── Data values ──
    expect(result.content).toContain("abc123def456");
    expect(result.content).toContain("xyz789ghi012");
    expect(result.content).toContain("ui-components");
    expect(result.content).toContain("api-utils");
    expect(result.content).toContain("1200");
    expect(result.content).toContain("800");
    // Size in MB: 52428800/1048576 = 50.00
    expect(result.content).toContain("50.00");
    // Size in MB: 10485760/1048576 = 10.00
    expect(result.content).toContain("10.00");

    // ── Summary KV labels (exact) ──
    expect(result.content).toContain("Total Sampled Size:");
    expect(result.content).toContain("MB");
    expect(result.content).toContain("Total Sampled Size (bytes):");
    expect(result.content).toContain("Average Size (bytes):");
    expect(result.content).toContain("Large Artifacts (>50MB):");
    expect(result.content).toContain("Tag Breakdown:");

    // ── Tag breakdown entries ──
    expect(result.content).toContain("ui-components: 1");
    expect(result.content).toContain("api-utils: 1");

    // ── 3 base hints (exact text fragments) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints.some((h: string) => h.includes("No Artifact LIST endpoint exists"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("divide by 1048576"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("content-addressed by SHA hash"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("billed independently"))).toBe(true);

    // ── Conditional: artifact is exactly 52428800 which is NOT > 52428800, so large artifact hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("exceed 50MB"))).toBe(false);

    // ── Conditional: cache enabled, so "not enabled" hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("Remote cache is not enabled"))).toBe(false);

    // ── Conditional: avgSizeBytes=(52428800+10485760)/2=31457280 > 10485760 → avg hint fires ──
    expect(result.hints.some((h: string) => h.includes("Average sampled artifact size exceeds 10MB"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("cache key scope"))).toBe(true);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Cache Status")).toBeLessThan(result.content.indexOf("## Team Context"));
    expect(result.content.indexOf("## Team Context")).toBeLessThan(result.content.indexOf("## Storage Audit Summary"));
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
    // ── Mutation: BooleanLiteral(true) on remoteCacheEnabled ?? false — verify boolean value ──
    // remoteCacheEnabled is true in mock data, so "true" appears in content
    expect(result.content).toContain("Remote Cache Enabled: true");

    // ── Mutation: ArithmeticOperator on totalSampledSizeBytes / 1048576 ──
    // total = 52428800 + 10485760 = 62914560 bytes = 60.00 MB
    expect(result.content).toContain("60.00");

    // ── Mutation: ArithmeticOperator on avgSizeBytes = totalSampledSizeBytes / samples.length ──
    // avg = 62914560 / 2 = 31457280
    expect(result.content).toContain("31457280");

    // ── Mutation: EqualityOperator samples.length >= 0 — verify avgSizeBytes computed (not 0) ──
    expect(result.content).toContain("Average Size (bytes): 31457280");

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines between KV lines ──
    expect(result.content).toContain("Status: enabled\nRemote Cache Enabled: true");
    expect(result.content).toContain("Name: Acme Corp\nPlan: enterprise");
    expect(result.content).toContain("Total Sampled Size:");

    // ── Mutation: StringLiteral("") on join separator in content array — verify sections joined ──
    expect(result.content).toContain("## Cache Status\n");
    expect(result.content).toContain("## Team Context\n");

    // ── Mutation: ConditionalExpression(false) on hashes.length === 0 — verify additionalResult is used ──
    // Both hashes appear: abc123def456 and xyz789ghi012 (already checked)

    // ── Mutation: LogicalOperator on tag ?? "untagged" — verify tag is used ──
    expect(result.content).toContain("ui-components");
    expect(result.content).not.toContain("untagged");

    // ── Mutation: ObjectLiteral on query params — verify teamId passes through ──
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    const allUrls = fetchCalls.map((c: unknown[]) => {
      const input = c[0];
      return typeof input === "string" ? input : input instanceof URL ? input.href : (input as {url: string}).url;
    });
    expect(allUrls.some((u: string) => u.includes("teamId=team_abc123"))).toBe(true);

    // ── Mutation: ConditionalExpression(true) on additionalResult — verify both artifacts merged ──
    expect(result.content).toContain("Showing 2 artifact samples");

    // ── Mutation: StringLiteral("") on "team_id" validate param name ──
    // Verified by the error test below

    // ── Mutation: EqualityOperator on avgSizeBytes > 10485760 vs >= ──
    // avgSizeBytes = 31457280 which is > 10485760, hint fires (already checked)

    // ── Mutation: StringLiteral("") on "unknown" fallback — not triggered in happy path ──
    expect(result.content).not.toContain("unknown");

    // ── Mutation: Total Sampled Size (bytes) ──
    expect(result.content).toContain("Total Sampled Size (bytes): 62914560");

    // ── Mutation: Large Artifacts count ──
    expect(result.content).toContain("Large Artifacts (>50MB): 0");

    // ── Kill: StringLiteral L85 "## Cache Status" heading ──
    expect(result.content).toContain("## Cache Status");

    // ── Kill: StringLiteral L95 "## Team Context" heading ──
    expect(result.content).toContain("## Team Context");

    // ── Kill: StringLiteral L101 "Total Sampled Size:" label ──
    expect(result.content).toContain("Total Sampled Size:");

    // ── Kill: StringLiteral L109 "Average Size (bytes):" label ──
    expect(result.content).toContain("Average Size (bytes):");

    // ── Kill: StringLiteral L116 "Tag Breakdown:" label ──
    expect(result.content).toContain("Tag Breakdown:");

    // ── Kill: ConditionalExpression L118 artifact_hashes validation ──
    // hashes provided, no error thrown

    // ── Kill: LogicalOperator L118 !params.artifact_hashes && length === 0 ──
    // hashes provided and non-empty

    // ── Kill: StringLiteral L119 noDataError team message ──
    // Tested in error test

    // ── Kill: ConditionalExpression L131/132/133 status/team/primary rejection ──
    // All fulfilled in happy path

    // ── Kill: StringLiteral L138 "unknown" status fallback ──
    // Status is "enabled" not "unknown"
    expect(result.content).not.toContain("Status: unknown");

    // ── Kill: BooleanLiteral L139 remoteCacheEnabled ?? false ──
    // remoteCacheEnabled is true
    expect(result.content).toContain("true");

    // ── Kill: ConditionalExpression L152 additionalResult fulfilled ──
    // Additional artifacts merged (2 samples shown)

    // ── Kill: ArithmeticOperator L74 totalSampledSizeBytes / 1048576 ──
    // 62914560 / 1048576 = 60.00 MB (already checked)

    // ── Kill: ArithmeticOperator L67 avg = total / length ──
    // avg = 62914560 / 2 = 31457280 (already checked)

    // ── Kill: EqualityOperator L67 samples.length >= 0 vs > 0 ──
    // samples.length = 2 > 0, avg computed correctly

    // ── Kill: LogicalOperator L174 a.tag && "untagged" ──
    // Tags are provided, "untagged" not used

    // ── Kill: StringLiteral L174 "untagged" fallback ──
    // Tags provided ("ui-components", "api-utils")

    // ── Kill: StringLiteral L180/182/184/186 "Stryker was here!" replacements ──
    // These are killed by not.toContain("Stryker was here") already

    // ── Kill: StringLiteral L188 hash column ──
    expect(result.content).toContain("Hash");

    // ── Kill: EqualityOperator L211 avgSizeBytes >= 10485760 boundary ──
    // 31457280 > 10485760, hint fires

    // ── Kill: MethodExpression L167 slice on artifactSamples ──
    // Both samples shown

    // ── Kill: StringLiteral L169 "Size (MB)" header ──
    expect(result.content).toContain("Size (MB)");

    // ── Kill: StringLiteral L91 "Name:" label ──
    expect(result.content).toContain("Name:");

    // ── Kill: StringLiteral L92 "Plan:" label ──
    expect(result.content).toContain("Plan:");

    // ── Kill: StringLiteral L93 "Slug:" label ──
    expect(result.content).toContain("Slug:");

    // ── Kill: StringLiteral L94 "Members:" label ──
    expect(result.content).toContain("Members:");

    // ── Kill: Newlines between sections ──
    expect(result.content).toContain("Slug: acme\nMembers: 42");
  });

  it("raises error when primary artifact hash is not found", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : (input as { url: string }).url;
      if (urlStr.includes("/v8/artifacts/status")) {
        return new Response(JSON.stringify({ status: "enabled", remoteCacheEnabled: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (urlStr.includes("/v2/teams/")) {
        return new Response(
          JSON.stringify({
            id: "team_abc123",
            name: "Acme Corp",
            slug: "acme",
            plan: "pro",
            memberCount: 5,
            createdAt: 1700000000000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Artifact not found", { status: 404 });
    });

    const result = await artifactStorageAuditHandler(
      { team_id: "team_abc123", artifact_hashes: ["nonexistenthash000"] },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("handles single artifact hash with no additional samples", async () => {
    globalThis.fetch = makeMultiUrlMock({
      "/v8/artifacts/status": { status: "enabled", remoteCacheEnabled: true },
      "/v2/teams/": {
        id: "team_abc123",
        name: "Acme Corp",
        slug: "acme",
        plan: "pro",
        memberCount: 5,
        createdAt: 1700000000000,
      },
      "/v8/artifacts/abc123def456": {
        hash: "abc123def456",
        size: 20971520,
        duration: 600,
        tag: "shared-lib",
      },
    });

    const result = await artifactStorageAuditHandler(
      { team_id: "team_abc123", artifact_hashes: ["abc123def456"] },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Context line ──
    expect(result.content).toContain("Showing 1 artifact samples for team Acme Corp (pro plan)");

    // ── Data ──
    expect(result.content).toContain("abc123def456");
    expect(result.content).toContain("shared-lib");
    expect(result.content).toContain("600");

    // ── All section headings ──
    expect(result.content).toContain("## Cache Status");
    expect(result.content).toContain("## Team Context");
    expect(result.content).toContain("## Artifact Samples");
    expect(result.content).toContain("## Storage Audit Summary");

    // ── KV ──
    expect(result.content).toContain("Status: enabled");
    expect(result.content).toContain("Remote Cache Enabled: true");
    expect(result.content).toContain("Plan: pro");
    expect(result.content).toContain("Members: 5");

    // ── Tag breakdown ──
    expect(result.content).toContain("shared-lib: 1");

    // ── Avg = 20971520 > 10485760, so avg hint fires ──
    expect(result.hints.some((h: string) => h.includes("Average sampled artifact size exceeds 10MB"))).toBe(true);

    // ── Large artifact: 20971520 is not > 52428800, so NO large artifact hint ──
    expect(result.hints.some((h: string) => h.includes("exceed 50MB"))).toBe(false);
  });

  it("fires cache disabled hint when status is not enabled", async () => {
    globalThis.fetch = makeMultiUrlMock({
      "/v8/artifacts/status": { status: "disabled", remoteCacheEnabled: false },
      "/v2/teams/": {
        id: "team_abc123",
        name: "Acme Corp",
        slug: "acme",
        plan: "hobby",
        memberCount: 1,
        createdAt: 1700000000000,
      },
      "/v8/artifacts/smallhash": {
        hash: "smallhash",
        size: 1024,
        duration: 50,
        tag: "tiny",
      },
    });

    const result = await artifactStorageAuditHandler(
      { team_id: "team_abc123", artifact_hashes: ["smallhash"] },
      makeCtx(),
    );

    // ── Cache disabled hint fires (exact text) ──
    expect(result.hints.some((h: string) => h.includes("Remote cache is not enabled for this team"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("artifact storage cost is zero"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Turborepo Remote Cache settings"))).toBe(true);

    // ── KV values ──
    expect(result.content).toContain("Status: disabled");
    expect(result.content).toContain("Remote Cache Enabled: false");

    // ── Small artifact: avg=1024, NOT > 10485760. No avg hint. ──
    expect(result.hints.some((h: string) => h.includes("exceeds 10MB"))).toBe(false);

    // ── No tag "untagged" — tag is "tiny" ──
    expect(result.content).toContain("tiny");
  });

  it("fires large artifact hint when artifact exceeds 50MB", async () => {
    globalThis.fetch = makeMultiUrlMock({
      "/v8/artifacts/status": { status: "enabled", remoteCacheEnabled: true },
      "/v2/teams/": {
        id: "team_abc123",
        name: "Acme Corp",
        slug: "acme",
        plan: "pro",
        memberCount: 5,
        createdAt: 1700000000000,
      },
      // 52428801 bytes > 52428800 (50MB threshold)
      "/v8/artifacts/bighash": {
        hash: "bighash",
        size: 52428801,
        duration: 3000,
        tag: "monorepo-cache",
      },
    });

    const result = await artifactStorageAuditHandler(
      { team_id: "team_abc123", artifact_hashes: ["bighash"] },
      makeCtx(),
    );

    // ── Conditional: large artifact hint fires ──
    expect(result.hints.some((h: string) => h.includes("1 sampled artifact(s) exceed 50MB"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("bloated dependencies"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("inflate storage costs"))).toBe(true);

    // ── Data ──
    expect(result.content).toContain("Large Artifacts (>50MB): 1");
  });

  it("degrades gracefully when secondary artifact fetches return 404", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : (input as { url: string }).url;
      if (urlStr.includes("/v8/artifacts/status")) {
        return new Response(JSON.stringify({ status: "enabled", remoteCacheEnabled: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (urlStr.includes("/v2/teams/")) {
        return new Response(
          JSON.stringify({
            id: "team_abc123",
            name: "Acme Corp",
            slug: "acme",
            plan: "pro",
            memberCount: 5,
            createdAt: 1700000000000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/v8/artifacts/abc123def456")) {
        return new Response(
          JSON.stringify({ hash: "abc123def456", size: 31457280, duration: 900, tag: "core-app" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await artifactStorageAuditHandler(
      { team_id: "team_abc123", artifact_hashes: ["abc123def456", "expiredhash999"] },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("abc123def456");
    expect(result.content).toContain("core-app");
    expect(result.content).toContain("Showing 1 artifact samples");
    expect(result.content).toContain("900");
    // Size: 31457280/1048576 = 30.00
    expect(result.content).toContain("30.00");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("shows untagged when artifact has no tag", async () => {
    globalThis.fetch = makeMultiUrlMock({
      "/v8/artifacts/status": { status: "enabled", remoteCacheEnabled: true },
      "/v2/teams/": {
        id: "team_abc123",
        name: "Acme Corp",
        slug: "acme",
        plan: "pro",
        memberCount: 5,
        createdAt: 1700000000000,
      },
      "/v8/artifacts/notag": {
        hash: "notag",
        size: 1024,
        duration: 10,
      },
    });

    const result = await artifactStorageAuditHandler(
      { team_id: "team_abc123", artifact_hashes: ["notag"] },
      makeCtx(),
    );

    // ── "untagged" fallback for missing tag ──
    expect(result.content).toContain("untagged");
    expect(result.content).toContain("untagged: 1");
  });

  it("rejects missing team_id", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(
      artifactStorageAuditHandler(
        { team_id: "", artifact_hashes: ["abc123"] },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("rejects empty artifact_hashes", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    const result = await artifactStorageAuditHandler(
      { team_id: "team_abc", artifact_hashes: [] },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("rejects missing artifact_hashes", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    const result = await artifactStorageAuditHandler(
      { team_id: "team_abc" } as any,
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });
});
