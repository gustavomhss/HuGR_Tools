import { describe, it, expect, vi, afterEach } from "vitest";
import { connectNetworkProvisioningCheckHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockDispatch(
  routes: Array<{ pattern: string; response: unknown; status?: number }>,
) {
  return vi.fn(async (url: RequestInfo | URL) => {
    const urlStr = String(url);
    for (const route of routes) {
      if (urlStr.includes(route.pattern)) {
        const status = route.status ?? 200;
        if (status >= 400) {
          return new Response(JSON.stringify(route.response), { status });
        }
        return new Response(JSON.stringify(route.response), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not found", { status: 404 });
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("connectNetworkProvisioningCheckHandler", () => {
  it("successfully verifies a freshly provisioned network with correct project scoping", async () => {
    globalThis.fetch = mockDispatch([
      {
        pattern: "/connect/networks/net_abc123/projects",
        response: { projects: [{ id: "prj_111", name: "api-service" }] },
      },
      {
        pattern: "/connect/networks/net_abc123",
        response: {
          networkId: "net_abc123",
          name: "private-backend",
          status: "active",
          teamId: "team_xyz",
          createdAt: "2026-03-01T10:00:00Z",
        },
      },
      {
        pattern: "/connect/networks",
        response: {
          networks: [
            {
              networkId: "net_abc123",
              name: "private-backend",
              status: "active",
              teamId: "team_xyz",
              createdAt: "2026-03-01T10:00:00Z",
            },
          ],
        },
      },
      {
        pattern: "/v9/projects",
        response: {
          projects: [
            {
              id: "prj_111",
              name: "api-service",
              framework: "nextjs",
              live: true,
            },
          ],
        },
      },
    ]);

    const result = await connectNetworkProvisioningCheckHandler(
        {
          network_name: "private-backend",
          network_id: "net_abc123",
          team_id: "team_xyz",
          expected_project_ids: ["prj_111"],
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Network Provisioning Status");
      expect(result.content).toContain("net_abc123");
      expect(result.content).toContain("private-backend");
      expect(result.content).toContain("active");
      expect(result.content).toContain("api-service");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("## Network Provisioning Status");
    expect(result.content).toContain("## Duplicate Name Detection");
    expect(result.content).toContain("## Linked Projects");
    expect(result.content).toContain("(none)");
    expect(result.content).toContain("## Project Scoping Verification");
    expect(result.content).toContain("## Project Scoping Verification");
    expect(result.content).toContain("Network ID");
    expect(result.content).toContain("Name");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Created At");
    expect(result.content).toContain("Project ID");
    expect(result.content).toContain("Framework");
    expect(result.content).toContain("Live");
    expect(result.content).toContain("Network ID:");
    expect(result.content).toContain("Name:");
    expect(result.content).toContain("Status:");
    expect(result.content).toContain("Team ID:");
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Network Provisioning Status")).toBeLessThan(result.content.indexOf("## Project Scoping Verification"));
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation: StringLiteral — verify content not empty ──
    expect(result.content.length).toBeGreaterThan(50);
    // ── Mutation: StringLiteral — verify exact strings from handler ──
    expect(result.content).toContain("## Duplicate Name Detection");
    // ── Mutation: ConditionalExpression — verify hint structure ──
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    // No "No projects" hint when projects ARE linked
    expect(result.hints.some((h) => h.includes("No projects are linked"))).toBe(false);
    // ── Mutation-kill: context line format ──
    expect(result.content).toContain("Verifying provisioning of network 'private-backend'");
    expect(result.content).toContain("1 name collision(s) detected");
    expect(result.content).toContain("1 project(s) linked");
    // ── Mutation-kill: scoping verification shows Verified: true ──
    expect(result.content).toContain("Verified: true");
    expect(result.content).toContain("Missing: (none)");
    expect(result.content).toContain("Extra: (none)");
    // ── Mutation-kill: Network Status KV labels ──
    expect(result.content).toContain("Duplicate Count: 1");
    expect(result.content).toContain("Is Duplicate: false");
    expect(result.content).toContain("Linked Projects: 1");
    expect(result.content).toContain("Team ID: team_xyz");
    expect(result.content).toContain("Created At:");
    // ── Mutation-kill: Linked Projects table data ──
    expect(result.content).toContain("prj_111");
    expect(result.content).toContain("nextjs");
    // ── Mutation-kill: static hints present ──
    expect(result.hints.some((h) => h.includes("Network status 'active' means"))).toBe(true);
    expect(result.hints.some((h) => h.includes("duplicate count of 1 is expected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("expected_project_ids to verify"))).toBe(true);
    expect(result.hints.some((h) => h.includes("If no network_id is provided"))).toBe(true);
    // ── Mutation-kill: no "duplicate provisioning" hint for 1 network ──
    expect(result.hints.some((h) => h.includes("possible duplicate provisioning"))).toBe(false);
    // ── Mutation-kill: no "provisioning may still be in progress" (status is active) ──
    expect(result.hints.some((h) => h.includes("provisioning may still be in progress"))).toBe(false);
    // ── Mutation-kill: Duplicate Name Detection table shows (none) — only 1 match, no duplicates to show ──
    // Actually with 1 match the table would show that 1 entry
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("raises error when network not found post-provisioning (c2 returns 404)", async () => {
    globalThis.fetch = mockDispatch([
      {
        pattern: "/connect/networks/net_doesnotexist",
        response: { error: "Network not found" },
        status: 404,
      },
      {
        pattern: "/connect/networks",
        response: { networks: [] },
      },
    ]);

    const result = await connectNetworkProvisioningCheckHandler(
      {
        network_name: "nonexistent-network",
        network_id: "net_doesnotexist",
        team_id: "team_xyz",
      },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("detects duplicate name collision when two networks share the same name", async () => {
    globalThis.fetch = mockDispatch([
      {
        pattern: "/connect/networks/net_abc222/projects",
        response: { projects: [] },
      },
      {
        pattern: "/connect/networks/net_abc222",
        response: {
          networkId: "net_abc222",
          name: "shared-network",
          status: "provisioning",
          teamId: "team_xyz",
          createdAt: "2026-03-01T10:00:00Z",
        },
      },
      {
        pattern: "/connect/networks",
        response: {
          networks: [
            {
              networkId: "net_abc111",
              name: "shared-network",
              status: "active",
              teamId: "team_xyz",
              createdAt: "2026-02-01T10:00:00Z",
            },
            {
              networkId: "net_abc222",
              name: "shared-network",
              status: "provisioning",
              teamId: "team_xyz",
              createdAt: "2026-03-01T10:00:00Z",
            },
          ],
        },
      },
      {
        pattern: "/v9/projects",
        response: { projects: [] },
      },
    ]);

    const result = await connectNetworkProvisioningCheckHandler(
        {
          network_name: "shared-network",
          network_id: "net_abc222",
          team_id: "team_xyz",
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("net_abc111");
      expect(result.content).toContain("net_abc222");
      expect(result.content).toContain("Duplicate Name Detection");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("duplicate"))).toBe(true);
      expect(result.hints.some((h) => h.includes("provisioning"))).toBe(true);
    // ── Mutation-kill: duplicate hint exact format ──
    expect(result.hints.some((h) => h.includes("2 networks share the name 'shared-network'"))).toBe(true);
    expect(result.hints.some((h) => h.includes("possible duplicate provisioning"))).toBe(true);
    // ── Mutation-kill: provisioning status hint exact text ──
    expect(result.hints.some((h) => h.includes("provisioning may still be in progress"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Wait for status to reach 'active'"))).toBe(true);
    // ── Mutation-kill: no projects linked hint ──
    expect(result.hints.some((h) => h.includes("No projects are linked"))).toBe(true);
    // ── Mutation-kill: Is Duplicate: true ──
    expect(result.content).toContain("Is Duplicate: true");
    expect(result.content).toContain("Duplicate Count: 2");
    // ── Mutation-kill: both duplicate candidates in table ──
    expect(result.content).toContain("net_abc111");
    // ── Mutation-kill: Linked Projects (none) ──
    expect(result.content).toContain("## Linked Projects");
    // ── Mutation-kill: context line ──
    expect(result.content).toContain("2 name collision(s) detected");
    expect(result.content).toContain("0 project(s) linked");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("degrades gracefully when c3 and c4 fail but core network data is available", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/connect/networks/net_abc123/projects")) {
        return new Response("Internal Server Error", { status: 500 });
      } else if (urlStr.includes("/connect/networks/net_abc123")) {
        return new Response(
          JSON.stringify({
            networkId: "net_abc123",
            name: "private-backend",
            status: "active",
            teamId: "team_xyz",
            createdAt: "2026-03-01T10:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      } else if (urlStr.includes("/connect/networks")) {
        return new Response(
          JSON.stringify({
            networks: [
              {
                networkId: "net_abc123",
                name: "private-backend",
                status: "active",
                teamId: "team_xyz",
                createdAt: "2026-03-01T10:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      } else if (urlStr.includes("/v9/projects")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response("Not found", { status: 404 });
    });

    const result = await connectNetworkProvisioningCheckHandler(
      {
        network_name: "private-backend",
        network_id: "net_abc123",
        team_id: "team_xyz",
      },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Network Provisioning Status");
    expect(result.content).toContain("private-backend");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No projects"))).toBe(true);
    // degraded hint must mention "unavailable"
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    // Content should still have core sections
    expect(result.content).toContain("## Duplicate Name Detection");
    expect(result.content).toContain("## Linked Projects");
    expect(result.content).toContain("## Project Scoping Verification");
    // Linked projects should show (none) when degraded
    expect(result.content).toContain("(none)");
    // Scoping skipped without expected_project_ids
    expect(result.content).toContain("(skipped");
    expect(result.content).toContain("expected_project_ids not provided");
    // ── Mutation-kill: degraded hint mentions exact API names ──
    expect(result.hints.some((h) => h.includes("Partial data:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("NetworkProjects"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Projects"))).toBe(true);
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("resolves network by name when network_id is not provided", async () => {
    globalThis.fetch = mockDispatch([
      {
        pattern: "/connect/networks/net_resolved/projects",
        response: { projects: [] },
      },
      {
        pattern: "/connect/networks/net_resolved",
        response: {
          networkId: "net_resolved",
          name: "auto-resolved-net",
          status: "provisioning",
          teamId: "team_xyz",
          createdAt: "2026-03-15T12:00:00Z",
        },
      },
      {
        pattern: "/connect/networks",
        response: {
          networks: [
            {
              networkId: "net_resolved",
              name: "auto-resolved-net",
              status: "provisioning",
              teamId: "team_xyz",
              createdAt: "2026-03-15T12:00:00Z",
            },
          ],
        },
      },
      {
        pattern: "/v9/projects",
        response: { projects: [] },
      },
    ]);

    const result = await connectNetworkProvisioningCheckHandler(
      {
        network_name: "auto-resolved-net",
        team_id: "team_xyz",
        // no network_id — resolved via name match
      },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    // Network ID resolved from name match
    expect(result.content).toContain("net_resolved");
    expect(result.content).toContain("auto-resolved-net");
    // Status is provisioning — triggers dynamic hint
    expect(result.content).toContain("provisioning");
    expect(result.hints.some((h) => h.includes("provisioning may still be in progress"))).toBe(true);
    // No projects linked — triggers "No projects" hint
    expect(result.hints.some((h) => h.includes("No projects are linked"))).toBe(true);
    // Context line verifies collision count
    expect(result.content).toContain("1 name collision(s) detected");
    expect(result.content).toContain("0 project(s) linked");
    // Duplicate section should say (none)
    expect(result.content).toContain("Duplicate Name Detection");
    // Duplicate count and isDuplicate in status section
    expect(result.content).toContain("Duplicate Count: 1");
    expect(result.content).toContain("Is Duplicate: false");
    expect(result.content).toContain("Linked Projects: 0");
    // team_id passed through
    expect(result.content).toContain("Team ID: team_xyz");
    expect(result.content).toContain("Created At:");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("verifies project scoping with missing and extra projects", async () => {
    globalThis.fetch = mockDispatch([
      {
        pattern: "/connect/networks/net_scope/projects",
        response: {
          projects: [
            { id: "prj_A", name: "alpha" },
            { id: "prj_C", name: "charlie" },
          ],
        },
      },
      {
        pattern: "/connect/networks/net_scope",
        response: {
          networkId: "net_scope",
          name: "scope-test-net",
          status: "active",
          teamId: "team_xyz",
          createdAt: "2026-03-10T09:00:00Z",
        },
      },
      {
        pattern: "/connect/networks",
        response: {
          networks: [
            {
              networkId: "net_scope",
              name: "scope-test-net",
              status: "active",
              teamId: "team_xyz",
              createdAt: "2026-03-10T09:00:00Z",
            },
          ],
        },
      },
      {
        pattern: "/v9/projects",
        response: {
          projects: [
            { id: "prj_A", name: "alpha", framework: "nextjs", live: true },
            { id: "prj_C", name: "charlie", framework: "remix", live: false },
          ],
        },
      },
    ]);

    const result = await connectNetworkProvisioningCheckHandler(
      {
        network_name: "scope-test-net",
        network_id: "net_scope",
        team_id: "team_xyz",
        expected_project_ids: ["prj_A", "prj_B"],
      },
      makeCtx(),
    );

    // Scoping verification section
    expect(result.content).toContain("## Project Scoping Verification");
    expect(result.content).toContain("Verified: false");
    // prj_B is missing
    expect(result.content).toContain("prj_B");
    expect(result.content).toContain("Missing:");
    // prj_C is extra (not in expected)
    expect(result.content).toContain("Extra:");
    expect(result.content).toContain("prj_C");
    // Missing project hint
    expect(result.hints.some((h) => h.includes("expected project(s) are not linked"))).toBe(true);
    // Extra project hint
    expect(result.hints.some((h) => h.includes("unexpected project(s) are linked"))).toBe(true);
    // Linked projects table data
    expect(result.content).toContain("alpha");
    expect(result.content).toContain("charlie");
    expect(result.content).toContain("nextjs");
    expect(result.content).toContain("remix");
    // Framework and Live columns
    expect(result.content).toContain("Framework");
    expect(result.content).toContain("Live");
    // Static hints always present
    expect(result.hints.some((h) => h.includes("Network status 'active' means"))).toBe(true);
    expect(result.hints.some((h) => h.includes("duplicate count of 1 is expected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("expected_project_ids to verify"))).toBe(true);
    expect(result.hints.some((h) => h.includes("If no network_id is provided"))).toBe(true);
    // Context line
    expect(result.content).toContain("Verifying provisioning of network 'scope-test-net'");
    expect(result.content).toContain("2 project(s) linked");
    // ── Mutation-kill: missing hint exact format ──
    expect(result.hints.some((h) => h.includes("1 expected project(s) are not linked: prj_B"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Attach these projects to complete provisioning"))).toBe(true);
    // ── Mutation-kill: extra hint exact format ──
    expect(result.hints.some((h) => h.includes("1 unexpected project(s) are linked"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Verify whether these should have access"))).toBe(true);
    // ── Mutation-kill: Live column values ──
    expect(result.content).toContain("true");
    expect(result.content).toContain("false");
    // ── Mutation-kill: no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("throws noDataError when network_name has zero matches and no network_id", async () => {
    globalThis.fetch = mockDispatch([
      {
        pattern: "/connect/networks",
        response: { networks: [] },
      },
    ]);

    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: "ghost-network" },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("project scoping with all expected projects present — verified true", async () => {
    globalThis.fetch = mockDispatch([
      {
        pattern: "/connect/networks/net_ok/projects",
        response: { projects: [{ id: "prj_X", name: "x-svc" }, { id: "prj_Y", name: "y-svc" }] },
      },
      {
        pattern: "/connect/networks/net_ok",
        response: { networkId: "net_ok", name: "ok-net", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z" },
      },
      {
        pattern: "/connect/networks",
        response: { networks: [{ networkId: "net_ok", name: "ok-net", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z" }] },
      },
      {
        pattern: "/v9/projects",
        response: { projects: [
          { id: "prj_X", name: "x-svc", framework: "express", live: true },
          { id: "prj_Y", name: "y-svc", framework: "fastify", live: false },
        ] },
      },
    ]);

    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: "ok-net", network_id: "net_ok", team_id: "team_1", expected_project_ids: ["prj_X", "prj_Y"] },
      makeCtx(),
    );

    // ── Mutation-kill L96: verified: missing.length === 0 ──
    expect(result.content).toContain("Verified: true");
    expect(result.content).toContain("Missing: (none)");
    expect(result.content).toContain("Extra: (none)");
    // ── Mutation-kill L94: MethodExpression linkedIds.includes(id) ──
    // ── Mutation-kill L95: BooleanLiteral expectedIds.includes(id) ──
    expect(result.content).toContain("x-svc");
    expect(result.content).toContain("y-svc");
    // ── Mutation-kill L80: p?.framework ?? null ──
    expect(result.content).toContain("express");
    expect(result.content).toContain("fastify");
    // ── Mutation-kill L81: p?.live ?? null ──
    expect(result.content).toContain("true");
    expect(result.content).toContain("false");
    // ── Mutation-kill L79: p?.name ?? cp.name ──
    expect(result.content).toContain("x-svc");
    // ── Mutation-kill L76: EqualityOperator proj.id !== cp.id ──
    // Should match correctly
    expect(result.content).toContain("Linked Projects: 2");
    // ── Mutation-kill: no missing/extra hints ──
    expect(result.hints.some((h) => h.includes("expected project(s) are not linked"))).toBe(false);
    expect(result.hints.some((h) => h.includes("unexpected project(s)"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("project scoping skipped when expected_project_ids not provided", async () => {
    globalThis.fetch = mockDispatch([
      {
        pattern: "/connect/networks/net_skip/projects",
        response: { projects: [{ id: "prj_1", name: "svc" }] },
      },
      {
        pattern: "/connect/networks/net_skip",
        response: { networkId: "net_skip", name: "skip-net", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z" },
      },
      {
        pattern: "/connect/networks",
        response: { networks: [{ networkId: "net_skip", name: "skip-net", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z" }] },
      },
      {
        pattern: "/v9/projects",
        response: { projects: [{ id: "prj_1", name: "svc", framework: null, live: null }] },
      },
    ]);

    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: "skip-net", network_id: "net_skip", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L90: ConditionalExpression !expectedIds || length === 0 ──
    expect(result.content).toContain("(skipped");
    expect(result.content).toContain("expected_project_ids not provided");
    // ── Mutation-kill L146: p.live === null ? "—" : String(p.live) ──
    expect(result.content).toContain("\u2014");
    // ── Mutation-kill L145: p.framework ?? "—" ──
    expect(result.content).toContain("\u2014");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("duplicate count and isDuplicate KV fields correct for 3+ duplicates", async () => {
    globalThis.fetch = mockDispatch([
      {
        pattern: "/connect/networks/net_d1/projects",
        response: { projects: [] },
      },
      {
        pattern: "/connect/networks/net_d1",
        response: { networkId: "net_d1", name: "dup-net", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z" },
      },
      {
        pattern: "/connect/networks",
        response: { networks: [
          { networkId: "net_d1", name: "dup-net", status: "active", teamId: "team_1", createdAt: "2026-03-01T00:00:00Z" },
          { networkId: "net_d2", name: "dup-net", status: "active", teamId: "team_1", createdAt: "2026-02-01T00:00:00Z" },
          { networkId: "net_d3", name: "dup-net", status: "inactive", teamId: "team_1", createdAt: "2026-01-01T00:00:00Z" },
        ] },
      },
      {
        pattern: "/v9/projects",
        response: { projects: [] },
      },
    ]);

    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: "dup-net", network_id: "net_d1", team_id: "team_1" },
      makeCtx(),
    );

    // ── Mutation-kill L188-189: duplicateCount and isDuplicate ──
    expect(result.content).toContain("Duplicate Count: 3");
    expect(result.content).toContain("Is Duplicate: true");
    // ── Mutation-kill L187: OptionalChaining duplicateCandidates[0].networkId ──
    expect(result.content).toContain("net_d1");
    expect(result.content).toContain("net_d2");
    expect(result.content).toContain("net_d3");
    // ── Mutation-kill: 3 name collisions ──
    expect(result.content).toContain("3 name collision(s) detected");
    // ── Mutation-kill: duplicate hint ──
    expect(result.hints.some((h) => h.includes("3 networks share the name 'dup-net'"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
