import { describe, it, expect, vi, afterEach } from "vitest";
import { deploymentRcaHandler } from "./handler.js";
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

function err(status: number, message = "Error"): Response {
  return new Response(JSON.stringify({ error: { message } }), { status });
}

interface RcaMocks {
  c1?: unknown;
  c1Status?: number;
  c2?: unknown;
  c2Status?: number;
  c3?: unknown;
  c3Status?: number;
  c4?: unknown;
  c4Status?: number;
}

function mockRcaEndpoints(mocks: RcaMocks): typeof globalThis.fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/analytics/metrics/incidents/services")) {
      return mocks.c4Status
        ? err(mocks.c4Status)
        : ok(mocks.c4 ?? { data: [] });
    }
    if (url.includes("/related_change_events")) {
      return mocks.c2Status
        ? err(mocks.c2Status)
        : ok(mocks.c2 ?? { change_events: [] });
    }
    if (url.includes("/change_events")) {
      return mocks.c3Status
        ? err(mocks.c3Status)
        : ok(mocks.c3 ?? { change_events: [] });
    }
    if (url.includes("/incidents/")) {
      return mocks.c1Status
        ? err(mocks.c1Status, "Incident Not Found")
        : ok(mocks.c1 ?? {});
    }
    return ok({});
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Test fixtures ────────────────────────────────────────────────

const incidentCorrelation = {
  incident: {
    id: "Q1K2L3M4N5",
    title: "Checkout service 500 errors",
    status: "resolved",
    urgency: "high",
    created_at: "2026-03-19T10:00:00Z",
    resolved_at: "2026-03-19T11:30:00Z",
    service: { id: "SVC001", name: "checkout-service" },
    escalation_policy: { id: "EP001", name: "Checkout On-Call" },
  },
};

const changeEventsCorrelation = {
  change_events: [
    {
      id: "CE001",
      summary: "Deploy checkout-service v2.3.1",
      type: "deployment",
      timestamp: "2026-03-19T09:30:00Z",
      services: [{ id: "SVC001", name: "checkout-service" }],
      links: [],
    },
    {
      id: "CE002",
      summary: "Config change: payment timeout",
      type: "config_change",
      timestamp: "2026-03-19T09:00:00Z",
      services: [{ id: "SVC001", name: "checkout-service" }],
      links: [],
    },
    {
      id: "CE003",
      summary: "Deploy checkout-service v2.3.0",
      type: "deployment",
      timestamp: "2026-03-18T15:00:00Z",
      services: [{ id: "SVC001", name: "checkout-service" }],
      links: [],
    },
  ],
};

const metricsCheckout = {
  data: [
    { mean_time_to_resolve: 2400, mean_time_to_first_ack: 300, total_incident_count: 12, service_id: "SVC001" },
  ],
};

// ─── Tests ────────────────────────────────────────────────────────

