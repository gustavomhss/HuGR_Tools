/**
 * MUTATION-KILL UNIT TESTS — 10 Handlers
 * ──────────────────────────────────────────
 * Fully mocked — no real API calls. Targets 90%+ mutation kill rate.
 *
 * Handlers covered:
 *   1. tl_connect_network_audit
 *   2. tl_connect_network_provisioning_check
 *   3. tl_deployment_failure_triage
 *   4. tl_domain_registrar_ops
 *   5. tl_drain_pipeline_audit
 *   6. tl_edge_config_investigation
 *   7. tl_feature_flag_deployment_state
 *   8. tl_firewall_bypass_audit
 *   9. tl_firewall_incident_state
 *  10. tl_flag_stale_audit
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

import { connectNetworkAuditHandler } from "../tl_connect_network_audit/handler.js";
import { connectNetworkProvisioningCheckHandler } from "../tl_connect_network_provisioning_check/handler.js";
import { deploymentFailureTriageHandler } from "../tl_deployment_failure_triage/handler.js";
import { domainRegistrarOpsHandler } from "../tl_domain_registrar_ops/handler.js";
import { drainPipelineAuditHandler } from "../tl_drain_pipeline_audit/handler.js";
import { edgeConfigInvestigationHandler } from "../tl_edge_config_investigation/handler.js";
import { featureFlagDeploymentStateHandler } from "../tl_feature_flag_deployment_state/handler.js";
import { firewallBypassAuditHandler } from "../tl_firewall_bypass_audit/handler.js";
import { firewallIncidentStateHandler } from "../tl_firewall_incident_state/handler.js";
import { flagStaleAuditHandler } from "../tl_flag_stale_audit/handler.js";

// ─── Mock context factory ──────────────────────────────────────

function mockCtx(getImpl: (...args: unknown[]) => unknown): ToolContext {
  return {
    provider: { get: vi.fn(getImpl) } as any,
    user: { id: "test-user", plan: "enterprise" as const, scopes: [] },
    clock: { now: () => Date.now() },
  };
}

// ─── Helpers ────────────────────────────────────────────────────

function assertToolResult(result: unknown): asserts result is ToolResult {
  const r = result as ToolResult;
  expect(r).toHaveProperty("content");
  expect(r).toHaveProperty("hints");
  expect(typeof r.content).toBe("string");
  expect(Array.isArray(r.hints)).toBe(true);
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  1. tl_connect_network_audit
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_connect_network_audit", () => {
  const OLD_DATE = "2020-01-01T00:00:00.000Z";
  const RECENT_DATE = new Date(Date.now() - 30 * 86400000).toISOString();

  function makeNetwork(
    id: string,
    name: string,
    status: string,
    createdAt: string,
  ) {
    return {
      networkId: id,
      name,
      status,
      teamId: "team1",
      createdAt,
    };
  }

  it("validates team_id is required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      connectNetworkAuditHandler({ team_id: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("handles empty network list gracefully", async () => {
    const ctx = mockCtx(() => ({ networks: [] }));
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Audited 0 Connect networks");
    expect(result.content).toContain("0 compliant");
    expect(result.content).toContain("## Compliance Summary");
    expect(result.content).toContain("Total: 0");
  });

  it("classifies COMPLIANT networks (has name + has projects)", async () => {
    const net = makeNetwork("n1", "prod-net", "active", RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [{ id: "p1", name: "proj" }] };
      return { ...net, description: "desc", cidr: "10.0.0.0/8", region: "us-east-1" };
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1 compliant");
    expect(result.content).toContain("0 orphaned");
    expect(result.content).toContain("## Compliant Networks");
    expect(result.content).toContain("prod-net");
    expect(result.content).toContain("us-east-1");
  });

  it("classifies ORPHANED networks (no projects + old)", async () => {
    const net = makeNetwork("n2", "orphaned-net", "inactive", OLD_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      return { ...net, description: null, cidr: null, region: null };
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1 orphaned");
    expect(result.content).toContain("## Orphaned Networks");
    expect(result.content).toContain("orphaned-net");
    // Check orphan hint
    const orphanHint = result.hints.find((h) => h.includes("orphaned"));
    expect(orphanHint).toBeDefined();
    expect(orphanHint).toContain("safe deletion candidates");
  });

  it("classifies STALE networks (no projects + recent)", async () => {
    const net = makeNetwork("n3", "stale-net", "active", RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      return { ...net, description: null, cidr: null, region: null };
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1 stale");
    expect(result.content).toContain("## Stale Networks");
    const staleHint = result.hints.find((h) => h.includes("monitor for project linkage"));
    expect(staleHint).toBeDefined();
  });

  it("classifies UNDOCUMENTED networks (empty name)", async () => {
    const net = makeNetwork("n4", "", "active", RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [{ id: "p1", name: "proj" }] };
      return { ...net, name: "", description: null, cidr: null, region: null };
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1 undocumented");
    expect(result.content).toContain("## Undocumented Networks");
    expect(result.content).toContain("(no name)");
    const undocHint = result.hints.find((h) =>
      h.includes("no name"),
    );
    expect(undocHint).toBeDefined();
    expect(undocHint).toContain("add a descriptive name");
  });

  it("sorts networks by age descending", async () => {
    const oldNet = makeNetwork("n-old", "old", "active", OLD_DATE);
    const newNet = makeNetwork("n-new", "new", "active", RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks")
        return { networks: [newNet, oldNet] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [{ id: "p1", name: "proj" }] };
      return { name: "x", status: "active", description: null, cidr: null, region: null };
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const oldIdx = result.content.indexOf("n-old");
    const newIdx = result.content.indexOf("n-new");
    expect(oldIdx).toBeLessThan(newIdx);
  });

  it("emits all-compliant hint when all networks pass", async () => {
    const net = makeNetwork("n1", "good-net", "active", RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [{ id: "p1", name: "proj" }] };
      return { ...net, description: "d", cidr: null, region: null };
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const allCompliantHint = result.hints.find((h) =>
      h.includes("no remediation actions required"),
    );
    expect(allCompliantHint).toBeDefined();
  });

  it("respects custom stale_threshold_days", async () => {
    // With threshold=10, a 30-day old network with no projects becomes ORPHANED
    const net = makeNetwork("n5", "custom-thresh", "active", RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      return { ...net, description: null, cidr: null, region: null };
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1", stale_threshold_days: 10 },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1 orphaned");
    expect(result.content).toContain("0 stale");
  });

  it("includes standard hint string literals", async () => {
    const ctx = mockCtx(() => ({ networks: [] }));
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints).toContain(
      "Network status values: 'active' = operational and routing traffic, 'inactive' = not routing traffic, 'pending' = provisioning in progress",
    );
    expect(result.hints).toContain(
      "Compliance categories in order of severity: ORPHANED > UNDOCUMENTED > STALE > COMPLIANT",
    );
  });

  it("gracefully handles rejected detail/project API calls", async () => {
    const net = makeNetwork("n1", "net", "active", RECENT_DATE);
    let callCount = 0;
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      callCount++;
      throw new Error("API failure");
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    // Should still produce output despite failures
    expect(result.content).toContain("1");
  });

  it("context line contains team_id", async () => {
    const ctx = mockCtx(() => ({ networks: [] }));
    const result = await connectNetworkAuditHandler(
      { team_id: "team_abc123" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("team_abc123");
  });

  it("handles data variant in project fetch response", async () => {
    const net = makeNetwork("n1", "net", "active", RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { data: [{ id: "p1", name: "proj-via-data" }] };
      return { ...net, description: null, cidr: null, region: null };
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1 compliant");
  });

  it("summary block contains exact header and key labels", async () => {
    const ctx = mockCtx(() => ({ networks: [] }));
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Compliance Summary");
    expect(result.content).toContain("Total:");
    expect(result.content).toContain("Compliant:");
    expect(result.content).toContain("Undocumented:");
    expect(result.content).toContain("Orphaned:");
    expect(result.content).toContain("Stale:");
  });

  it("table headers are correct for orphaned table", async () => {
    const net = makeNetwork("n1", "old-orphan", "active", OLD_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      return { ...net, description: null, cidr: null, region: "eu-west-1" };
    });
    const result = await connectNetworkAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Network ID");
    expect(result.content).toContain("Age (days)");
    expect(result.content).toContain("Created At");
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  2. tl_connect_network_provisioning_check
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_connect_network_provisioning_check", () => {
  const NET_ID = "net_123";
  const NET_NAME = "my-private-net";

  function makeNetItem(networkId: string, name: string, status = "active") {
    return { networkId, name, status, teamId: "team1", createdAt: "2025-01-01T00:00:00Z" };
  }

  it("validates network_name is required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      connectNetworkProvisioningCheckHandler({ network_name: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("returns graceful result when no network matches name", async () => {
    const ctx = mockCtx(() => ({ networks: [] }));
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: "nonexistent" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("unable to complete check");
    expect(result.content).toContain("nonexistent");
  });

  it("resolves network by name from list when no network_id given", async () => {
    const net = makeNetItem(NET_ID, NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes(`/networks/${NET_ID}/projects`))
        return { projects: [] };
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return { ...net, description: null, cidr: null, region: null };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Network Provisioning Status");
    expect(result.content).toContain(`Network ID: ${NET_ID}`);
    expect(result.content).toContain(`Name: ${NET_NAME}`);
  });

  it("detects duplicate network names (count > 1)", async () => {
    const net1 = makeNetItem("net_a", NET_NAME);
    const net2 = makeNetItem("net_b", NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net1, net2] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return { ...net1 };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Duplicate Count: 2");
    expect(result.content).toContain("Is Duplicate: true");
    expect(result.content).toContain("## Duplicate Name Detection");
    const dupHint = result.hints.find((h) =>
      h.includes("networks share the name"),
    );
    expect(dupHint).toBeDefined();
    expect(dupHint).toContain("duplicate provisioning");
  });

  it("shows linked projects with framework and live status", async () => {
    const net = makeNetItem(NET_ID, NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes(`/networks/${NET_ID}/projects`))
        return { projects: [{ id: "p1", name: "my-proj" }] };
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [{ id: "p1", name: "my-proj", framework: "next", live: true }] };
      return { ...net };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Linked Projects");
    expect(result.content).toContain("my-proj");
    expect(result.content).toContain("next");
    expect(result.content).toContain("Linked Projects: 1");
  });

  it("handles no linked projects with correct hint", async () => {
    const net = makeNetItem(NET_ID, NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      return { ...net };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("(none)");
    const noProjectHint = result.hints.find((h) =>
      h.includes("No projects are linked"),
    );
    expect(noProjectHint).toBeDefined();
  });

  it("project scoping verification — missing projects detected", async () => {
    const net = makeNetItem(NET_ID, NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes(`/networks/${NET_ID}/projects`))
        return { projects: [{ id: "p1", name: "proj1" }] };
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [{ id: "p1", name: "proj1" }] };
      return { ...net };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME, expected_project_ids: ["p1", "p2"] },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Project Scoping Verification");
    expect(result.content).toContain("Verified: false");
    expect(result.content).toContain("p2");
    const missingHint = result.hints.find((h) =>
      h.includes("expected project(s) are not linked"),
    );
    expect(missingHint).toBeDefined();
  });

  it("project scoping verification — extra projects flagged", async () => {
    const net = makeNetItem(NET_ID, NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes(`/networks/${NET_ID}/projects`))
        return { projects: [{ id: "p1", name: "proj1" }, { id: "p2", name: "proj2" }] };
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [{ id: "p1", name: "proj1" }, { id: "p2", name: "proj2" }] };
      return { ...net };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME, expected_project_ids: ["p1"] },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Extra: p2");
    const extraHint = result.hints.find((h) =>
      h.includes("unexpected project(s) are linked"),
    );
    expect(extraHint).toBeDefined();
  });

  it("scoping skipped when expected_project_ids not provided", async () => {
    const net = makeNetItem(NET_ID, NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      return { ...net };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("(skipped");
    expect(result.content).toContain("expected_project_ids not provided");
  });

  it("emits non-active status hint", async () => {
    const net = makeNetItem(NET_ID, NET_NAME, "provisioning");
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      return { ...net };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME },
      ctx,
    );
    assertToolResult(result);
    const statusHint = result.hints.find((h) =>
      h.includes("provisioning may still be in progress"),
    );
    expect(statusHint).toBeDefined();
  });

  it("gracefully degrades when enrichment APIs fail", async () => {
    const net = makeNetItem(NET_ID, NET_NAME);
    let callIdx = 0;
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes(`/networks/${NET_ID}`) && !url.includes("/projects"))
        return { ...net };
      throw new Error("API down");
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME },
      ctx,
    );
    assertToolResult(result);
    const degradedHint = result.hints.find((h) =>
      h.includes("API(s) unavailable"),
    );
    expect(degradedHint).toBeDefined();
  });

  it("context line contains name collision count and linked count", async () => {
    const net = makeNetItem(NET_ID, NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      return { ...net };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1 name collision(s) detected");
    expect(result.content).toContain("0 project(s) linked");
  });

  it("standard hints are always present", async () => {
    const net = makeNetItem(NET_ID, NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks") return { networks: [net] };
      if (typeof url === "string" && url.includes("/projects"))
        return { projects: [] };
      return { ...net };
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints[0]).toContain("Network status 'active'");
    expect(result.hints[1]).toContain("A duplicate count of 1");
    expect(result.hints[2]).toContain("If no network_id is provided");
    expect(result.hints[3]).toContain("expected_project_ids");
  });

  it("uses explicit network_id when provided instead of resolving from list", async () => {
    const net = makeNetItem("net_explicit", NET_NAME);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/connect/networks")
        return { networks: [] }; // No name match
      if (typeof url === "string" && url.includes("/networks/net_explicit/projects"))
        return { projects: [] };
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      if (typeof url === "string" && url.includes("/networks/net_explicit"))
        return { ...net, networkId: "net_explicit" };
      return {};
    });
    const result = await connectNetworkProvisioningCheckHandler(
      { network_name: NET_NAME, network_id: "net_explicit" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("net_explicit");
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  3. tl_deployment_failure_triage
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_deployment_failure_triage", () => {
  const DEPLOY_ID = "dpl_abc123";
  const TS = Date.now();

  function makeDeployment(id: string, state = "ERROR") {
    return {
      id,
      url: "https://my-app.vercel.app",
      state,
      name: "my-app",
      createdAt: TS,
      target: "production",
      meta: {
        githubCommitSha: "abc123",
        githubCommitMessage: "fix: bug",
        githubCommitRef: "main",
        githubRepo: "org/repo",
      },
    };
  }

  it("validates project_id_or_name is required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      deploymentFailureTriageHandler({ project_id_or_name: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("throws noDataError when no ERROR deployments exist", async () => {
    const ctx = mockCtx(() => ({ deployments: [] }));
    await expect(
      deploymentFailureTriageHandler(
        { project_id_or_name: "my-app" },
        ctx,
      ),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("renders complete triage report with error details", async () => {
    const deploy = {
      ...makeDeployment(DEPLOY_ID),
      errorCode: "BUILD_FAILED",
      errorMessage: "Command exited with code 1",
      errorStep: "build",
      errorLink: "https://vercel.com/docs/errors/BUILD_FAILED",
    };
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v6/deployments"))
        return { deployments: [deploy] };
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/checks"))
        return { checks: [] };
      if (typeof url === "string" && url.includes("/v4/aliases"))
        return { aliases: [] };
      return {};
    });
    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "my-app" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Deployment Failure Summary");
    expect(result.content).toContain(`ID: ${DEPLOY_ID}`);
    expect(result.content).toContain("State: ERROR");
    expect(result.content).toContain("Error Code: BUILD_FAILED");
    expect(result.content).toContain("Error Message: Command exited with code 1");
    expect(result.content).toContain("Error Step: build");
    expect(result.content).toContain("Commit SHA: abc123");
    expect(result.content).toContain("Commit Ref: main");
    expect(result.content).toContain("Repository: org/repo");
    // Error code hint
    const errorHint = result.hints.find((h) =>
      h.includes("Build error code"),
    );
    expect(errorHint).toBeDefined();
    expect(errorHint).toContain("BUILD_FAILED");
  });

  it("shows failed checks and filters by conclusion=failure", async () => {
    const deploy = makeDeployment(DEPLOY_ID);
    const checks = [
      { id: "c1", name: "lint", status: "completed", conclusion: "failure", completedAt: TS, output: { summary: "eslint failed" } },
      { id: "c2", name: "types", status: "completed", conclusion: "success", completedAt: TS },
    ];
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v6/deployments"))
        return { deployments: [deploy] };
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/checks"))
        return { checks };
      if (typeof url === "string" && url.includes("/v4/aliases"))
        return { aliases: [] };
      return {};
    });
    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "my-app" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Failed Checks");
    expect(result.content).toContain("lint");
    expect(result.content).toContain("eslint failed");
    expect(result.content).not.toContain("types");
    const checkHint = result.hints.find((h) =>
      h.includes("check(s) reported failure"),
    );
    expect(checkHint).toBeDefined();
    expect(checkHint).toContain("1");
  });

  it("production aliases exclude .vercel.app and provide rollback target", async () => {
    const deploy = makeDeployment(DEPLOY_ID);
    const aliases = [
      { alias: "app.example.com", deploymentId: "dpl_old", createdAt: TS - 1000 },
      { alias: "my-app-abc.vercel.app", deploymentId: "dpl_vercel", createdAt: TS },
    ];
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v6/deployments"))
        return { deployments: [deploy] };
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/checks"))
        return { checks: [] };
      if (typeof url === "string" && url.includes("/v4/aliases"))
        return { aliases };
      return {};
    });
    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "my-app" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Production Aliases & Rollback Targets");
    expect(result.content).toContain("app.example.com");
    expect(result.content).not.toContain("my-app-abc.vercel.app");
  });

  it("no rollback target hint when no production aliases", async () => {
    const deploy = makeDeployment(DEPLOY_ID);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v6/deployments"))
        return { deployments: [deploy] };
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/checks"))
        return { checks: [] };
      if (typeof url === "string" && url.includes("/v4/aliases"))
        return { aliases: [] };
      return {};
    });
    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "my-app" },
      ctx,
    );
    assertToolResult(result);
    const noRollbackHint = result.hints.find((h) =>
      h.includes("No production (non-.vercel.app) aliases found"),
    );
    expect(noRollbackHint).toBeDefined();
    expect(noRollbackHint).toContain("rollback target must be determined manually");
  });

  it("no CI checks registered hint", async () => {
    const deploy = makeDeployment(DEPLOY_ID);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v6/deployments"))
        return { deployments: [deploy] };
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/checks"))
        return { checks: [] };
      if (typeof url === "string" && url.includes("/v4/aliases"))
        return { aliases: [] };
      return {};
    });
    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "my-app" },
      ctx,
    );
    assertToolResult(result);
    const noChecksHint = result.hints.find((h) =>
      h.includes("No CI checks registered"),
    );
    expect(noChecksHint).toBeDefined();
    expect(noChecksHint).toContain("build step rather than a check gate");
  });

  it("standard hints always present", async () => {
    const deploy = makeDeployment(DEPLOY_ID);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v6/deployments"))
        return { deployments: [deploy] };
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/checks"))
        return { checks: [] };
      if (typeof url === "string" && url.includes("/v4/aliases"))
        return { aliases: [] };
      return {};
    });
    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "my-app" },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints).toContain(
      "Vercel deployment states: QUEUED, BUILDING, READY, ERROR, CANCELED",
    );
    expect(result.hints).toContain(
      "Check conclusions: success, failure, neutral, cancelled, skipped, timed_out, action_required",
    );
    expect(result.hints[2]).toContain("vercel alias set");
  });

  it("context line contains check counts and alias count", async () => {
    const deploy = makeDeployment(DEPLOY_ID);
    const checks = [
      { id: "c1", name: "lint", status: "completed", conclusion: "failure", completedAt: TS },
      { id: "c2", name: "test", status: "completed", conclusion: "success", completedAt: TS },
    ];
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v6/deployments"))
        return { deployments: [deploy] };
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/checks"))
        return { checks };
      if (typeof url === "string" && url.includes("/v4/aliases"))
        return { aliases: [] };
      return {};
    });
    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "my-app" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1/2 checks failed");
    expect(result.content).toContain("0 production aliases");
  });

  it("graceful degradation when checks and aliases APIs fail", async () => {
    const deploy = makeDeployment(DEPLOY_ID);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v6/deployments"))
        return { deployments: [deploy] };
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      throw new Error("API down");
    });
    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "my-app" },
      ctx,
    );
    assertToolResult(result);
    const degradedHint = result.hints.find((h) =>
      h.includes("API(s) unavailable"),
    );
    expect(degradedHint).toBeDefined();
  });

  it("uses null fallbacks for missing deployment detail fields", async () => {
    const deploy = {
      id: DEPLOY_ID, url: "https://x.vercel.app", state: "ERROR",
      name: "x", createdAt: TS,
    };
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v6/deployments"))
        return { deployments: [deploy] };
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/checks"))
        return { checks: [] };
      if (typeof url === "string" && url.includes("/v4/aliases"))
        return { aliases: [] };
      return {};
    });
    const result = await deploymentFailureTriageHandler(
      { project_id_or_name: "x" },
      ctx,
    );
    assertToolResult(result);
    // All "—" fallbacks for missing meta fields
    expect(result.content).toMatch(/Target: .*/);
    expect(result.content).toMatch(/Commit SHA: .*/);
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  4. tl_domain_registrar_ops
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_domain_registrar_ops", () => {
  it("validates domain is required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      domainRegistrarOpsHandler({ domain: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("READY_TO_BUY when domain available and not owned", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: true, domain: "new-domain.com", ns: ["ns1.vercel.com"] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: 9.99, period: 1 };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "new-domain.com" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Recommendation: READY_TO_BUY");
    expect(result.content).toContain("Can Purchase: true");
    expect(result.content).toContain("Available: true");
    expect(result.content).toContain("$9.99");
    expect(result.content).toContain("1 year(s)");
    expect(result.content).toContain("ns1.vercel.com");
    const buyHint = result.hints.find((h) => h.includes("available for purchase at $9.99"));
    expect(buyHint).toBeDefined();
  });

  it("ALREADY_OWNED when domain in portfolio and not available", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [{ name: "my.com", expiresAt: "2027-01-01", autoRenew: true, serviceType: "vercel", verified: true }] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: false, domain: "my.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: null, period: null };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "my.com" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Recommendation: ALREADY_OWNED");
    expect(result.content).toContain("Owned By Team: true");
    expect(result.content).toContain("Can Purchase: false");
    const ownedHint = result.hints.find((h) => h.includes("already in your registrar portfolio"));
    expect(ownedHint).toBeDefined();
  });

  it("NOT_AVAILABLE when domain not available and not owned", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: false, domain: "taken.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: null, period: null };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "taken.com" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Recommendation: NOT_AVAILABLE");
    const notAvailHint = result.hints.find((h) => h.includes("registered by a third party"));
    expect(notAvailHint).toBeDefined();
  });

  it("READY_TO_INITIATE_TRANSFER in transfer mode when owned", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [{ name: "transfer.com", expiresAt: "2027-01-01", autoRenew: false, serviceType: "vercel", verified: true }] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: false, domain: "transfer.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: null, period: null };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "transfer.com", mode: "transfer" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Recommendation: READY_TO_INITIATE_TRANSFER");
    expect(result.content).toContain("Mode: transfer");
    expect(result.content).toContain("Can Transfer: true");
    const transferHint = result.hints.find((h) => h.includes("eligible for transfer initiation"));
    expect(transferHint).toBeDefined();
    expect(transferHint).toContain("auth-code");
  });

  it("DOMAIN_NOT_IN_PORTFOLIO in transfer mode when not owned", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: false, domain: "other.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: null, period: null };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "other.com", mode: "transfer" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Recommendation: DOMAIN_NOT_IN_PORTFOLIO");
    const notPortfolioHint = result.hints.find((h) => h.includes("not found in your registrar portfolio"));
    expect(notPortfolioHint).toBeDefined();
  });

  it("price unavailable hint when available but no price", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: true, domain: "noprice.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        throw new Error("500");
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "noprice.com" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Price: N/A");
    const priceHint = result.hints.find((h) => h.includes("Price data unavailable"));
    expect(priceHint).toBeDefined();
  });

  it("domain comparison is case-insensitive", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [{ name: "MyDomain.COM", expiresAt: "2027-01-01", autoRenew: true, serviceType: "vercel", verified: true }] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: false, domain: "mydomain.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: null, period: null };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "mydomain.com" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("ALREADY_OWNED");
  });

  it("context line includes mode and portfolio count", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [{ name: "a.com" }, { name: "b.com" }] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: true, domain: "x.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: 10, period: 1 };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "x.com" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("mode: acquisition");
    expect(result.content).toContain("2 domains in registrar portfolio");
  });

  it("standard hints always present", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: true, domain: "x.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: null, period: null };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "x.com" },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints[0]).toContain("Domain availability: 'available: true'");
    expect(result.hints[1]).toContain("This tool covers only the check phase");
    expect(result.hints[2]).toContain("mode='transfer'");
  });

  it("portfolio table shows domain attributes", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [{ name: "portf.com", expiresAt: "2028-06-15", autoRenew: true, serviceType: "vercel", verified: true }] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: false, domain: "portf.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: null, period: null };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "portf.com" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Registrar Portfolio");
    expect(result.content).toContain("portf.com");
    expect(result.content).toContain("2028-06-15");
    expect(result.content).toContain("true"); // autoRenew
  });

  it("recommendation section shows POST endpoint for purchasable domain", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v5/domains"))
        return { domains: [] };
      if (typeof url === "string" && url.includes("/availability"))
        return { available: true, domain: "buy.com", ns: [] };
      if (typeof url === "string" && url.includes("/price"))
        return { price: 5, period: 1 };
      return {};
    });
    const result = await domainRegistrarOpsHandler(
      { domain: "buy.com" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Action Recommendation");
    expect(result.content).toContain("POST /v1/registrar/domains/{domain}/buy");
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  5. tl_drain_pipeline_audit
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_drain_pipeline_audit", () => {
  const OLD_TS = Date.now() - 120 * 86400000; // 120 days ago
  const RECENT_TS = Date.now() - 10 * 86400000; // 10 days ago

  function makeLogDrain(id: string, createdAt: number, status = "ready") {
    return { id, url: `https://logs.example.com/${id}`, sources: ["build", "runtime"], status, teamId: "team1", createdAt, name: `drain-${id}`, projectIds: ["p1"] };
  }

  function makeGenericDrain(id: string, createdAt: number, status = "ready") {
    return { id, url: `https://telem.example.com/${id}`, status, teamId: "team1", createdAt, type: "syslog" };
  }

  it("validates team_id is required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      drainPipelineAuditHandler({ team_id: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("handles both log drains and generic drains", async () => {
    const ld = makeLogDrain("ld1", RECENT_TS);
    const gd = makeGenericDrain("gd1", RECENT_TS);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/log-drains") && !url.includes("/"))
        return [ld];
      if (url === "/v1/log-drains") return [ld];
      if (url === "/v1/drains") return [gd];
      if (typeof url === "string" && url.includes("/v1/log-drains/ld1"))
        return { ...ld, secret: null, headers: {} };
      return [];
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Unified Drain Inventory");
    expect(result.content).toContain("log-drain");
    expect(result.content).toContain("generic-drain");
    expect(result.content).toContain("2 drains");
    expect(result.content).toContain("1 log drains");
    expect(result.content).toContain("1 generic drains");
  });

  it("identifies stale drains based on threshold", async () => {
    const staleDrain = makeLogDrain("ld-old", OLD_TS);
    const freshDrain = makeLogDrain("ld-new", RECENT_TS);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return [staleDrain, freshDrain];
      if (url === "/v1/drains") return [];
      if (typeof url === "string" && url.includes("/v1/log-drains/"))
        return { secret: null, headers: {} };
      return [];
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Stale Drain Candidates");
    expect(result.content).toContain("YES");
    expect(result.content).toContain("Review and delete if unused");
    const staleHint = result.hints.find((h) => h.includes("candidates for removal"));
    expect(staleHint).toBeDefined();
  });

  it("uses custom stale_days_threshold", async () => {
    const drain = makeLogDrain("ld1", Date.now() - 20 * 86400000); // 20 days old
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return [drain];
      if (url === "/v1/drains") return [];
      if (typeof url === "string" && url.includes("/v1/log-drains/"))
        return { secret: null, headers: {} };
      return [];
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1", stale_days_threshold: 15 },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1 stale candidates");
    expect(result.content).toContain(">15 days old");
  });

  it("sorts drains by createdAt ascending", async () => {
    const old = makeLogDrain("old", OLD_TS);
    const recent = makeLogDrain("recent", RECENT_TS);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return [recent, old];
      if (url === "/v1/drains") return [];
      if (typeof url === "string" && url.includes("/v1/log-drains/"))
        return { secret: null, headers: {} };
      return [];
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const oldIdx = result.content.indexOf("old");
    const recentIdx = result.content.indexOf("recent");
    expect(oldIdx).toBeLessThan(recentIdx);
  });

  it("throws when both API calls fail", async () => {
    const ctx = mockCtx(() => { throw new Error("fail"); });
    await expect(
      drainPipelineAuditHandler({ team_id: "team1" }, ctx),
    ).rejects.toThrow();
  });

  it("handles drains wrapped in { drains: [...] } response", async () => {
    const ld = makeLogDrain("ld1", RECENT_TS);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return { drains: [ld] };
      if (url === "/v1/drains") return { drains: [] };
      if (typeof url === "string" && url.includes("/v1/log-drains/"))
        return { secret: null, headers: {} };
      return [];
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("1 drains");
  });

  it("standard hint string literals present", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return [];
      if (url === "/v1/drains") return [];
      return {};
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints[0]).toContain("LogDrains stream build, runtime, and static logs");
    expect(result.hints[1]).toContain("stale if its createdAt age exceeds");
    expect(result.hints[2]).toContain("Drain status values:");
    expect(result.hints[2]).toContain("'ready' = active");
    expect(result.hints[2]).toContain("'disabled' = inactive");
  });

  it("no drains hint when total is 0", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return [];
      if (url === "/v1/drains") return [];
      return {};
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const noDataHint = result.hints.find((h) => h.includes("No drain configurations found"));
    expect(noDataHint).toBeDefined();
    expect(noDataHint).toContain("team1");
  });

  it("only generic drains hint", async () => {
    const gd = makeGenericDrain("gd1", RECENT_TS);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return [];
      if (url === "/v1/drains") return [gd];
      return {};
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const onlyGenericHint = result.hints.find((h) => h.includes("No LogDrains found"));
    expect(onlyGenericHint).toBeDefined();
  });

  it("only log drains hint when no generic drains", async () => {
    const ld = makeLogDrain("ld1", RECENT_TS);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return [ld];
      if (url === "/v1/drains") return [];
      if (typeof url === "string" && url.includes("/v1/log-drains/"))
        return { secret: null, headers: {} };
      return {};
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const onlyLogHint = result.hints.find((h) => h.includes("No generic telemetry Drains found"));
    expect(onlyLogHint).toBeDefined();
  });

  it("enrichment adds secret masking and header presence", async () => {
    const ld = makeLogDrain("ld1", RECENT_TS);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return [ld];
      if (url === "/v1/drains") return [];
      if (typeof url === "string" && url.includes("/v1/log-drains/ld1"))
        return { ...ld, secret: "s3cr3t", headers: { "X-Custom": "val" } };
      return {};
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    // Secret should be masked, not leaked
    expect(result.content).not.toContain("s3cr3t");
  });

  it("degraded hint when one API fails", async () => {
    const ld = makeLogDrain("ld1", RECENT_TS);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/log-drains") return [ld];
      if (url === "/v1/drains") throw new Error("fail");
      if (typeof url === "string" && url.includes("/v1/log-drains/"))
        return { secret: null, headers: {} };
      return {};
    });
    const result = await drainPipelineAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const degradedHint = result.hints.find((h) => h.includes("API(s) unavailable"));
    expect(degradedHint).toBeDefined();
    expect(degradedHint).toContain("Drain");
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  6. tl_edge_config_investigation
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_edge_config_investigation", () => {
  const EC_ID = "ecfg_abc";
  const NOW = Date.now();

  function makeEdgeConfig(id: string, updatedAt = NOW) {
    return { id, slug: `ec-${id}`, teamId: "team1", createdAt: NOW - 86400000, updatedAt, itemCount: 5, digest: "sha256abc" };
  }

  it("validates edge_config_id is required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      edgeConfigInvestigationHandler({ edge_config_id: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("throws noDataError when edge config not found", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/edge-config") && !url.includes("/"))
        return [];
      if (url === "/v1/edge-config") return [];
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    await expect(
      edgeConfigInvestigationHandler({ edge_config_id: "nonexistent" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("rollback mode shows FRESH verdict when recently updated", async () => {
    const ec = makeEdgeConfig(EC_ID, NOW - 1000); // 1 second ago
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID, mode: "rollback" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Investigation Findings");
    expect(result.content).toContain("Mode: rollback");
    expect(result.content).toContain("FRESH");
    expect(result.content).toContain("no rollback needed");
  });

  it("rollback mode shows STALE verdict when old", async () => {
    const ec = makeEdgeConfig(EC_ID, NOW - 7200000); // 2 hours ago
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID, mode: "rollback" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("STALE");
    expect(result.content).toContain("consider rollback");
  });

  it("propagation mode shows digest and itemCount", async () => {
    const ec = makeEdgeConfig(EC_ID);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID, mode: "propagation" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Mode: propagation");
    expect(result.content).toContain("sha256abc");
    expect(result.content).toContain("config drift");
  });

  it("token_rotation mode shows warning and recommendation", async () => {
    const ec = makeEdgeConfig(EC_ID);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID, mode: "token_rotation" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Mode: token_rotation");
    expect(result.content).toContain("Token listing requires");
    const tokenHint = result.hints.find((h) => h.includes("Token rotation mode"));
    expect(tokenHint).toBeDefined();
    expect(tokenHint).toContain("revoke any unrecognized entries");
  });

  it("overview section shows all config fields", async () => {
    const ec = makeEdgeConfig(EC_ID);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Edge Config Overview");
    expect(result.content).toContain(`ID: ${EC_ID}`);
    expect(result.content).toContain("Slug: ec-ecfg_abc");
    expect(result.content).toContain("Items: 5");
    expect(result.content).toContain("Digest: sha256abc");
  });

  it("zero items hint", async () => {
    const ec = { ...makeEdgeConfig(EC_ID), itemCount: 0 };
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID },
      ctx,
    );
    assertToolResult(result);
    const emptyHint = result.hints.find((h) => h.includes("Edge Config has 0 items"));
    expect(emptyHint).toBeDefined();
  });

  it("old update hint (>24h)", async () => {
    const ec = makeEdgeConfig(EC_ID, NOW - 100000000); // ~27h ago
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID },
      ctx,
    );
    assertToolResult(result);
    const oldHint = result.hints.find((h) => h.includes("more than 24 hours ago"));
    expect(oldHint).toBeDefined();
  });

  it("resolves edge config by slug", async () => {
    const ec = makeEdgeConfig(EC_ID);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: `ec-${EC_ID}` },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain(`ID: ${EC_ID}`);
  });

  it("projects are sorted alphabetically and show framework/status", async () => {
    const ec = makeEdgeConfig(EC_ID);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [
          { id: "p2", name: "zeta", framework: "remix", live: true, createdAt: 100 },
          { id: "p1", name: "alpha", framework: "next", live: false, createdAt: 200 },
        ] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Connected Projects");
    const alphaIdx = result.content.indexOf("alpha");
    const zetaIdx = result.content.indexOf("zeta");
    expect(alphaIdx).toBeLessThan(zetaIdx);
    expect(result.content).toContain("next");
    expect(result.content).toContain("inactive");
  });

  it("standard hints always present", async () => {
    const ec = makeEdgeConfig(EC_ID);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return [ec];
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints[0]).toContain("~100ms");
    expect(result.hints[1]).toContain("digest changes whenever");
    expect(result.hints[2]).toContain("environment variables");
  });

  it("handles API returning {items: [...]} format for edge configs", async () => {
    const ec = makeEdgeConfig(EC_ID);
    const ctx = mockCtx((url: unknown) => {
      if (url === "/v1/edge-config") return { items: [ec] };
      if (typeof url === "string" && url.includes(`/v1/edge-config/${EC_ID}`))
        return ec;
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [] };
      return {};
    });
    const result = await edgeConfigInvestigationHandler(
      { edge_config_id: EC_ID },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain(`ID: ${EC_ID}`);
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  7. tl_feature_flag_deployment_state
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_feature_flag_deployment_state", () => {
  function makeProject(id: string, name: string) {
    return { id, name, framework: "next", live: true };
  }
  function makeDeployment(id: string, state = "READY") {
    return { id, url: "https://app.vercel.app", state, target: "production", createdAt: Date.now() };
  }

  it("validates both project_id_or_name and deployment_id are required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      featureFlagDeploymentStateHandler({ project_id_or_name: "", deployment_id: "x" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
    await expect(
      featureFlagDeploymentStateHandler({ project_id_or_name: "x", deployment_id: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("SYNCED status when project and deployment flags match", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = makeDeployment("dpl1");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/projects/my-app"))
        return proj;
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/feature-flags/flags") && !url.includes("slug"))
        return { flags: [{ slug: "dark-mode", enabled: true }] };
      if (typeof url === "string" && url.includes("/feature-flags"))
        return [{ slug: "dark-mode", enabled: true }];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("SYNCED");
    expect(result.content).toContain("CLEAN");
    expect(result.content).toContain("dark-mode");
  });

  it("DRIFTED status when project and deployment flag states differ", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = makeDeployment("dpl1");
    const ctx = mockCtx((url: unknown) => {
      const u = url as string;
      if (u.includes("/v1/projects/my-app") && !u.includes("feature-flags"))
        return proj;
      if (u.includes("/v13/deployments"))
        return deploy;
      // Project flags: /v1/projects/{id}/feature-flags/flags
      if (u.includes("/projects/") && u.includes("/feature-flags/flags"))
        return { flags: [{ slug: "beta", enabled: true }] };
      // Deployment flags: /v1/deployments/{id}/feature-flags
      if (u.includes("/deployments/") && u.includes("/feature-flags"))
        return [{ slug: "beta", enabled: false }];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("DRIFTED");
    expect(result.content).toContain("DRIFT_DETECTED");
    const driftHint = result.hints.find((h) => h.includes("config-to-runtime drift"));
    expect(driftHint).toBeDefined();
  });

  it("DEPLOYMENT_MISSING when flag in project but not deployment", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = makeDeployment("dpl1");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/projects/my-app"))
        return proj;
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [{ slug: "new-feat", enabled: true }] };
      if (typeof url === "string" && url.includes("/feature-flags"))
        return [];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("DEPLOYMENT_MISSING");
  });

  it("PROJECT_MISSING when flag in deployment but not project", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = makeDeployment("dpl1");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/projects/my-app"))
        return proj;
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [] };
      if (typeof url === "string" && url.includes("/feature-flags"))
        return [{ slug: "legacy-flag", enabled: false }];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("PROJECT_MISSING");
  });

  it("deployment not READY hint", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = makeDeployment("dpl1", "BUILDING");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/projects/my-app"))
        return proj;
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [] };
      if (typeof url === "string" && url.includes("/feature-flags"))
        return [];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    const notReadyHint = result.hints.find((h) => h.includes("BUILDING"));
    expect(notReadyHint).toBeDefined();
    expect(notReadyHint).toContain("flag runtime state may be unreliable");
  });

  it("non-production target hint", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = { ...makeDeployment("dpl1"), target: "preview" };
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/projects/my-app"))
        return proj;
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [] };
      if (typeof url === "string" && url.includes("/feature-flags"))
        return [];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    const previewHint = result.hints.find((h) => h.includes("'preview' not 'production'"));
    expect(previewHint).toBeDefined();
  });

  it("standard hints always present", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = makeDeployment("dpl1");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/projects/my-app"))
        return proj;
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [] };
      if (typeof url === "string" && url.includes("/feature-flags"))
        return [];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints[0]).toContain("SYNCED = project config");
    expect(result.hints[1]).toContain("DRIFTED = project config and deployment runtime");
    expect(result.hints[2]).toContain("DEPLOYMENT_MISSING =");
    expect(result.hints[3]).toContain("PROJECT_MISSING =");
  });

  it("deployment context section shows project and deployment info", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = makeDeployment("dpl1");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/projects/my-app"))
        return proj;
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [] };
      if (typeof url === "string" && url.includes("/feature-flags"))
        return [];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Deployment Context");
    expect(result.content).toContain("Project: my-app (p1)");
    expect(result.content).toContain("Framework: next");
    expect(result.content).toContain("State: READY");
    expect(result.content).toContain("Target: production");
  });

  it("flag matrix table headers are correct", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = makeDeployment("dpl1");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/projects/my-app"))
        return proj;
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [{ slug: "f1", enabled: true }] };
      if (typeof url === "string" && url.includes("/feature-flags"))
        return [{ slug: "f1", enabled: true }];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Flag State Matrix");
    expect(result.content).toContain("Flag Slug");
    expect(result.content).toContain("Project Config");
    expect(result.content).toContain("Deployment Runtime");
    expect(result.content).toContain("Sync Status");
  });

  it("drift summary section shows counts", async () => {
    const proj = makeProject("p1", "my-app");
    const deploy = makeDeployment("dpl1");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v1/projects/my-app"))
        return proj;
      if (typeof url === "string" && url.includes("/v13/deployments"))
        return deploy;
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [{ slug: "a", enabled: true }, { slug: "b", enabled: false }] };
      if (typeof url === "string" && url.includes("/feature-flags"))
        return [{ slug: "a", enabled: true }, { slug: "b", enabled: true }];
      return {};
    });
    const result = await featureFlagDeploymentStateHandler(
      { project_id_or_name: "my-app", deployment_id: "dpl1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Drift Summary");
    expect(result.content).toContain("Drifted: 1");
    expect(result.content).toContain("Total Flags: 2");
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  8. tl_firewall_bypass_audit
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_firewall_bypass_audit", () => {
  function makeBypass(id: string, ip: string, action = "allow") {
    return { id, ip, action, notes: `note-${id}` };
  }
  function makeRule(name: string, action: string, ip: string, active = true) {
    return { name, action, active, conditions: [{ type: "ip", value: ip }] };
  }

  it("validates team_id is required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      firewallBypassAuditHandler({ team_id: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("HIGH risk when bypass overrides multiple blocking rules", async () => {
    const bypass = makeBypass("b1", "10.0.0.1");
    const rule1 = makeRule("r1", "block", "10.0.0.1");
    const rule2 = makeRule("r2", "deny", "10.0.0.1");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [bypass];
      if (typeof url === "string" && url.includes("/config/active")) return { rules: [rule1, rule2] };
      if (typeof url === "string" && url.includes("/attack-status"))
        return { enabled: true, attackModeActive: false, updatedAt: "2025-01-01" };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## High Risk Bypasses");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("10.0.0.1");
    expect(result.content).toContain("1 high-risk");
    const highHint = result.hints.find((h) => h.includes("immediate security review"));
    expect(highHint).toBeDefined();
  });

  it("MEDIUM risk when bypass overrides exactly 1 blocking rule", async () => {
    const bypass = makeBypass("b1", "10.0.0.2");
    const rule = makeRule("r1", "block", "10.0.0.2");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [bypass];
      if (typeof url === "string" && url.includes("/config/active")) return { rules: [rule] };
      if (typeof url === "string" && url.includes("/attack-status"))
        return { enabled: true, attackModeActive: false };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Medium Risk Bypasses");
    expect(result.content).toContain("MEDIUM");
    expect(result.content).toContain("1 medium-risk");
  });

  it("ORPHANED bypass with LOW risk when no matching rules", async () => {
    const bypass = makeBypass("b1", "192.168.1.1");
    const rule = makeRule("r1", "block", "10.0.0.0"); // different IP
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [bypass];
      if (typeof url === "string" && url.includes("/config/active")) return { rules: [rule] };
      if (typeof url === "string" && url.includes("/attack-status"))
        return { enabled: true, attackModeActive: false };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Orphaned Bypass Entries");
    expect(result.content).toContain("1 orphaned");
    const orphanHint = result.hints.find((h) => h.includes("candidates for removal"));
    expect(orphanHint).toBeDefined();
  });

  it("sorts by risk: HIGH first, then MEDIUM, then LOW", async () => {
    const b1 = makeBypass("b-high", "1.1.1.1");
    const b2 = makeBypass("b-low", "9.9.9.9");
    const r1 = makeRule("r1", "block", "1.1.1.1");
    const r2 = makeRule("r2", "deny", "1.1.1.1"); // 2 matches => HIGH
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [b2, b1];
      if (typeof url === "string" && url.includes("/config/active")) return { rules: [r1, r2] };
      if (typeof url === "string" && url.includes("/attack-status"))
        return { enabled: true, attackModeActive: false };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const highIdx = result.content.indexOf("b-high");
    const lowIdx = result.content.indexOf("b-low");
    expect(highIdx).toBeLessThan(lowIdx);
  });

  it("filters by rule_action_filter", async () => {
    const bypass = makeBypass("b1", "10.0.0.1");
    const blockRule = makeRule("r-block", "block", "10.0.0.1");
    const denyRule = makeRule("r-deny", "deny", "10.0.0.1");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [bypass];
      if (typeof url === "string" && url.includes("/config/active")) return { rules: [blockRule, denyRule] };
      if (typeof url === "string" && url.includes("/attack-status"))
        return { enabled: true, attackModeActive: false };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1", rule_action_filter: "block" },
      ctx,
    );
    assertToolResult(result);
    // Only 1 matched rule (block, not deny) => MEDIUM, not HIGH
    expect(result.content).toContain("MEDIUM");
  });

  it("firewall disabled hint not emitted when enabled state is unknown", async () => {
    // attack-status endpoint does not expose firewallEnabled — always null
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/config/active")) return { rules: [] };
      if (typeof url === "string" && url.includes("/attack-status"))
        return { enabled: false, attackModeActive: false };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    // firewallEnabled is always null from attack-status (doesn't expose firewall enabled state)
    // so the "Firewall is currently DISABLED" hint never fires
    const disabledHint = result.hints.find((h) => h.includes("Firewall is currently DISABLED"));
    expect(disabledHint).toBeUndefined();
  });

  it("attack mode active hint", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      if (typeof url === "string" && url.includes("/firewall"))
        return { enabled: true, attackModeActive: true };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const attackHint = result.hints.find((h) => h.includes("Attack mode is currently ACTIVE"));
    expect(attackHint).toBeDefined();
  });

  it("no bypasses hint when list is empty", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      if (typeof url === "string" && url.includes("/firewall"))
        return { enabled: true, attackModeActive: false };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const cleanHint = result.hints.find((h) => h.includes("bypass list is clean"));
    expect(cleanHint).toBeDefined();
  });

  it("standard hints always present", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      if (typeof url === "string" && url.includes("/firewall"))
        return { enabled: true, attackModeActive: false };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints[0]).toContain("Bypass entries override active blocking rules");
    expect(result.hints[1]).toContain("Orphaned bypass entries");
    expect(result.hints[2]).toContain("No creation timestamp");
    expect(result.hints[3]).toContain("CIDR overlap detection");
  });

  it("excludes inactive rules from blocking rule count", async () => {
    const bypass = makeBypass("b1", "10.0.0.1");
    const activeRule = makeRule("r-active", "block", "10.0.0.1", true);
    const inactiveRule = makeRule("r-inactive", "block", "10.0.0.1", false);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [bypass];
      if (typeof url === "string" && url.includes("/config/active")) return { rules: [activeRule, inactiveRule] };
      if (typeof url === "string" && url.includes("/attack-status"))
        return { enabled: true, attackModeActive: false };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Active Blocking Rules: 1");
  });

  it("excludes non-blocking actions (allow) from blocking rules", async () => {
    const bypass = makeBypass("b1", "10.0.0.1");
    const allowRule = makeRule("r-allow", "allow", "10.0.0.1", true);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [bypass];
      if (typeof url === "string" && url.includes("/rules")) return [allowRule];
      if (typeof url === "string" && url.includes("/firewall"))
        return { enabled: true, attackModeActive: false };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Active Blocking Rules: 0");
    expect(result.content).toContain("Orphaned Bypass Entries");
    expect(result.content).toContain("LOW");
  });

  it("audit summary section includes all KV fields", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      if (typeof url === "string" && url.includes("/firewall"))
        return { enabled: true, attackModeActive: false, updatedAt: "2025-06-01" };
      return {};
    });
    const result = await firewallBypassAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Audit Summary");
    expect(result.content).toContain("Firewall Enabled:");
    expect(result.content).toContain("Attack Mode Active:");
    expect(result.content).toContain("Last Updated:");
    expect(result.content).toContain("Total Bypasses:");
    expect(result.content).toContain("High Risk:");
    expect(result.content).toContain("Medium Risk:");
    expect(result.content).toContain("Orphaned:");
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  9. tl_firewall_incident_state
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_firewall_incident_state", () => {
  function makeAttackStatus(enabled: boolean) {
    return { enabled, enabledAt: enabled ? "2025-06-01T00:00:00Z" : null, disabledAt: enabled ? null : "2025-06-02T00:00:00Z" };
  }
  function makeFirewallConfig(id: string, enabled = true) {
    return { id, firewallEnabled: enabled, managedRulesetEnabled: true, updatedAt: "2025-06-01" };
  }
  function makeBypass(ip: string) {
    return { ip, action: "allow", note: `bypass for ${ip}`, createdAt: "2025-06-01T10:00:00Z" };
  }
  function makeRule(name: string, action: string, active = true) {
    return { name, action, condition: "ip=10.0.0.1", active };
  }

  it("validates team_id is required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      firewallIncidentStateHandler({ team_id: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("incident mode detected when attack mode enabled", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(true);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("mode: incident");
    expect(result.content).toContain("Attack Mode: ACTIVE");
    expect(result.content).toContain("Enabled At:");
    const attackHint = result.hints.find((h) => h.includes("DDoS attack mode is currently ACTIVE"));
    expect(attackHint).toBeDefined();
  });

  it("normalization mode detected when attack mode disabled", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(false);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("mode: normalization");
    expect(result.content).toContain("Attack Mode: INACTIVE");
    const normHint = result.hints.find((h) => h.includes("Disable attack mode if still enabled"));
    // In normalization mode, actions are about cleanup
    const cleanupHint = result.hints.find((h) => h.includes("pre-incident baseline"));
    expect(cleanupHint).toBeDefined();
  });

  it("explicit mode=incident overrides auto-detection", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(false);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1", mode: "incident" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("mode: incident");
    // Hint about attack mode not active but incident requested
    const mismatchHint = result.hints.find((h) => h.includes("not currently active but 'incident' mode was explicitly requested"));
    expect(mismatchHint).toBeDefined();
  });

  it("displays active rules and bypass entries", async () => {
    const rule = makeRule("Block Bots", "block");
    const bypass = makeBypass("10.0.0.5");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(true);
      if (typeof url === "string" && url.includes("/config/active"))
        return { ...makeFirewallConfig("fw1"), rules: [rule, makeRule("Inactive", "block", false)] };
      if (typeof url === "string" && url.includes("/bypass")) return [bypass];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Active Firewall Rules");
    expect(result.content).toContain("Block Bots");
    expect(result.content).toContain("## Bypass Entries");
    expect(result.content).toContain("10.0.0.5");
    expect(result.content).toContain("Active Rule Count: 1"); // only active ones
  });

  it("recommended actions for incident mode", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(true);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Recommended Actions");
    expect(result.content).toContain("Verify DDoS attack mode");
    expect(result.content).toContain("Document any bypass entries");
  });

  it("recommended actions for normalization mode", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(false);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Recommended Actions");
    expect(result.content).toContain("Disable attack mode");
    expect(result.content).toContain("Review all bypass entries");
    expect(result.content).toContain("pre-incident configuration baseline");
  });

  it("high bypass count hint when > 10 bypasses", async () => {
    const bypasses = Array.from({ length: 12 }, (_, i) => makeBypass(`10.0.0.${i}`));
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(true);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      if (typeof url === "string" && url.includes("/bypass")) return bypasses;
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const highCountHint = result.hints.find((h) => h.includes("12 bypass entries present"));
    expect(highCountHint).toBeDefined();
    expect(highCountHint).toContain("high count");
  });

  it("standard hints always present", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(false);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints[0]).toContain("POST /v1/security/attack-mode");
    expect(result.hints[1]).toContain("Bypass entries persist after attack mode");
    expect(result.hints[2]).toContain("Firewall rules with action 'block' or 'challenge'");
  });

  it("graceful degradation when bypass/rules APIs fail", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(false);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      throw new Error("API fail");
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const degradedHint = result.hints.find((h) => h.includes("API(s) unavailable"));
    expect(degradedHint).toBeDefined();
  });

  it("firewallEnabled falls back to enabled field", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(false);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return { id: "fw1", enabled: true, managedRulesetEnabled: false };
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Firewall Enabled: true");
  });

  it("bypass entries are sorted by createdAt descending", async () => {
    const b1 = { ip: "1.1.1.1", action: "allow", note: "", createdAt: "2025-01-01T00:00:00Z" };
    const b2 = { ip: "2.2.2.2", action: "allow", note: "", createdAt: "2025-06-15T00:00:00Z" };
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(false);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      if (typeof url === "string" && url.includes("/bypass")) return [b1, b2]; // b1 first in array
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const idx1 = result.content.indexOf("2.2.2.2");
    const idx2 = result.content.indexOf("1.1.1.1");
    expect(idx1).toBeLessThan(idx2);
  });

  it("context line shows team_id and detected mode", async () => {
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/attack-status")) return makeAttackStatus(true);
      if (typeof url === "string" && url.includes("/firewall") && !url.includes("/bypass") && !url.includes("/rules") && !url.includes("/attack"))
        return makeFirewallConfig("fw1");
      if (typeof url === "string" && url.includes("/bypass")) return [];
      if (typeof url === "string" && url.includes("/rules")) return [];
      return {};
    });
    const result = await firewallIncidentStateHandler(
      { team_id: "team_xyz" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("team team_xyz");
    expect(result.content).toContain("mode: incident");
    expect(result.content).toContain("attack mode: enabled");
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 10. tl_flag_stale_audit
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("tl_flag_stale_audit", () => {
  const OLD_DATE = "2020-01-01T00:00:00Z";
  const RECENT_DATE = new Date(Date.now() - 10 * 86400000).toISOString();

  function makeProject(id: string, name: string) {
    return { id, name };
  }
  function makeFlag(id: string, slug: string, enabled = true, createdAt = OLD_DATE) {
    return { id, slug, enabled, createdAt, projectId: "p1" };
  }

  it("validates team_id is required", async () => {
    const ctx = mockCtx(() => ({}));
    await expect(
      flagStaleAuditHandler({ team_id: "" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("throws noDataError when no projects found", async () => {
    const ctx = mockCtx(() => ({ projects: [] }));
    await expect(
      flagStaleAuditHandler({ team_id: "team1" }, ctx),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("identifies stale flags based on threshold", async () => {
    const proj = makeProject("p1", "my-app");
    const staleFlag = makeFlag("f1", "old-feature", true, OLD_DATE);
    const freshFlag = makeFlag("f2", "new-feature", true, RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [staleFlag, freshFlag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Found 1 stale flags");
    expect(result.content).toContain("old-feature");
    expect(result.content).not.toContain("new-feature");
  });

  it("sorts stale flags by ageDays DESC then slug ASC", async () => {
    const proj = makeProject("p1", "my-app");
    const flagA = makeFlag("f1", "zebra", true, "2019-01-01T00:00:00Z"); // older
    const flagB = makeFlag("f2", "alpha", true, "2021-01-01T00:00:00Z"); // younger
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [flagB, flagA] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const zebraIdx = result.content.indexOf("zebra");
    const alphaIdx = result.content.indexOf("alpha");
    expect(zebraIdx).toBeLessThan(alphaIdx); // older first
  });

  it("excludes disabled flags by default", async () => {
    const proj = makeProject("p1", "my-app");
    const disabledFlag = makeFlag("f1", "disabled-old", false, OLD_DATE);
    const enabledFlag = makeFlag("f2", "enabled-old", true, OLD_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [disabledFlag, enabledFlag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Found 1 stale flags");
    expect(result.content).toContain("enabled-old");
    // Disabled flag should NOT appear in stale candidates table
    const disabledInCandidates = result.content.indexOf("disabled-old");
    // It may appear in project summary but not as a stale candidate
    expect(result.content).toContain("enabled-old");
  });

  it("includes disabled flags when include_disabled=true", async () => {
    const proj = makeProject("p1", "my-app");
    const disabledFlag = makeFlag("f1", "disabled-old", false, OLD_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [disabledFlag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1", include_disabled: true },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("disabled-old");
    expect(result.content).toContain("false"); // enabled column
  });

  it("project summary shows stale ratio", async () => {
    const proj = makeProject("p1", "my-app");
    const staleFlag = makeFlag("f1", "stale", true, OLD_DATE);
    const freshFlag = makeFlag("f2", "fresh", true, RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [staleFlag, freshFlag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Project Stale Flag Summary");
    expect(result.content).toContain("Stale Flags");
    expect(result.content).toContain("Total Flags");
    expect(result.content).toContain("Stale %");
    expect(result.content).toContain("50%"); // 1 of 2 stale
  });

  it("no stale flags hint when none found", async () => {
    const proj = makeProject("p1", "my-app");
    const freshFlag = makeFlag("f1", "fresh", true, RECENT_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [freshFlag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const noStaleHint = result.hints.find((h) => h.includes("No stale flags found"));
    expect(noStaleHint).toBeDefined();
    expect(noStaleHint).toContain("lowering the threshold");
  });

  it("high stale count hint when > 50", async () => {
    const proj = makeProject("p1", "my-app");
    const flags = Array.from({ length: 55 }, (_, i) =>
      makeFlag(`f${i}`, `flag-${i}`, true, OLD_DATE),
    );
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const bigCountHint = result.hints.find((h) => h.includes("55 stale flags found"));
    expect(bigCountHint).toBeDefined();
    expect(bigCountHint).toContain("run cleanup in batches");
  });

  it("project limit reached hint", async () => {
    const projects = Array.from({ length: 100 }, (_, i) =>
      makeProject(`p${i}`, `proj-${i}`),
    );
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    const limitHint = result.hints.find((h) => h.includes("Scanned 100 projects"));
    expect(limitHint).toBeDefined();
    expect(limitHint).toContain("Increase project_limit");
  });

  it("enriches flags with analytics evaluation count", async () => {
    const proj = makeProject("p1", "my-app");
    const flag = makeFlag("f1", "measured-flag", true, OLD_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: "2025-05-01", description: "A feature flag" };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [flag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [{ flagId: "f1", evaluationCount: 42, lastEvaluatedAt: "2025-06-01" }] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("42"); // eval count
    expect(result.content).toContain("2025-05-01"); // last updated from detail
  });

  it("standard hints always present", async () => {
    const proj = makeProject("p1", "my-app");
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.hints[0]).toContain("Flag age is computed from createdAt");
    expect(result.hints[1]).toContain("Disabled flags that are also stale are safe to remove");
    expect(result.hints[2]).toContain("high evaluationCount despite old age");
  });

  it("context line shows stale count, project count, and threshold", async () => {
    const proj = makeProject("p1", "my-app");
    const flag = makeFlag("f1", "stale", true, OLD_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [flag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1", stale_days_threshold: 60 },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("Found 1 stale flags across 1 projects (threshold: 60 days)");
  });

  it("filters projects by project_ids", async () => {
    const proj1 = makeProject("p1", "included");
    const proj2 = makeProject("p2", "excluded");
    const flag = makeFlag("f1", "stale-flag", true, OLD_DATE);
    flag.projectId = "p1";
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj1, proj2] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [flag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1", project_ids: ["p1"] },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("across 1 projects");
  });

  it("handles flags response with items field instead of flags", async () => {
    const proj = makeProject("p1", "my-app");
    const flag = makeFlag("f1", "item-flag", true, OLD_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { items: [flag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("item-flag");
  });

  it("stale flag candidates table has correct headers", async () => {
    const proj = makeProject("p1", "my-app");
    const flag = makeFlag("f1", "stale", true, OLD_DATE);
    const ctx = mockCtx((url: unknown) => {
      if (typeof url === "string" && url.includes("/v9/projects"))
        return { projects: [proj] };
      if (typeof url === "string" && url.includes("/feature-flags/flags/"))
        return { updatedAt: null, description: null };
      if (typeof url === "string" && url.includes("/feature-flags/flags"))
        return { flags: [flag] };
      if (typeof url === "string" && url.includes("/analytics"))
        return { flagEvaluations: [] };
      return {};
    });
    const result = await flagStaleAuditHandler(
      { team_id: "team1" },
      ctx,
    );
    assertToolResult(result);
    expect(result.content).toContain("## Stale Flag Candidates");
    expect(result.content).toContain("Project");
    expect(result.content).toContain("Flag Slug");
    expect(result.content).toContain("Age (days)");
    expect(result.content).toContain("Enabled");
    expect(result.content).toContain("Last Updated");
    expect(result.content).toContain("Eval Count");
    expect(result.content).toContain("Last Evaluated");
  });
});
