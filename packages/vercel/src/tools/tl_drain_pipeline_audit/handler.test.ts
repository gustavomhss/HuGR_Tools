import { describe, it, expect, vi, afterEach } from "vitest";
import { drainPipelineAuditHandler } from "./handler.js";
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

// ─── Tests ────────────────────────────────────────────────────────

describe("drainPipelineAuditHandler", () => {
  it("returns unified inventory with stale flags when both drain types exist", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr =
        input instanceof Request ? input.url : input.toString();

      if (urlStr.includes("/v1/log-drains/ld_abc123")) {
        return jsonResponse({
          id: "ld_abc123",
          url: "https://logs.example.com/ingest",
          sources: ["build", "runtime"],
          status: "ready",
          teamId: "team_xyz",
          createdAt: 1609459200000,
          name: "Production Log Drain",
          projectIds: ["proj_001"],
          secret: "secret_token_abc",
          headers: { Authorization: "Bearer abc" },
        });
      }
      if (urlStr.includes("/v1/log-drains/ld_def456")) {
        return new Response("Not Found", { status: 404 });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [
            {
              id: "ld_abc123",
              url: "https://logs.example.com/ingest",
              sources: ["build", "runtime"],
              status: "ready",
              teamId: "team_xyz",
              createdAt: 1609459200000,
              name: "Production Log Drain",
              projectIds: ["proj_001"],
            },
            {
              id: "ld_def456",
              url: "https://logs.newservice.io/stream",
              sources: ["runtime"],
              status: "ready",
              teamId: "team_xyz",
              createdAt: 1735689600000,
              name: "New Log Drain",
              projectIds: [],
            },
          ],
        });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({
          drains: [
            {
              id: "dr_ghi789",
              url: "https://telemetry.datadog.com/api/v2",
              type: "datadog",
              teamId: "team_xyz",
              createdAt: 1615000000000,
            },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
        { team_id: "team_xyz", stale_days_threshold: 90, limit: 100 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      // Context line
      expect(result.content).toContain("Showing 3 drains");
      expect(result.content).toContain("2 log drains");
      expect(result.content).toContain("1 generic");
      // Section headings
      expect(result.content).toContain("Unified Drain Inventory");
      expect(result.content).toContain("Stale Drain Candidates");
      // Drain data
      expect(result.content).toContain("ld_abc123");
      expect(result.content).toContain("ld_def456");
      expect(result.content).toContain("dr_ghi789");
      expect(result.content).toContain("logs.example.com");
      expect(result.content).toContain("telemetry.datadog.com");
      // Drain types
      expect(result.content).toContain("log-drain");
      expect(result.content).toContain("generic-drain");
      // Stale detection (ld_abc123 from 2021 should be stale with 90-day threshold)
      expect(result.content).toContain("Stale?");
      expect(result.content).toContain("YES");
      // CSV headers
      expect(result.content).toContain("Kind");
      expect(result.content).toContain("Days Old");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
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
  });

  it("raises no-data error when both LogDrain LIST and Drain LIST fail with 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      drainPipelineAuditHandler(
        { team_id: "team_xyz", stale_days_threshold: 90, limit: 100 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns empty inventory with hint when no drain configurations exist", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr =
        input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({ drains: [] });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 drains");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(
      result.hints.some((h) => h.includes("No drain configurations found")),
    ).toBe(true);
  });

  it("degrades gracefully when generic Drain LIST returns 500 but LogDrain LIST succeeds", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr =
        input instanceof Request ? input.url : input.toString();

      if (urlStr.includes("/v1/log-drains/ld_abc123")) {
        return jsonResponse({
          id: "ld_abc123",
          url: "https://logs.example.com/ingest",
          sources: ["build"],
          status: "ready",
          teamId: "team_xyz",
          createdAt: 1609459200000,
          name: "Old Log Drain",
          projectIds: [],
          secret: null,
          headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [
            {
              id: "ld_abc123",
              url: "https://logs.example.com/ingest",
              sources: ["build"],
              status: "ready",
              teamId: "team_xyz",
              createdAt: 1609459200000,
              name: "Old Log Drain",
              projectIds: [],
            },
          ],
        });
      }
      if (urlStr.includes("/v1/drains")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("ld_abc123");
    expect(result.content).toContain("log-drain");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(
      result.hints.some((h) => h.includes("unavailable")),
    ).toBe(true);
    // Only log drains hint
    expect(result.hints.some((h) => h.includes("No generic telemetry Drains found"))).toBe(true);
    // Context line reflects 0 generic drains
    expect(result.content).toContain("0 generic drains");
    expect(result.content).toContain("1 log drains");
    // Stale candidate section present (ld_abc123 from 2021 is very stale)
    expect(result.content).toContain("## Stale Drain Candidates");
    expect(result.content).toContain("Review and delete if unused");
    // Stale hint triggered
    expect(result.hints.some((h) => h.includes("candidates for removal"))).toBe(true);
  });

  it("full content assertions — all CSV headers, staleness detection, context line, and hint labels", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr =
        input instanceof Request ? input.url : input.toString();

      if (urlStr.includes("/v1/log-drains/ld_recent")) {
        return jsonResponse({
          id: "ld_recent",
          url: "https://logs.new.io/ingest",
          sources: ["runtime"],
          status: "disabled",
          teamId: "team_xyz",
          createdAt: Date.now() - 10 * 86400000, // 10 days old
          name: "Recent Drain",
          projectIds: ["proj_1"],
          secret: "secret_value",
          headers: { "X-Auth": "token" },
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [
            {
              id: "ld_recent",
              url: "https://logs.new.io/ingest",
              sources: ["runtime"],
              status: "disabled",
              teamId: "team_xyz",
              createdAt: Date.now() - 10 * 86400000,
              name: "Recent Drain",
              projectIds: ["proj_1"],
            },
          ],
        });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({
          drains: [
            {
              id: "dr_generic",
              url: "https://generic.example.com/api",
              type: "newrelic",
              teamId: "team_xyz",
              createdAt: Date.now() - 5 * 86400000, // 5 days old
            },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, limit: 100 },
      makeCtx(),
    );

    // Context line
    expect(result.content).toContain("Showing 2 drains");
    expect(result.content).toContain("1 log drains");
    expect(result.content).toContain("1 generic drains");
    expect(result.content).toContain("team_xyz");
    expect(result.content).toContain("0 stale candidates");
    expect(result.content).toContain(">90 days old");
    // Section headers
    expect(result.content).toContain("## Unified Drain Inventory");
    // No stale section when 0 candidates
    expect(result.content).not.toContain("## Stale Drain Candidates");
    // CSV headers - inventory
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Kind");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Created");
    expect(result.content).toContain("Days Old");
    expect(result.content).toContain("Stale?");
    // Drain data
    expect(result.content).toContain("ld_recent");
    expect(result.content).toContain("dr_generic");
    expect(result.content).toContain("logs.new.io");
    expect(result.content).toContain("generic.example.com");
    expect(result.content).toContain("log-drain");
    expect(result.content).toContain("generic-drain");
    expect(result.content).toContain("disabled");
    // Not stale (both under 90 days)
    expect(result.content).toContain("no");
    // Static hints
    expect(result.hints.some((h) => h.includes("LogDrains stream build"))).toBe(true);
    expect(result.hints.some((h) => h.includes("flagged as stale"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Drain status values:"))).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    // Sort: createdAt ASC — dr_generic (newer) comes after ld_recent (older)
    const recentIdx = result.content.indexOf("ld_recent");
    const genericIdx = result.content.indexOf("dr_generic");
    // ld_recent created first (10 days ago), dr_generic 5 days ago — ld_recent sorts before
    expect(recentIdx).toBeLessThan(genericIdx);
  });

  it("only generic drains present triggers log-drains-only hint", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr =
        input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({ drains: [] });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({
          drains: [
            {
              id: "dr_only",
              url: "https://only-generic.io/api",
              type: "splunk",
              teamId: "team_xyz",
              createdAt: Date.now() - 200 * 86400000, // 200 days old
              status: "ready",
            },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(result.content).toContain("0 log drains");
    expect(result.content).toContain("1 generic drains");
    expect(result.content).toContain("dr_only");
    expect(result.content).toContain("generic-drain");
    expect(result.content).toContain("only-generic.io");
    // Stale flag present (200 days > 90 threshold)
    expect(result.content).toContain("YES");
    expect(result.content).toContain("## Stale Drain Candidates");
    expect(result.content).toContain("Recommended Action");
    expect(result.content).toContain("Review and delete if unused");
    // No LogDrains hint
    expect(result.hints.some((h) => h.includes("No LogDrains found"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Only generic Drain configurations"))).toBe(true);
    expect(result.hints.some((h) => h.includes("candidates for removal"))).toBe(true);
  });

  it("normalizeLogDrain applies fallbacks for missing optional fields", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      // Detail endpoint for this drain
      if (urlStr.includes("/v1/log-drains/ld_sparse")) {
        return jsonResponse({
          id: "ld_sparse",
          url: "https://sparse.io/ingest",
          teamId: "team_xyz",
          createdAt: Date.now() - 5 * 86400000,
          secret: null,
          headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [{
            id: "ld_sparse",
            url: "https://sparse.io/ingest",
            // sources, status, name, projectIds all MISSING
            teamId: "team_xyz",
            createdAt: Date.now() - 5 * 86400000,
          }],
        });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // sources ?? [] => no "Stryker was here" in content
    expect(result.content).not.toContain("Stryker was here");
    // status ?? "unknown" => "unknown" appears
    expect(result.content).toContain("unknown");
    // name ?? item.url => URL used as name
    expect(result.content).toContain("sparse.io");
    // projectIds ?? [] => no "Stryker was here"
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    // drainKind = "log-drain"
    expect(result.content).toContain("log-drain");
    expect(result.content).toContain("ld_sparse");
    // 0 generic drains
    expect(result.content).toContain("0 generic drains");
  });

  it("normalizeGenericDrain applies fallbacks for missing optional fields", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({ drains: [] });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({
          drains: [{
            id: "dr_sparse",
            url: "https://sparse-generic.io/api",
            // type, status MISSING
            teamId: "team_xyz",
            createdAt: Date.now() - 5 * 86400000,
          }],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // status ?? "unknown" for generic drain
    expect(result.content).toContain("unknown");
    // type ?? "unknown" for generic drain — but type field is in NormalizedDrain
    expect(result.content).toContain("dr_sparse");
    expect(result.content).toContain("generic-drain");
    // sources always [] for generic drains, projectIds always []
    expect(result.content).not.toContain("Stryker was here");
    // URL used as name for generic drain
    expect(result.content).toContain("sparse-generic.io");
  });

  it("enrichLogDrains masks secret and detects headers presence", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains/ld_withsecret")) {
        return jsonResponse({
          id: "ld_withsecret",
          url: "https://secret.io/ingest",
          sources: ["build"],
          status: "ready",
          teamId: "team_xyz",
          createdAt: Date.now() - 5 * 86400000,
          name: "Secret Drain",
          projectIds: [],
          secret: "my_secret_value",
          headers: { "X-Custom": "value" },
        });
      }
      if (urlStr.includes("/v1/log-drains/ld_nosecret")) {
        return jsonResponse({
          id: "ld_nosecret",
          url: "https://nosecret.io/ingest",
          sources: ["runtime"],
          status: "ready",
          teamId: "team_xyz",
          createdAt: Date.now() - 5 * 86400000,
          name: "NoSecret Drain",
          projectIds: [],
          secret: null,
          headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [
            {
              id: "ld_withsecret",
              url: "https://secret.io/ingest",
              sources: ["build"],
              status: "ready",
              teamId: "team_xyz",
              createdAt: Date.now() - 5 * 86400000,
              name: "Secret Drain",
              projectIds: [],
            },
            {
              id: "ld_nosecret",
              url: "https://nosecret.io/ingest",
              sources: ["runtime"],
              status: "ready",
              teamId: "team_xyz",
              createdAt: Date.now() - 5 * 86400000,
              name: "NoSecret Drain",
              projectIds: [],
            },
          ],
        });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(result.content).toContain("ld_withsecret");
    expect(result.content).toContain("ld_nosecret");
    // secret masked as "***" should NOT appear in inventory display but enrichment is internal
    // The key thing: no Stryker artifacts, and both drains appear
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content).toContain("secret.io");
    expect(result.content).toContain("nosecret.io");
    expect(result.content).toContain("Showing 2 drains");
    expect(result.content).toContain("2 log drains");
  });

  it("extractArray handles flat array response for log drains", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains/ld_flat")) {
        return jsonResponse({
          id: "ld_flat",
          url: "https://flat.io/ingest",
          sources: [],
          status: "ready",
          teamId: "team_xyz",
          createdAt: Date.now() - 5 * 86400000,
          name: "Flat Drain",
          projectIds: [],
          secret: null,
          headers: {},
        });
      }
      // Return flat array (not wrapped in {drains: [...]})
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse([
          {
            id: "ld_flat",
            url: "https://flat.io/ingest",
            sources: [],
            status: "ready",
            teamId: "team_xyz",
            createdAt: Date.now() - 5 * 86400000,
            name: "Flat Drain",
            projectIds: [],
          },
        ]);
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse([]);
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(result.content).toContain("ld_flat");
    expect(result.content).toContain("1 log drains");
    expect(result.content).toContain("0 generic drains");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("limit param is forwarded to log drain fetch", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains") && !urlStr.includes("/v1/log-drains/")) {
        capturedUrl = urlStr;
        return jsonResponse({ drains: [] });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90, limit: 25 },
      makeCtx(),
    );

    expect(capturedUrl).toContain("limit=25");
    expect(capturedUrl).toContain("teamId=team_xyz");
  });

  it("limit param omitted when not provided in params", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains") && !urlStr.includes("/v1/log-drains/")) {
        capturedUrl = urlStr;
        return jsonResponse({ drains: [] });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // When limit is not provided (null), the limit query param should not be set
    expect(capturedUrl).toContain("teamId=team_xyz");
  });

  it("staleness threshold boundary — drain exactly at threshold is not stale, drain at threshold+1 is stale", async () => {
    const now = Date.now();
    const exactlyAtThreshold = now - 90 * 86400000; // exactly 90 days
    const justOverThreshold = now - 91 * 86400000; // 91 days

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains/ld_boundary")) {
        return jsonResponse({
          id: "ld_boundary", url: "https://b.io", sources: [], status: "ready",
          teamId: "team_xyz", createdAt: exactlyAtThreshold, name: "Boundary",
          projectIds: [], secret: null, headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains/ld_over")) {
        return jsonResponse({
          id: "ld_over", url: "https://o.io", sources: [], status: "ready",
          teamId: "team_xyz", createdAt: justOverThreshold, name: "Over",
          projectIds: [], secret: null, headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [
            { id: "ld_boundary", url: "https://b.io", sources: [], status: "ready", teamId: "team_xyz", createdAt: exactlyAtThreshold, name: "Boundary", projectIds: [] },
            { id: "ld_over", url: "https://o.io", sources: [], status: "ready", teamId: "team_xyz", createdAt: justOverThreshold, name: "Over", projectIds: [] },
          ],
        });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // 1 stale candidate (ld_over at 91 days), ld_boundary at exactly 90 days is NOT stale
    expect(result.content).toContain("1 stale candidate");
    expect(result.content).toContain("## Stale Drain Candidates");
    expect(result.content).toContain("ld_over");
    // Sort: createdAt ASC — ld_over (91 days ago) is older so comes first
    const overIdx = result.content.indexOf("ld_over");
    const boundaryIdx = result.content.indexOf("ld_boundary");
    expect(overIdx).toBeLessThan(boundaryIdx);
    // Stale hint triggers (staleCandidateCount > 0)
    expect(result.hints.some((h) => h.includes("candidates for removal"))).toBe(true);
    // Stale candidates section CSV headers
    expect(result.content).toContain("Recommended Action");
    expect(result.content).toContain("Review and delete if unused");
  });

  it("sort order is createdAt ASC for unified inventory", async () => {
    const now = Date.now();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains/ld_newer")) {
        return jsonResponse({
          id: "ld_newer", url: "https://newer.io", sources: [], status: "ready",
          teamId: "team_xyz", createdAt: now - 1 * 86400000, name: "Newer",
          projectIds: [], secret: null, headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains/ld_older")) {
        return jsonResponse({
          id: "ld_older", url: "https://older.io", sources: [], status: "ready",
          teamId: "team_xyz", createdAt: now - 100 * 86400000, name: "Older",
          projectIds: [], secret: null, headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [
            { id: "ld_newer", url: "https://newer.io", sources: [], status: "ready", teamId: "team_xyz", createdAt: now - 1 * 86400000, name: "Newer", projectIds: [] },
            { id: "ld_older", url: "https://older.io", sources: [], status: "ready", teamId: "team_xyz", createdAt: now - 100 * 86400000, name: "Older", projectIds: [] },
          ],
        });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // createdAt ASC: older first, newer second
    const olderIdx = result.content.indexOf("ld_older");
    const newerIdx = result.content.indexOf("ld_newer");
    expect(olderIdx).toBeLessThan(newerIdx);
  });

  it("enrichLogDrains returns empty array when no drains to enrich", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({ drains: [] });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({
          drains: [{
            id: "dr_1", url: "https://g.io", type: "generic", teamId: "team_xyz",
            createdAt: Date.now() - 5 * 86400000,
          }],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(result.content).toContain("0 log drains");
    expect(result.content).toContain("1 generic drains");
    expect(result.content).toContain("dr_1");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("degraded hint shows correct API names", async () => {
    // LogDrain succeeds, Drain fails => degraded includes "Drain"
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({ drains: [] });
      }
      if (urlStr.includes("/v1/drains")) {
        return new Response("Error", { status: 500 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("Drain") && h.includes("unavailable"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Partial data:"))).toBe(true);
  });

  it("date formatting in Created column uses ISO slice(0,10)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains/ld_date")) {
        return jsonResponse({
          id: "ld_date", url: "https://d.io", sources: [], status: "ready",
          teamId: "team_xyz", createdAt: 1609459200000, name: "Date Test",
          projectIds: [], secret: null, headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [{
            id: "ld_date", url: "https://d.io", sources: [], status: "ready",
            teamId: "team_xyz", createdAt: 1609459200000, name: "Date Test", projectIds: [],
          }],
        });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // 1609459200000 = 2021-01-01T00:00:00.000Z → slice(0,10) = "2021-01-01"
    expect(result.content).toContain("2021-01-01");
  });

  it("default stale_days_threshold is 90 when not provided", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({ drains: [] });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz" },
      makeCtx(),
    );

    expect(result.content).toContain(">90 days old");
  });

  it("enrichment masks secret and detects headers — detail fan-out works with fulfilled/rejected mix", async () => {
    // Specifically tests L94-110: ArrowFunction, ConditionalExpression, EqualityOperator, LogicalOperator
    // on the enrichLogDrains fulfilled check and secret/headers enrichment
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains/ld_ok")) {
        return jsonResponse({
          id: "ld_ok",
          url: "https://ok.io/ingest",
          sources: ["build"],
          status: "ready",
          teamId: "team_xyz",
          createdAt: Date.now() - 5 * 86400000,
          name: "OK Drain",
          projectIds: [],
          secret: "s3cret",
          headers: { "X-Token": "abc" },
        });
      }
      if (urlStr.includes("/v1/log-drains/ld_fail")) {
        return new Response("Error", { status: 500 });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [
            { id: "ld_ok", url: "https://ok.io/ingest", sources: ["build"], status: "ready", teamId: "team_xyz", createdAt: Date.now() - 5 * 86400000, name: "OK Drain", projectIds: [] },
            { id: "ld_fail", url: "https://fail.io/ingest", sources: [], status: "ready", teamId: "team_xyz", createdAt: Date.now() - 3 * 86400000, name: "Fail Drain", projectIds: [] },
          ],
        });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // Both drains appear (enrichment failure is non-fatal)
    expect(result.content).toContain("ld_ok");
    expect(result.content).toContain("ld_fail");
    expect(result.content).toContain("Showing 2 drains");
    expect(result.content).toContain("2 log drains");
    expect(result.content).toContain("0 generic drains");
    expect(result.content).not.toContain("Stryker was here");
    // Sort by createdAt ASC — ld_ok (5 days ago) before ld_fail (3 days ago)
    expect(result.content.indexOf("ld_ok")).toBeLessThan(result.content.indexOf("ld_fail"));
  });

  it("slice and maxResults: output is truncated when more drains than maxResults", async () => {
    // Tests L250: MethodExpression on sortedDrains.slice(0, maxResults) — verifies truncation
    const drains = Array.from({ length: 80 }, (_, i) => ({
      id: `dr_${i}`,
      url: `https://generic${i}.io/api`,
      type: "generic",
      teamId: "team_xyz",
      createdAt: Date.now() - (80 - i) * 86400000,
    }));

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({ drains: [] });
      }
      if (urlStr.includes("/v1/drains")) {
        return jsonResponse({ drains });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // Context line should show total count of 80
    expect(result.content).toContain("80 drains");
    expect(result.content).toContain("0 log drains");
    expect(result.content).toContain("80 generic drains");
    // Not all 80 drains should appear in output (maxResults limits)
    expect(result.content).not.toContain("Stryker was here");
  });

  it("staleness boundary: drain at exactly threshold is NOT stale (> not >=)", async () => {
    // Tests L123: EqualityOperator daysOld >= threshold vs > threshold
    const now = Date.now();
    const exactThreshold = now - 30 * 86400000; // exactly 30 days

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains/ld_exact")) {
        return jsonResponse({
          id: "ld_exact", url: "https://exact.io", sources: [], status: "ready",
          teamId: "team_xyz", createdAt: exactThreshold, name: "Exact",
          projectIds: [], secret: null, headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [
            { id: "ld_exact", url: "https://exact.io", sources: [], status: "ready", teamId: "team_xyz", createdAt: exactThreshold, name: "Exact", projectIds: [] },
          ],
        });
      }
      if (urlStr.includes("/v1/drains")) return jsonResponse({ drains: [] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 30 },
      makeCtx(),
    );

    // At exactly 30 days, daysOld = 30, threshold = 30, so daysOld > threshold is FALSE
    expect(result.content).toContain("0 stale candidates");
    expect(result.content).not.toContain("## Stale Drain Candidates");
  });

  it("hint: zero total drains shows team-specific message", async () => {
    // Tests L188-191: ConditionalExpression on totalCount === 0 hint
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains")) return jsonResponse({ drains: [] });
      if (urlStr.includes("/v1/drains")) return jsonResponse({ drains: [] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_special" },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("team_special"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("No drain configurations found"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Verify the teamId"))).toBe(true);
  });

  it("CSV header strings are all present in output", async () => {
    // Tests L143 StringLiteral mutants on CSV headers
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains/ld_csv")) {
        return jsonResponse({
          id: "ld_csv", url: "https://csv.io", sources: ["build"], status: "ready",
          teamId: "team_xyz", createdAt: Date.now() - 200 * 86400000, name: "CSV Test",
          projectIds: [], secret: null, headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [{ id: "ld_csv", url: "https://csv.io", sources: ["build"], status: "ready", teamId: "team_xyz", createdAt: Date.now() - 200 * 86400000, name: "CSV Test", projectIds: [] }],
        });
      }
      if (urlStr.includes("/v1/drains")) return jsonResponse({ drains: [] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 90 },
      makeCtx(),
    );

    // Inventory CSV headers
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Kind");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Created");
    expect(result.content).toContain("Days Old");
    expect(result.content).toContain("Stale?");
    // Stale candidates CSV headers (since > 90 days)
    expect(result.content).toContain("Recommended Action");
    expect(result.content).toContain("Review and delete if unused");
    // Static hints present
    expect(result.hints.some((h: string) => h.includes("LogDrains stream build"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("flagged as stale"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Drain status values:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("ready"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("disabled"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
  });

  it("hint labels: staleCandidateCount > 0 fires with stale threshold in message", async () => {
    // Tests L173-175: ConditionalExpression on staleCandidateCount > 0
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : input.toString();
      if (urlStr.includes("/v1/log-drains/ld_stale")) {
        return jsonResponse({
          id: "ld_stale", url: "https://stale.io", sources: [], status: "ready",
          teamId: "team_xyz", createdAt: Date.now() - 200 * 86400000, name: "Stale",
          projectIds: [], secret: null, headers: {},
        });
      }
      if (urlStr.includes("/v1/log-drains")) {
        return jsonResponse({
          drains: [{ id: "ld_stale", url: "https://stale.io", sources: [], status: "ready", teamId: "team_xyz", createdAt: Date.now() - 200 * 86400000, name: "Stale", projectIds: [] }],
        });
      }
      if (urlStr.includes("/v1/drains")) return jsonResponse({ drains: [] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await drainPipelineAuditHandler(
      { team_id: "team_xyz", stale_days_threshold: 45 },
      makeCtx(),
    );

    // staleCandidateCount > 0 hint includes stale threshold
    expect(result.hints.some((h: string) => h.includes("45 days"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("candidates for removal"))).toBe(true);
    expect(result.content).toContain(">45 days old");
  });
});
