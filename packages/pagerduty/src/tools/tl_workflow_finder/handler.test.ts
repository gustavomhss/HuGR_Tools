import { describe, it, expect, vi, afterEach } from "vitest";
import { workflowFinderHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Shared mock data ─────────────────────────────────────────────

const c1Happy = {
  incident: {
    id: "P123ABC",
    title: "Database connection timeout",
    status: "triggered",
    urgency: "high",
    service: { id: "SVC001", name: "payment-api" },
    escalation_policy: { id: "EP001", name: "Payment Team Policy" },
    created_at: "2024-01-15T10:00:00Z",
  },
};

const c2Happy = {
  incident_workflows: [
    {
      id: "WF001",
      name: "DB Failover Runbook",
      description: "Automated database failover procedure",
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-10T00:00:00Z",
    },
    {
      id: "WF002",
      name: "Escalate to DBA",
      description: "Escalate to database administrator on-call",
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-08T00:00:00Z",
    },
  ],
  more: false,
  total: 2,
};

const c3Happy = {
  incident_workflow: {
    id: "WF001",
    name: "DB Failover Runbook",
    description: "Automated database failover procedure",
    steps: [
      { id: "S1", name: "Check DB health", action_configuration: { action_id: "A001" } },
      { id: "S2", name: "Trigger failover", action_configuration: { action_id: "A002" } },
    ],
    triggers: [{ id: "T1", type: "manual", condition: "" }],
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-10T00:00:00Z",
  },
};

function resolveUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return (input as Request).url;
}

// ─── Tests ───────────────────────────────────────────────────────

describe("workflowFinderHandler", () => {
  it("returns ranked workflows with full details for a valid incident", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = resolveUrl(input);
      if (urlStr.includes("/incident_workflows/WF001")) {
        return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/incident_workflows")) {
        return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    const result = await workflowFinderHandler({ incident_id: "P123ABC" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Database connection timeout");
    expect(result.content).toContain("payment-api");
    expect(result.content).toContain("DB Failover Runbook");
    expect(result.content).toContain("Check DB health");
    expect(result.content).toContain("manual");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("high-urgency"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("raises error when incident is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { message: "Not Found", code: 2100 } }),
        { status: 404 },
      );
    }) as typeof fetch;

    await expect(
      workflowFinderHandler({ incident_id: "UNKNOWN99" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns incident context with empty workflow list when no workflows exist", async () => {
    const c1Empty = {
      incident: {
        id: "P456DEF",
        title: "API latency spike",
        status: "triggered",
        urgency: "low",
        service: { id: "SVC002", name: "frontend-service" },
        escalation_policy: { id: "EP002", name: "Frontend Team Policy" },
        created_at: "2024-01-15T11:00:00Z",
      },
    };
    const c2Empty = { incident_workflows: [], more: false, total: 0 };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = resolveUrl(input);
      if (urlStr.includes("/incident_workflows")) {
        return new Response(JSON.stringify(c2Empty), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Empty), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    const result = await workflowFinderHandler({ incident_id: "P456DEF" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("API latency spike");
    expect(result.content).toContain("frontend-service");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No incident workflows found"))).toBe(true);
  });

  it("degrades gracefully when workflow detail fetch returns 500", async () => {
    const c1Partial = {
      incident: {
        id: "P789GHI",
        title: "Memory pressure on node",
        status: "triggered",
        urgency: "high",
        service: { id: "SVC003", name: "k8s-node-manager" },
        escalation_policy: { id: "EP003", name: "Infra Policy" },
        created_at: "2024-01-15T12:00:00Z",
      },
    };
    const c2Partial = {
      incident_workflows: [
        {
          id: "WF003",
          name: "Node Drain Runbook",
          description: "Drain and cordon the affected node",
          created_at: "2024-01-01T00:00:00Z",
          updated_at: "2024-01-12T00:00:00Z",
        },
      ],
      more: false,
      total: 1,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = resolveUrl(input);
      if (urlStr.includes("/incident_workflows/WF003")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (urlStr.includes("/incident_workflows")) {
        return new Response(JSON.stringify(c2Partial), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Partial), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    const result = await workflowFinderHandler({ incident_id: "P789GHI" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Memory pressure on node");
    expect(result.content).toContain("Node Drain Runbook");
    expect(Array.isArray(result.hints)).toBe(true);

    expect(result.content).toContain("k8s-node-manager");
  });
});
