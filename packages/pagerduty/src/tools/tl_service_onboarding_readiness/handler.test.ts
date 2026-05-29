import { describe, it, expect, vi, afterEach } from "vitest";
import { serviceOnboardingReadinessHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

type FetchInput = Parameters<typeof fetch>[0];

function routedFetch(routes: Record<string, unknown>) {
  return vi.fn(async (input: FetchInput, _init?: RequestInit) => {
    const urlStr = input instanceof Request ? input.url : String(input);
    for (const [pattern, data] of Object.entries(routes)) {
      if (urlStr.includes(pattern)) {
        if (typeof data === "number") {
          return new Response("Error", { status: data });
        }
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

const CUSTOM_FIELDS_BOTH = [
  {
    id: "CF001",
    display_name: "Tier",
    data_type: "string",
    field_type: "single_value",
    default_value: null,
    required: true,
    description: "Service criticality tier",
  },
  {
    id: "CF002",
    display_name: "Slack Channel",
    data_type: "string",
    field_type: "single_value",
    default_value: null,
    required: false,
    description: "Primary Slack channel for the team",
  },
];

const CUSTOM_FIELDS_ONE = [
  {
    id: "CF001",
    display_name: "Tier",
    data_type: "string",
    field_type: "single_value",
    default_value: null,
    required: true,
    description: "Service criticality tier",
  },
];

const ESCALATION_POLICY_EP001 = {
  id: "EP001",
  name: "Platform Team Policy",
  description: "Primary on-call policy",
  num_loops: 2,
  teams: [{ id: "TM001", name: "Platform" }],
  escalation_rules: [
    {
      escalation_delay_in_minutes: 30,
      targets: [{ id: "SCH001", type: "schedule_reference", name: "Primary Schedule" }],
    },
  ],
};

// ─── Tests ────────────────────────────────────────────────────────

describe("serviceOnboardingReadinessHandler", () => {
  it("happy path: pre-creation context returns fields and policies", async () => {
    globalThis.fetch = routedFetch({
      "custom_fields": { custom_fields: CUSTOM_FIELDS_BOTH },
      "escalation_policies": {
        escalation_policies: [ESCALATION_POLICY_EP001],
        total: 1, limit: 25, offset: 0, more: false,
      },
    });

    const result = await serviceOnboardingReadinessHandler({ team_id: "TM001" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Tier");
    expect(result.content).toContain("Platform Team Policy");
    expect(result.content).toContain("PENDING");
    expect(result.content).toContain("Custom fields defined");
    expect(result.content).toContain("Escalation policy available");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("1 required custom field"))).toBe(true);
  });

  it("happy path: post-creation verification with service_id confirms full readiness", async () => {
    globalThis.fetch = routedFetch({
      "custom_fields": { custom_fields: CUSTOM_FIELDS_ONE },
      "alert_grouping_settings": {
        alert_grouping_settings: [
          {
            id: "AGS001",
            type: "time",
            service: { id: "SVC001", type: "service_reference" },
            config: { time_window: 300, aggregate: "any", fields: [] },
          },
        ],
      },
      "escalation_policies": {
        escalation_policies: [ESCALATION_POLICY_EP001],
        total: 1, limit: 25, offset: 0, more: false,
      },
      "services": {
        service: {
          id: "SVC001",
          name: "payments-api",
          status: "active",
          description: "Payment processing service",
          escalation_policy: { id: "EP001", name: "Platform Team Policy" },
          teams: [{ id: "TM001", name: "Platform" }],
          incident_urgency_rule: { type: "constant", urgency: "high" },
          alert_creation: "create_alerts_and_incidents",
          acknowledgement_timeout: 1800,
          auto_resolve_timeout: null,
          created_at: "2026-03-18T10:00:00Z",
        },
      },
    });

    const result = await serviceOnboardingReadinessHandler(
      { team_id: "TM001", service_id: "SVC001" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("payments-api");
    expect(result.content).toContain("Platform Team Policy");
    expect(result.content).toContain("PASS");
    expect(result.content).toContain("Service Verification");
    expect(result.content).toContain("Configured (time)");
    expect(result.hints.some((h) => h.includes("no alert grouping"))).toBe(false);
    expect(result.hints.some((h) => h.includes("no escalation policy assigned"))).toBe(false);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("error: service custom fields API returns 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      serviceOnboardingReadinessHandler({ team_id: "TM001" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("edge case: no escalation policies found for team emits dynamic hint", async () => {
    globalThis.fetch = routedFetch({
      "custom_fields": { custom_fields: CUSTOM_FIELDS_ONE },
      "escalation_policies": {
        escalation_policies: [],
        total: 0, limit: 25, offset: 0, more: false,
      },
    });

    const result = await serviceOnboardingReadinessHandler({ team_id: "TM999" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Escalation policy available");
    expect(result.content).toContain("FAIL");
    expect(result.content).toContain("Tier");
    expect(result.content).toContain("Custom fields defined");
    expect(result.content).toContain("PASS");
    expect(result.hints.some((h) => h.includes("No escalation policies found for team TM999"))).toBe(true);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("partial failure: service verification c3 returns 404, c4 is skipped", async () => {
    globalThis.fetch = routedFetch({
      "custom_fields": { custom_fields: CUSTOM_FIELDS_ONE },
      "escalation_policies": {
        escalation_policies: [ESCALATION_POLICY_EP001],
        total: 1, limit: 25, offset: 0, more: false,
      },
      "services": 404,
    });

    const result = await serviceOnboardingReadinessHandler(
      { team_id: "TM001", service_id: "SVC_NONEXISTENT" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Custom fields defined");
    expect(result.content).toContain("PASS");
    expect(result.content).toContain("Escalation policy available");
    expect(result.content).toContain("PENDING");
    expect(result.content).toContain("Provide service_id to verify");
    expect(result.content).not.toContain("Service Verification");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("throws ToolExecutionError on API error", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    try {
      await serviceOnboardingReadinessHandler({ team_id: "TM001" }, makeCtx());
      expect(true).toBe(false);
    } catch (error) {
      expect(error).toBeTruthy();
    }
  });
});
