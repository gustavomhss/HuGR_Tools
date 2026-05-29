import { describe, it, expect, vi, afterEach } from "vitest";
import { logDrainHealthCheckHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function urlStr(input: RequestInfo | URL): string {
  if (input instanceof Request) return input.url;
  return String(input);
}

// ─── Tests ───────────────────────────────────────────────────────

describe("logDrainHealthCheckHandler", () => {
  it("returns HEALTHY verdict for an enabled drain with full configuration", async () => {
    const c2Data = {
      id: "ld_abc123",
      url: "https://http-intake.logs.datadoghq.com/api/v2/logs",
      sources: ["lambda", "static"],
      status: "enabled",
      createdAt: 1700000000000,
      teamId: "team_xyz",
      projectIds: ["prj_1", "prj_2"],
      environments: ["production"],
      headers: { "DD-API-KEY": "secret" },
      integrationConfigurationId: "icfg_789",
    };
    const c1Data = {
      drains: [
        { id: "ld_abc123", url: "https://http-intake.logs.datadoghq.com/api/v2/logs", sources: ["lambda", "static"], status: "enabled", createdAt: 1700000000000, teamId: "team_xyz" },
        { id: "ld_def456", url: "https://logs.example.com/ingest", sources: ["build"], status: "enabled", createdAt: 1710000000000, teamId: "team_xyz" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler(
        { drain_id: "ld_abc123", team_id: "team_xyz" },
        makeCtx(),
      );

      expect(typeof result.content).toBe("string");
      // Context line format
      expect(result.content).toContain("Log drain ld_abc123 | Status: enabled | Verdict: HEALTHY");
      // Section headers
      expect(result.content).toContain("## Health Verdict");
      expect(result.content).toContain("## Drain Configuration");
      expect(result.content).toContain("## Fleet Context");
      // Health verdict KV labels
      expect(result.content).toContain("Verdict: HEALTHY");
      expect(result.content).toContain("Status: enabled");
      expect(result.content).toContain("Age (days):");
      expect(result.content).toContain("Source Warning: false");
      expect(result.content).toContain("Environment Warning: false");
      // Drain config CSV headers
      expect(result.content).toContain("Field");
      expect(result.content).toContain("Value");
      // Config row values
      expect(result.content).toContain("lambda, static");
      expect(result.content).toContain("prj_1, prj_2");
      expect(result.content).toContain("icfg_789");
      // Fleet context KV labels
      expect(result.content).toContain("Total Drains: 2");
      expect(result.content).toContain("Enabled Drains: 2");
      expect(result.content).toContain("Disabled Drains: 0");
      expect(result.content).toContain("Drain Present in Fleet: true");
      // Security: no secrets leaked
      expect(result.content).not.toContain("DD-API-KEY");
      expect(result.content).not.toContain("secret");
      // Hints
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.length).toBeGreaterThanOrEqual(5);
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("Verdict:");
    expect(result.content).toContain("Status:");
    expect(result.content).toContain("Source Warning:");
    expect(result.content).toContain("Environment Warning:");
    // Disabled drain hint is conditional
    // No sources hint is conditional
      expect(result.hints.some((h) => h.includes("icfg_789"))).toBe(true);
      expect(result.hints.some((h) => h.includes("healthy"))).toBe(true);
      expect(result.hints.some((h) => h.includes("LogDrain status values"))).toBe(true);
      expect(result.hints.some((h) => h.includes("Sources array defines"))).toBe(true);
      expect(result.hints.some((h) => h.includes("Custom headers are redacted"))).toBe(true);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Health Verdict")).toBeLessThan(result.content.indexOf("## Fleet Context"));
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

  it("raises error when drain ID does not exist (404)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(
          JSON.stringify({ error: "not_found", message: "Log drain not found" }),
          { status: 404 },
        );
      }
      return new Response(
        JSON.stringify({ drains: [{ id: "ld_other", url: "https://logs.example.com", sources: ["build"], status: "enabled", createdAt: 1700000000000, teamId: "team_xyz" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await logDrainHealthCheckHandler({ drain_id: "ld_nonexistent", team_id: "team_xyz" }, makeCtx());
    expect(result.content).toContain("unable to complete check");
  });

  it("returns DISABLED verdict with remediation hint when drain is disabled", async () => {
    const c2Data = {
      id: "ld_abc123",
      url: "https://http-intake.logs.datadoghq.com/api/v2/logs",
      sources: ["lambda"],
      status: "disabled",
      createdAt: 1700000000000,
      teamId: "team_xyz",
      projectIds: [],
      environments: ["production"],
      headers: {},
      integrationConfigurationId: null,
    };
    const c1Data = {
      drains: [
        { id: "ld_abc123", url: "https://http-intake.logs.datadoghq.com/api/v2/logs", sources: ["lambda"], status: "disabled", createdAt: 1700000000000, teamId: "team_xyz" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler(
        { drain_id: "ld_abc123", team_id: "team_xyz" },
        makeCtx(),
      );

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Verdict: DISABLED");
      expect(result.content).toContain("Status: disabled");
      expect(result.content).toContain("## Health Verdict");
      expect(result.content).toContain("Source Warning: false");
      expect(result.content).toContain("Environment Warning: false");
      // Fleet context
      expect(result.content).toContain("Total Drains: 1");
      expect(result.content).toContain("Enabled Drains: 0");
      expect(result.content).toContain("Disabled Drains: 1");
      expect(result.content).toContain("Drain Present in Fleet: true");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("PATCH /v1/log-drains/ld_abc123"))).toBe(true);
      expect(result.hints.some((h) => h.includes("Re-enable"))).toBe(true);

  });

  it("degrades gracefully when LIST call fails but GET_ONE succeeds", async () => {
    const c2Data = {
      id: "ld_abc123",
      url: "https://http-intake.logs.datadoghq.com/api/v2/logs",
      sources: ["lambda", "static", "edge"],
      status: "enabled",
      createdAt: 1700000000000,
      teamId: "team_xyz",
      projectIds: [],
      environments: ["production", "preview"],
      headers: {},
      integrationConfigurationId: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Internal Server Error", { status: 500 });
    });

    const result = await logDrainHealthCheckHandler(
      { drain_id: "ld_abc123", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("HEALTHY");
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("Health Verdict");
    expect(result.content).toContain("Drain Configuration");
    expect(result.content).toContain("Fleet Context");
    expect(result.content).toContain("lambda");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("returns source and environment warnings when drain has empty arrays", async () => {
    const c2Data = {
      id: "ld_empty_src",
      url: "https://logs.example.com/empty",
      sources: [],
      status: "enabled",
      createdAt: 1700000000000,
      teamId: "team_xyz",
      projectIds: [],
      environments: [],
      headers: {},
      integrationConfigurationId: null,
    };
    const c1Data = {
      drains: [
        { id: "ld_empty_src", url: "https://logs.example.com/empty", sources: [], status: "enabled", createdAt: 1700000000000, teamId: "team_xyz" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler(
      { drain_id: "ld_empty_src", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(result.content).toContain("Source Warning: true");
    expect(result.content).toContain("Environment Warning: true");
    expect(result.hints.some((h) => h.includes("no configured sources"))).toBe(true);
    expect(result.hints.some((h) => h.includes("no environment filter"))).toBe(true);
    // drain not found in fleet hint should NOT appear since it IS present
    expect(result.hints.some((h) => h.includes("not found in the team fleet"))).toBe(false);
  });

  it("shows drain-not-in-fleet hint when drain is absent from fleet list", async () => {
    const c2Data = {
      id: "ld_orphan",
      url: "https://logs.example.com/orphan",
      sources: ["lambda"],
      status: "enabled",
      createdAt: 1700000000000,
      teamId: "team_xyz",
      projectIds: [],
      environments: ["production"],
      headers: {},
      integrationConfigurationId: null,
    };
    const c1Data = {
      drains: [
        { id: "ld_other", url: "https://logs.example.com/other", sources: ["build"], status: "enabled", createdAt: 1700000000000, teamId: "team_xyz" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler(
      { drain_id: "ld_orphan", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(result.content).toContain("HEALTHY");
    expect(result.hints.some((h) => h.includes("not found in the team fleet list"))).toBe(true);
  });

  it("verifies all config row fields including optional chaining fallbacks", async () => {
    const c2Data = {
      id: "ld_full",
      url: "https://intake.logs.datadoghq.com/v2",
      sources: null,
      status: "enabled",
      createdAt: 1700000000000,
      teamId: "team_xyz",
      projectIds: null,
      environments: null,
      headers: {},
      integrationConfigurationId: null,
    };
    const c1Data = {
      drains: [
        { id: "ld_full", url: "https://intake.logs.datadoghq.com/v2", sources: [], status: "enabled", createdAt: 1700000000000, teamId: "team_xyz" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler(
      { drain_id: "ld_full", team_id: "team_xyz" },
      makeCtx(),
    );

    // Verify config row fields
    expect(result.content).toContain("Field");
    expect(result.content).toContain("Value");
    expect(result.content).toContain("ID");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("Sources");
    expect(result.content).toContain("Environments");
    expect(result.content).toContain("Project IDs");
    expect(result.content).toContain("Integration Config");
    // Optional chaining fallbacks for null values
    expect(result.content).toContain("none");
    expect(result.content).toContain("all projects");
    // Health verdict section labels
    expect(result.content).toContain("## Health Verdict");
    expect(result.content).toContain("Verdict: HEALTHY");
    expect(result.content).toContain("Status: enabled");
    expect(result.content).toContain("Age (days):");
    expect(result.content).toContain("Source Warning: true");
    expect(result.content).toContain("Environment Warning: true");
    // Fleet context labels
    expect(result.content).toContain("## Fleet Context");
    expect(result.content).toContain("Total Drains:");
    expect(result.content).toContain("Enabled Drains:");
    expect(result.content).toContain("Disabled Drains:");
    expect(result.content).toContain("Drain Present in Fleet:");
    // Context line
    expect(result.content).toContain("Log drain ld_full | Status: enabled | Verdict: HEALTHY");
    // Age computation: verify it's a number
    const ageMatch = result.content.match(/Age \(days\): (\d+)/);
    expect(ageMatch).not.toBeNull();
    const age = Number(ageMatch![1]);
    expect(age).toBeGreaterThan(0);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("verifies UNKNOWN verdict for non-standard status", async () => {
    const c2Data = {
      id: "ld_unknown",
      url: "https://logs.example.com/weird",
      sources: ["lambda"],
      status: "errored",
      createdAt: 1700000000000,
      teamId: "team_xyz",
      projectIds: [],
      environments: ["production"],
      headers: {},
      integrationConfigurationId: "icfg_linked",
    };
    const c1Data = {
      drains: [
        { id: "ld_unknown", url: "https://logs.example.com/weird", sources: ["lambda"], status: "errored", createdAt: 1700000000000, teamId: "team_xyz" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler(
      { drain_id: "ld_unknown", team_id: "team_xyz" },
      makeCtx(),
    );

    // Unknown verdict
    expect(result.content).toContain("Verdict: UNKNOWN");
    expect(result.content).toContain("Status: errored");
    // Fleet context
    expect(result.content).toContain("Total Drains: 1");
    expect(result.content).toContain("Enabled Drains: 0");
    expect(result.content).toContain("Disabled Drains: 0");
    expect(result.content).toContain("Drain Present in Fleet: true");
    // Integration config hint should fire
    expect(result.hints.some((h) => h.includes("icfg_linked"))).toBe(true);
    expect(result.hints.some((h) => h.includes("linked to integration configuration"))).toBe(true);
    // DISABLED hint should NOT fire
    expect(result.hints.some((h) => h.includes("Re-enable"))).toBe(false);
    // HEALTHY hint should NOT fire
    expect(result.hints.some((h) => h.includes("appears healthy"))).toBe(false);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("verifies fleet context with multiple drains of mixed status", async () => {
    const c2Data = {
      id: "ld_target",
      url: "https://logs.example.com/target",
      sources: ["lambda", "edge"],
      status: "enabled",
      createdAt: 1700000000000,
      teamId: "team_xyz",
      projectIds: ["prj_1"],
      environments: ["production", "preview"],
      headers: {},
      integrationConfigurationId: null,
    };
    const c1Data = {
      drains: [
        { id: "ld_target", url: "https://logs.example.com/target", sources: ["lambda"], status: "enabled", createdAt: 1700000000000, teamId: "team_xyz" },
        { id: "ld_disabled1", url: "https://logs.example.com/d1", sources: ["build"], status: "disabled", createdAt: 1700000000000, teamId: "team_xyz" },
        { id: "ld_disabled2", url: "https://logs.example.com/d2", sources: ["static"], status: "disabled", createdAt: 1700000000000, teamId: "team_xyz" },
        { id: "ld_enabled2", url: "https://logs.example.com/e2", sources: ["edge"], status: "enabled", createdAt: 1700000000000, teamId: "team_xyz" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler(
      { drain_id: "ld_target", team_id: "team_xyz" },
      makeCtx(),
    );

    // Fleet context with exact counts
    expect(result.content).toContain("Total Drains: 4");
    expect(result.content).toContain("Enabled Drains: 2");
    expect(result.content).toContain("Disabled Drains: 2");
    expect(result.content).toContain("Drain Present in Fleet: true");
    // Config rows
    expect(result.content).toContain("lambda, edge");
    expect(result.content).toContain("production, preview");
    expect(result.content).toContain("prj_1");
    // No warnings since sources and environments are present
    expect(result.content).toContain("Source Warning: false");
    expect(result.content).toContain("Environment Warning: false");
    // Context line with age
    expect(result.content).toContain("Log drain ld_target | Status: enabled | Verdict: HEALTHY");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("verifies no team_id parameter works (optional)", async () => {
    const c2Data = {
      id: "ld_noteam",
      url: "https://logs.example.com/no-team",
      sources: ["lambda"],
      status: "enabled",
      createdAt: 1700000000000,
      teamId: null,
      projectIds: [],
      environments: ["production"],
      headers: {},
      integrationConfigurationId: null,
    };
    const c1Data = {
      drains: [
        { id: "ld_noteam", url: "https://logs.example.com/no-team", sources: ["lambda"], status: "enabled", createdAt: 1700000000000 },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler(
      { drain_id: "ld_noteam" },
      makeCtx(),
    );

    expect(result.content).toContain("HEALTHY");
    expect(result.content).toContain("ld_noteam");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("handles complete API failure gracefully", async () => {
    globalThis.fetch = mockApiResponse({ error: "internal_server_error" });

    await expect(
      logDrainHealthCheckHandler({ drain_id: "ld_abc123" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("kills StringLiteral mutations on context line and KV labels", async () => {
    const c2Data = {
      id: "ld_labels",
      url: "https://intake.logs.datadoghq.com/v2",
      sources: ["build", "lambda"],
      status: "enabled",
      createdAt: 1700000000000,
      teamId: "team_labels",
      projectIds: ["prj_a"],
      environments: ["production", "preview"],
      headers: {},
      integrationConfigurationId: "icfg_labels",
    };
    const c1Data = {
      drains: [
        { id: "ld_labels", url: "https://intake.logs.datadoghq.com/v2", sources: ["build", "lambda"], status: "enabled", createdAt: 1700000000000, teamId: "team_labels" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler(
      { drain_id: "ld_labels", team_id: "team_labels" }, makeCtx(),
    );

    // L69-70: KV template literals in health verdict section
    expect(result.content).toContain("Verdict: HEALTHY");
    expect(result.content).toContain("Status: enabled");
    // L74: "Source Warning:" label
    expect(result.content).toContain("Source Warning: false");
    // L79-84: config row field names and values
    expect(result.content).toContain("ID");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("Sources");
    expect(result.content).toContain("Environments");
    expect(result.content).toContain("Project IDs");
    expect(result.content).toContain("Integration Config");
    // L81: sources join with ", "
    expect(result.content).toContain("build, lambda");
    // L82: environments join with ", "
    expect(result.content).toContain("production, preview");
    // L83: projectIds join with ", "
    expect(result.content).toContain("prj_a");
    // L84: integrationConfigurationId value
    expect(result.content).toContain("icfg_labels");
    // L92-96: fleet context KV labels
    expect(result.content).toContain("Total Drains:");
    expect(result.content).toContain("Enabled Drains:");
    expect(result.content).toContain("Disabled Drains:");
    expect(result.content).toContain("Drain Present in Fleet:");
    // L135: context line pipe separators
    expect(result.content).toContain("Log drain ld_labels | Status: enabled | Verdict: HEALTHY");
    expect(result.content).toContain("Age:");
    // L46: "Sources" value for empty → "none"
    // L80: "Field" and "Value" CSV headers
    expect(result.content).toContain("Field");
    expect(result.content).toContain("Value");
    // Hints: verify specific hint content
    expect(result.hints.some(h => h.includes("LogDrain status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("Sources array defines"))).toBe(true);
    expect(result.hints.some(h => h.includes("Scoped drains with projectIds"))).toBe(true);
    expect(result.hints.some(h => h.includes("Custom headers are redacted"))).toBe(true);
    expect(result.hints.some(h => h.includes("appears healthy"))).toBe(true);
    expect(result.hints.some(h => h.includes("icfg_labels"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("kills ArithmeticOperator mutations on age computation", async () => {
    const now = Date.now();
    const twoDaysAgo = now - 2 * 86400000;
    const c2Data = {
      id: "ld_age", url: "https://logs.example.com/age", sources: ["lambda"], status: "enabled",
      createdAt: twoDaysAgo, teamId: "t", projectIds: [], environments: ["production"], headers: {}, integrationConfigurationId: null,
    };
    const c1Data = { drains: [{ id: "ld_age", url: "https://logs.example.com/age", sources: ["lambda"], status: "enabled", createdAt: twoDaysAgo, teamId: "t" }] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler({ drain_id: "ld_age", team_id: "t" }, makeCtx());

    // L48: ArithmeticOperator — (Date.now() - drain.createdAt) / 86400000
    // Mutant changes - to * or + — age should be ~2, not huge number
    const ageMatch = result.content.match(/Age \(days\): (\d+)/);
    expect(ageMatch).not.toBeNull();
    const age = Number(ageMatch![1]);
    expect(age).toBeGreaterThanOrEqual(1);
    expect(age).toBeLessThan(100); // kills * mutation (would give massive number)
  });

  it("kills ConditionalExpression and BooleanLiteral mutations on fleet context and hints", async () => {
    // Drain status "enabled" with integrationConfigurationId linked
    const c2Data = {
      id: "ld_cond", url: "https://logs.example.com/cond", sources: ["lambda"], status: "enabled",
      createdAt: 1700000000000, teamId: "t", projectIds: [], environments: ["production"], headers: {}, integrationConfigurationId: "icfg_c",
    };
    // Fleet list has different drains — target is NOT in fleet
    const c1Data = { drains: [{ id: "ld_other_cond", url: "https://logs.example.com/other", sources: ["build"], status: "disabled", createdAt: 1700000000000, teamId: "t" }] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler({ drain_id: "ld_cond", team_id: "t" }, makeCtx());

    // L60: drainPresentInFleet should be false (drain not in fleet list)
    expect(result.content).toContain("Drain Present in Fleet: false");
    // L58-59: enabled vs disabled counts
    expect(result.content).toContain("Enabled Drains: 0");
    expect(result.content).toContain("Disabled Drains: 1");
    // L167: drain not in fleet hint fires
    expect(result.hints.some(h => h.includes("not found in the team fleet list"))).toBe(true);
    // L170: HEALTHY hint fires
    expect(result.hints.some(h => h.includes("appears healthy"))).toBe(true);
    // L173: integration config linked hint fires
    expect(result.hints.some(h => h.includes("linked to integration configuration icfg_c"))).toBe(true);
    // L156: DISABLED hint should NOT fire (status is enabled)
    expect(result.hints.some(h => h.includes("Re-enable"))).toBe(false);
    // L125: BooleanLiteral false → unavailable flag test
    expect(result.content).not.toContain("N/A");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("kills ObjectLiteral/OptionalChaining mutations on config rows with null fields", async () => {
    const c2Data = {
      id: "ld_null", url: "https://logs.example.com/null", sources: null, status: "enabled",
      createdAt: 1700000000000, teamId: "t", projectIds: null, environments: null, headers: {}, integrationConfigurationId: null,
    };
    const c1Data = { drains: [] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler({ drain_id: "ld_null", team_id: "t" }, makeCtx());

    // L81: sources?.join fallback → "none"
    expect(result.content).toContain("none");
    // L83: projectIds?.join fallback → "all projects"
    expect(result.content).toContain("all projects");
    // L82: environments?.join with || "none" fallback
    // L84: integrationConfigurationId ?? "none"
    // Empty fleet → drainPresentInFleet is false
    expect(result.content).toContain("Total Drains: 0");
    // Source and environment warnings both true
    expect(result.content).toContain("Source Warning: true");
    expect(result.content).toContain("Environment Warning: true");
  });

  it("kills MethodExpression mutation on rows.slice", async () => {
    const c2Data = {
      id: "ld_slice", url: "https://logs.example.com/slice", sources: ["lambda", "edge", "build"], status: "enabled",
      createdAt: 1700000000000, teamId: "t", projectIds: ["prj_1", "prj_2", "prj_3"],
      environments: ["production", "preview", "development"], headers: {}, integrationConfigurationId: null,
    };
    const c1Data = { drains: [{ id: "ld_slice", url: "https://logs.example.com/slice", sources: ["lambda"], status: "enabled", createdAt: 1700000000000, teamId: "t" }] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (urlStr(input).includes("/log-drains/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await logDrainHealthCheckHandler({ drain_id: "ld_slice", team_id: "t" }, makeCtx());

    // L86: rows.slice(0, maxRows) — all config rows should appear
    expect(result.content).toContain("lambda, edge, build");
    expect(result.content).toContain("prj_1, prj_2, prj_3");
    expect(result.content).toContain("production, preview, development");
  });
});
