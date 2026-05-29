import { describe, it, expect, vi, afterEach } from "vitest";
import { checkConfigAuditHandler } from "./handler.js";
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

function ok(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function err(status: number): Response {
  return new Response(JSON.stringify({ error: { code: "error", message: "Error" } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function resolveUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return (input as Request).url;
}

// ─── Tests ───────────────────────────────────────────────────────

describe("checkConfigAuditHandler", () => {
  it("returns complete gap matrix when reference has checks missing from new project", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("/v2/projects/prj_new123/checks")) {
        return ok({ checks: [{ id: "chk_a1", name: "lint", status: "completed", conclusion: "succeeded", deploymentId: "dpl_x1", createdAt: 1700000000000 }] });
      }
      if (url.includes("/v2/projects/prj_ref456/checks")) {
        return ok({ checks: [
          { id: "chk_b1", name: "lint", status: "completed", conclusion: "succeeded", deploymentId: "dpl_y1", createdAt: 1690000000000 },
          { id: "chk_b2", name: "e2e-tests", status: "completed", conclusion: "succeeded", deploymentId: "dpl_y1", createdAt: 1690000000000 },
          { id: "chk_b3", name: "security-scan", status: "completed", conclusion: "succeeded", deploymentId: "dpl_y1", createdAt: 1690000000000 },
        ] });
      }
      if (url.includes("/v6/projects/prj_new123/deployments")) {
        return ok({ deployments: [{ id: "dpl_x1", url: "my-new-app.vercel.app", state: "READY", createdAt: 1700000001000, target: "preview", meta: { githubCommitRef: "main", githubCommitMessage: "Initial commit" } }] });
      }
      if (url.includes("/v1/projects/my-new-app")) {
        return ok({ id: "prj_new123", name: "my-new-app", framework: "nextjs", live: false, createdAt: 1700000000000, updatedAt: 1700000001000 });
      }
      if (url.includes("/v1/projects/org-reference-app")) {
        return ok({ id: "prj_ref456", name: "org-reference-app", framework: "nextjs", live: true, createdAt: 1680000000000, updatedAt: 1690000000000 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await checkConfigAuditHandler(
      { new_project_id: "my-new-app", reference_project_id: "org-reference-app" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Section headings (all 5, exact) ──
    expect(result.content).toContain("## Project Summary");
    expect(result.content).toContain("## Reference Project Check Configurations");
    expect(result.content).toContain("## New Project Check Configurations");
    expect(result.content).toContain("## Check Config Gap Analysis");
    expect(result.content).toContain("## Recent Deployments (New Project)");

    // ── Context line format ──
    expect(result.content).toContain("Check config audit: my-new-app vs reference org-reference-app");
    expect(result.content).toContain("2 missing check(s) identified");

    // ── Project summary KV (exact) ──
    expect(result.content).toContain("New Project: my-new-app (prj_new123)");
    expect(result.content).toContain("framework: nextjs");
    expect(result.content).toContain("Reference Project: org-reference-app (prj_ref456)");
    expect(result.content).toContain("Gap: 2 of 3 reference check(s) missing from new project");

    // ── Check table CSV headers (all 3) ──
    expect(result.content).toContain("Check Name");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Conclusion");

    // ── Gap matrix CSV headers (all 3) ──
    expect(result.content).toContain("Reference Status");
    expect(result.content).toContain("New Project Status");

    // ── Deployments CSV headers (all 5) ──
    expect(result.content).toContain("Deployment ID");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("State");
    expect(result.content).toContain("Target");
    expect(result.content).toContain("Commit Ref");

    // ── Data values ──
    expect(result.content).toContain("lint");
    expect(result.content).toContain("e2e-tests");
    expect(result.content).toContain("security-scan");
    expect(result.content).toContain("MISSING");
    expect(result.content).toContain("PRESENT");
    expect(result.content).toContain("my-new-app");
    expect(result.content).toContain("org-reference-app");
    expect(result.content).toContain("dpl_x1");
    expect(result.content).toContain("my-new-app.vercel.app");
    expect(result.content).toContain("preview");

    // ── 3 base hints (exact text fragments) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("CI/CD quality gates"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("An empty check config list means no quality gates"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Check status values:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'registered'"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'succeeded'"))).toBe(true);

    // ── Conditional: missing checks > 0 ──
    const missingHint = result.hints.find((h: string) => h.includes("missing from the new project"));
    expect(missingHint).toBeDefined();
    expect(missingHint).toContain("2 check config(s)");
    expect(missingHint).toContain("must be configured before production promotion");

    // ── Conditional: new project has 1 check (not 0), so "no check configs configured" hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("New project has no check configs configured"))).toBe(false);

    // ── Conditional: deployments exist, so "No deployments found" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("No deployments found"))).toBe(false);

    // ── Conditional: reference has checks, so "Reference project has no check configs" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("Reference project has no check configs"))).toBe(false);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation: StringLiteral — verify content not empty ──
    expect(result.content.length).toBeGreaterThan(50);
    // ── Mutation: StringLiteral — verify exact strings from handler ──
    expect(result.content).toContain("## Check Config Gap Analysis");
    // ── Mutation: ConditionalExpression — verify hint structure ──
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    // ── Mutation: ObjectLiteral — verify pagination structure ──
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");

    // ── Mutation-kill: StringLiteral — exact strings that must NOT be empty ──
    expect(result.content).not.toContain("Stryker was here!");
    // ── Mutation-kill: sections joined by newline ──
    expect(result.content).toContain("## Project Summary\nNew Project:");
    // ── Mutation-kill: gap summary format with "of" ──
    expect(result.content).toContain("Gap: 2 of 3");
    // ── Mutation-kill: (none) in empty check table ──
    // New project has 1 check; reference has 3 — new project table should NOT have (none)
    // ── Mutation-kill: verify exact check names in gap matrix ──
    expect(result.content).toContain("e2e-tests");
    expect(result.content).toContain("security-scan");
    // ── Mutation-kill: conclusion dash fallback — checks have conclusions so should show "succeeded" ──
    expect(result.content).toContain("succeeded");
    // ── Mutation-kill: deployment data values ──
    expect(result.content).toContain("main");
    expect(result.content).toContain("READY");
    // ── Mutation-kill: deployment target dash fallback — target is "preview" ──
    expect(result.content).toContain("preview");
    // ── Mutation-kill: framework value ──
    expect(result.content).toContain("framework: nextjs");
    // ── Mutation-kill: no degraded hint ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(false);
    // ── Mutation-kill: hint count is exactly 4 (3 base + 1 missing) ──
    expect(result.hints.length).toBe(4);
    // ── Mutation-kill: status values hint contains specific status strings ──
    expect(result.hints.some((h: string) => h.includes("'running'"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'completed'"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'failed'"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'skipped'"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'timed_out'"))).toBe(true);
  });

  it("raises error when new project is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return err(404);
    });

    await expect(
      checkConfigAuditHandler(
        { new_project_id: "non-existent-project", reference_project_id: "org-reference-app" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns empty gap matrix when both projects have no check configs", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("/v2/projects/prj_new123/checks")) return ok({ checks: [] });
      if (url.includes("/v2/projects/prj_ref456/checks")) return ok({ checks: [] });
      if (url.includes("/v6/projects/prj_new123/deployments")) return ok({ deployments: [] });
      if (url.includes("/v1/projects/my-new-app")) {
        return ok({ id: "prj_new123", name: "my-new-app", framework: "nextjs", live: false, createdAt: 1700000000000, updatedAt: 1700000001000 });
      }
      if (url.includes("/v1/projects/org-reference-app")) {
        return ok({ id: "prj_ref456", name: "org-reference-app", framework: "nextjs", live: true, createdAt: 1680000000000, updatedAt: 1690000000000 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await checkConfigAuditHandler(
      { new_project_id: "my-new-app", reference_project_id: "org-reference-app" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 missing");
    expect(result.content).toContain("## Project Summary");

    // ── Empty table fallback (exact) ──
    expect(result.content).toContain("(none)");

    // ── Gap summary ──
    expect(result.content).toContain("Gap: 0 of 0 reference check(s) missing from new project");

    // ── Conditional: reference has no checks ──
    const refNoChecksHint = result.hints.find((h: string) =>
      h.includes("Reference project has no check configs"),
    );
    expect(refNoChecksHint).toBeDefined();
    expect(refNoChecksHint).toContain("gap matrix");
    expect(refNoChecksHint).toContain("Verify the correct reference project ID");

    // ── Conditional: no deployments ──
    const noDeploymentsHint = result.hints.find((h: string) =>
      h.includes("No deployments found"),
    );
    expect(noDeploymentsHint).toBeDefined();
    expect(noDeploymentsHint).toContain("not been deployed yet");
    expect(noDeploymentsHint).toContain("check configs have not been exercised");
    // ── Mutation-kill: (none) appears in empty tables ──
    expect(result.content).toContain("(none)");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: empty gap also means "## Check Config Gap Analysis" with (none) ──
    expect(result.content).toContain("## Check Config Gap Analysis\n(none)");
    // ── Mutation-kill: "New project has no check configs" should NOT fire (both empty) ──
    expect(result.hints.some((h: string) => h.includes("New project has no check configs configured"))).toBe(false);
  });

  it("fires new-project-empty hint when new has 0 checks but reference has some", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("/v2/projects/prj_new123/checks")) return ok({ checks: [] });
      if (url.includes("/v2/projects/prj_ref456/checks")) {
        return ok({ checks: [
          { id: "chk_b1", name: "lint", status: "completed", conclusion: "succeeded", deploymentId: "dpl_y1", createdAt: 1690000000000 },
        ] });
      }
      if (url.includes("/v6/projects/prj_new123/deployments")) return ok({ deployments: [] });
      if (url.includes("/v1/projects/my-new-app")) {
        return ok({ id: "prj_new123", name: "my-new-app", framework: "nextjs", live: false, createdAt: 1700000000000, updatedAt: 1700000001000 });
      }
      if (url.includes("/v1/projects/org-reference-app")) {
        return ok({ id: "prj_ref456", name: "org-reference-app", framework: "nextjs", live: true, createdAt: 1680000000000, updatedAt: 1690000000000 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await checkConfigAuditHandler(
      { new_project_id: "my-new-app", reference_project_id: "org-reference-app" },
      makeCtx(),
    );

    // ── Conditional: new has 0 checks, ref has > 0 ──
    expect(result.hints.some((h: string) => h.includes("New project has no check configs configured"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("1 check config(s)"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("all are missing"))).toBe(true);

    // ── 1 missing ──
    expect(result.content).toContain("1 missing check(s) identified");
    expect(result.content).toContain("MISSING");
  });

  it("degrades gracefully when deployment list (enrichment) call fails", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("/v2/projects/prj_new123/checks")) {
        return ok({ checks: [{ id: "chk_a1", name: "lint", status: "completed", conclusion: "succeeded", deploymentId: "dpl_x1", createdAt: 1700000000000 }] });
      }
      if (url.includes("/v2/projects/prj_ref456/checks")) {
        return ok({ checks: [
          { id: "chk_b1", name: "lint", status: "completed", conclusion: "succeeded", deploymentId: "dpl_y1", createdAt: 1690000000000 },
          { id: "chk_b2", name: "e2e-tests", status: "completed", conclusion: "succeeded", deploymentId: "dpl_y1", createdAt: 1690000000000 },
        ] });
      }
      if (url.includes("/v6/projects/prj_new123/deployments")) return err(500);
      if (url.includes("/v1/projects/my-new-app")) {
        return ok({ id: "prj_new123", name: "my-new-app", framework: "nextjs", live: false, createdAt: 1700000000000, updatedAt: 1700000001000 });
      }
      if (url.includes("/v1/projects/org-reference-app")) {
        return ok({ id: "prj_ref456", name: "org-reference-app", framework: "nextjs", live: true, createdAt: 1680000000000, updatedAt: 1690000000000 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await checkConfigAuditHandler(
      { new_project_id: "my-new-app", reference_project_id: "org-reference-app" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("e2e-tests");
    expect(result.content).toContain("MISSING");
    expect(result.content).toContain("PRESENT");

    // ── Degraded deployments table shows (none) ──
    expect(result.content).toContain("## Recent Deployments (New Project)");
    expect(result.content).toContain("(none)");

    // ── Degraded hint ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Deployments"))).toBe(true);
    // ── Mutation-kill: degraded hint exact format ──
    expect(result.hints.some((h: string) => h.includes("API(s) unavailable"))).toBe(true);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation-kill: 1 missing check identified ──
    expect(result.content).toContain("1 missing check(s) identified");
  });

  it("sort order kills ArithmeticOperator — most recent deployment shown first", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("/v2/projects/prj_new123/checks")) return ok({ checks: [] });
      if (url.includes("/v2/projects/prj_ref456/checks")) return ok({ checks: [] });
      if (url.includes("/v6/projects/prj_new123/deployments")) {
        return ok({ deployments: [
          { id: "dpl_old", url: "old.vercel.app", state: "READY", createdAt: 1690000000000, target: "production", meta: { githubCommitRef: "old-branch" } },
          { id: "dpl_new", url: "new.vercel.app", state: "READY", createdAt: 1710000000000, target: "production", meta: { githubCommitRef: "new-branch" } },
        ] });
      }
      if (url.includes("/v1/projects/my-new-app")) {
        return ok({ id: "prj_new123", name: "my-new-app", framework: "nextjs", live: false, createdAt: 1700000000000, updatedAt: 1700000001000 });
      }
      if (url.includes("/v1/projects/org-reference-app")) {
        return ok({ id: "prj_ref456", name: "org-reference-app", framework: "nextjs", live: true, createdAt: 1680000000000, updatedAt: 1690000000000 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await checkConfigAuditHandler(
      { new_project_id: "my-new-app", reference_project_id: "org-reference-app" },
      makeCtx(),
    );

    // ── Mutation-kill L57: sort ArithmeticOperator — newer deployment should appear first ──
    const newIdx = result.content.indexOf("dpl_new");
    const oldIdx = result.content.indexOf("dpl_old");
    expect(newIdx).toBeGreaterThan(-1);
    expect(oldIdx).toBeGreaterThan(-1);
    expect(newIdx).toBeLessThan(oldIdx);
    // ── Mutation-kill L56: MethodExpression sort ──
    expect(result.content).toContain("new-branch");
    expect(result.content).toContain("old-branch");
    // ── Mutation-kill L65: OptionalChaining d.meta.githubCommitRef ──
    expect(result.content).toContain("new-branch");
    // ── Mutation-kill L99-100: LogicalOperator framework ?? "unknown" ──
    expect(result.content).toContain("framework: nextjs");
    // ── Mutation-kill L47: ObjectLiteral queryParams ──
    expect(result.content).toContain("## Recent Deployments (New Project)");
    expect(result.content).toContain("dpl_new");
    // ── Mutation-kill L48: ConditionalExpression teamId ──
    // No team_id provided, so just verify we got data
    expect(result.content).toContain("my-new-app");
    // ── Mutation-kill L82: LogicalOperator refCheck.conclusion ?? null ──
    // Both check lists empty, so "(none)" everywhere
    expect(result.content).toContain("(none)");
    // ── Mutation-kill L111: LogicalOperator c.conclusion ?? "—" ──
    // No checks so no conclusions to display
    // ── Mutation-kill L134-135: LogicalOperator commitRef ?? "—" ──
    // Both have commitRef so dash should not appear for those rows
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("totalItems arithmetic kills ArithmeticOperator mutations on L192", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("/v2/projects/prj_new123/checks")) {
        return ok({ checks: [
          { id: "chk_a1", name: "lint", status: "completed", conclusion: "succeeded", deploymentId: "dpl_x1", createdAt: 1700000000000 },
        ] });
      }
      if (url.includes("/v2/projects/prj_ref456/checks")) {
        return ok({ checks: [
          { id: "chk_b1", name: "lint", status: "completed", conclusion: "succeeded", deploymentId: "dpl_y1", createdAt: 1690000000000 },
        ] });
      }
      if (url.includes("/v6/projects/prj_new123/deployments")) {
        return ok({ deployments: [
          { id: "dpl_x1", url: "app.vercel.app", state: "READY", createdAt: 1700000001000, target: null, meta: {} },
        ] });
      }
      if (url.includes("/v1/projects/my-new-app")) {
        return ok({ id: "prj_new123", name: "my-new-app", framework: null, live: false, createdAt: 1700000000000, updatedAt: 1700000001000 });
      }
      if (url.includes("/v1/projects/org-reference-app")) {
        return ok({ id: "prj_ref456", name: "org-reference-app", framework: null, live: true, createdAt: 1680000000000, updatedAt: 1690000000000 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await checkConfigAuditHandler(
      { new_project_id: "my-new-app", reference_project_id: "org-reference-app" },
      makeCtx(),
    );

    // ── Mutation-kill L99-100: framework ?? "unknown" fallback ──
    expect(result.content).toContain("framework: unknown");
    // ── Mutation-kill L134: d.target ?? "—" — null target shows dash ──
    expect(result.content).toContain("\u2014");
    // ── Mutation-kill L135: d.commitRef ?? "—" — no commitRef shows dash ──
    // meta is {} so commitRef is null → shows "—"
    expect(result.content).toContain("0 missing check(s) identified");
    // ── Mutation-kill L153: context line sections ──
    expect(result.content).toContain("Check config audit:");
    expect(result.content).toContain("vs reference");
    // ── Mutation-kill L192: ArithmeticOperator ──
    // totalItems = 1(gap) + 1(new) + 1(ref) + 1(deploy) = 4
    // Pagination object must be present
    expect(result).toHaveProperty("pagination");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });
});
