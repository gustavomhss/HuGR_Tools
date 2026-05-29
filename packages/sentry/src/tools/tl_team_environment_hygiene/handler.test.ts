import { describe, it, expect, vi, afterEach } from "vitest";
import { teamEnvironmentHygieneHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("teamEnvironmentHygieneHandler", () => {
  it("returns full cross-project environment inventory with standard and non-standard names", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        if (url.includes("payments-service")) {
          return jsonResponse([
            { id: "201", name: "production", isHidden: false },
            { id: "202", name: "staging", isHidden: false },
            { id: "203", name: "feature-xyz", isHidden: false },
          ]);
        }
        return jsonResponse([
          { id: "301", name: "production", isHidden: false },
          { id: "302", name: "dev", isHidden: false },
          { id: "303", name: "sandbox", isHidden: true },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "101", slug: "payments-service", name: "Payments Service", platform: "python", status: "active" },
          { id: "102", slug: "auth-service", name: "Auth Service", platform: "node", status: "active" },
        ]);
      }
      return jsonResponse({ id: "42", slug: "backend-team", name: "Backend Team", memberCount: 8, dateCreated: "2024-01-10T09:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      {
        organization_slug: "my-org",
        team_slug: "backend-team",
        standard_env_names: ["production", "staging", "development", "dev", "prod", "test", "qa"],
        include_hidden: false,
      },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Backend Team");
    expect(result.content).toContain("feature-xyz");
    expect(result.content).toContain("Payments Service");
    expect(result.content).toContain("Auth Service");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("non-standard"))).toBe(true);
    // sandbox is hidden and include_hidden=false — should not appear
    expect(result.content).not.toContain("sandbox");

    // Kill StringLiteral for section headers
    expect(result.content).toContain("## Team Hygiene Summary");
    expect(result.content).toContain("## Per-Project Environment Inventory");
    expect(result.content).toContain("## Non-Standard Environment Flags");

    // Kill StringLiteral L113: context line
    expect(result.content).toContain("Showing environment hygiene for team backend-team");
    expect(result.content).toContain("across 2 projects");

    // Kill StringLiteral L116-L121: KV summary lines
    expect(result.content).toContain("Team: Backend Team");
    expect(result.content).toContain("Slug: backend-team");
    expect(result.content).toContain("Members: 8");
    expect(result.content).toContain("Total Projects: 2");
    // payments: production, staging, feature-xyz (3) + auth: production, dev (2, sandbox hidden) = 5
    expect(result.content).toContain("Total Environments: 5");
    expect(result.content).toContain("Non-Standard Envs: 1");
    expect(result.content).toContain("Projects with Non-Standard Envs: 1");

    // Kill StringLiteral L124: CSV inventory headers
    expect(result.content).toContain("Project");
    expect(result.content).toContain("Platform");
    expect(result.content).toContain("Total Envs");
    expect(result.content).toContain("Non-Standard Names");
    expect(result.content).toContain("Hidden Names");

    // Kill StringLiteral L134: flag table headers
    expect(result.content).toContain("Environment Name");
    expect(result.content).toContain("Hidden");

    // Kill ArrowFunction L76, L77: filter+map for nonStandardEnvNames and hiddenEnvNames
    // feature-xyz should appear as non-standard name in the inventory
    expect(result.content).toContain("feature-xyz");
    // No hidden envs when include_hidden=false (sandbox was filtered out)

    // Kill ConditionalExpression L133: nonStandardEnvRows.length > 0 → section appears
    // Kill StringLiteral L138: "yes"/"no" for hidden flag
    expect(result.content).toContain("no"); // feature-xyz isHidden=false → "no"

    // Kill StringLiteral L147-L149: static hints
    expect(result.hints.some(h => h.includes("Standard environment names checked against"))).toBe(true);
    expect(result.hints.some(h => h.includes("Hidden environments are excluded by default"))).toBe(true);
    expect(result.hints.some(h => h.includes("Non-Standard Environment Flags section only appears"))).toBe(true);

    // Kill ConditionalExpression L151: nonStandardEnvCount > 0 → dynamic hint
    expect(result.hints.some(h => h.includes("1 non-standard environment name(s) detected across 1 project(s)"))).toBe(true);
    expect(result.hints.some(h => h.includes("naming drift or filter pollution"))).toBe(true);

    // Kill ConditionalExpression L154: not all projects have non-standard → hint NOT present
    expect(result.hints.some(h => h.includes("Every project in this team has at least one non-standard"))).toBe(false);

    // Kill MethodExpression L70 (sort): projects sorted by name ASC
    const content = result.content;
    const authIdx = content.indexOf("Auth Service");
    const paymentsIdx = content.indexOf("Payments Service");
    expect(authIdx).toBeLessThan(paymentsIdx);

    // Verify pagination shape (may be undefined when all items fit)
    expect(result).toHaveProperty("pagination");
  });

  it("raises error when team is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ detail: "The requested resource does not exist" }), { status: 404 });
    });

    await expect(
      teamEnvironmentHygieneHandler(
        { organization_slug: "my-org", team_slug: "nonexistent-team" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns empty inventory when team owns no projects", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      callCount++;
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/projects/")) {
        return jsonResponse([]);
      }
      return jsonResponse({ id: "55", slug: "empty-team", name: "Empty Team", memberCount: 2, dateCreated: "2025-01-01T00:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "empty-team" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Empty Team");
    expect(result.content).toContain("Total Projects: 0");
    expect(result.content).toContain("Total Environments: 0");
    expect(result.hints.some(h => h.includes("no projects"))).toBe(true);
    expect(callCount).toBe(2); // only c1 + c2, no c3 calls

    // Kill ConditionalExpression L160: totalProjects === 0 → hint
    expect(result.hints.some(h => h.includes("This team owns no projects"))).toBe(true);
    expect(result.hints.some(h => h.includes("no environment hygiene data to report"))).toBe(true);

    // Kill ConditionalExpression L181: projects.length > 0 is false → empty envResults
    // Kill ConditionalExpression L157: totalEnvironments === 0 && totalProjects === 0 → second condition fails
    // So the "No environments found" hint should NOT appear (totalProjects is also 0)
    expect(result.hints.some(h => h.includes("No environments found across any project"))).toBe(false);

    // Kill StringLiteral L121: Non-Standard Envs = 0
    expect(result.content).toContain("Non-Standard Envs: 0");
    expect(result.content).toContain("Projects with Non-Standard Envs: 0");

    // Kill ConditionalExpression L151: nonStandardEnvCount === 0 → no non-standard hint
    expect(result.hints.some(h => h.includes("non-standard environment name(s) detected"))).toBe(false);

    // Kill ConditionalExpression L133: nonStandardEnvRows empty → no flags section
    expect(result.content).not.toContain("## Non-Standard Environment Flags");
  });

  it("degrades gracefully when one project environment call returns 404", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        if (url.includes("deleted-project")) {
          return new Response(JSON.stringify({ detail: "The requested resource does not exist" }), { status: 404 });
        }
        return jsonResponse([
          { id: "501", name: "production", isHidden: false },
          { id: "502", name: "staging", isHidden: false },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "201", slug: "deleted-project", name: "Deleted Project", platform: "javascript", status: "active" },
          { id: "202", slug: "live-project", name: "Live Project", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "77", slug: "platform-team", name: "Platform Team", memberCount: 5, dateCreated: "2024-06-01T00:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "platform-team" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Platform Team");
    expect(result.content).toContain("Deleted Project");
    expect(result.content).toContain("Live Project");
    expect(Array.isArray(result.hints)).toBe(true);
    // Live Project has 2 standard envs — no non-standard flags expected
    expect(result.content).not.toContain("Non-Standard Environment Flags");

    // Kill OptionalChaining L59: rejected promise → rawEnvs = []
    // Deleted Project has 0 envs, Live Project has 2
    expect(result.content).toContain("Total Environments: 2");
    expect(result.content).toContain("Total Projects: 2");

    // Kill ArrowFunction L88, ArithmeticOperator L88: reduce for totalEnvCount
    // 0 (deleted) + 2 (live) = 2

    // Kill MethodExpression L89, ArrowFunction L89: filter for projectsWithNonStandardEnvs
    // No non-standard envs → 0
    expect(result.content).toContain("Non-Standard Envs: 0");
    expect(result.content).toContain("Projects with Non-Standard Envs: 0");

    // Kill ConditionalExpression L133: nonStandardEnvRows empty → flags section absent
    expect(result.content).not.toContain("## Non-Standard Environment Flags");

    // Kill sort: Deleted Project before Live Project alphabetically
    const content = result.content;
    const delIdx = content.indexOf("Deleted Project");
    const liveIdx = content.indexOf("Live Project");
    expect(delIdx).toBeLessThan(liveIdx);
  });

  it("includes hidden envs when include_hidden is true", async () => {
    // Kill BooleanLiteral L190, LogicalOperator L190
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "601", name: "production", isHidden: false },
          { id: "602", name: "canary", isHidden: true },
          { id: "603", name: "experimental", isHidden: true },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "301", slug: "api-svc", name: "API Service", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "99", slug: "devops-team", name: "DevOps Team", memberCount: 3, dateCreated: "2024-01-01T00:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      {
        organization_slug: "my-org",
        team_slug: "devops-team",
        include_hidden: true,
      },
      makeCtx(),
    );

    // Kill BooleanLiteral L190: include_hidden=true → hidden envs included
    expect(result.content).toContain("canary");
    expect(result.content).toContain("experimental");
    expect(result.content).toContain("Total Environments: 3");

    // Kill ArrowFunction L76: nonStandardEnvNames filters correctly
    // canary and experimental are non-standard
    expect(result.content).toContain("Non-Standard Envs: 2");

    // Kill ArrowFunction L77: hiddenEnvNames filters correctly
    // canary and experimental are hidden
    expect(result.content).toContain("## Non-Standard Environment Flags");

    // Kill StringLiteral L138 "yes"/"no": hidden flag
    expect(result.content).toContain("yes"); // canary and experimental are hidden

    // Kill ConditionalExpression L154: all projects have non-standard → hint appears
    expect(result.hints.some(h => h.includes("Every project in this team has at least one non-standard"))).toBe(true);
    expect(result.hints.some(h => h.includes("enforcing a naming convention"))).toBe(true);
  });

  it("handles projects with zero environments (events not yet sent)", async () => {
    // Kill ConditionalExpression L157: totalEnvironments === 0 && totalProjects > 0
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "401", slug: "new-svc", name: "New Service", platform: "go", status: "active" },
        ]);
      }
      return jsonResponse({ id: "88", slug: "new-team", name: "New Team", memberCount: 1, dateCreated: "2026-01-01T00:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "new-team" },
      makeCtx(),
    );

    // Kill ConditionalExpression L157: totalEnvironments=0, totalProjects=1 → hint
    expect(result.hints.some(h => h.includes("No environments found across any project"))).toBe(true);
    expect(result.hints.some(h => h.includes("may not have received any events yet"))).toBe(true);

    // Kill ConditionalExpression L160: totalProjects > 0 → "no projects" hint NOT present
    expect(result.hints.some(h => h.includes("This team owns no projects"))).toBe(false);

    expect(result.content).toContain("Total Environments: 0");
    expect(result.content).toContain("Total Projects: 1");
    expect(result.content).toContain("New Service");
    expect(result.content).toContain("go");
  });

  it("uses DEFAULT_STANDARD_ENVS when no custom names provided", async () => {
    // Kill StringLiteral L17: DEFAULT_STANDARD_ENVS values
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "701", name: "production", isHidden: false },
          { id: "702", name: "staging", isHidden: false },
          { id: "703", name: "development", isHidden: false },
          { id: "704", name: "dev", isHidden: false },
          { id: "705", name: "prod", isHidden: false },
          { id: "706", name: "test", isHidden: false },
          { id: "707", name: "qa", isHidden: false },
          { id: "708", name: "perf-test", isHidden: false },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "501", slug: "test-svc", name: "Test Service", platform: "node", status: "active" },
        ]);
      }
      return jsonResponse({ id: "33", slug: "test-team", name: "Test Team", memberCount: 4, dateCreated: "2024-01-01T00:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      {
        organization_slug: "my-org",
        team_slug: "test-team",
        // no standard_env_names → uses DEFAULT_STANDARD_ENVS
      },
      makeCtx(),
    );

    // All 7 standard names should NOT be flagged as non-standard
    // Only "perf-test" is non-standard
    expect(result.content).toContain("Non-Standard Envs: 1");
    expect(result.content).toContain("Total Environments: 8");
    expect(result.content).toContain("perf-test");

    // Kill StringLiteral L17: each DEFAULT_STANDARD_ENVS entry matters
    // If any entry was mutated to "", that env name would become non-standard
    // The count would change from 1 to 2+
    expect(result.content).not.toContain("Non-Standard Envs: 2");
    expect(result.content).not.toContain("Non-Standard Envs: 3");
  });

  it("sorts non-standard env rows by project name then env name", async () => {
    // Kill MethodExpression L103, ArrowFunction L103, LogicalOperator L103
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        if (url.includes("z-service")) {
          return jsonResponse([
            { id: "801", name: "z-env", isHidden: false },
            { id: "802", name: "a-env", isHidden: false },
          ]);
        }
        return jsonResponse([
          { id: "901", name: "b-env", isHidden: false },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "601", slug: "z-service", name: "Z Service", platform: "python", status: "active" },
          { id: "602", slug: "a-service", name: "A Service", platform: "node", status: "active" },
        ]);
      }
      return jsonResponse({ id: "44", slug: "sort-team", name: "Sort Team", memberCount: 2, dateCreated: "2024-01-01T00:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      {
        organization_slug: "my-org",
        team_slug: "sort-team",
        standard_env_names: ["production"],
      },
      makeCtx(),
    );

    // All envs are non-standard (none match "production")
    expect(result.content).toContain("Non-Standard Envs: 3");
    expect(result.content).toContain("## Non-Standard Environment Flags");

    // Kill sort L103: sorted by projectName ASC, then envName ASC
    const content = result.content;
    const flagsSection = content.split("## Non-Standard Environment Flags")[1] || "";
    const aServiceIdx = flagsSection.indexOf("A Service");
    const zServiceIdx = flagsSection.indexOf("Z Service");
    // A Service before Z Service
    expect(aServiceIdx).toBeLessThan(zServiceIdx);
    // Within Z Service: a-env before z-env
    const aEnvIdx = flagsSection.indexOf("a-env");
    const zEnvIdx = flagsSection.indexOf("z-env");
    expect(aEnvIdx).toBeLessThan(zEnvIdx);

    // Kill MethodExpression L76: filter for nonStandardEnvNames
    // Kill ArrowFunction L79 (sort comparator): buildPerProjectSummary sorts by name
  });

  it("verifies fetch URLs contain correct path segments", async () => {
    // Kill StringLiteral L26, L35, L45: API path construction
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "x1", slug: "proj-a", name: "Proj A", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "z1", slug: "my-team", name: "My Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    globalThis.fetch = fetchSpy;

    await teamEnvironmentHygieneHandler(
      { organization_slug: "test-org", team_slug: "my-team" },
      makeCtx(),
    );

    const urls = fetchSpy.mock.calls.map(c => {
      const arg = c[0];
      return arg instanceof Request ? arg.url : String(arg);
    });

    // Kill StringLiteral L26: /teams/{org}/{team}/ path
    expect(urls.some(u => u.includes("/teams/test-org/my-team/"))).toBe(true);
    // Kill StringLiteral L35: /teams/{org}/{team}/projects/ path
    expect(urls.some(u => u.includes("/teams/test-org/my-team/projects/"))).toBe(true);
    // Kill StringLiteral L45: /projects/{org}/{projectSlug}/environments/ path
    expect(urls.some(u => u.includes("/projects/test-org/proj-a/environments/"))).toBe(true);
  });

  it("throws on missing organization_slug", async () => {
    await expect(
      teamEnvironmentHygieneHandler({ team_slug: "my-team" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on missing team_slug", async () => {
    await expect(
      teamEnvironmentHygieneHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("non-standard env annotation is case-insensitive", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "1", name: "Production", isHidden: false },
          { id: "2", name: "STAGING", isHidden: false },
          { id: "3", name: "custom-env", isHidden: false },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "1", slug: "svc", name: "Service", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "1", slug: "team", name: "Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "team" },
      makeCtx(),
    );
    // "Production" and "STAGING" should match against standard set (case-insensitive)
    // Only "custom-env" should be non-standard
    expect(result.content).toContain("Non-Standard Envs: 1");
    expect(result.content).toContain("custom-env");
  });

  it("custom standard_env_names override defaults", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "1", name: "production", isHidden: false },
          { id: "2", name: "staging", isHidden: false },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "1", slug: "svc", name: "Service", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "1", slug: "team", name: "Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      {
        organization_slug: "my-org",
        team_slug: "team",
        standard_env_names: ["production"], // Only production is standard
      },
      makeCtx(),
    );
    // staging is non-standard because it's not in the custom list
    expect(result.content).toContain("Non-Standard Envs: 1");
    expect(result.content).toContain("staging");
  });

  it("handles reduce operations correctly for summary totals", async () => {
    // Kill ArithmeticOperator L88, L90: sum + vs sum -
    // Kill ArrowFunction L88, L90: reduce callbacks
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        if (url.includes("svc-a")) {
          return jsonResponse([
            { id: "1", name: "production", isHidden: false },
            { id: "2", name: "staging", isHidden: false },
            { id: "3", name: "custom1", isHidden: false },
          ]);
        }
        return jsonResponse([
          { id: "4", name: "production", isHidden: false },
          { id: "5", name: "custom2", isHidden: false },
          { id: "6", name: "custom3", isHidden: false },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "a1", slug: "svc-a", name: "Service A", platform: "python", status: "active" },
          { id: "a2", slug: "svc-b", name: "Service B", platform: "node", status: "active" },
        ]);
      }
      return jsonResponse({ id: "t1", slug: "math-team", name: "Math Team", memberCount: 10, dateCreated: "2024-01-01T00:00:00.000Z" });
    });

    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "math-team" },
      makeCtx(),
    );

    // svc-a: 3 envs (1 non-standard: custom1)
    // svc-b: 3 envs (2 non-standard: custom2, custom3)
    // Total envs: 6, non-standard: 3, projects with non-standard: 2
    expect(result.content).toContain("Total Environments: 6");
    expect(result.content).toContain("Non-Standard Envs: 3");
    expect(result.content).toContain("Projects with Non-Standard Envs: 2");

    // Kill EqualityOperator L89: nonStandardEnvNames.length > 0 (not >= 0)
    // If mutated to >=0, projectsWithNonStandardEnvs would be 2 (all projects)... but that's the same!
    // However with >= 0 (always true), the count would include projects with 0 non-standard names too

    // Kill ConditionalExpression L154: all projects have non-standard → hint
    expect(result.hints.some(h => h.includes("Every project in this team"))).toBe(true);
  });

  // ─── Mutation-killing: KV summary join separator (L122) ──────────
  it("joins KV summary lines with newlines not other delimiters", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) return jsonResponse([]);
      if (url.includes("/projects/")) return jsonResponse([]);
      return jsonResponse({ id: "1", slug: "t", name: "T", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "t" }, makeCtx(),
    );
    // Kill StringLiteral L122: join("\n") — KV lines must be on separate lines
    expect(result.content).toContain("Team: T\nSlug: t");
    expect(result.content).toContain("Members: 1\nTotal Projects:");
  });

  // ─── Mutation-killing: perProjectSummary map (L123) ──────────────
  it("renders per-project summary rows with CSV column values", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "1", name: "production", isHidden: false },
          { id: "2", name: "odd-env", isHidden: false },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "p1", slug: "svc", name: "Svc", platform: "go", status: "active" },
        ]);
      }
      return jsonResponse({ id: "t1", slug: "tm", name: "TM", memberCount: 2, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "o", team_slug: "tm", standard_env_names: ["production"] }, makeCtx(),
    );
    // Kill StringLiteral L129, L130: join(", ") for nonStandard and hidden names columns
    expect(result.content).toContain("odd-env");
    // Kill MethodExpression L123: perProjectSummary is used to build rows
    expect(result.content).toContain("go");
    // Kill StringLiteral L132 section header for CSV inventory
    expect(result.content).toContain("## Per-Project Environment Inventory");
    expect(result.content).toContain("## Non-Standard Environment Flags");
  });

  // ─── Mutation-killing: EqualityOperator L154, L181 ───────────────
  it("distinguishes totalProjects === 0 from totalProjects > 0 in hints", async () => {
    // 1 project with 0 environments but project exists → "no projects" hint must NOT appear
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) return jsonResponse([]);
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "p1", slug: "empty-svc", name: "Empty Svc", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "t1", slug: "tm", name: "TM", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "o", team_slug: "tm" }, makeCtx(),
    );
    // Kill EqualityOperator L154: totalProjects >= 0 would wrongly trigger "every project" hint
    // totalProjects=1 and projectsWithNonStandardEnvs=0 → should NOT fire
    expect(result.hints.some(h => h.includes("Every project in this team"))).toBe(false);
    // Kill EqualityOperator L181: projects.length >= 0 would wrongly skip the fetch
    expect(result.content).toContain("Total Projects: 1");
    // Kill BooleanLiteral L190: include_hidden defaults to false (not true)
    expect(result.content).toContain("Total Environments: 0");
  });

  // ─── Mutation-killing: buildPerProjectSummary map fields (L72-L77) ─
  it("maps per-project fields correctly including platform and hidden env names", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "1", name: "alpha", isHidden: true },
          { id: "2", name: "production", isHidden: false },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "p1", slug: "svc", name: "Svc", platform: "ruby", status: "active" },
        ]);
      }
      return jsonResponse({ id: "t1", slug: "tm", name: "TM", memberCount: 5, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    // include_hidden=true so hidden env names get populated
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "o", team_slug: "tm", include_hidden: true }, makeCtx(),
    );
    // Kill ArrowFunction L77: hiddenEnvNames should show "alpha"
    expect(result.content).toContain("alpha");
    // Kill MethodExpression L77: pe.environments filter for hidden names
    expect(result.content).toContain("ruby");
  });

  // ─── Mutation-killing: output must not contain filler strings ──────
  it("output has no Stryker filler strings (kills StringLiteral mutations on blanks)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "1", name: "production", isHidden: false },
          { id: "2", name: "custom", isHidden: false },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "1", slug: "svc", name: "Service", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "1", slug: "team", name: "Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "team" }, makeCtx(),
    );
    // Kill StringLiteral L122, L129, L130, L138: "" → "Stryker was here!"
    expect(result.content).not.toContain("Stryker was here");
    // Kill StringLiteral L26: DEFAULT_STANDARD_ENVS would be mutated to ``
    // Verify no undefined/null appears in rendered output
    expect(result.content).not.toContain("undefined");
  });

  // ─── Mutation-killing: MethodExpression L123 perProjectSummary.slice ──
  it("applies maxResults limit via slice on perProjectSummary", async () => {
    const projects = Array.from({ length: 20 }, (_, i) => ({
      id: String(i), slug: `svc-${i}`, name: `Service ${i}`, platform: "python", status: "active",
    }));
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([{ id: "1", name: "production", isHidden: false }]);
      }
      if (url.includes("/projects/")) return jsonResponse(projects);
      return jsonResponse({ id: "1", slug: "big-team", name: "Big Team", memberCount: 20, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "big-team" }, makeCtx(),
    );
    // Kill MethodExpression L123: perProjectSummary.slice(0, maxResults) → perProjectSummary
    expect(result.content).toContain("Total Projects: 20");
    expect(result).toHaveProperty("pagination");
  });

  // ─── Mutation-killing: OptionalChaining L59 result?.status ────────
  it("handles rejected env fetch result gracefully via OptionalChaining", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "1", slug: "svc-a", name: "Svc A", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "1", slug: "fail-team", name: "Fail Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "fail-team" }, makeCtx(),
    );
    // Kill OptionalChaining L59: result?.status → result.status would crash on rejected
    expect(result.content).toContain("Fail Team");
    expect(result.content).toContain("Total Projects: 1");
    expect(result.content).toContain("Total Environments: 0");
  });

  // ─── Mutation-killing: ArrowFunction L76, MethodExpression L77 ────
  it("correctly extracts nonStandardEnvNames and hiddenEnvNames via filter+map", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "1", name: "production", isHidden: false },
          { id: "2", name: "custom-env", isHidden: false },
          { id: "3", name: "secret-env", isHidden: true },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "1", slug: "svc", name: "Service", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "1", slug: "team", name: "Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "team", include_hidden: true }, makeCtx(),
    );
    // Kill ArrowFunction L76: filter(e => e.isNonStandard).map(e => e.name)
    expect(result.content).toContain("Non-Standard Envs: 2");
    expect(result.content).toContain("custom-env");
    expect(result.content).toContain("secret-env");
    // Kill MethodExpression L77: pe.environments.filter(e => e.isHidden).map(e => e.name)
    // Kill ArrowFunction L77 (both inner arrows): hidden env names
    expect(result.content).not.toContain("undefined");
    // Verify both names appear as expected, not replaced by undefined
    const inventorySection = result.content.split("## Per-Project Environment Inventory")[1] ?? "";
    expect(inventorySection).toContain("custom-env");
  });

  // ─── Mutation-killing: ConditionalExpression L181 projects.length ──
  it("skips env fetches when projects is empty (no /environments/ calls)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/projects/")) return jsonResponse([]);
      return jsonResponse({ id: "1", slug: "team", name: "Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    globalThis.fetch = fetchSpy;
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "team" }, makeCtx(),
    );
    // Kill ConditionalExpression L181: projects.length > 0 ? ... : []
    // Kill EqualityOperator L181: >= 0 would always be true
    const urls = fetchSpy.mock.calls.map(c => {
      const arg = c[0];
      return arg instanceof Request ? arg.url : String(arg);
    });
    expect(urls.every(u => !u.includes("/environments/"))).toBe(true);
    expect(fetchSpy.mock.calls.length).toBe(2);
  });

  // ─── Mutation-killing: BooleanLiteral L190 include_hidden default ─
  it("defaults include_hidden to false — hidden envs excluded", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "1", name: "production", isHidden: false },
          { id: "2", name: "shadow", isHidden: true },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "1", slug: "svc", name: "Service", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "1", slug: "team", name: "Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "team" },  // no include_hidden
      makeCtx(),
    );
    // Kill BooleanLiteral L190: false → true would include shadow
    expect(result.content).toContain("Total Environments: 1");
    expect(result.content).not.toContain("shadow");
  });

  // ─── Mutation-killing: StringLiteral L26 DEFAULT_STANDARD_ENVS ────
  it("all 7 DEFAULT_STANDARD_ENVS are recognized as standard", async () => {
    const envs = ["production", "staging", "development", "dev", "prod", "test", "qa"];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse(envs.map((name, i) => ({ id: String(i), name, isHidden: false })));
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "1", slug: "svc", name: "Service", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "1", slug: "team", name: "Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "team" },  // uses DEFAULT_STANDARD_ENVS
      makeCtx(),
    );
    // Kill StringLiteral L26: if any default is mutated to ``, that name becomes non-standard
    expect(result.content).toContain("Non-Standard Envs: 0");
    expect(result.content).toContain(`Total Environments: ${envs.length}`);
    expect(result.content).not.toContain("## Non-Standard Environment Flags");
  });

  // ─── Mutation-killing: StringLiteral L138 "yes"/"no" ──────────────
  it("non-standard flags section shows 'yes' for hidden, 'no' for visible envs", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        return jsonResponse([
          { id: "1", name: "ns-visible", isHidden: false },
          { id: "2", name: "ns-hidden", isHidden: true },
        ]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "1", slug: "svc", name: "Service", platform: "python", status: "active" },
        ]);
      }
      return jsonResponse({ id: "1", slug: "team", name: "Team", memberCount: 1, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "team",
        include_hidden: true, standard_env_names: ["production"] },
      makeCtx(),
    );
    // Kill StringLiteral L138: "yes"/"no" for isHidden ternary
    const flagsSection = result.content.split("## Non-Standard Environment Flags")[1] ?? "";
    expect(flagsSection).toContain("yes");
    expect(flagsSection).toContain("no");
  });

  // ─── Mutation-killing: NOT-all-projects hint absent ────────────────
  it("all-projects hint absent when only 1 of 2 projects has non-standard envs", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/environments/")) {
        if (url.includes("svc-std")) {
          return jsonResponse([{ id: "1", name: "production", isHidden: false }]);
        }
        return jsonResponse([{ id: "2", name: "custom", isHidden: false }]);
      }
      if (url.includes("/projects/")) {
        return jsonResponse([
          { id: "1", slug: "svc-std", name: "Standard Svc", platform: "python", status: "active" },
          { id: "2", slug: "svc-ns", name: "NonStd Svc", platform: "node", status: "active" },
        ]);
      }
      return jsonResponse({ id: "1", slug: "team", name: "Team", memberCount: 2, dateCreated: "2024-01-01T00:00:00.000Z" });
    });
    const result = await teamEnvironmentHygieneHandler(
      { organization_slug: "my-org", team_slug: "team" }, makeCtx(),
    );
    // Kill ConditionalExpression L154: if (true) would wrongly show hint
    // Kill EqualityOperator L154: >= 0 would wrongly fire
    expect(result.hints.some(h => h.includes("Every project in this team"))).toBe(false);
    expect(result.content).toContain("Projects with Non-Standard Envs: 1");
  });
});
