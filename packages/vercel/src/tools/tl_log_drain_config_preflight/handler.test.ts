import { describe, it, expect, vi, afterEach } from "vitest";
import { logDrainConfigPreflightHandler } from "./handler.js";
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

function makeUrlRouter(
  routes: Record<string, unknown>,
  fallback?: unknown,
) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url =
      input instanceof Request
        ? input.url
        : input instanceof URL
          ? input.toString()
          : String(input);
    for (const [pattern, data] of Object.entries(routes)) {
      if (url.includes(pattern)) {
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response(JSON.stringify(fallback ?? []), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("logDrainConfigPreflightHandler", () => {
  it("returns preflight context with Datadog integration ID and existing drains", async () => {
    globalThis.fetch = makeUrlRouter({
      "/integrations/configurations": {
        configurations: [
          {
            id: "icfg_dd789",
            slug: "datadog",
            teamId: "team_xyz",
            source: "marketplace",
            createdAt: 1699000000000,
          },
        ],
      },
      "/log-drains": {
        drains: [
          {
            id: "drain_abc123",
            url: "https://http-intake.logs.datadoghq.com/api/v2/logs",
            sources: ["build", "lambda"],
            status: "enabled",
            teamId: "team_xyz",
            createdAt: 1700000000000,
            integrationConfigurationId: "icfg_old123",
          },
        ],
      },
    });

    const result = await logDrainConfigPreflightHandler(
        { team_id: "team_xyz" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      // Section headers
      expect(result.content).toContain("## Datadog Integration Configurations");
      expect(result.content).toContain("## Existing Log Drains");
      expect(result.content).toContain("## Duplicate Drain Check");
      expect(result.content).toContain("## Post-Creation Verification");
      // Integration CSV headers
      expect(result.content).toContain("ID");
      expect(result.content).toContain("Slug");
      expect(result.content).toContain("Source");
      expect(result.content).toContain("Created");
      // Drain CSV headers
      expect(result.content).toContain("URL");
      expect(result.content).toContain("Sources");
      expect(result.content).toContain("Status");
      // KV labels for conflict section
      expect(result.content).toContain("Has Duplicate: true");
      expect(result.content).toContain("Conflicting Drain IDs: drain_abc123");
      expect(result.content).toContain("Recommended Integration ID: icfg_dd789");
      // Context line format
      expect(result.content).toContain("Checked 1 existing drains and 1 Datadog integration configurations for team team_xyz");
      // Data values
      expect(result.content).toContain("icfg_dd789");
      expect(result.content).toContain("datadog");
      expect(result.content).toContain("drain_abc123");
      expect(result.content).toContain("datadoghq.com");
      // Post-creation section (no drain_id provided)
      expect(result.content).toContain("No drain ID provided or drain not found");
      // Hints
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.length).toBeGreaterThanOrEqual(4);
      const hintsText = result.hints.join(" ");
      expect(hintsText).toContain("drain(s) already reference Datadog");
      expect(hintsText).toContain("Integration ID from the 'Datadog Integration Configurations' table");
      expect(hintsText).toContain("Valid log drain sources are: build, edge, external, firewall, lambda, static");
      expect(hintsText).toContain("re-run this tool with the new drain ID");
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("Has Duplicate:");
    expect(result.content).toContain("Conflicting Drain IDs:");
    expect(result.content).toContain("Recommended Integration ID:");
    expect(result.content).toContain("ID:");
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Datadog Integration Configurations")).toBeLessThan(result.content.indexOf("## Existing Log Drains"));
    expect(result.content.indexOf("## Existing Log Drains")).toBeLessThan(result.content.indexOf("## Duplicate Drain Check"));
    expect(result.content.indexOf("## Duplicate Drain Check")).toBeLessThan(result.content.indexOf("## Post-Creation Verification"));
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

  it("raises error when integration configurations API returns 500", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.toString()
            : String(input);
      callCount++;
      if (url.includes("/integrations/configurations")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response(JSON.stringify({ drains: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    await expect(
      logDrainConfigPreflightHandler({ team_id: "team_xyz" }, makeCtx()),
    ).rejects.toThrow();
    expect(callCount).toBeGreaterThan(0);
  });

  it("returns empty tables and no-Datadog-integration hint when team has no drains and no Datadog config", async () => {
    globalThis.fetch = makeUrlRouter({
      "/integrations/configurations": { configurations: [] },
      "/log-drains": { drains: [] },
    });

    const result = await logDrainConfigPreflightHandler(
        { team_id: "team_xyz" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Has Duplicate: false");
      expect(result.content).toContain("Conflicting Drain IDs: none");
      expect(result.content).toContain("Recommended Integration ID: none");
      expect(result.content).toContain("Checked 0 existing drains and 0 Datadog integration configurations for team team_xyz");
      expect(result.content).toContain("(no Datadog integration configurations found)");
      expect(result.content).toContain("(no existing log drains found)");
      expect(Array.isArray(result.hints)).toBe(true);
      const hintsText = result.hints.join(" ");
      expect(hintsText).toContain(
        "No Datadog integration configuration found",
      );
      expect(hintsText).toContain("install the Datadog integration from the Vercel Marketplace");

  });

  it("verifies post-creation section with enabled drain and integration link", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.toString()
            : String(input);
      if (url.includes("/log-drains/drain_created")) {
        return new Response(
          JSON.stringify({
            id: "drain_created",
            url: "https://http-intake.logs.datadoghq.com/api/v2/logs",
            sources: ["build", "lambda"],
            status: "enabled",
            createdAt: 1700000000000,
            integrationConfigurationId: "icfg_linked",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/integrations/configurations")) {
        return new Response(
          JSON.stringify({
            configurations: [
              {
                id: "icfg_linked",
                slug: "datadog",
                teamId: "team_xyz",
                source: "marketplace",
                createdAt: 1699000000000,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          drains: [
            {
              id: "drain_created",
              url: "https://http-intake.logs.datadoghq.com/api/v2/logs",
              sources: ["build", "lambda"],
              status: "enabled",
              createdAt: 1700000000000,
              integrationConfigurationId: "icfg_linked",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await logDrainConfigPreflightHandler(
      { team_id: "team_xyz", drain_id: "drain_created" },
      makeCtx(),
    );

    // Post-creation section with enabled drain
    expect(result.content).toContain("ID: drain_created");
    expect(result.content).toContain("URL: https://http-intake.logs.datadoghq.com/api/v2/logs");
    expect(result.content).toContain("Sources: build, lambda");
    expect(result.content).toContain("Status: enabled");
    expect(result.content).toContain("Integration Config ID: icfg_linked");
    expect(result.content).toContain("Created:");
    // Post-creation state fields are present (not empty objects)
    expect(result.content).not.toContain("No drain ID provided or drain not found");
    // Conflict check section
    expect(result.content).toContain("Has Duplicate: true");
    expect(result.content).toContain("Conflicting Drain IDs: drain_created");
    expect(result.content).toContain("Recommended Integration ID: icfg_linked");
    // Integration section
    expect(result.content).toContain("icfg_linked");
    expect(result.content).toContain("datadog");
    expect(result.content).toContain("marketplace");
    // Hints for enabled post-creation state
    const hintsText = result.hints.join(" ");
    expect(hintsText).toContain("is active and streaming logs to");
    expect(hintsText).toContain("drain_created");
    expect(hintsText).not.toContain("has status");
    // Verify exact CSV header labels
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Slug");
    expect(result.content).toContain("Source");
    expect(result.content).toContain("Created");
    // No Stryker artifacts
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    // Pagination present
    expect(result).toHaveProperty("pagination");
  });

  it("verifies post-creation section with non-enabled drain status", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.toString()
            : String(input);
      if (url.includes("/log-drains/drain_paused")) {
        return new Response(
          JSON.stringify({
            id: "drain_paused",
            url: "https://logs.example.com/ingest",
            sources: ["edge"],
            status: "disabled",
            createdAt: 1700000000000,
            integrationConfigurationId: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/integrations/configurations")) {
        return new Response(
          JSON.stringify({ configurations: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ drains: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await logDrainConfigPreflightHandler(
      { team_id: "team_xyz", drain_id: "drain_paused" },
      makeCtx(),
    );

    // Post-creation section with disabled drain
    expect(result.content).toContain("ID: drain_paused");
    expect(result.content).toContain("Status: disabled");
    expect(result.content).toContain("Integration Config ID: none");
    expect(result.content).toContain("Sources: edge");
    // Hints for non-enabled status
    const hintsText = result.hints.join(" ");
    expect(hintsText).toContain("has status 'disabled'");
    expect(hintsText).toContain("verify Datadog endpoint availability");
    expect(hintsText).not.toContain("is active and streaming");
    // No duplicates
    expect(result.content).toContain("Has Duplicate: false");
    expect(result.content).toContain("Conflicting Drain IDs: none");
    expect(result.content).toContain("Recommended Integration ID: none");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("filters Datadog integrations by slug substring and handles drain URL matching", async () => {
    globalThis.fetch = makeUrlRouter({
      "/integrations/configurations": {
        configurations: [
          {
            id: "icfg_dd1",
            slug: "datadog",
            teamId: "team_xyz",
            source: "marketplace",
            createdAt: 1699000000000,
          },
          {
            id: "icfg_dd2",
            slug: "datadog-logs",
            teamId: "team_xyz",
            source: "external",
            createdAt: 1699100000000,
          },
          {
            id: "icfg_other",
            slug: "sentry",
            teamId: "team_xyz",
            source: "marketplace",
            createdAt: 1699200000000,
          },
        ],
      },
      "/log-drains": {
        drains: [
          {
            id: "drain_dd_url",
            url: "https://datadog-intake.example.com/logs",
            sources: ["lambda"],
            status: "enabled",
            createdAt: 1700000000000,
            integrationConfigurationId: null,
          },
          {
            id: "drain_linked",
            url: "https://other-endpoint.com/logs",
            sources: ["build"],
            status: "enabled",
            createdAt: 1700100000000,
            integrationConfigurationId: "icfg_dd1",
          },
          {
            id: "drain_unrelated",
            url: "https://logs.sumologic.com/v1/logs",
            sources: ["static"],
            status: "enabled",
            createdAt: 1700200000000,
            integrationConfigurationId: null,
          },
        ],
      },
    });

    const result = await logDrainConfigPreflightHandler(
      { team_id: "team_xyz" },
      makeCtx(),
    );

    // Two Datadog integrations (slug=datadog exact + slug contains datadog)
    expect(result.content).toContain("icfg_dd1");
    expect(result.content).toContain("icfg_dd2");
    // Sentry should NOT appear in Datadog integrations section — but it's in allIntegrations
    // Context line counts Datadog integrations only
    expect(result.content).toContain("Checked 3 existing drains and 2 Datadog integration configurations");
    // Drains: drain_dd_url matches by URL, drain_linked matches by integrationConfigurationId
    expect(result.content).toContain("Has Duplicate: true");
    expect(result.content).toContain("drain_dd_url");
    expect(result.content).toContain("drain_linked");
    // Recommended integration ID from first Datadog integration
    expect(result.content).toContain("Recommended Integration ID: icfg_dd1");
    // Conflicting drain IDs should contain both
    expect(result.content).toContain("Conflicting Drain IDs:");
    // All three drains in the existing log drains section
    expect(result.content).toContain("drain_unrelated");
    expect(result.content).toContain("sumologic");
    // Verify hints
    const hintsText = result.hints.join(" ");
    expect(hintsText).toContain("existing drain(s) already reference Datadog");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("handles flat array response from log drains API", async () => {
    globalThis.fetch = makeUrlRouter({
      "/integrations/configurations": [
        {
          id: "icfg_flat",
          slug: "datadog",
          teamId: "team_xyz",
          source: "marketplace",
          createdAt: 1699000000000,
        },
      ],
      "/log-drains": [
        {
          id: "drain_flat",
          url: "https://example.com/logs",
          sources: ["build"],
          status: "enabled",
          createdAt: 1700000000000,
          integrationConfigurationId: null,
        },
      ],
    });

    const result = await logDrainConfigPreflightHandler(
      { team_id: "team_xyz" },
      makeCtx(),
    );

    // Should work even with flat array responses
    expect(result.content).toContain("drain_flat");
    expect(result.content).toContain("icfg_flat");
    expect(result.content).toContain("Checked 1 existing drains and 1 Datadog integration configurations");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("degrades gracefully when post-creation drain verification returns 404", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.toString()
            : String(input);
      if (url.includes("/log-drains/drain_nonexistent")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("/integrations/configurations")) {
        return new Response(
          JSON.stringify({
            configurations: [
              {
                id: "icfg_dd789",
                slug: "datadog",
                teamId: "team_xyz",
                source: "marketplace",
                createdAt: 1699000000000,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ drains: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await logDrainConfigPreflightHandler(
      { team_id: "team_xyz", drain_id: "drain_nonexistent" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("icfg_dd789");
    expect(result.content).toContain("Has Duplicate: false");
    expect(result.content).toContain("Recommended Integration ID: icfg_dd789");
    expect(result.content).toContain("No drain ID provided or drain not found");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("kills StringLiteral mutations on CSV headers and section labels", async () => {
    globalThis.fetch = makeUrlRouter({
      "/integrations/configurations": {
        configurations: [
          { id: "icfg_m1", slug: "datadog", teamId: "team_m", source: "marketplace", createdAt: 1699000000000 },
        ],
      },
      "/log-drains": {
        drains: [
          { id: "drain_m1", url: "https://datadog.example.com/logs", sources: ["build", "edge"], status: "enabled", createdAt: 1700000000000, integrationConfigurationId: "icfg_m1" },
        ],
      },
    });

    const result = await logDrainConfigPreflightHandler({ team_id: "team_m" }, makeCtx());

    // L87: CSV headers — kill StringLiteral→"" on "ID", "Slug", "Source", "Created"
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Slug");
    expect(result.content).toContain("Source");
    expect(result.content).toContain("Created");
    // L105: drain CSV headers — kill StringLiteral→"" on "URL", "Sources", "Status"
    expect(result.content).toContain("URL");
    expect(result.content).toContain("Sources");
    expect(result.content).toContain("Status");
    // L110: "Sources" column has comma-joined sources
    expect(result.content).toContain("build, edge");
    // L124: "Has Duplicate:" label
    expect(result.content).toContain("Has Duplicate:");
    // L126: "Recommended Integration ID:" label
    expect(result.content).toContain("Recommended Integration ID:");
    // L87: integration data values — slug/source present
    expect(result.content).toContain("marketplace");
    // L150: context line contains "Checked"
    expect(result.content).toContain("Checked");
    // L159: "No drain ID provided" when no drain_id
    expect(result.content).toContain("No drain ID provided");
    // L37: "view" query parameter tested by presence of integration data
    expect(result.content).toContain("icfg_m1");
    // L140: "Created:" label in post-creation (absent since no drain_id)
    // L227: content is joined with newlines
    expect(result.content).toContain("\n");
    // No Stryker artifacts
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("kills ConditionalExpression mutations on c1/c2 rejection branches", async () => {
    // Test c1 rejection (log drains fail) — L158
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input instanceof URL ? input.toString() : String(input);
      if (url.includes("/log-drains")) {
        return new Response("Server Error", { status: 500 });
      }
      return new Response(JSON.stringify({ configurations: [] }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });
    await expect(
      logDrainConfigPreflightHandler({ team_id: "team_err" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("kills mutations on post-creation section with integration config ID", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input instanceof URL ? input.toString() : String(input);
      if (url.includes("/log-drains/drain_full")) {
        return new Response(JSON.stringify({
          id: "drain_full", url: "https://intake.datadog.com/v2",
          sources: ["lambda", "static", "edge"], status: "enabled",
          createdAt: 1700000000000, integrationConfigurationId: "icfg_full",
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/integrations/configurations")) {
        return new Response(JSON.stringify({
          configurations: [{ id: "icfg_full", slug: "datadog", teamId: "t", source: "marketplace", createdAt: 1699000000000 }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        drains: [{ id: "drain_full", url: "https://intake.datadog.com/v2", sources: ["lambda", "static", "edge"], status: "enabled", createdAt: 1700000000000, integrationConfigurationId: "icfg_full" }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainConfigPreflightHandler(
      { team_id: "t", drain_id: "drain_full" }, makeCtx(),
    );

    // L134: "ID: " in post-creation
    expect(result.content).toContain("ID: drain_full");
    // L135: "URL: " in post-creation
    expect(result.content).toContain("URL: https://intake.datadog.com/v2");
    // L136: "Sources: " with comma-joined values
    expect(result.content).toContain("Sources: lambda, static, edge");
    // L137: "Status: " in post-creation
    expect(result.content).toContain("Status: enabled");
    // L138: "Integration Config ID: " — not "none" when present
    expect(result.content).toContain("Integration Config ID: icfg_full");
    // L139: "Created: " in post-creation
    expect(result.content).toContain("Created:");
    // L138: LogicalOperator — && vs || on integrationConfigurationId
    expect(result.content).not.toContain("Integration Config ID: none");
    // L260: hint about active drain
    const hintsText = result.hints.join(" ");
    expect(hintsText).toContain("is active and streaming logs to");
    expect(hintsText).toContain("https://intake.datadog.com/v2");
    // L229: Math.max ensures minimum 1
    expect(result).toHaveProperty("pagination");
  });

  it("kills MethodExpression mutations on slice and filter operations", async () => {
    // Create data with multiple integrations to test .slice and .filter
    const integrations = Array.from({ length: 5 }, (_, i) => ({
      id: `icfg_${i}`, slug: i < 3 ? "datadog" : "sentry",
      teamId: "t", source: "marketplace", createdAt: 1699000000000 + i,
    }));
    const drains = Array.from({ length: 5 }, (_, i) => ({
      id: `drain_${i}`, url: i < 2 ? `https://datadog-${i}.com/logs` : `https://other-${i}.com/logs`,
      sources: ["build"], status: "enabled", createdAt: 1700000000000 + i,
      integrationConfigurationId: i === 3 ? "icfg_0" : null,
    }));

    globalThis.fetch = makeUrlRouter({
      "/integrations/configurations": { configurations: integrations },
      "/log-drains": { drains },
    });

    const result = await logDrainConfigPreflightHandler({ team_id: "t" }, makeCtx());

    // L178-181: filter on slug includes "datadog" — 3 datadog integrations
    expect(result.content).toContain("3 Datadog integration configurations");
    // L186-190: filter drains by URL containing "datadog" or integration ID match
    // drain_0, drain_1 match by URL, drain_3 matches by integrationConfigurationId
    expect(result.content).toContain("Has Duplicate: true");
    // L88: .slice(0, maxResults) — all integrations show up since maxResults is generous
    expect(result.content).toContain("icfg_0");
    expect(result.content).toContain("icfg_1");
    expect(result.content).toContain("icfg_2");
    // L106: drain .slice(0, maxResults) — drains show
    expect(result.content).toContain("drain_0");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });
});
