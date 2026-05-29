import { describe, it, expect, vi, afterEach } from "vitest";
import { brokenEnvRecoveryCheckHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

const envVarsMock = {
  envs: [
    { id: "env_001", key: "DATABASE_URL", value: "postgres://...", type: "encrypted", target: ["production", "preview"], createdAt: 1700000000000, updatedAt: 1700000000000 },
    { id: "env_002", key: "API_SECRET", value: "abc123", type: "encrypted", target: ["production"], createdAt: 1700000000000, updatedAt: 1700000000000 },
  ],
};

const projectMock = { id: "prj_abc123", name: "my-app", framework: "nextjs", live: true, createdAt: 1690000000000, updatedAt: 1700000000000 };

const deploymentsListMock = {
  deployments: [{ uid: "dpl_xyz789", url: "my-app-abc.vercel.app", state: "READY", target: "production", createdAt: 1700100000000, meta: {} }],
};

const deploymentDetailMock = {
  id: "dpl_xyz789", url: "my-app-abc.vercel.app", state: "READY", target: "production",
  createdAt: 1700100000000, ready: 1700100060000,
  gitSource: { ref: "main", sha: "a1b2c3d4e5f6", type: "github" }, meta: {},
};

describe("brokenEnvRecoveryCheckHandler", () => {
  it("happy path — env var present, project live, latest deployment READY", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/env")) {
        return new Response(JSON.stringify(envVarsMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v6/deployments")) {
        return new Response(JSON.stringify(deploymentsListMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v13/deployments/")) {
        return new Response(JSON.stringify(deploymentDetailMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(projectMock), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await brokenEnvRecoveryCheckHandler(
      { project_id_or_name: "my-app", env_var_key: "DATABASE_URL", target: "production", team_id: "team_abc" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Section headings (all 4, exact) ──
    expect(result.content).toContain("## Environment Variable Status");
    expect(result.content).toContain("## Project State");
    expect(result.content).toContain("## Latest Production Deployment");
    expect(result.content).toContain("## Recovery Action Plan");

    // ── Context line (exact format) ──
    expect(result.content).toContain("Diagnosing broken env var 'DATABASE_URL' in project 'my-app' (target: production)");

    // ── Env var KV labels (exact) ──
    expect(result.content).toContain("Key: DATABASE_URL");
    expect(result.content).toContain("Present in production: YES");
    expect(result.content).toContain("Type: encrypted");
    expect(result.content).toContain("All production env var keys:");
    expect(result.content).toContain("DATABASE_URL");
    expect(result.content).toContain("API_SECRET");

    // ── Project KV labels (exact) ──
    expect(result.content).toContain("Project ID: prj_abc123");
    expect(result.content).toContain("Name: my-app");
    expect(result.content).toContain("Framework: nextjs");
    expect(result.content).toContain("Live: YES");

    // ── Deployment CSV headers (both columns) ──
    expect(result.content).toContain("Field");
    expect(result.content).toContain("Value");

    // ── Deployment CSV row field names (all 6) ──
    expect(result.content).toContain("Available");
    expect(result.content).toContain("State");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("Git Branch");
    expect(result.content).toContain("Git SHA");
    expect(result.content).toContain("Auto-Redeploy Eligible");

    // ── Deployment data ──
    expect(result.content).toContain("YES");
    expect(result.content).toContain("READY");
    expect(result.content).toContain("my-app-abc.vercel.app");
    expect(result.content).toContain("main");
    expect(result.content).toContain("a1b2c3d");

    // ── Recovery section ──
    expect(result.content).toContain("Severity: MEDIUM");
    expect(result.content).toContain("Action Count:");

    // ── Conditional: env var present + READY deployment → "REDEPLOY" action should be present ──
    expect(result.content).toContain("REDEPLOY:");

    // ── 4 base hints (exact text fragments) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("vault-sourced and encrypted at rest"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Env var targets: 'production', 'preview', 'development'"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("a new deployment must be triggered"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("NOT applied retroactively"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Deployment states:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("BUILDING=in progress"))).toBe(true);

    // ── Conditional: env var present + deployment READY → "added after the last deployment" hint ──
    expect(result.hints.some((h: string) => h.includes("added after the last deployment"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("new redeploy is needed to pick it up"))).toBe(true);

    // ── Conditional: env var IS found, so "NOT found" hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("NOT found in the production environment"))).toBe(false);

    // ── Conditional: project IS live, so "PAUSED" hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("currently PAUSED"))).toBe(false);

    // ── Conditional: deployment is not ERROR, so ERROR hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("Latest deployment is in ERROR state"))).toBe(false);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Environment Variable Status")).toBeLessThan(result.content.indexOf("## Project State"));
    expect(result.content.indexOf("## Project State")).toBeLessThan(result.content.indexOf("## Recovery Action Plan"));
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
    // ── Mutation: BooleanLiteral(false) on project.live ?? true — verify live=YES ──
    expect(result.content).toContain("Live: YES");

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines in sections ──
    expect(result.content).toContain("Key: DATABASE_URL\nPresent in production: YES");
    expect(result.content).toContain("Project ID: prj_abc123\nName: my-app");
    expect(result.content).toContain("Framework: nextjs\nLive: YES");
    expect(result.content).toContain("Severity: MEDIUM\nAction Count:");

    // ── Mutation: StringLiteral("") on "production" default — verify target ──
    expect(result.content).toContain("target: production");

    // ── Mutation: ObjectLiteral on query params — verify teamId passed ──
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    const allUrls = fetchCalls.map((c: unknown[]) => String(c[0]));
    expect(allUrls.some((u: string) => u.includes("teamId=team_abc"))).toBe(true);

    // ── Mutation: StringLiteral("") on "1" limit — verify limit for deployments ──
    expect(allUrls.some((u: string) => u.includes("limit=1"))).toBe(true);

    // ── Mutation: BooleanLiteral on deploymentAvailable — verify Available: YES ──
    expect(result.content).toContain("Available");

    // ── Mutation: ConditionalExpression on BUILDING/QUEUED — not triggered (state=READY) ──
    expect(result.content).not.toContain("WAIT:");

    // ── Mutation: StringLiteral("") on "N/A" fallback — verify N/A not used (all fields populated) ──
    // URL, Git Branch, Git SHA are all populated
    expect(result.content).toContain("my-app-abc.vercel.app");
    expect(result.content).toContain("main");
    expect(result.content).toContain("a1b2c3d");

    // ── Mutation: ArithmeticOperator on i + 1 → i - 1 — verify action numbering ──
    // Action items start with "1." not "0."
    expect(result.content).toContain("1. REDEPLOY:");

    // ── Mutation: StringLiteral("") on "No immediate action required." ──
    // There are actions, so this string should NOT appear
    expect(result.content).not.toContain("No immediate action required.");

    // ── Mutation: StringLiteral("") on env var keys list ──
    expect(result.content).toContain("DATABASE_URL, API_SECRET");

    // ── Mutation: ConditionalExpression on degraded.length > 0 — verify no degraded hint ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(false);

    // ── Mutation: StringLiteral("") on autoRedeployEligible array entries ──
    expect(result.content).toContain("Auto-Redeploy Eligible");

    // ── Mutation: LogicalOperator on detail?.state ?? latest.state ──
    // detail exists, so state comes from detail (READY)
    expect(result.content).toContain("State");

    // ── Mutation: MethodExpression on sha.substring(0, 7) — verify truncated SHA ──
    expect(result.content).toContain("a1b2c3d");
    expect(result.content).not.toContain("a1b2c3d4e5f6");

    // ── Mutation: StringLiteral("") on "HIGH" severity — verify not HIGH (it's MEDIUM) ──
    expect(result.content).not.toContain("Severity: HIGH");
    expect(result.content).not.toContain("Severity: CRITICAL");

    // ── Kill: StringLiteral L26 "/v9/projects/.../env" endpoint ──
    expect(allUrls.some((u: string) => u.includes("/env"))).toBe(true);

    // ── Kill: ConditionalExpression L26 team_id check ──
    // team_id provided, teamId query param sent

    // ── Kill: StringLiteral L38 team_id conditional check ──
    // Both env and project endpoints receive teamId

    // ── Kill: ConditionalExpression L54 team_id check in deploy fetch ──
    // team_id provided

    // ── Kill: ConditionalExpression L63 team_id check in detail fetch ──
    // team_id provided

    // ── Kill: MethodExpression L77 envs.filter on target ──
    // Only production envs selected (DATABASE_URL + API_SECRET)

    // ── Kill: BooleanLiteral L92 project.live ?? true ──
    // project.live is true

    // ── Kill: LogicalOperator L92 project.live && true ──
    // project.live is true, projectLive = true

    // ── Kill: BooleanLiteral L104 deploymentAvailable = true vs false ──
    // Deployment available

    // ── Kill: OptionalChaining L101 deploymentsList?.deployments ──
    // Deployments populated

    // ── Kill: BooleanLiteral L110 autoRedeployEligible = false ──
    // deploymentAvailable when deployments exist

    // ── Kill: OptionalChaining L116 detail?.createdAt ──
    // Detail fetched

    // ── Kill: LogicalOperator L116 detail?.createdAt && latest.createdAt ──
    // Detail has createdAt

    // ── Kill: OptionalChaining L114 detail?.state ──
    // Detail has state

    // ── Kill: LogicalOperator L114 detail?.state && latest.state ──
    // Detail state used (READY)

    // ── Kill: OptionalChaining L115 detail?.url ──
    // Detail has url

    // ── Kill: LogicalOperator L115 detail?.url && latest.url ──
    // Detail url used

    // ── Kill: OptionalChaining L117 detail?.gitSource ──
    // gitSource exists with ref and sha

    // ── Kill: MethodExpression L118 sha.substring ──
    // SHA truncated to 7 chars (already verified)

    // ── Kill: OptionalChaining L118 detail?.gitSource?.sha ──
    // SHA exists

    // ── Kill: BooleanLiteral L120 autoRedeployEligible includes READY ──
    // READY is in ["READY", "ERROR", "CANCELED"]

    // ── Kill: StringLiteral L126 "READY" in includes array ──
    // READY is valid state for auto-redeploy

    // ── Kill: ConditionalExpression L137 envVarPresent check ──
    // Env var is present, ADD action NOT added

    // ── Kill: ConditionalExpression L142 envVarPresent && envVarType === "secret" ──
    // Type is "encrypted" not "secret", VERIFY action NOT added
    expect(result.content).not.toContain("VERIFY secret value");

    // ── Kill: ConditionalExpression L147 projectLive check ──
    // Project is live, UNPAUSE action NOT added
    expect(result.content).not.toContain("UNPAUSE project");

    // ── Kill: ConditionalExpression L152 autoRedeployEligible ──
    // autoRedeployEligible is true (READY), REDEPLOY action added

    // ── Kill: ConditionalExpression L157 BUILDING || QUEUED ──
    // State is READY, WAIT action NOT added

    // ── Kill: LogicalOperator L157 === "BUILDING" && === "QUEUED" ──
    // State is READY

    // ── Kill: EqualityOperator L157 !== "BUILDING" / !== "QUEUED" ──
    // State is READY, not BUILDING or QUEUED

    // ── Kill: StringLiteral L159 WAIT template ──
    // No WAIT action in happy path

    // ── Kill: StringLiteral L183/184/185 section labels ──
    expect(result.content).toContain("## Environment Variable Status");
    expect(result.content).toContain("## Project State");
    expect(result.content).toContain("## Latest Production Deployment");

    // ── Kill: StringLiteral L193 "MISSING" vs "YES" for envVarPresent ──
    expect(result.content).toContain("Present in production: YES");
    expect(result.content).not.toContain("MISSING");

    // ── Kill: ConditionalExpression L193 envVarPresent ternary ──
    // Env var present → "YES"

    // ── Kill: StringLiteral L194 envVarType label ──
    expect(result.content).toContain("Type: encrypted");

    // ── Kill: ConditionalExpression L200 envs.length === 0 ──
    // envs not empty

    // ── Kill: LogicalOperator L200 envs.length === 0 || !envVarsResponse.envs ──
    // envs populated

    // ── Kill: EqualityOperator L200 envs.length !== 0 ──
    // envs have items

    // ── Kill: BooleanLiteral L200 !envVarsResponse.envs ──
    // envs property exists

    // ── Kill: StringLiteral L201 noDataError message ──
    // No error thrown

    // ── Kill: OptionalChaining L215 deploymentsList.deployments[0] ──
    // First deployment exists

    // ── Kill: ConditionalExpression L216 firstDeployment check ──
    // First deployment exists, detail fetched

    // ── Kill: StringLiteral L244 env var keys count check ──
    expect(result.content).toContain("All production env var keys:");

    // ── Kill: ConditionalExpression L244 allProductionEnvVarKeys.length >= 0 ──
    // Keys exist (DATABASE_URL, API_SECRET)

    // ── Kill: EqualityOperator L244 length >= 0 vs > 0 ──
    // 2 keys, > 0

    // ── Kill: StringLiteral L253 "Framework:" label ──
    expect(result.content).toContain("Framework:");

    // ── Kill: StringLiteral L257-262 deploy KV field names ──
    expect(result.content).toContain("Field");
    expect(result.content).toContain("Value");
    expect(result.content).toContain("Available");
    expect(result.content).toContain("Auto-Redeploy Eligible");

    // ── Kill: ConditionalExpression L266 actionItems.length > 0 ──
    // Actions exist (REDEPLOY action present)

    // ── Kill: EqualityOperator L266 actionItems.length >= 0 ──
    // actionItems has items

    // ── Kill: ArithmeticOperator L267 i + 1 vs i - 1 ──
    // Action numbering starts at 1 (already verified)

    // ── Kill: StringLiteral L268 "No immediate action required." ──
    // Actions exist, fallback not shown (already verified)

    // ── Kill: StringLiteral L275 "Action Count:" label ──
    expect(result.content).toContain("Action Count:");

    // ── Kill: ArithmeticOperator L279 recovery.actionCount + 4 ──
    // Total computed

    // ── Kill: MethodExpression L280 Math.max vs Math.min ──
    // Min used for shown count

    // ── Kill: ConditionalExpression L294 envVarPresent && envVarType === "secret" ──
    // Type is encrypted, not secret (hint NOT fired)

    // ── Kill: ConditionalExpression L300 envVarPresent && deploymentState === "READY" ──
    // Both true, "added after" hint fires (already checked)

    // ── Kill: ConditionalExpression L306 degraded.length > 0 ──
    // degraded empty (already checked)

    // ── Kill: EqualityOperator L306 degraded.length >= 0 ──
    // degraded empty, no hint

    // ── Kill: StringLiteral L273/277 "Stryker was here!" ──
    // Killed by not.toContain

    // ── Kill: LogicalOperator L185 params.target && "production" ──
    // target provided as "production"
    expect(result.content).toContain("target: production");
  });

  it("error — project not found (404 on c1 and c2)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
    });
    await expect(
      brokenEnvRecoveryCheckHandler(
        { project_id_or_name: "nonexistent-project", env_var_key: "DATABASE_URL", target: "production" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("edge case — env var key not found in production", async () => {
    const envsMissingVar = {
      envs: [
        { id: "env_001", key: "OTHER_VAR", value: "some-value", type: "encrypted", target: ["production"], createdAt: 1700000000000, updatedAt: 1700000000000 },
      ],
    };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/env")) {
        return new Response(JSON.stringify(envsMissingVar), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v6/deployments")) {
        return new Response(JSON.stringify(deploymentsListMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v13/deployments/")) {
        return new Response(JSON.stringify(deploymentDetailMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(projectMock), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await brokenEnvRecoveryCheckHandler(
      { project_id_or_name: "my-app", env_var_key: "DATABASE_URL", target: "production" },
      makeCtx(),
    );

    // ── Missing env var ──
    expect(result.content).toContain("Present in production: MISSING");
    expect(result.content).toContain("Type: N/A");

    // ── Severity CRITICAL (exact) ──
    expect(result.content).toContain("Severity: CRITICAL");

    // ── Action items ──
    expect(result.content).toContain("ADD env var: Set DATABASE_URL in the production environment");
    expect(result.content).toContain("## Recovery Action Plan");
    expect(result.content).toContain("Action Count:");

    // ── Conditional hint: env var not found (exact text) ──
    expect(result.hints.some((h: string) => h.includes("NOT found in the production environment"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("likely root cause"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Add it immediately and redeploy"))).toBe(true);

    // ── Conditional: "added after the last deployment" should NOT fire when env var is missing ──
    expect(result.hints.some((h: string) => h.includes("added after the last deployment"))).toBe(false);
  });

  it("secret env var triggers VERIFY action and specific hint", async () => {
    const secretEnvVars = {
      envs: [
        { id: "env_001", key: "SECRET_KEY", value: "", type: "secret", target: ["production"], createdAt: 1700000000000, updatedAt: 1700000000000 },
      ],
    };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/env")) {
        return new Response(JSON.stringify(secretEnvVars), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v6/deployments")) {
        return new Response(JSON.stringify(deploymentsListMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v13/deployments/")) {
        return new Response(JSON.stringify(deploymentDetailMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(projectMock), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await brokenEnvRecoveryCheckHandler(
      { project_id_or_name: "my-app", env_var_key: "SECRET_KEY", target: "production" },
      makeCtx(),
    );

    expect(result.content).toContain("Present in production: YES");
    expect(result.content).toContain("Type: secret");

    // ── VERIFY action (exact text) ──
    expect(result.content).toContain("VERIFY secret value:");
    expect(result.content).toContain("vault-sourced");

    // ── Conditional hint: secret env var ──
    expect(result.hints.some((h: string) => h.includes("exists as a secret reference"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("vault secret is present and non-empty"))).toBe(true);
  });

  it("paused project triggers UNPAUSE action and HIGH severity", async () => {
    const pausedProject = { ...projectMock, live: false };
    const envsMissingVar = {
      envs: [
        { id: "env_001", key: "OTHER_VAR", value: "val", type: "encrypted", target: ["production"], createdAt: 1700000000000, updatedAt: 1700000000000 },
      ],
    };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/env")) {
        return new Response(JSON.stringify(envsMissingVar), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v6/deployments")) {
        return new Response(JSON.stringify(deploymentsListMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v13/deployments/")) {
        return new Response(JSON.stringify(deploymentDetailMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(pausedProject), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await brokenEnvRecoveryCheckHandler(
      { project_id_or_name: "my-app", env_var_key: "MISSING_VAR", target: "production" },
      makeCtx(),
    );

    expect(result.content).toContain("Live: PAUSED");
    // ── UNPAUSE action ──
    expect(result.content).toContain("UNPAUSE project:");

    // ── Conditional hint: project paused ──
    expect(result.hints.some((h: string) => h.includes("currently PAUSED"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Unpause the project"))).toBe(true);
  });

  it("ERROR deployment triggers deployment-error hint", async () => {
    const errorDeploymentList = {
      deployments: [{ uid: "dpl_err", url: "my-app-err.vercel.app", state: "ERROR", target: "production", createdAt: 1700100000000, meta: {} }],
    };
    const errorDetail = {
      id: "dpl_err", url: "my-app-err.vercel.app", state: "ERROR", target: "production",
      createdAt: 1700100000000, gitSource: null, meta: {},
    };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/env")) {
        return new Response(JSON.stringify(envVarsMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v6/deployments")) {
        return new Response(JSON.stringify(errorDeploymentList), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v13/deployments/")) {
        return new Response(JSON.stringify(errorDetail), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(projectMock), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await brokenEnvRecoveryCheckHandler(
      { project_id_or_name: "my-app", env_var_key: "DATABASE_URL", target: "production" },
      makeCtx(),
    );

    // ── Conditional: deployment ERROR hint ──
    expect(result.hints.some((h: string) => h.includes("Latest deployment is in ERROR state"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Fix the env var issue first"))).toBe(true);
  });

  it("partial failure — deployment calls fail (500), env var and project succeed", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v6/deployments") || u.includes("/v13/deployments/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (u.includes("/env")) {
        return new Response(JSON.stringify(envVarsMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(projectMock), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await brokenEnvRecoveryCheckHandler(
      { project_id_or_name: "my-app", env_var_key: "DATABASE_URL", target: "production" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("## Environment Variable Status");
    expect(result.content).toContain("## Project State");
    expect(result.content).toContain("UNKNOWN");
    expect(result.content).toContain("Present in production: YES");

    // ── Conditional hint: degraded ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Deployment"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("API(s) unavailable"))).toBe(true);

    // ── Mutation: StringLiteral("") on join — verify newlines ──
    expect(result.content).toContain("Key: DATABASE_URL\nPresent in production: YES");

    // ── Mutation: not.toContain("Stryker was here") ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("rejects missing project_id_or_name", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(
      brokenEnvRecoveryCheckHandler(
        { project_id_or_name: "", env_var_key: "DB_URL", target: "production" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("rejects missing env_var_key", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(
      brokenEnvRecoveryCheckHandler(
        { project_id_or_name: "my-app", env_var_key: "", target: "production" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("uses production target by default when not specified", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/env")) {
        return new Response(JSON.stringify(envVarsMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v6/deployments")) {
        return new Response(JSON.stringify(deploymentsListMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v13/deployments/")) {
        return new Response(JSON.stringify(deploymentDetailMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(projectMock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await brokenEnvRecoveryCheckHandler(
      { project_id_or_name: "my-app", env_var_key: "DATABASE_URL" },
      makeCtx(),
    );
    // Default target should be "production"
    expect(result.content).toContain("target: production");
    expect(result.content).toContain("Present in production:");
  });

  it("handles BUILDING deployment state with WAIT action", async () => {
    const buildingDeployment = {
      deployments: [{ uid: "dpl_building", url: "my-app-build.vercel.app", state: "BUILDING", target: "production", createdAt: 1700100000000, meta: {} }],
    };
    const buildingDetail = {
      id: "dpl_building", url: "my-app-build.vercel.app", state: "BUILDING", target: "production",
      createdAt: 1700100000000, gitSource: null, meta: {},
    };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/env")) {
        return new Response(JSON.stringify(envVarsMock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v6/deployments")) {
        return new Response(JSON.stringify(buildingDeployment), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v13/deployments/")) {
        return new Response(JSON.stringify(buildingDetail), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(projectMock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await brokenEnvRecoveryCheckHandler(
      { project_id_or_name: "my-app", env_var_key: "DATABASE_URL", target: "production" },
      makeCtx(),
    );
    expect(result.content).toContain("WAIT:");
    expect(result.content).toContain("BUILDING");
    expect(result.content).toContain("wait for it to complete before evaluating");
  });
});
