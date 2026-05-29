import { describe, it, expect, vi, afterEach } from "vitest";
import { performanceReportHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ─── Mock helpers ─────────────────────────────────────────────────

function ok(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function err(status: number): Response {
  return new Response(JSON.stringify({ error: { message: "Error", code: status } }), { status });
}

interface PerfMocks {
  c1?: unknown;
  c1Status?: number;
  c2?: unknown;
  c2Status?: number;
  c3?: unknown;
  c3Status?: number;
  c4?: unknown;
  c4Status?: number;
  c5?: unknown;
  c5Status?: number;
  c6?: unknown;
  c6Status?: number;
  c7?: unknown;
  c7Status?: number;
}

function mockPerfEndpoints(mocks: PerfMocks): typeof globalThis.fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/analytics/metrics/incidents/services")) {
      return mocks.c1Status
        ? err(mocks.c1Status)
        : ok(mocks.c1 ?? { data: [], aggregate_unit: "week" });
    }
    if (url.includes("/analytics/metrics/incidents/teams")) {
      return mocks.c2Status
        ? err(mocks.c2Status)
        : ok(mocks.c2 ?? { data: [], aggregate_unit: "week" });
    }
    if (url.includes("/analytics/metrics/responders")) {
      return mocks.c3Status
        ? err(mocks.c3Status)
        : ok(mocks.c3 ?? { data: [], aggregate_unit: "week" });
    }
    if (url.includes("/escalation_policies")) {
      return mocks.c7Status ? err(mocks.c7Status) : ok(mocks.c7 ?? {});
    }
    if (url.includes("/incidents")) {
      return mocks.c4Status
        ? err(mocks.c4Status)
        : ok(mocks.c4 ?? { incidents: [], total: 0, more: false });
    }
    if (url.includes("/services")) {
      return mocks.c5Status
        ? err(mocks.c5Status)
        : ok(mocks.c5 ?? { services: [], total: 0, more: false });
    }
    if (url.includes("/teams")) {
      return mocks.c6Status
        ? err(mocks.c6Status)
        : ok(mocks.c6 ?? { teams: [], total: 0, more: false });
    }
    return err(404);
  }) as unknown as typeof globalThis.fetch;
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Fixtures ─────────────────────────────────────────────────────

const C1_DATA = {
  data: [
    {
      service_id: "SVC001",
      mean_time_to_resolve: 3600,
      mean_time_to_first_ack: 300,
      total_incident_count: 42,
    },
    {
      service_id: "SVC002",
      mean_time_to_resolve: 18000,
      mean_time_to_first_ack: 600,
      total_incident_count: 15,
    },
    {
      service_id: "SVC003",
      mean_time_to_resolve: 1800,
      mean_time_to_first_ack: 120,
      total_incident_count: 31,
    },
  ],
  aggregate_unit: "week",
};

const C2_DATA = {
  data: [
    {
      team_id: "TEAM001",
      mean_time_to_resolve: 3600,
      mean_time_to_first_ack: 300,
      total_incident_count: 60,
    },
    {
      team_id: "TEAM002",
      mean_time_to_resolve: 5400,
      mean_time_to_first_ack: 900,
      total_incident_count: 28,
    },
  ],
  aggregate_unit: "week",
};

const C3_DATA = {
  data: [
    {
      responder_id: "USR001",
      responder_name: "Alice",
      mean_time_to_resolve: 3600,
      mean_time_to_first_ack: 180,
      total_incident_count: 55,
    },
    {
      responder_id: "USR002",
      responder_name: "Bob",
      mean_time_to_resolve: 12000,
      mean_time_to_first_ack: 600,
      total_incident_count: 12,
    },
  ],
  aggregate_unit: "week",
};

const C4_DATA = {
  incidents: [
    {
      id: "INC001",
      title: "Disk full",
      status: "resolved",
      urgency: "high",
      created_at: "2024-01-15T10:00:00Z",
      service: { id: "SVC001", name: "Payments API" },
      teams: [{ id: "TEAM001" }],
    },
  ],
  total: 88,
  more: false,
};

const C5_DATA = {
  services: [
    { id: "SVC001", name: "Payments API", status: "active", escalation_policy: { id: "EP001" } },
    { id: "SVC002", name: "Auth Service", status: "active", escalation_policy: { id: "EP001" } },
    {
      id: "SVC003",
      name: "Notification Service",
      status: "active",
      escalation_policy: { id: "EP002" },
    },
  ],
  total: 3,
  more: false,
};

const C6_DATA = {
  teams: [
    { id: "TEAM001", name: "Platform Team", description: "" },
    { id: "TEAM002", name: "Infra Team", description: "" },
  ],
  total: 2,
  more: false,
};

const C7_DATA = {
  escalation_policy: {
    id: "EP001",
    name: "Platform Escalation Policy",
    description: "Default escalation for platform team",
    escalation_rules: [
      {
        escalation_delay_in_minutes: 30,
        targets: [{ id: "USR001", type: "user_reference", name: "Alice" }],
      },
    ],
    teams: [{ id: "TEAM001", name: "Platform Team" }],
    num_loops: 2,
  },
};

// ─── Tests ────────────────────────────────────────────────────────

