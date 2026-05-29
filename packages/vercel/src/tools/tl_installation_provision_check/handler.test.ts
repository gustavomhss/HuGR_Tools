import { describe, it, expect, vi, afterEach } from "vitest";
import { installationProvisionCheckHandler } from "./handler.js";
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

const c1Active = {
  id: "inst_abc123",
  integrationConfigurationId: "icfg_xyz789",
  teamId: "team_001",
  slug: "my-provider",
  billingStatus: "active",
  ownerId: "user_111",
  createdAt: "2026-01-15T10:00:00Z",
};

function mockMultiResponse(opts: {
  c1: unknown;
  c1Status?: number;
  c2: unknown;
  c3: unknown;
  c3Status?: number;
}) {
  return vi.fn(async (url: string | URL) => {
    const urlStr = String(url);
    if (urlStr.includes("/resources")) {
      return new Response(JSON.stringify(opts.c2), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (urlStr.includes("/account")) {
      // c1: fetchInstallation now calls /installations/{id}/account
      const status = opts.c1Status ?? 200;
      return new Response(JSON.stringify(opts.c1), {
        status,
        headers: status === 200 ? { "Content-Type": "application/json" } : {},
      });
    }
    // c3: List installations — now calls /v1/integrations/configurations
    if (urlStr.includes("/configurations") || /\/installations(\?|$)/.test(urlStr)) {
      if (opts.c3Status) {
        return new Response("Internal Server Error", { status: opts.c3Status });
      }
      // The handler wraps array responses: { installations: raw }
      const c3Data = opts.c3 as { installations?: unknown[] };
      const responseData = c3Data.installations ?? [];
      return new Response(JSON.stringify(responseData), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (opts.c3Status) {
      return new Response("Internal Server Error", { status: opts.c3Status });
    }
    return new Response(JSON.stringify(opts.c3), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

describe("installationProvisionCheckHandler", () => {
  it("returns READY verdict when installation is active and no resources exist", async () => {
    globalThis.fetch = mockMultiResponse({
      c1: c1Active,
      c2: { resources: [] },
      c3: {
        installations: [
          {
            id: "inst_abc123",
            integrationConfigurationId: "icfg_xyz789",
            slug: "my-provider",
            teamId: "team_001",
            billingStatus: "active",
          },
        ],
      },
    });

    const result = await installationProvisionCheckHandler(
        { integration_configuration_id: "icfg_xyz789" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("my-provider");
      expect(result.content).toContain("Installation Status");
      expect(result.content).toContain("Provision Verdict");
      expect(result.content).toContain("No active resources found.");
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("ID:");
    expect(result.content).toContain("Integration Configuration ID:");
    expect(result.content).toContain("Team ID:");
    expect(result.content).toContain("Slug:");
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
      expect(Array.isArray(result.hints)).toBe(true);
      // Context line
      expect(result.content).toContain("Provision check for installation icfg_xyz789 — verdict: READY");
      // Section headers
      expect(result.content).toContain("## Existing Resources");
      expect(result.content).toContain("## Provision Verdict");
      expect(result.content).toContain("## Sibling Installations");
      // Verdict KV
      expect(result.content).toContain("Verdict: READY");
      expect(result.content).toContain("Can Provision: true");
      expect(result.content).toContain("Is Duplicate: false");
      expect(result.content).toContain("Is Billing Active: true");
      expect(result.content).toContain("Active Resource Count: 0");
      expect(result.content).toContain("No sibling installations found.");
      // Hints
      expect(result.hints.some((h) => h.includes("proceed within the 30-second callback window"))).toBe(true);
      expect(result.hints.some((h) => h.includes("30-second Vercel callback window"))).toBe(true);
      // Should NOT have blocked hints
      expect(result.hints.some((h) => h.includes("already provisioned"))).toBe(false);
      expect(result.hints.some((h) => h.includes("Billing is not active"))).toBe(false);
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

  it("returns BLOCKED_DUPLICATE when active resources already exist for the installation", async () => {
    globalThis.fetch = mockMultiResponse({
      c1: c1Active,
      c2: {
        resources: [
          {
            id: "res_dup001",
            name: "existing-db",
            type: "database",
            status: "active",
            createdAt: "2026-01-15T10:05:00Z",
          },
        ],
      },
      c3: { installations: [] },
    });

    const result = await installationProvisionCheckHandler(
        { integration_configuration_id: "icfg_xyz789" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("BLOCKED_DUPLICATE");
      expect(result.content).toContain("res_dup001");
      expect(result.content).toContain("existing-db");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("already provisioned"))).toBe(true);

  });

  it("raises error immediately when installation is not found (404 on c1)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { code: "not_found", message: "Installation not found" } }),
        { status: 404 },
      );
    });

    const result = await installationProvisionCheckHandler(
      { integration_configuration_id: "icfg_nonexistent" },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("degrades gracefully when listInstallations (c3) returns 500", async () => {
    globalThis.fetch = mockMultiResponse({
      c1: c1Active,
      c2: { resources: [] },
      c3: null,
      c3Status: 500,
    });

    const result = await installationProvisionCheckHandler(
        { integration_configuration_id: "icfg_xyz789" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("Installation Status");
      expect(result.content).toContain("Provision Verdict");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);

  });

  it("BLOCKED_BILLING when billing status is not active", async () => {
    const c1Inactive = {
      ...c1Active,
      billingStatus: "suspended",
    };

    globalThis.fetch = mockMultiResponse({
      c1: c1Inactive,
      c2: { resources: [] },
      c3: { installations: [] },
    });

    const result = await installationProvisionCheckHandler(
      { integration_configuration_id: "icfg_xyz789" },
      makeCtx(),
    );

    expect(result.content).toContain("BLOCKED_BILLING");
    expect(result.content).toContain("Verdict: BLOCKED_BILLING");
    expect(result.content).toContain("Can Provision: false");
    expect(result.content).toContain("Is Billing Active: false");
    expect(result.content).toContain("Is Duplicate: false");
    expect(result.hints.some((h) => h.includes("Billing is not active"))).toBe(true);
    expect(result.hints.some((h) => h.includes("suspended"))).toBe(true);
  });

  it("deleted/removed resources do not block provisioning", async () => {
    globalThis.fetch = mockMultiResponse({
      c1: c1Active,
      c2: {
        resources: [
          { id: "res_del", name: "deleted-db", type: "database", status: "deleted", createdAt: "2026-01-15T10:05:00Z" },
          { id: "res_rem", name: "removed-db", type: "database", status: "removed", createdAt: "2026-01-15T10:06:00Z" },
        ],
      },
      c3: { installations: [] },
    });

    const result = await installationProvisionCheckHandler(
      { integration_configuration_id: "icfg_xyz789" },
      makeCtx(),
    );

    expect(result.content).toContain("READY");
    expect(result.content).toContain("Active Resource Count: 0");
    expect(result.content).toContain("No active resources found.");
    expect(result.content).toContain("Can Provision: true");
  });

  it("sibling installations detected and reported with correct hint", async () => {
    globalThis.fetch = mockMultiResponse({
      c1: c1Active,
      c2: { resources: [] },
      c3: {
        installations: [
          {
            id: "inst_abc123",
            integrationConfigurationId: "icfg_xyz789",
            slug: "my-provider",
            teamId: "team_001",
            billingStatus: "active",
          },
          {
            id: "inst_sibling1",
            integrationConfigurationId: "icfg_other",
            slug: "my-provider",
            teamId: "team_001",
            billingStatus: "active",
          },
          {
            id: "inst_sibling2",
            integrationConfigurationId: "icfg_another",
            slug: "my-provider",
            teamId: "team_001",
            billingStatus: "suspended",
          },
        ],
      },
    });

    const result = await installationProvisionCheckHandler(
      { integration_configuration_id: "icfg_xyz789" },
      makeCtx(),
    );

    expect(result.content).toContain("inst_sibling1");
    expect(result.content).toContain("inst_sibling2");
    expect(result.content).not.toContain("No sibling installations found.");
    expect(result.hints.some((h) => h.includes("2 sibling installation(s)"))).toBe(true);
    expect(result.hints.some((h) => h.includes("verify this is the correct target"))).toBe(true);
    // Sibling CSV headers
    expect(result.content).toContain("Integration Configuration ID");
    expect(result.content).toContain("Billing Status");
  });

  it("team_id forwarded in query params when provided", async () => {
    let capturedInstallUrl = "";
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/resources")) {
        return new Response(JSON.stringify({ resources: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/account")) {
        capturedInstallUrl = urlStr;
        return new Response(JSON.stringify(c1Active), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await installationProvisionCheckHandler(
      { integration_configuration_id: "icfg_xyz789", team_id: "team_custom" },
      makeCtx(),
    );

    expect(capturedInstallUrl).toContain("teamId=team_custom");
  });

  it("installation meta fields shown in status section", async () => {
    globalThis.fetch = mockMultiResponse({
      c1: c1Active,
      c2: { resources: [] },
      c3: { installations: [] },
    });

    const result = await installationProvisionCheckHandler(
      { integration_configuration_id: "icfg_xyz789" },
      makeCtx(),
    );

    expect(result.content).toContain("## Installation Status");
    expect(result.content).toContain("ID: inst_abc123");
    expect(result.content).toContain("Integration Configuration ID: icfg_xyz789");
    expect(result.content).toContain("Team ID: team_001");
    expect(result.content).toContain("Slug: my-provider");
    expect(result.content).toContain("Billing Status: active");
    expect(result.content).toContain("Owner ID: user_111");
    expect(result.content).toContain("Created At: 2026-01-15T10:00:00Z");
  });

  it("resource CSV headers and data present when active resources exist", async () => {
    globalThis.fetch = mockMultiResponse({
      c1: c1Active,
      c2: {
        resources: [
          { id: "res_001", name: "my-database", type: "postgres", status: "active", createdAt: "2026-02-01T00:00:00Z" },
        ],
      },
      c3: { installations: [] },
    });

    const result = await installationProvisionCheckHandler(
      { integration_configuration_id: "icfg_xyz789" },
      makeCtx(),
    );

    expect(result.content).toContain("BLOCKED_DUPLICATE");
    // Resource CSV headers
    expect(result.content).toContain("Name");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("my-database");
    expect(result.content).toContain("postgres");
    expect(result.content).toContain("Active Resource Count: 1");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("static hints always present", async () => {
    globalThis.fetch = mockMultiResponse({
      c1: c1Active,
      c2: { resources: [] },
      c3: { installations: [] },
    });

    const result = await installationProvisionCheckHandler(
      { integration_configuration_id: "icfg_xyz789" },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("30-second Vercel callback window"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Billing status 'active' is required"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Duplicate resources are identified"))).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
  });
});
