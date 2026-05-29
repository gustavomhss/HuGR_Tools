import { describe, it, expect, vi, afterEach } from "vitest";
import { escalationResolverHandler } from "./handler.js";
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

interface EndpointMocks {
  incident?: unknown;
  incidentStatus?: number;
  service?: unknown;
  escalationPolicy?: unknown;
  team?: unknown;
  teamStatus?: number;
}

function mockPDEndpoints(mocks: EndpointMocks) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/escalation_policies/"))
      return ok(mocks.escalationPolicy ?? { escalation_policy: {} });
    if (url.includes("/teams/"))
      return mocks.teamStatus ? err(mocks.teamStatus) : ok(mocks.team ?? { team: {} });
    if (url.includes("/services/"))
      return ok(mocks.service ?? { service: {} });
    return mocks.incidentStatus ? err(mocks.incidentStatus) : ok(mocks.incident ?? { incident: {} });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Fixtures ─────────────────────────────────────────────────────

const INCIDENT_INC001 = {
  id: "INC001",
  title: "Database latency spike",
  status: "triggered",
  urgency: "high",
  created_at: "2026-03-18T10:00:00Z",
  service: { id: "SVC001", summary: "Payments Service" },
  escalation_policy: { id: "EP001", summary: "Payments On-Call" },
};

const SERVICE_SVC001 = {
  id: "SVC001",
  name: "Payments Service",
  status: "active",
  escalation_policy: { id: "EP001", summary: "Payments On-Call" },
  teams: [{ id: "TEAM001", summary: "Payments Team" }],
};

const POLICY_EP001 = {
  id: "EP001",
  name: "Payments On-Call",
  description: "Primary on-call policy for payments",
  num_loops: 2,
  on_call_handoff_notifications: "if_has_services",
  teams: [{ id: "TEAM001", summary: "Payments Team" }],
  escalation_rules: [
    {
      id: "RULE001",
      escalation_delay_in_minutes: 30,
      targets: [{ id: "SCH001", type: "schedule_reference", summary: "Payments Primary Schedule" }],
    },
    {
      id: "RULE002",
      escalation_delay_in_minutes: 15,
      targets: [{ id: "USR001", type: "user_reference", summary: "Jane Smith" }],
    },
  ],
};

const TEAM_TEAM001 = {
  id: "TEAM001",
  name: "Payments Team",
  description: "Responsible for all payments services",
  default_role: "responder",
  parent: null,
};

// ─── Tests ────────────────────────────────────────────────────────

describe("escalationResolverHandler", () => {
  it("resolves full 4-hop escalation chain for a triggered incident", async () => {
    globalThis.fetch = mockPDEndpoints({
      incident: { incident: INCIDENT_INC001 },
      service: { service: SERVICE_SVC001 },
      escalationPolicy: { escalation_policy: POLICY_EP001 },
      team: { team: TEAM_TEAM001 },
    });

    const result = await escalationResolverHandler({ incident_id: "INC001" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("INC001");
    expect(result.content).toContain("Database latency spike");
    expect(result.content).toContain("triggered");
    expect(result.content).toContain("Payments Service");
    expect(result.content).toContain("Payments On-Call");
    expect(result.content).toContain("Level 1");
    expect(result.content).toContain("Level 2");
    expect(result.content).toContain("Payments Primary Schedule");
    expect(result.content).toContain("Jane Smith");
    expect(result.content).toContain("Payments Team");
    expect(result.content).toContain("responder");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("raises error when incident is not found", async () => {
    globalThis.fetch = mockPDEndpoints({ incidentStatus: 404 });
    await expect(
      escalationResolverHandler({ incident_id: "INC_NONEXISTENT" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when team fetch returns 404", async () => {
    const INCIDENT_INC002 = {
      id: "INC002",
      title: "API timeout",
      status: "acknowledged",
      urgency: "high",
      created_at: "2026-03-18T11:00:00Z",
      service: { id: "SVC002", summary: "API Gateway" },
      escalation_policy: { id: "EP002", summary: "API On-Call" },
    };
    const SERVICE_SVC002 = {
      id: "SVC002",
      name: "API Gateway",
      status: "active",
      escalation_policy: { id: "EP002", summary: "API On-Call" },
      teams: [],
    };
    const POLICY_EP002 = {
      id: "EP002",
      name: "API On-Call",
      description: null,
      num_loops: 0,
      on_call_handoff_notifications: "always",
      teams: [{ id: "TEAM_DELETED", summary: "Deleted Team" }],
      escalation_rules: [
        {
          id: "RULE003",
          escalation_delay_in_minutes: 20,
          targets: [{ id: "SCH002", type: "schedule_reference", summary: "API Primary" }],
        },
      ],
    };

    globalThis.fetch = mockPDEndpoints({
      incident: { incident: INCIDENT_INC002 },
      service: { service: SERVICE_SVC002 },
      escalationPolicy: { escalation_policy: POLICY_EP002 },
      teamStatus: 404,
    });

    const result = await escalationResolverHandler({ incident_id: "INC002" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("API Gateway");
    expect(result.content).toContain("API On-Call");
    expect(result.content).toContain("Not available");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No team"))).toBe(true);
    expect(result.hints.some((h) => h.includes("loops indefinitely"))).toBe(true);
  });

  it("skips c4 and sets owning_team null when escalation policy has no teams", async () => {
    const INCIDENT_INC003 = {
      id: "INC003",
      title: "Memory alert",
      status: "triggered",
      urgency: "low",
      created_at: "2026-03-18T12:00:00Z",
      service: { id: "SVC003", summary: "Cache Service" },
      escalation_policy: { id: "EP003", summary: "Minimal Policy" },
    };
    const SERVICE_SVC003 = {
      id: "SVC003",
      name: "Cache Service",
      status: "active",
      escalation_policy: { id: "EP003", summary: "Minimal Policy" },
      teams: [],
    };
    const POLICY_EP003 = {
      id: "EP003",
      name: "Minimal Policy",
      description: "Bare minimum policy with no team assignment",
      num_loops: 1,
      on_call_handoff_notifications: "if_has_services",
      teams: [],
      escalation_rules: [],
    };

    const fetchMock = mockPDEndpoints({
      incident: { incident: INCIDENT_INC003 },
      service: { service: SERVICE_SVC003 },
      escalationPolicy: { escalation_policy: POLICY_EP003 },
    });
    globalThis.fetch = fetchMock;

    const result = await escalationResolverHandler({ incident_id: "INC003" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Cache Service");
    expect(result.content).toContain("Not available");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No team"))).toBe(true);
    expect(result.hints.some((h) => h.includes("no escalation rules"))).toBe(true);

    // Verify c4 was never called — teams endpoint must not have been hit
    const allUrls = fetchMock.mock.calls.map((args) => {
      const input = args[0] as RequestInfo | URL;
      return input instanceof Request ? input.url : String(input);
    });
    expect(allUrls.some((url) => url.includes("/teams/"))).toBe(false);
  });
});
