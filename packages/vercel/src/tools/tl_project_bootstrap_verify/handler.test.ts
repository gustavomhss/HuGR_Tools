import { describe, it, expect, vi, afterEach } from "vitest";
import { projectBootstrapVerifyHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

// ─── Tests ────────────────────────────────────────────────────────

describe("projectBootstrapVerifyHandler", () => {
  it("fully bootstrapped project with all env vars present across all three environments", async () => {
    const c1Mock = {
      id: "prj_abc123",
      name: "my-frontend-app",
      framework: "nextjs",
      live: true,
      createdAt: 1710000000000,
      buildCommand: "npm run build",
      outputDirectory: ".next",
      rootDirectory: null,
    };
    const c2Mock = {
      envs: [
        { id: "env_001", key: "DATABASE_URL", value: "@database-url", target: ["development", "preview", "production"], type: "encrypted", createdAt: 1710001000000 },
        { id: "env_002", key: "NEXT_PUBLIC_API_URL", value: "https://api.example.com", target: ["development", "preview", "production"], type: "plain", createdAt: 1710001000000 },
      ],
    };
    const c3Mock = {
      projects: [{ id: "prj_abc123", name: "my-frontend-app", framework: "nextjs", createdAt: 1710000000000 }],
    };
    const c4Mock = {
      id: "env_001", key: "DATABASE_URL", value: "@database-url",
      target: ["development", "preview", "production"], type: "encrypted", createdAt: 1710001000000,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_abc123/env")) return makeResponse(c2Mock);
      if (url.includes("/v1/projects/prj_abc123/env/")) return makeResponse(c4Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "my-frontend-app", team_id: "team_xyz", required_env_keys: ["DATABASE_URL"] },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    // Context line
    expect(result.content).toContain("Bootstrap verification for project my-frontend-app");
    expect(result.content).toContain("2/2 env vars fully covered across all 3 environments");
    // Section headers
    expect(result.content).toContain("**Project Configuration**");
    expect(result.content).toContain("**Environment Variable Coverage Matrix**");
    expect(result.content).toContain("**Coverage Gaps**");
    expect(result.content).toContain("**Bootstrap Status**");
    // Project config KV labels
    expect(result.content).toContain("Name: my-frontend-app");
    expect(result.content).toContain("Framework: nextjs");
    expect(result.content).toContain("Live: Yes");
    expect(result.content).toContain("Build Command: npm run build");
    expect(result.content).toContain("Output Directory: .next");
    expect(result.content).toContain("Root Directory: (not set)");
    // Created date
    expect(result.content).toContain("Created:");
    // CSV headers
    expect(result.content).toContain("Key");
    expect(result.content).toContain("Development");
    expect(result.content).toContain("Preview");
    expect(result.content).toContain("Production");
    expect(result.content).toContain("Status");
    // Check marks
    expect(result.content).toContain("\u2713"); // ✓
    // Data
    expect(result.content).toContain("DATABASE_URL");
    expect(result.content).toContain("NEXT_PUBLIC_API_URL");
    expect(result.content).toContain("Full");
    // Bootstrap status KV
    expect(result.content).toContain("Duplicate Risk: No");
    expect(result.content).toContain("Duplicate Count: 0");
    // Coverage gaps = none
    expect(result.content).toContain("(none)");
    // Hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints.some((h) => h.includes("Environment targets: development, preview, production"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Encrypted env vars (type=encrypted)"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Env vars with an empty target array may apply to all environments"))).toBe(true);
    // Coverage gaps hint should NOT fire (no gaps)
    expect(result.hints.some((h) => h.includes("incomplete coverage"))).toBe(false);
    // No live deployment hint should NOT fire (live=true)
    expect(result.hints.some((h) => h.includes("no live deployment"))).toBe(false);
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
    // L81: live: r.live ?? false,
    // ── Mutation: LogicalOperator — verify fallback paths ──

  });

  it("project not found returns raised 404 error before env var lookup", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects")) return makeResponse({ projects: [] });
      return makeResponse({ error: "NOT_FOUND", message: "Project not found" }, 404);
    });

    await expect(
      projectBootstrapVerifyHandler(
        { project_id_or_name: "nonexistent-project", team_id: "team_xyz" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("brand new project with zero environment variables configured", async () => {
    const c1Mock = {
      id: "prj_new123", name: "brand-new-project", framework: null, live: false,
      createdAt: 1710500000000, buildCommand: null, outputDirectory: null, rootDirectory: null,
    };
    const c2Mock = { envs: [] };
    const c3Mock = { projects: [{ id: "prj_new123", name: "brand-new-project", framework: null, createdAt: 1710500000000 }] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_new123/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "brand-new-project", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("brand-new-project");
    expect(result.content).toContain("0/0 env vars fully covered");
    expect(result.content).toContain("(no environment variables configured)");
    // Null framework -> (not set)
    expect(result.content).toContain("Framework: (not set)");
    expect(result.content).toContain("Build Command: (not set)");
    expect(result.content).toContain("Output Directory: (not set)");
    expect(result.content).toContain("Live: No");
    expect(Array.isArray(result.hints)).toBe(true);
    const hintsStr = result.hints.join(" ");
    expect(hintsStr).toContain("No environment variables configured");
    expect(hintsStr).toContain("bootstrap is incomplete");
    expect(hintsStr).toContain("no live deployment yet");
  });

  it("partial coverage env vars with enrichment calls c3 and c4 both failing", async () => {
    const c1Mock = {
      id: "prj_partial456", name: "partial-coverage-app", framework: "nextjs", live: true,
      createdAt: 1710200000000, buildCommand: "npm run build", outputDirectory: ".next", rootDirectory: null,
    };
    const c2Mock = {
      envs: [
        { id: "env_010", key: "DATABASE_URL", value: "@db-url", target: ["production"], type: "encrypted", createdAt: 1710201000000 },
        { id: "env_011", key: "NEXTAUTH_SECRET", value: "@auth-secret", target: ["development", "preview"], type: "encrypted", createdAt: 1710202000000 },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_partial456/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse({ error: "INTERNAL_SERVER_ERROR" }, 500);
      if (url.includes("/v1/projects/prj_partial456/env/")) return makeResponse({ error: "NOT_FOUND" }, 404);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "partial-coverage-app", team_id: "team_xyz", required_env_keys: ["DATABASE_URL"] },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("partial-coverage-app");
    expect(result.content).toContain("DATABASE_URL");
    expect(result.content).toContain("NEXTAUTH_SECRET");
    expect(result.content).toContain("Partial");
    // Cross marks for missing targets
    expect(result.content).toContain("\u2717"); // ✗
    // Coverage gaps section should list the missing targets
    expect(result.content).toContain("missing: development, preview");
    expect(result.content).toContain("missing: production");
    expect(Array.isArray(result.hints)).toBe(true);
    const hintsStr = result.hints.join(" ");
    expect(hintsStr).toContain("2 environment variables have incomplete coverage");
  });

  it("detects duplicate project names in team", async () => {
    const c1Mock = {
      id: "prj_dup1", name: "shared-name", framework: "nextjs", live: true,
      createdAt: 1710000000000, buildCommand: null, outputDirectory: null, rootDirectory: null,
    };
    const c2Mock = { envs: [] };
    const c3Mock = {
      projects: [
        { id: "prj_dup1", name: "shared-name", framework: "nextjs", createdAt: 1710000000000 },
        { id: "prj_dup2", name: "shared-name", framework: "nextjs", createdAt: 1710000000000 },
        { id: "prj_other", name: "other-project", framework: "nextjs", createdAt: 1710000000000 },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_dup1/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "shared-name", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(result.content).toContain("Duplicate Risk: Yes");
    expect(result.content).toContain("Duplicate Count: 1");
    expect(result.hints.some((h) => h.includes("1 other project(s) in the team share the same name"))).toBe(true);
  });

  it("verifies coverage matrix with mixed target coverage and env types", async () => {
    const c1Mock = {
      id: "prj_mixed", name: "mixed-coverage", framework: "remix", live: true,
      createdAt: 1710000000000, buildCommand: "remix build", outputDirectory: "build", rootDirectory: "apps/web",
    };
    const c2Mock = {
      envs: [
        { id: "env_a", key: "API_KEY", value: "secret", target: ["production"], type: "encrypted", createdAt: 1710001000000 },
        { id: "env_b", key: "API_KEY", value: "secret-dev", target: ["development", "preview"], type: "encrypted", createdAt: 1710002000000 },
        { id: "env_c", key: "PUBLIC_URL", value: "https://app.com", target: ["development", "preview", "production"], type: "plain", createdAt: 1710003000000 },
        { id: "env_d", key: "DEBUG", value: "true", target: ["development"], type: "plain", createdAt: 1710004000000 },
        { id: "env_e", key: "EMPTY_TARGET", value: "x", target: [], type: "plain", createdAt: 1710005000000 },
      ],
    };
    const c3Mock = { projects: [{ id: "prj_mixed", name: "mixed-coverage", framework: "remix", createdAt: 1710000000000 }] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_mixed/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "mixed-coverage", team_id: "team_xyz" },
      makeCtx(),
    );

    // Project config
    expect(result.content).toContain("Name: mixed-coverage");
    expect(result.content).toContain("Framework: remix");
    expect(result.content).toContain("Live: Yes");
    expect(result.content).toContain("Build Command: remix build");
    expect(result.content).toContain("Output Directory: build");
    expect(result.content).toContain("Root Directory: apps/web");
    expect(result.content).toContain("Created:");
    // Coverage check marks and crosses
    expect(result.content).toContain("\u2713"); // check
    expect(result.content).toContain("\u2717"); // cross
    // API_KEY should have full coverage (merged from two env vars)
    expect(result.content).toContain("API_KEY");
    expect(result.content).toContain("Full");
    // PUBLIC_URL fully covered
    expect(result.content).toContain("PUBLIC_URL");
    // DEBUG only development → Partial
    expect(result.content).toContain("DEBUG");
    expect(result.content).toContain("Partial");
    // EMPTY_TARGET has no targets → Partial
    expect(result.content).toContain("EMPTY_TARGET");
    // Coverage gaps
    expect(result.content).toContain("missing: preview, production");
    expect(result.content).toContain("missing: development, preview, production");
    // Context line
    expect(result.content).toContain("Bootstrap verification for project mixed-coverage");
    // Section headers
    expect(result.content).toContain("**Project Configuration**");
    expect(result.content).toContain("**Environment Variable Coverage Matrix**");
    expect(result.content).toContain("**Coverage Gaps**");
    expect(result.content).toContain("**Bootstrap Status**");
    // CSV headers
    expect(result.content).toContain("Key");
    expect(result.content).toContain("Development");
    expect(result.content).toContain("Preview");
    expect(result.content).toContain("Production");
    expect(result.content).toContain("Status");
    // Duplicate risk
    expect(result.content).toContain("Duplicate Risk: No");
    expect(result.content).toContain("Duplicate Count: 0");
    // Hints
    expect(result.hints.some(h => h.includes("environment variables have incomplete coverage"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("c3 projects list fails gracefully (no duplicate check)", async () => {
    const c1Mock = {
      id: "prj_c3fail", name: "c3-fail-project", framework: "nextjs", live: true,
      createdAt: 1710000000000, buildCommand: null, outputDirectory: null, rootDirectory: null,
    };
    const c2Mock = {
      envs: [
        { id: "env_001", key: "DB_URL", value: "@db", target: ["development", "preview", "production"], type: "encrypted", createdAt: 1710001000000 },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_c3fail/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse({ error: "INTERNAL_SERVER_ERROR" }, 500);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "c3-fail-project", team_id: "team_xyz" },
      makeCtx(),
    );

    // Should still work without c3 — duplicate check defaults to no risk
    expect(result.content).toContain("c3-fail-project");
    expect(result.content).toContain("DB_URL");
    expect(result.content).toContain("Duplicate Risk: No");
    expect(result.content).toContain("Duplicate Count: 0");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("required_env_keys with c4 enrichment call succeeding", async () => {
    const c1Mock = {
      id: "prj_c4ok", name: "c4-project", framework: "nextjs", live: true,
      createdAt: 1710000000000, buildCommand: null, outputDirectory: null, rootDirectory: null,
    };
    const c2Mock = {
      envs: [
        { id: "env_found", key: "SECRET_KEY", value: "@secret", target: ["development", "preview", "production"], type: "encrypted", createdAt: 1710001000000 },
      ],
    };
    const c3Mock = { projects: [{ id: "prj_c4ok", name: "c4-project", framework: "nextjs", createdAt: 1710000000000 }] };
    const c4Mock = {
      id: "env_found", key: "SECRET_KEY", value: "@secret",
      target: ["development", "preview", "production"], type: "encrypted", createdAt: 1710001000000,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/projects/prj_c4ok/env/env_found")) return makeResponse(c4Mock);
      if (url.includes("/v9/projects/prj_c4ok/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "c4-project", team_id: "team_xyz", required_env_keys: ["SECRET_KEY"] },
      makeCtx(),
    );

    expect(result.content).toContain("SECRET_KEY");
    expect(result.content).toContain("Full");
    expect(result.content).toContain("1/1 env vars fully covered");
    expect(result.content).toContain("(none)"); // no gaps
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("kills ConditionalExpression mutations on coverage matrix and boolean coverage", async () => {
    const c1Mock = {
      id: "prj_cov", name: "cov-project", framework: "nextjs", live: true,
      createdAt: 1710000000000, buildCommand: "npm run build", outputDirectory: ".next", rootDirectory: "apps/web",
    };
    const c2Mock = {
      envs: [
        { id: "env_full", key: "FULL_VAR", value: "x", target: ["development", "preview", "production"], type: "encrypted", createdAt: 1710001000000 },
        { id: "env_dev", key: "DEV_ONLY", value: "x", target: ["development"], type: "plain", createdAt: 1710002000000 },
        { id: "env_none", key: "NO_TARGET", value: "x", target: [], type: "plain", createdAt: 1710003000000 },
      ],
    };
    const c3Mock = { projects: [{ id: "prj_cov", name: "cov-project", framework: "nextjs", createdAt: 1710000000000 }] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_cov/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "cov-project", team_id: "t" }, makeCtx(),
    );

    // L129: fullyCovered = inDevelopment && inPreview && inProduction
    // FULL_VAR → Full, DEV_ONLY → Partial, NO_TARGET → Partial
    expect(result.content).toContain("1/3 env vars fully covered");
    expect(result.content).toContain("FULL_VAR");
    expect(result.content).toContain("DEV_ONLY");
    expect(result.content).toContain("NO_TARGET");
    expect(result.content).toContain("Full");
    expect(result.content).toContain("Partial");
    // Check marks and cross marks
    expect(result.content).toContain("\u2713"); // ✓ for covered
    expect(result.content).toContain("\u2717"); // ✗ for missing
    // Coverage gaps section
    expect(result.content).toContain("DEV_ONLY");
    expect(result.content).toContain("missing: preview, production");
    expect(result.content).toContain("missing: development, preview, production");
    // Project meta
    expect(result.content).toContain("Root Directory: apps/web");
    expect(result.content).toContain("Output Directory: .next");
    expect(result.content).toContain("Build Command: npm run build");
    // Hints: coverage gap
    expect(result.hints.some(h => h.includes("2 environment variables have incomplete coverage"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("kills BooleanLiteral mutation on live field", async () => {
    const c1Mock = {
      id: "prj_live", name: "live-test", framework: null, live: false,
      createdAt: 1710000000000, buildCommand: null, outputDirectory: null, rootDirectory: null,
    };
    const c2Mock = { envs: [] };
    const c3Mock = { projects: [{ id: "prj_live", name: "live-test", framework: null, createdAt: 1710000000000 }] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_live/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "live-test", team_id: "t" }, makeCtx(),
    );

    // L81: live ?? false — when false, show "No"
    expect(result.content).toContain("Live: No");
    // L301: not live hint should fire
    expect(result.hints.some(h => h.includes("no live deployment yet"))).toBe(true);
    // L311: no env vars hint fires
    expect(result.hints.some(h => h.includes("No environment variables configured"))).toBe(true);
    // Nulls show (not set)
    expect(result.content).toContain("Framework: (not set)");
    expect(result.content).toContain("Build Command: (not set)");
    expect(result.content).toContain("Output Directory: (not set)");
    expect(result.content).toContain("Root Directory: (not set)");
    // Section headers
    expect(result.content).toContain("**Project Configuration**");
    expect(result.content).toContain("**Environment Variable Coverage Matrix**");
    expect(result.content).toContain("**Coverage Gaps**");
    expect(result.content).toContain("**Bootstrap Status**");
    expect(result.content).toContain("(no environment variables configured)");
    expect(result.content).toContain("Duplicate Risk: No");
    expect(result.content).toContain("Duplicate Count: 0");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("kills MethodExpression mutations on coverageMatrix sort and filter", async () => {
    const c1Mock = {
      id: "prj_sort", name: "sort-project", framework: "nextjs", live: true,
      createdAt: 1710000000000, buildCommand: null, outputDirectory: null, rootDirectory: null,
    };
    const c2Mock = {
      envs: [
        { id: "env_z", key: "ZEBRA_VAR", value: "x", target: ["development", "preview", "production"], type: "plain", createdAt: 1 },
        { id: "env_a", key: "APPLE_VAR", value: "x", target: ["development"], type: "plain", createdAt: 2 },
        { id: "env_m", key: "MANGO_VAR", value: "x", target: ["preview", "production"], type: "plain", createdAt: 3 },
      ],
    };
    const c3Mock = { projects: [{ id: "prj_sort", name: "sort-project", framework: "nextjs", createdAt: 1710000000000 }] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_sort/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "sort-project", team_id: "t" }, makeCtx(),
    );

    // L132: .sort((a, b) => a.key.localeCompare(b.key)) — alphabetical order
    const appleIdx = result.content.indexOf("APPLE_VAR");
    const mangoIdx = result.content.indexOf("MANGO_VAR");
    const zebraIdx = result.content.indexOf("ZEBRA_VAR");
    expect(appleIdx).toBeGreaterThan(-1);
    expect(mangoIdx).toBeGreaterThan(-1);
    expect(zebraIdx).toBeGreaterThan(-1);
    expect(appleIdx).toBeLessThan(mangoIdx);
    expect(mangoIdx).toBeLessThan(zebraIdx);
    // L253: coverageGaps = coverageMatrix.filter(r => !r.fullyCovered)
    // 2 gaps: APPLE_VAR and MANGO_VAR
    expect(result.content).toContain("1/3 env vars fully covered");
    // L260-261: coverageMatrix.slice and filter
    expect(result.content).toContain("APPLE_VAR");
    expect(result.content).toContain("MANGO_VAR");
    expect(result.content).toContain("ZEBRA_VAR");
  });

  it("kills EqualityOperator mutations on requiredKeys lookup and duplicate check", async () => {
    const c1Mock = {
      id: "prj_dup", name: "dup-project", framework: null, live: true,
      createdAt: 1710000000000, buildCommand: null, outputDirectory: null, rootDirectory: null,
    };
    const c2Mock = {
      envs: [
        { id: "env_match", key: "MATCH_KEY", value: "x", target: ["production"], type: "encrypted", createdAt: 1 },
      ],
    };
    const c3Mock = {
      projects: [
        { id: "prj_dup", name: "dup-project", framework: null, createdAt: 1710000000000 },
        { id: "prj_dup2", name: "dup-project", framework: null, createdAt: 1710000000000 },
        { id: "prj_dup3", name: "dup-project", framework: null, createdAt: 1710000000000 },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/projects/prj_dup/env/env_match")) return makeResponse({ id: "env_match", key: "MATCH_KEY", value: "x", target: ["production"], type: "encrypted", createdAt: 1 });
      if (url.includes("/v9/projects/prj_dup/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "dup-project", team_id: "t", required_env_keys: ["MATCH_KEY"] }, makeCtx(),
    );

    // L241: firstMatch = envVarList.find(e => e.key === requiredKeys[0]) — EqualityOperator
    expect(result.content).toContain("MATCH_KEY");
    // L142-143: duplicate check — exclude self by id
    expect(result.content).toContain("Duplicate Risk: Yes");
    expect(result.content).toContain("Duplicate Count: 2");
    expect(result.hints.some(h => h.includes("2 other project(s) in the team share the same name"))).toBe(true);
  });

  it("required_env_keys adds missing keys to coverage matrix with type=missing", async () => {
    const c1Mock = {
      id: "prj_req", name: "req-project", framework: "nextjs", live: true,
      createdAt: 1710000000000, buildCommand: null, outputDirectory: null, rootDirectory: null,
    };
    const c2Mock = { envs: [] };
    const c3Mock = { projects: [{ id: "prj_req", name: "req-project", framework: "nextjs", createdAt: 1710000000000 }] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v9/projects/prj_req/env")) return makeResponse(c2Mock);
      if (url.includes("/v9/projects")) return makeResponse(c3Mock);
      if (url.includes("/v1/projects/")) return makeResponse(c1Mock);
      return makeResponse({ error: "not found" }, 404);
    });

    const result = await projectBootstrapVerifyHandler(
      { project_id_or_name: "req-project", team_id: "team_xyz", required_env_keys: ["MISSING_KEY"] },
      makeCtx(),
    );
    expect(result.content).toContain("MISSING_KEY");
    expect(result.content).toContain("missing: development, preview, production");
    expect(result.hints.some((h) => h.includes("1 environment variables have incomplete coverage"))).toBe(true);
  });
});