describe("performanceReportHandler", () => {
  it("returns multi-dimensional performance report with outliers detected", async () => {
    globalThis.fetch = mockPerfEndpoints({
      c1: C1_DATA,
      c2: C2_DATA,
      c3: C3_DATA,
      c4: C4_DATA,
      c5: C5_DATA,
      c6: C6_DATA,
    });

    const result = await performanceReportHandler(
      {
        since: "2024-01-01T00:00:00Z",
        until: "2024-03-31T23:59:59Z",
        aggregate_unit: "week",
        limit: 25,
      },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Payments API");
    expect(result.content).toContain("Auth Service");
    expect(result.content).toContain("Notification Service");
    expect(result.content).toContain("Platform Team");
    expect(result.content).toContain("Infra Team");
    expect(result.content).toContain("Alice");
    expect(result.content).toContain("88 total incidents");
    expect(result.content).toContain("3 services");
    expect(result.content).toContain("2 teams");
    // SVC002 (Auth Service) mttr=18000s=300min — outlier since 18000 > 2*3600=7200
    expect(result.content).toContain("300");
    expect(Array.isArray(result.hints)).toBe(true);
    // outlierServiceCount should be 1 (SVC002)
    expect(result.hints.some((h) => h.includes("service(s) have MTTR exceeding 2x"))).toBe(true);
  });

  it("raises error when service metrics endpoint returns 500", async () => {
    globalThis.fetch = mockPerfEndpoints({
      c1Status: 500,
      c2: { data: [], aggregate_unit: "week" },
      c3: { data: [], aggregate_unit: "week" },
      c4: { incidents: [], total: 0, more: false },
      c5: { services: [], total: 0, more: false },
      c6: { teams: [], total: 0, more: false },
    });

    await expect(
      performanceReportHandler(
        { since: "2024-01-01T00:00:00Z", until: "2024-03-31T23:59:59Z" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles empty analytics data gracefully when no incidents exist in range", async () => {
    globalThis.fetch = mockPerfEndpoints({
      c1: { data: [], aggregate_unit: "week" },
      c2: { data: [], aggregate_unit: "week" },
      c3: { data: [], aggregate_unit: "week" },
      c4: { incidents: [], total: 0, more: false },
      c5: { services: [], total: 0, more: false },
      c6: { teams: [], total: 0, more: false },
    });

    const result = await performanceReportHandler(
      { since: "2024-06-01T00:00:00Z", until: "2024-06-02T00:00:00Z" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 services");
    expect(result.content).toContain("0 teams");
    expect(result.content).toContain("0 total incidents");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(
      result.hints.some((h) => h.includes("No incidents found for the specified time range")),
    ).toBe(true);
  });

  it("degrades gracefully when service and team enrichment calls fail", async () => {
    globalThis.fetch = mockPerfEndpoints({
      c1: {
        data: [
          {
            service_id: "SVC001",
            mean_time_to_resolve: 3600,
            mean_time_to_first_ack: 300,
            total_incident_count: 42,
          },
        ],
        aggregate_unit: "week",
      },
      c2: {
        data: [
          {
            team_id: "TEAM001",
            mean_time_to_resolve: 3600,
            mean_time_to_first_ack: 300,
            total_incident_count: 60,
          },
        ],
        aggregate_unit: "week",
      },
      c3: {
        data: [
          {
            responder_id: "USR001",
            responder_name: "Alice",
            mean_time_to_resolve: 3600,
            mean_time_to_first_ack: 180,
            total_incident_count: 55,
          },
        ],
        aggregate_unit: "week",
      },
      c4: { incidents: [], total: 42, more: false },
      c5Status: 500,
      c6Status: 500,
    });

    const result = await performanceReportHandler(
      { since: "2024-01-01T00:00:00Z", until: "2024-03-31T23:59:59Z" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    // Fallback: service_name = service_id when c5 unavailable
    expect(result.content).toContain("SVC001");
    // Fallback: team_name = team_id when c6 unavailable
    expect(result.content).toContain("TEAM001");
    expect(result.content).toContain("Alice");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("includes escalation policy details section when escalation_policy_id is provided", async () => {
    globalThis.fetch = mockPerfEndpoints({
      c1: {
        data: [
          {
            service_id: "SVC001",
            mean_time_to_resolve: 3600,
            mean_time_to_first_ack: 300,
            total_incident_count: 10,
          },
        ],
        aggregate_unit: "week",
      },
      c2: {
        data: [
          {
            team_id: "TEAM001",
            mean_time_to_resolve: 3600,
            mean_time_to_first_ack: 300,
            total_incident_count: 10,
          },
        ],
        aggregate_unit: "week",
      },
      c3: {
        data: [
          {
            responder_id: "USR001",
            responder_name: "Alice",
            mean_time_to_resolve: 3600,
            mean_time_to_first_ack: 180,
            total_incident_count: 10,
          },
        ],
        aggregate_unit: "week",
      },
      c4: { incidents: [], total: 10, more: false },
      c5: {
        services: [
          {
            id: "SVC001",
            name: "Payments API",
            status: "active",
            escalation_policy: { id: "EP001" },
          },
        ],
        total: 1,
        more: false,
      },
      c6: {
        teams: [{ id: "TEAM001", name: "Platform Team", description: "" }],
        total: 1,
        more: false,
      },
      c7: C7_DATA,
    });

    const result = await performanceReportHandler(
      {
        since: "2024-01-01T00:00:00Z",
        until: "2024-03-31T23:59:59Z",
        escalation_policy_id: "EP001",
      },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Escalation Policy Details");
    expect(result.content).toContain("Platform Escalation Policy");
    expect(result.content).toContain("30 min delay");
    expect(result.content).toContain("Alice");
    expect(result.content).toContain("Loops: 2");
    expect(result.content).toContain("Service Performance");
    expect(result.content).toContain("Team Performance");
    expect(result.content).toContain("Responder Load");
    expect(Array.isArray(result.hints)).toBe(true);
  });
});
