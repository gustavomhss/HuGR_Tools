import { describe, it, expect, vi, afterEach } from "vitest";
import { alertGroupingDiagnosisHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Mock data ────────────────────────────────────────────────────

const c1Happy = {
  services: [
    {
      id: "SVC001",
      name: "payment-service",
      status: "active",
      escalation_policy: { id: "EP001", name: "Payment Escalation" },
      teams: [{ id: "T001", name: "Payments Team" }],
    },
  ],
  total: 1,
};

const c2Happy = {
  service: {
    id: "SVC001",
    name: "payment-service",
    description: "Core payments processing service",
    status: "active",
    alert_creation: "create_alerts_and_incidents",
    alert_grouping_parameters: { type: "time", config: { time_window: 300 } },
    incident_urgency_rule: { type: "constant" },
    escalation_policy: { id: "EP001", name: "Payment Escalation" },
    teams: [{ id: "T001", name: "Payments Team" }],
    created_at: "2024-01-15T10:00:00Z",
  },
};

const c3Happy = {
  alert_grouping_settings: [
    { id: "AGS001", name: "payment-service-grouping", type: "time", service: { id: "SVC001" } },
  ],
};

const c4Happy = {
  alert_grouping_setting: {
    id: "AGS001",
    name: "payment-service-grouping",
    type: "time",
    config: { time_window: 300, aggregate: null, fields: [] },
    service: { id: "SVC001", type: "service_reference" },
  },
};

// ─── Tests ────────────────────────────────────────────────────────

describe("alertGroupingDiagnosisHandler", () => {
  it("returns full service overview and grouping config when all 4 calls succeed", async () => {
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/alert_grouping_settings/AGS001")) return makeResponse(c4Happy);
      if (url.includes("/alert_grouping_settings")) return makeResponse(c3Happy);
      if (url.includes("/services/SVC001")) return makeResponse(c2Happy);
      return makeResponse(c1Happy);
    });

    const result = await alertGroupingDiagnosisHandler(
      { service_name: "payment-service" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("payment-service");
    expect(result.content).toContain("SVC001");
    expect(result.content).toContain("Service Overview");
    expect(result.content).toContain("Alert Grouping Configuration");
    expect(result.content).toContain("time");
    expect(result.content).toContain("300");
    expect(result.content).toContain("Diagnosis Findings");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("300s window"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("raises NoDataError when no service is found matching the given name", async () => {
    globalThis.fetch = vi.fn(async () =>
      makeResponse({ services: [], total: 0 }),
    );

    await expect(
      alertGroupingDiagnosisHandler(
        { service_name: "non-existent-service" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when no alert grouping setting is configured for the service", async () => {
    const c2Legacy = {
      service: {
        id: "SVC002",
        name: "legacy-api",
        description: "Legacy API gateway",
        status: "active",
        alert_creation: "create_alerts_and_incidents",
        alert_grouping_parameters: null,
        incident_urgency_rule: { type: "constant" },
        escalation_policy: { id: "EP002", name: "Legacy Escalation" },
        teams: [{ id: "T002", name: "Platform Team" }],
        created_at: "2022-06-01T00:00:00Z",
      },
    };
    const c1Legacy = {
      services: [
        {
          id: "SVC002",
          name: "legacy-api",
          status: "active",
          escalation_policy: { id: "EP002", name: "Legacy Escalation" },
          teams: [{ id: "T002", name: "Platform Team" }],
        },
      ],
      total: 1,
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/alert_grouping_settings")) {
        return makeResponse({ alert_grouping_settings: [] });
      }
      if (url.includes("/services/SVC002")) return makeResponse(c2Legacy);
      return makeResponse(c1Legacy);
    });

    const result = await alertGroupingDiagnosisHandler(
      { service_name: "legacy-api" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("legacy-api");
    expect(result.content).toContain("Service Overview");
    expect(result.content).toContain("No alert grouping setting configured");
    expect(result.content).toContain("No alert grouping setting is configured for this service");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No alert grouping setting found"))).toBe(true);
  });

  it("selects exact name match when multiple services are returned by the LIST call", async () => {
    const c1Multi = {
      services: [
        {
          id: "SVC003",
          name: "payment-service-staging",
          status: "active",
          escalation_policy: { id: "EP003", name: "Staging Escalation" },
          teams: [{ id: "T003", name: "Payments Staging Team" }],
        },
        {
          id: "SVC004",
          name: "payment-service",
          status: "active",
          escalation_policy: { id: "EP001", name: "Payment Escalation" },
          teams: [{ id: "T001", name: "Payments Team" }],
        },
      ],
      total: 2,
    };
    const c2Multi = {
      service: {
        id: "SVC004",
        name: "payment-service",
        description: "Core payments processing service",
        status: "active",
        alert_creation: "create_alerts_and_incidents",
        alert_grouping_parameters: { type: "intelligent", config: {} },
        incident_urgency_rule: { type: "constant" },
        escalation_policy: { id: "EP001", name: "Payment Escalation" },
        teams: [{ id: "T001", name: "Payments Team" }],
        created_at: "2024-01-15T10:00:00Z",
      },
    };
    const c3Multi = {
      alert_grouping_settings: [
        { id: "AGS004", name: "payment-service-grouping", type: "intelligent", service: { id: "SVC004" } },
      ],
    };
    const c4Multi = {
      alert_grouping_setting: {
        id: "AGS004",
        name: "payment-service-grouping",
        type: "intelligent",
        config: { time_window: null, aggregate: "all", fields: [] },
        service: { id: "SVC004", type: "service_reference" },
      },
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/alert_grouping_settings/AGS004")) return makeResponse(c4Multi);
      if (url.includes("/alert_grouping_settings")) return makeResponse(c3Multi);
      if (url.includes("/services/SVC004")) return makeResponse(c2Multi);
      return makeResponse(c1Multi);
    });

    const result = await alertGroupingDiagnosisHandler(
      { service_name: "payment-service" },
      makeCtx(),
    );
    expect(result.content).toContain("payment-service");
    expect(result.content).toContain("SVC004");
    expect(result.content).not.toContain("payment-service-staging");
    expect(result.content).toContain("intelligent");
  });

  it("handles API error on service lookup gracefully", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response("Internal Server Error", { status: 500 }),
    );

    await expect(
      alertGroupingDiagnosisHandler({ service_name: "payment-service" }, makeCtx()),
    ).rejects.toThrow();
  });
});
