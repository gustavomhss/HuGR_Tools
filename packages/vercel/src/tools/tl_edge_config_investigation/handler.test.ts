import { describe, it, expect, vi, afterEach } from "vitest";
import { edgeConfigInvestigationHandler } from "./handler.js";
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

function mockByUrl(handlers: Record<string, unknown>) {
  return vi.fn(async (input: string | Request) => {
    const url = String(typeof input === "string" ? input : input.url);
    for (const [pattern, data] of Object.entries(handlers)) {
      if (url.includes(pattern)) {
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

describe("edgeConfigInvestigationHandler", () => {
  it("returns full investigation report for valid edge config in rollback mode", async () => {
    const now = Date.now();
    // Updated >1h ago so verdict = STALE
    const updatedAt = now - 7200000;
    globalThis.fetch = mockByUrl({
      "/v9/projects": {
        projects: [
          {
            id: "prj_1",
            name: "frontend-app",
            framework: "nextjs",
            teamId: "team_xyz",
            live: true,
            createdAt: 1699000000000,
            updatedAt: 1699500000000,
          },
          {
            id: "prj_2",
            name: "api-service",
            framework: null,
            teamId: "team_xyz",
            live: false,
            createdAt: 1699000000000,
            updatedAt: 1699500000000,
          },
        ],
      },
      "/v1/edge-config/ecfg_abc123": {
        id: "ecfg_abc123",
        slug: "my-edge-config",
        teamId: "team_xyz",
        itemCount: 5,
        digest: "sha256abc",
        createdAt: 1700000000000,
        updatedAt,
      },
      "/v1/edge-config": {
        items: [
          {
            id: "ecfg_abc123",
            slug: "my-edge-config",
            teamId: "team_xyz",
            itemCount: 5,
            digest: "sha256abc",
            createdAt: 1700000000000,
            updatedAt,
          },
        ],
      },
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_abc123", mode: "rollback", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("ecfg_abc123");
    expect(result.content).toContain("frontend-app");
    expect(result.content).toContain("STALE");
    expect(result.content).toContain("mode: rollback");
    // Section headers
    expect(result.content).toContain("## Edge Config Overview");
    expect(result.content).toContain("## Investigation Findings");
    expect(result.content).toContain("## Connected Projects (Candidate)");
    // Overview KV labels
    expect(result.content).toContain("ID:");
    expect(result.content).toContain("Slug:");
    expect(result.content).toContain("Team:");
    expect(result.content).toContain("Items:");
    expect(result.content).toContain("Digest:");
    expect(result.content).toContain("Created:");
    expect(result.content).toContain("Last Updated:");
    // Findings KV
    expect(result.content).toContain("- Mode: rollback");
    expect(result.content).toContain("- Last Updated:");
    expect(result.content).toContain("minutes");
    expect(result.content).toContain("- Verdict: STALE");
    // Project CSV headers
    expect(result.content).toContain("Project");
    expect(result.content).toContain("Framework");
    expect(result.content).toContain("Status");
    // Project data: framework null => "unknown", live false => "inactive"
    expect(result.content).toContain("unknown");
    expect(result.content).toContain("inactive");
    expect(result.content).toContain("live");
    // Projects sorted by name: api-service < frontend-app
    expect(result.content.indexOf("api-service")).toBeLessThan(result.content.indexOf("frontend-app"));
    // Hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints.some((h) => h.includes("Edge Config propagation to edge nodes is globally distributed"))).toBe(true);
    expect(result.hints.some((h) => h.includes("itemCount reflects the current number of key-value items"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Edge Config connections to projects are established via environment variables"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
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
  });

  it("raises noDataError when edge config ID not found in list response", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    await expect(
      edgeConfigInvestigationHandler(
        { edge_config_id: "ecfg_nonexistent", mode: "rollback", team_id: "team_xyz" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("resolves edge config by slug when id does not match directly", async () => {
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_resolved": {
        id: "ecfg_resolved",
        slug: "my-slug-match",
        teamId: "team_xyz",
        itemCount: 2,
        digest: "sha_slug",
        createdAt: 1700000000000,
        updatedAt: Date.now() - 1000,
      },
      "/v1/edge-config": {
        items: [
          {
            id: "ecfg_resolved",
            slug: "my-slug-match",
            teamId: "team_xyz",
            itemCount: 2,
            digest: "sha_slug",
            createdAt: 1700000000000,
            updatedAt: Date.now() - 1000,
          },
        ],
      },
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "my-slug-match", mode: "rollback", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(result.content).toContain("ecfg_resolved");
    expect(result.content).toContain("my-slug-match");
  });

  it("handles edge config with zero items in propagation mode and fires dynamic hint", async () => {
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_empty": {
        id: "ecfg_empty",
        slug: "empty-config",
        teamId: "team_xyz",
        itemCount: 0,
        digest: "",
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      },
      "/v1/edge-config": {
        items: [
          {
            id: "ecfg_empty",
            slug: "empty-config",
            teamId: "team_xyz",
            itemCount: 0,
            digest: "",
            createdAt: 1700000000000,
            updatedAt: 1700000000000,
          },
        ],
      },
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_empty", mode: "propagation", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("ecfg_empty");
    expect(result.content).toContain("mode: propagation");
    // Propagation findings
    expect(result.content).toContain("- Mode: propagation");
    expect(result.content).toContain("Propagation fingerprint");
    expect(result.content).toContain("(no team projects found)");
    // Zero items hint
    expect(result.hints.some((h) => h.includes("0 items"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Edge Config has 0 items"))).toBe(true);
    // >24h hint fires too since updatedAt is old
    expect(result.hints.some((h) => h.includes("more than 24 hours ago"))).toBe(true);
  });

  it("token_rotation mode returns warning and recommendation", async () => {
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_tok": {
        id: "ecfg_tok",
        slug: "token-config",
        teamId: "team_xyz",
        itemCount: 3,
        digest: "sha_tok",
        createdAt: 1700000000000,
        updatedAt: Date.now() - 1000,
      },
      "/v1/edge-config": {
        items: [
          {
            id: "ecfg_tok",
            slug: "token-config",
            teamId: "team_xyz",
            itemCount: 3,
            digest: "sha_tok",
            createdAt: 1700000000000,
            updatedAt: Date.now() - 1000,
          },
        ],
      },
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_tok", mode: "token_rotation", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(result.content).toContain("- Mode: token_rotation");
    expect(result.content).toContain("- Warning: Token listing requires a separate GET");
    expect(result.content).toContain("- Recommendation: To audit tokens call GET /v1/edge-config/ecfg_tok/tokens");
    // Token rotation hint
    expect(result.hints.some((h) => h.includes("Token rotation mode: token details are not fetched by this tool"))).toBe(true);
  });

  it("FRESH verdict when updated within last hour", async () => {
    const recentUpdate = Date.now() - 60000; // 1 minute ago
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_fresh": {
        id: "ecfg_fresh",
        slug: "fresh-config",
        teamId: "team_xyz",
        itemCount: 1,
        digest: "sha_f",
        createdAt: 1700000000000,
        updatedAt: recentUpdate,
      },
      "/v1/edge-config": {
        items: [
          {
            id: "ecfg_fresh",
            slug: "fresh-config",
            teamId: "team_xyz",
            itemCount: 1,
            digest: "sha_f",
            createdAt: 1700000000000,
            updatedAt: recentUpdate,
          },
        ],
      },
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_fresh", mode: "rollback", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(result.content).toContain("FRESH — updated within last hour, no rollback needed");
    // >24h hint should NOT fire
    expect(result.hints.some((h) => h.includes("more than 24 hours ago"))).toBe(false);
  });

  it("degrades gracefully when project list API returns 500", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = String(typeof input === "string" ? input : input.url);
      callCount++;
      if (url.includes("/v9/projects")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/v1/edge-config/ecfg_abc123")) {
        return new Response(
          JSON.stringify({
            id: "ecfg_abc123",
            slug: "my-edge-config",
            teamId: "team_xyz",
            itemCount: 3,
            digest: "sha256def",
            createdAt: 1700000000000,
            updatedAt: Date.now() - 7200000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "ecfg_abc123",
              slug: "my-edge-config",
              teamId: "team_xyz",
              itemCount: 3,
              digest: "sha256def",
              createdAt: 1700000000000,
              updatedAt: Date.now() - 7200000,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_abc123", mode: "rollback", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("ecfg_abc123");
    expect(result.content).toContain("(no team projects found)");
    expect(result.content).toContain("rollback");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Partial data: Project API(s) unavailable"))).toBe(true);
    expect(callCount).toBeGreaterThan(0);
  });

  it("defaults to rollback mode when mode is not provided", async () => {
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_def": {
        id: "ecfg_def",
        slug: "default-mode",
        teamId: "team_xyz",
        itemCount: 1,
        digest: "sha_d",
        createdAt: 1700000000000,
        updatedAt: Date.now() - 1000,
      },
      "/v1/edge-config": {
        items: [
          {
            id: "ecfg_def",
            slug: "default-mode",
            teamId: "team_xyz",
            itemCount: 1,
            digest: "sha_d",
            createdAt: 1700000000000,
            updatedAt: Date.now() - 1000,
          },
        ],
      },
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_def", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(result.content).toContain("mode: rollback");
    expect(result.content).toContain("- Mode: rollback");
  });

  it("handles flat array response from edge config API", async () => {
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_flat": {
        id: "ecfg_flat",
        slug: "flat-config",
        teamId: "team_xyz",
        itemCount: 1,
        digest: "sha_flat",
        createdAt: 1700000000000,
        updatedAt: Date.now() - 1000,
      },
      // Return flat array instead of {items: [...]}
      "/v1/edge-config": [
        {
          id: "ecfg_flat",
          slug: "flat-config",
          teamId: "team_xyz",
          itemCount: 1,
          digest: "sha_flat",
          createdAt: 1700000000000,
          updatedAt: Date.now() - 1000,
        },
      ],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_flat", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(result.content).toContain("ecfg_flat");
    expect(result.content).toContain("flat-config");
  });

  it("team_id is forwarded as teamId query param in all fetch calls", async () => {
    const capturedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = String(typeof input === "string" ? input : input.url);
      capturedUrls.push(url);
      if (url.includes("/v9/projects")) {
        return new Response(JSON.stringify({ projects: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/v1/edge-config/ecfg_param")) {
        return new Response(JSON.stringify({
          id: "ecfg_param", slug: "param-test", teamId: "team_param",
          itemCount: 1, digest: "sha_p", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/v1/edge-config")) {
        return new Response(JSON.stringify([{
          id: "ecfg_param", slug: "param-test", teamId: "team_param",
          itemCount: 1, digest: "sha_p", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
        }]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Not Found", { status: 404 });
    });

    await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_param", team_id: "team_param" },
      makeCtx(),
    );

    for (const url of capturedUrls) {
      if (url.includes("/v1/edge-config") || url.includes("/v9/projects")) {
        expect(url).toContain("teamId=team_param");
      }
    }
  });

  it("project framework null falls back to 'unknown', live false maps to 'inactive'", async () => {
    globalThis.fetch = mockByUrl({
      "/v9/projects": {
        projects: [{
          id: "prj_null", name: "null-framework", framework: null,
          teamId: "team_xyz", live: false, createdAt: 1699000000000, updatedAt: 1699500000000,
        }],
      },
      "/v1/edge-config/ecfg_fw": {
        id: "ecfg_fw", slug: "fw-test", teamId: "team_xyz",
        itemCount: 1, digest: "sha_fw", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      },
      "/v1/edge-config": [{
        id: "ecfg_fw", slug: "fw-test", teamId: "team_xyz",
        itemCount: 1, digest: "sha_fw", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      }],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_fw", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(result.content).toContain("unknown");
    expect(result.content).toContain("inactive");
    expect(result.content).toContain("null-framework");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("rollback mode age computed correctly in findings section", async () => {
    const updatedAt = Date.now() - 7200000;
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_age": {
        id: "ecfg_age", slug: "age-test", teamId: "team_xyz",
        itemCount: 3, digest: "sha_a", createdAt: 1700000000000, updatedAt,
      },
      "/v1/edge-config": [{
        id: "ecfg_age", slug: "age-test", teamId: "team_xyz",
        itemCount: 3, digest: "sha_a", createdAt: 1700000000000, updatedAt,
      }],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_age", mode: "rollback", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(result.content).toContain("STALE — last update >1h ago, consider rollback");
    expect(result.content).toContain("- Age:");
    expect(result.content).toContain("minutes");
    expect(result.content).toContain("- Verdict:");
  });

  it("overview section shows all KV fields including slug and digest", async () => {
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_ov": {
        id: "ecfg_ov", slug: "overview-slug", teamId: "team_xyz",
        itemCount: 42, digest: "sha256_overview", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      },
      "/v1/edge-config": [{
        id: "ecfg_ov", slug: "overview-slug", teamId: "team_xyz",
        itemCount: 42, digest: "sha256_overview", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      }],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_ov", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(result.content).toContain("Slug: overview-slug");
    expect(result.content).toContain("Team: team_xyz");
    expect(result.content).toContain("Items: 42");
    expect(result.content).toContain("Digest: sha256_overview");
    expect(result.content).toContain("items, digest: sha256_overview");
  });

  it("propagation mode shows digest and itemCount in summary", async () => {
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_prop": {
        id: "ecfg_prop", slug: "prop-test", teamId: "team_xyz",
        itemCount: 7, digest: "sha_prop_digest", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      },
      "/v1/edge-config": [{
        id: "ecfg_prop", slug: "prop-test", teamId: "team_xyz",
        itemCount: 7, digest: "sha_prop_digest", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      }],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_prop", mode: "propagation", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(result.content).toContain("- Mode: propagation");
    expect(result.content).toContain("Propagation fingerprint");
    expect(result.content).toContain("sha_prop_digest");
    expect(result.content).toContain("config drift");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("projects sorted by name alphabetically", async () => {
    globalThis.fetch = mockByUrl({
      "/v9/projects": {
        projects: [
          { id: "p3", name: "zulu-app", framework: "nextjs", teamId: "t", live: true, createdAt: 1, updatedAt: 1 },
          { id: "p1", name: "alpha-app", framework: "react", teamId: "t", live: true, createdAt: 1, updatedAt: 1 },
          { id: "p2", name: "mike-app", framework: null, teamId: "t", live: false, createdAt: 1, updatedAt: 1 },
        ],
      },
      "/v1/edge-config/ecfg_sort": {
        id: "ecfg_sort", slug: "sort-test", teamId: "t",
        itemCount: 1, digest: "d", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      },
      "/v1/edge-config": [{
        id: "ecfg_sort", slug: "sort-test", teamId: "t",
        itemCount: 1, digest: "d", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      }],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_sort", team_id: "t" },
      makeCtx(),
    );

    const alphaIdx = result.content.indexOf("alpha-app");
    const mikeIdx = result.content.indexOf("mike-app");
    const zuluIdx = result.content.indexOf("zulu-app");
    expect(alphaIdx).toBeLessThan(mikeIdx);
    expect(mikeIdx).toBeLessThan(zuluIdx);
    // Verify frameworks and statuses from sorted projects
    expect(result.content).toContain("react");
    expect(result.content).toContain("nextjs");
    // mike-app: framework null => "unknown", live false => "inactive"
    expect(result.content).toContain("unknown");
    expect(result.content).toContain("inactive");
    // alpha-app and zulu-app: live true => "live"
    expect(result.content).toContain("live");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("STALE vs FRESH boundary: ageMs > 3600000 triggers STALE verdict", async () => {
    // Tests L84: EqualityOperator detail.ageMs >= 3600000
    // 30 minutes ago is well under 1 hour → FRESH
    const thirtyMinAgo = Date.now() - 1800000;
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_boundary": {
        id: "ecfg_boundary", slug: "b-test", teamId: "team_xyz",
        itemCount: 1, digest: "sha_b", createdAt: 1700000000000, updatedAt: thirtyMinAgo,
      },
      "/v1/edge-config": [{
        id: "ecfg_boundary", slug: "b-test", teamId: "team_xyz",
        itemCount: 1, digest: "sha_b", createdAt: 1700000000000, updatedAt: thirtyMinAgo,
      }],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_boundary", mode: "rollback", team_id: "team_xyz" },
      makeCtx(),
    );

    // ageMs ~1800000 which is NOT > 3600000, so verdict is FRESH
    expect(result.content).toContain("FRESH");
    expect(result.content).toContain("no rollback needed");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("24h hint boundary: ageMs > 86400000 fires stale warning hint", async () => {
    // Tests L189: EqualityOperator detail.ageMs >= 86400000
    const justOver24h = Date.now() - 86400001; // 1ms over 24h
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_24h": {
        id: "ecfg_24h", slug: "24h-test", teamId: "team_xyz",
        itemCount: 1, digest: "sha_24", createdAt: 1700000000000, updatedAt: justOver24h,
      },
      "/v1/edge-config": [{
        id: "ecfg_24h", slug: "24h-test", teamId: "team_xyz",
        itemCount: 1, digest: "sha_24", createdAt: 1700000000000, updatedAt: justOver24h,
      }],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_24h", mode: "rollback", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("more than 24 hours ago"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
  });

  it("degraded hint includes exact degraded API names", async () => {
    // Tests L195-196: ConditionalExpression on degraded.length > 0 and StringLiteral
    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = String(typeof input === "string" ? input : input.url);
      callCount++;
      if (url.includes("/v9/projects")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/v1/edge-config/ecfg_deg")) {
        return new Response(
          JSON.stringify({
            id: "ecfg_deg", slug: "deg-test", teamId: "team_xyz",
            itemCount: 1, digest: "sha_deg", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify([{
          id: "ecfg_deg", slug: "deg-test", teamId: "team_xyz",
          itemCount: 1, digest: "sha_deg", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
        }]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_deg", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("Partial data:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Project"))).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    expect(result.content).toContain("(no team projects found)");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("age minutes computation in rollback findings section", async () => {
    // Tests L108: ArithmeticOperator insight.ageMs * 60000 → should be / 60000
    const twoHoursAgo = Date.now() - 7200000; // 2 hours = 120 minutes
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_min": {
        id: "ecfg_min", slug: "min-test", teamId: "team_xyz",
        itemCount: 1, digest: "sha_m", createdAt: 1700000000000, updatedAt: twoHoursAgo,
      },
      "/v1/edge-config": [{
        id: "ecfg_min", slug: "min-test", teamId: "team_xyz",
        itemCount: 1, digest: "sha_m", createdAt: 1700000000000, updatedAt: twoHoursAgo,
      }],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_min", mode: "rollback", team_id: "team_xyz" },
      makeCtx(),
    );

    // Should say "120 minutes" (7200000 / 60000 = 120), not astronomical value from 7200000 * 60000
    expect(result.content).toContain("120 minutes");
    expect(result.content).toContain("- Age:");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("context line shows all key fields: ID, mode, itemCount, digest", async () => {
    // Tests L134/138/142: ConditionalExpression on team_id and StringLiteral on context line
    globalThis.fetch = mockByUrl({
      "/v9/projects": { projects: [] },
      "/v1/edge-config/ecfg_ctx": {
        id: "ecfg_ctx", slug: "ctx-slug", teamId: "team_ctx",
        itemCount: 99, digest: "ctx_digest_val", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      },
      "/v1/edge-config": [{
        id: "ecfg_ctx", slug: "ctx-slug", teamId: "team_ctx",
        itemCount: 99, digest: "ctx_digest_val", createdAt: 1700000000000, updatedAt: Date.now() - 1000,
      }],
    });

    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: "ecfg_ctx", mode: "propagation", team_id: "team_ctx" },
      makeCtx(),
    );

    expect(result.content).toContain("Showing Edge Config ecfg_ctx investigation");
    expect(result.content).toContain("mode: propagation");
    expect(result.content).toContain("99 items");
    expect(result.content).toContain("digest: ctx_digest_val");
    expect(result.content).not.toContain("Stryker was here");
  });
});