describe("deploymentRcaHandler", () => {
  it("CORRELATION mode returns ranked change events with PROBABLE_CAUSE verdict", async () => {
    globalThis.fetch = mockRcaEndpoints({
      c1: incidentCorrelation,
      c2: changeEventsCorrelation,
      c4: metricsCheckout,
    });
    const result = await deploymentRcaHandler(
      { incident_id: "Q1K2L3M4N5", mode: "CORRELATION", lookback_hours: 24, baseline_days: 30 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("CORRELATION");
    expect(result.content).toContain("checkout-service");
    expect(result.content).toContain("PROBABLE_CAUSE");
    expect(result.content).toContain("CE001");
    expect(result.content).toContain("ABOVE_BASELINE");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("high likelihood"))).toBe(true);
    expect(result.hints.some((h) => h.includes("above the 30-day MTTR baseline"))).toBe(true);
  });

  it("TIMELINE mode reconstructs chronological deployment window", async () => {
    globalThis.fetch = mockRcaEndpoints({
      c1: {
        incident: {
          id: "Q2A3B4C5D6",
          title: "API gateway latency spike",
          status: "resolved",
          urgency: "high",
          created_at: "2026-03-19T14:00:00Z",
          resolved_at: "2026-03-19T15:00:00Z",
          service: { id: "SVC002", name: "api-gateway" },
          escalation_policy: { id: "EP002", name: "Platform On-Call" },
        },
      },
      c3: {
        change_events: [
          {
            id: "CE010",
            summary: "Deploy api-gateway v1.9.0",
            type: "deployment",
            timestamp: "2026-03-19T13:15:00Z",
            services: [{ id: "SVC002", name: "api-gateway" }],
          },
          {
            id: "CE011",
            summary: "Deploy api-gateway v1.9.1 hotfix",
            type: "deployment",
            timestamp: "2026-03-19T15:30:00Z",
            services: [{ id: "SVC002", name: "api-gateway" }],
          },
        ],
      },
      c4: {
        data: [
          { mean_time_to_resolve: 1800, mean_time_to_first_ack: 180, total_incident_count: 8, service_id: "SVC002" },
        ],
      },
    });
    const result = await deploymentRcaHandler(
      { incident_id: "Q2A3B4C5D6", mode: "TIMELINE", lookback_hours: 24, baseline_days: 30 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("TIMELINE");
    expect(result.content).toContain("api-gateway");
    expect(result.content).toContain("CE010");
    expect(result.content).toContain("BEFORE_INCIDENT");
    expect(result.content).toContain("RECENT_DEPLOYMENT");
    expect(result.content).toContain("CE011");
    expect(result.content).toContain("AFTER_INCIDENT");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("Incident not found raises error", async () => {
    globalThis.fetch = mockRcaEndpoints({ c1Status: 404 });
    await expect(
      deploymentRcaHandler(
        { incident_id: "QUNKNOWN99", mode: "CORRELATION", lookback_hours: 24, baseline_days: 30 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("CORRELATION mode with empty ML events degrades gracefully", async () => {
    globalThis.fetch = mockRcaEndpoints({
      c1: {
        incident: {
          id: "Q5E6F7G8H9",
          title: "Database connection pool exhausted",
          status: "resolved",
          urgency: "high",
          created_at: "2026-03-19T08:00:00Z",
          resolved_at: "2026-03-19T08:45:00Z",
          service: { id: "SVC003", name: "user-db" },
          escalation_policy: { id: "EP003", name: "DB On-Call" },
        },
      },
      c2: { change_events: [] },
      c4: {
        data: [
          { mean_time_to_resolve: 3000, mean_time_to_first_ack: 240, total_incident_count: 5, service_id: "SVC003" },
        ],
      },
    });
    const result = await deploymentRcaHandler(
      { incident_id: "Q5E6F7G8H9", mode: "CORRELATION", lookback_hours: 24, baseline_days: 30 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NO_CLOSE_CORRELATION");
    expect(result.content).toContain("user-db");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("TIMELINE mode"))).toBe(true);
  });

  it("TIMELINE mode with no change events in window", async () => {
    globalThis.fetch = mockRcaEndpoints({
      c1: {
        incident: {
          id: "Q7J8K9L0M1",
          title: "Memory leak detected",
          status: "triggered",
          urgency: "low",
          created_at: "2026-03-19T16:00:00Z",
          resolved_at: null,
          service: { id: "SVC004", name: "worker-service" },
          escalation_policy: { id: "EP004", name: "Worker On-Call" },
        },
      },
      c3: { change_events: [] },
      c4: { data: [] },
    });
    const result = await deploymentRcaHandler(
      { incident_id: "Q7J8K9L0M1", mode: "TIMELINE", lookback_hours: 24, baseline_days: 30 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NO_RECENT_DEPLOYMENT");
    expect(result.content).toContain("BASELINE_UNAVAILABLE");
    expect(result.content).toContain("unresolved");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("MTTR baseline could not be computed"))).toBe(true);
  });

  it("Analytics 500 error degrades gracefully with BASELINE_UNAVAILABLE", async () => {
    globalThis.fetch = mockRcaEndpoints({
      c1: {
        incident: {
          id: "Q9N0O1P2Q3",
          title: "Payment service timeout",
          status: "resolved",
          urgency: "high",
          created_at: "2026-03-19T12:00:00Z",
          resolved_at: "2026-03-19T13:00:00Z",
          service: { id: "SVC005", name: "payment-service" },
          escalation_policy: { id: "EP005", name: "Payment On-Call" },
        },
      },
      c2: {
        change_events: [
          {
            id: "CE020",
            summary: "Deploy payment-service v3.0.0",
            type: "deployment",
            timestamp: "2026-03-19T11:45:00Z",
            services: [{ id: "SVC005", name: "payment-service" }],
            links: [],
          },
        ],
      },
      c4Status: 500,
    });
    const result = await deploymentRcaHandler(
      { incident_id: "Q9N0O1P2Q3", mode: "CORRELATION", lookback_hours: 24, baseline_days: 30 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PROBABLE_CAUSE");
    expect(result.content).toContain("CE020");
    expect(result.content).toContain("BASELINE_UNAVAILABLE");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });
});
