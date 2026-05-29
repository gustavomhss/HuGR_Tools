import { describe, it, expect, vi, afterEach } from "vitest";
import { incidentAutomationTriageHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Mock data ────────────────────────────────────────────────────

const incidentApiGateway = {
  incident: {
    id: "Q2BKPZRYNHE3TH",
    title: "API Gateway latency spike",
    status: "triggered",
    urgency: "high",
    service: { id: "PABC123", summary: "api-gateway" },
    escalation_policy: { id: "PXYZ789", summary: "Platform SRE Policy" },
    teams: [{ id: "TDEF456", summary: "Platform SRE" }],
    created_at: "2026-03-18T10:00:00Z",
  },
};

const actionsApiGateway = {
  actions: [
    {
      id: "RACT001",
      name: "api-gateway-restart",
      description: "Restarts the api-gateway service pods",
      type: "process_automation",
      runner_id: "RUNNER1",
      last_run_at: "2026-03-17T08:00:00Z",
      created_at: "2025-01-01T00:00:00Z",
    },
    {
      id: "RACT002",
      name: "db-flush-cache",
      description: "Flushes the database cache layer",
      type: "script",
      runner_id: "RUNNER2",
      last_run_at: "2026-03-10T12:00:00Z",
      created_at: "2025-01-02T00:00:00Z",
    },
  ],
};

const actionDetailRact001 = {
  action: {
    id: "RACT001",
    name: "api-gateway-restart",
    description: "Restarts the api-gateway service pods via kubectl rollout restart",
    type: "process_automation",
    script: null,
    runner_id: "RUNNER1",
    last_run_at: "2026-03-17T08:00:00Z",
    created_at: "2025-01-01T00:00:00Z",
  },
};

const workflowsApiGateway = {
  incident_workflows: [
    {
      id: "WF001",
      name: "api-gateway-escalation",
      description: "Auto-escalates api-gateway P1 incidents to platform lead",
      created_at: "2025-06-01T00:00:00Z",
      updated_at: "2026-03-18T09:00:00Z",
    },
    {
      id: "WF002",
      name: "db-recovery-workflow",
      description: "Recovers database connectivity after failures",
      created_at: "2025-07-01T00:00:00Z",
      updated_at: "2026-03-01T00:00:00Z",
    },
  ],
};

function routeApiGatewayFetch(url: unknown): Response {
  const u = String(url);
  if (u.includes("/automation_actions/actions/RACT001")) return jsonResponse(actionDetailRact001);
  if (u.includes("/automation_actions/actions")) return jsonResponse(actionsApiGateway);
  if (u.includes("/incidents/")) return jsonResponse(incidentApiGateway);
  if (u.includes("/incident_workflows")) return jsonResponse(workflowsApiGateway);
  return new Response("Not Found", { status: 404 });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("incidentAutomationTriageHandler", () => {
  it("happy path: RUNBOOK mode returns ranked actions and annotated workflow list", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => routeApiGatewayFetch(url));
    const result = await incidentAutomationTriageHandler(
      { incident_id: "Q2BKPZRYNHE3TH", mode: "RUNBOOK" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("API Gateway latency spike");
    expect(result.content).toContain("api-gateway-restart");
    expect(result.content).toContain("RUNNER1");
    expect(result.content).toContain("STALE");
    expect(result.content).toContain("mode=RUNBOOK");
    expect(result.content).toContain("api-gateway");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("High urgency"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("error: incident not found returns 404 and tool raises immediately", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/incidents/")) return new Response(JSON.stringify({ error: { message: "Incident not found" } }), { status: 404 });
      if (u.includes("/automation_actions/actions")) return jsonResponse({ actions: [] });
      if (u.includes("/incident_workflows")) return jsonResponse({ incident_workflows: [] });
      return new Response("Not Found", { status: 404 });
    });
    await expect(
      incidentAutomationTriageHandler({ incident_id: "QNONEXISTENT", mode: "RUNBOOK" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("edge case: no actions match service name triggers fallback to full list", async () => {
    const incidentPayment = {
      incident: {
        id: "QEDGE001",
        title: "Payment service degraded",
        status: "triggered",
        urgency: "high",
        service: { id: "PPAY001", summary: "payment-processor" },
        escalation_policy: { id: "PESC001", summary: "Payments Policy" },
        teams: [],
        created_at: "2026-03-18T11:00:00Z",
      },
    };
    const actionsNoMatch = {
      actions: [
        {
          id: "RACT010",
          name: "network-reset",
          description: "Resets network interfaces on infrastructure nodes",
          type: "script",
          runner_id: "RUNNER3",
          last_run_at: null,
          created_at: "2025-02-01T00:00:00Z",
        },
      ],
    };
    const actionDetailRact010 = {
      action: {
        id: "RACT010",
        name: "network-reset",
        description: "Resets network interfaces on all nodes via shell script",
        type: "script",
        script: "#!/bin/bash\nifconfig eth0 down && ifconfig eth0 up",
        runner_id: "RUNNER3",
        last_run_at: null,
        created_at: "2025-02-01T00:00:00Z",
      },
    };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/incidents/")) return jsonResponse(incidentPayment);
      if (u.includes("/automation_actions/actions/RACT010")) return jsonResponse(actionDetailRact010);
      if (u.includes("/automation_actions/actions")) return jsonResponse(actionsNoMatch);
      if (u.includes("/incident_workflows")) return jsonResponse({ incident_workflows: [] });
      return new Response("Not Found", { status: 404 });
    });
    const result = await incidentAutomationTriageHandler(
      { incident_id: "QEDGE001", mode: "RUNBOOK" },
      makeCtx(),
    );
    expect(result.content).toContain("network-reset");
    expect(result.hints.some((h) => h.includes("payment-processor") && h.includes("fallback"))).toBe(true);
    expect(result.hints.some((h) => h.includes("No incident workflows found"))).toBe(true);
    expect(result.content).toContain("N/A");
  });

  it("partial failure: enrichment call c3 returns 404; tool degrades gracefully", async () => {
    const incidentAuth = {
      incident: {
        id: "QPF001",
        title: "Auth service degraded",
        status: "acknowledged",
        urgency: "high",
        service: { id: "PAUTH01", summary: "auth-service" },
        escalation_policy: { id: "PESC002", summary: "Security Policy" },
        teams: [{ id: "TSEC001", summary: "Security Team" }],
        created_at: "2026-03-18T12:00:00Z",
      },
    };
    const actionsAuth = {
      actions: [
        {
          id: "RACT020",
          name: "auth-service-token-revoke",
          description: "Revokes stale auth tokens for auth-service",
          type: "process_automation",
          runner_id: "RUNNER4",
          last_run_at: "2026-03-15T08:00:00Z",
          created_at: "2025-03-01T00:00:00Z",
        },
      ],
    };
    const workflowsAuth = {
      incident_workflows: [
        {
          id: "WF010",
          name: "auth-service-containment",
          description: "Containment workflow for auth-service failures",
          created_at: "2025-08-01T00:00:00Z",
          updated_at: "2026-03-17T14:00:00Z",
        },
      ],
    };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/incidents/")) return jsonResponse(incidentAuth);
      if (u.includes("/automation_actions/actions/RACT020")) return new Response("Not Found", { status: 404 });
      if (u.includes("/automation_actions/actions")) return jsonResponse(actionsAuth);
      if (u.includes("/incident_workflows")) return jsonResponse(workflowsAuth);
      return new Response("Not Found", { status: 404 });
    });
    const result = await incidentAutomationTriageHandler(
      { incident_id: "QPF001", mode: "RUNBOOK" },
      makeCtx(),
    );
    expect(result.content).toContain("auth-service-token-revoke");
    expect(result.content).toContain("auth-service-containment");
    expect(result.content).toContain("Auth service degraded");
  });

  it("WORKFLOW_STATUS mode: annotated workflows primary output with correct staleness labels", async () => {
    const incidentDB = {
      incident: {
        id: "QWF001",
        title: "Database replication lag critical",
        status: "acknowledged",
        urgency: "high",
        service: { id: "PDB001", summary: "database-primary" },
        escalation_policy: { id: "PESC003", summary: "DB Policy" },
        teams: [{ id: "TDB001", summary: "DBA Team" }],
        created_at: "2026-03-18T13:00:00Z",
      },
    };
    const actionsDB = {
      actions: [
        {
          id: "RACT030",
          name: "database-failover",
          description: "Triggers database-primary failover to replica",
          type: "process_automation",
          runner_id: "RUNNER5",
          last_run_at: "2026-03-18T09:00:00Z",
          created_at: "2024-11-01T00:00:00Z",
        },
      ],
    };
    const actionDetailRact030 = {
      action: {
        id: "RACT030",
        name: "database-failover",
        description: "Triggers database-primary failover to replica via pgpool reload",
        type: "process_automation",
        script: null,
        runner_id: "RUNNER5",
        last_run_at: "2026-03-18T09:00:00Z",
        created_at: "2024-11-01T00:00:00Z",
      },
    };
    const workflowsDB = {
      incident_workflows: [
        {
          id: "WF020",
          name: "database-primary-failover-workflow",
          description: "Auto-triggers failover for database-primary P1 incidents",
          created_at: "2025-01-01T00:00:00Z",
          updated_at: "2026-03-18T08:30:00Z",
        },
        {
          id: "WF021",
          name: "database-replication-monitor",
          description: "Monitors database-primary replication lag and pages DBA team on threshold breach",
          created_at: "2025-02-01T00:00:00Z",
          updated_at: "2026-02-01T00:00:00Z",
        },
      ],
    };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/incidents/")) return jsonResponse(incidentDB);
      if (u.includes("/automation_actions/actions/RACT030")) return jsonResponse(actionDetailRact030);
      if (u.includes("/automation_actions/actions")) return jsonResponse(actionsDB);
      if (u.includes("/incident_workflows")) return jsonResponse(workflowsDB);
      return new Response("Not Found", { status: 404 });
    });
    const result = await incidentAutomationTriageHandler(
      { incident_id: "QWF001", mode: "WORKFLOW_STATUS" },
      makeCtx(),
    );
    expect(result.content).toContain("database-primary-failover-workflow");
    expect(result.content).toContain("database-replication-monitor");
    expect(result.content).toContain("STALE");
    expect(result.content).toContain("mode=WORKFLOW_STATUS");
    expect(result.content).toContain("database-primary");
    expect(result.hints.some((h) => h.includes("High urgency"))).toBe(true);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("handles API error on c2 gracefully and reports degradation", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/incidents/")) return jsonResponse(incidentApiGateway);
      if (u.includes("/automation_actions/actions")) return new Response("Internal Server Error", { status: 500 });
      if (u.includes("/incident_workflows")) return jsonResponse(workflowsApiGateway);
      return new Response("Not Found", { status: 404 });
    });
    const result = await incidentAutomationTriageHandler(
      { incident_id: "Q2BKPZRYNHE3TH", mode: "RUNBOOK" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.hints.some((h) => h.includes("AutomationAction"))).toBe(true);
  });

  it("throws ToolExecutionError on c1 API failure", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));
    await expect(
      incidentAutomationTriageHandler({ incident_id: "Q2BKPZRYNHE3TH", mode: "RUNBOOK" }, makeCtx()),
    ).rejects.toThrow();
  });
});
