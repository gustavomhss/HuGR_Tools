import { describe, it, expect, vi, afterEach } from "vitest";
import { escalationPolicyAuditHandler } from "./handler.js";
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

interface AuditMocks {
  c1?: unknown;
  c1Status?: number;
  c2?: unknown;
  c2Status?: number;
  c3?: unknown;
  c3Status?: number;
  c4?: unknown;
  c4Status?: number;
  stalePolicyId?: string;
}

function mockPDAuditEndpoints(mocks: AuditMocks) {
  const stalePolicyId = mocks.stalePolicyId ?? "P123456";
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    // c1: specific escalation policy by ID
    if (url.includes(`/escalation_policies/${stalePolicyId}`)) {
      return mocks.c1Status ? err(mocks.c1Status) : ok(mocks.c1 ?? { escalation_policy: {} });
    }
    // c4: specific service by ID (matches /services/<ID> path segment)
    if (/\/services\/[A-Za-z0-9]+/.test(url)) {
      return mocks.c4Status ? err(mocks.c4Status) : ok(mocks.c4 ?? { service: {} });
    }
    // c3: escalation policies list
    if (url.includes("/escalation_policies")) {
      return mocks.c3Status ? err(mocks.c3Status) : ok(mocks.c3 ?? { escalation_policies: [], more: false, total: 0 });
    }
    // c2: services list
    if (url.includes("/services")) {
      return mocks.c2Status ? err(mocks.c2Status) : ok(mocks.c2 ?? { services: [], more: false, total: 0 });
    }
    return err(404);
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Fixtures ─────────────────────────────────────────────────────

const C1_POLICY = {
  escalation_policy: {
    id: "P123456",
    name: "Old-Team-Alpha-Policy",
    description: "Decommissioned after reorg",
    num_loops: 0,
    escalation_rules: [
      {
        id: "R001",
        escalation_delay_in_minutes: 30,
        targets: [{ id: "U001", type: "user", name: "Alice" }],
      },
    ],
    teams: [{ id: "T001", type: "team", name: "Team Alpha" }],
  },
};

const C2_SERVICES = {
  services: [
    {
      id: "S001",
      name: "auth-service",
      status: "active",
      description: "Authentication microservice",
      escalation_policy: { id: "P123456", name: "Old-Team-Alpha-Policy", type: "escalation_policy" },
      teams: [{ id: "T001", name: "Team Alpha" }],
      created_at: "2023-01-15T10:00:00Z",
    },
    {
      id: "S002",
      name: "billing-service",
      status: "active",
      description: "Billing microservice",
      escalation_policy: { id: "P123456", name: "Old-Team-Alpha-Policy", type: "escalation_policy" },
      teams: [{ id: "T001", name: "Team Alpha" }],
      created_at: "2023-03-20T08:30:00Z",
    },
    {
      id: "S003",
      name: "notifications-service",
      status: "warning",
      description: "Notifications microservice",
      escalation_policy: { id: "P999", name: "Other-Policy", type: "escalation_policy" },
      teams: [{ id: "T002", name: "Team Beta" }],
      created_at: "2022-11-05T14:00:00Z",
    },
  ],
  more: false,
  total: 3,
};

const C3_POLICIES = {
  escalation_policies: [
    {
      id: "P123456",
      name: "Old-Team-Alpha-Policy",
      description: "Decommissioned",
      escalation_rules: [{ id: "R001", escalation_delay_in_minutes: 30, targets: [] }],
      teams: [{ id: "T001", name: "Team Alpha" }],
    },
    {
      id: "P789012",
      name: "New-Team-Alpha-Policy",
      description: "Post-reorg policy",
      escalation_rules: [
        { id: "R002", escalation_delay_in_minutes: 15, targets: [{ id: "U002", type: "user", name: "Bob" }] },
      ],
      teams: [{ id: "T001", name: "Team Alpha" }],
    },
  ],
  more: false,
  total: 2,
};

const C4_SERVICE_DETAIL = {
  service: {
    id: "S001",
    name: "auth-service",
    status: "active",
    description: "Authentication microservice",
    escalation_policy: { id: "P123456", name: "Old-Team-Alpha-Policy", type: "escalation_policy" },
    teams: [{ id: "T001", name: "Team Alpha" }],
    incident_urgency_rule: { type: "constant", urgency: "high" },
    created_at: "2023-01-15T10:00:00Z",
    updated_at: "2024-06-01T12:00:00Z",
  },
};

// ─── Tests ────────────────────────────────────────────────────────

describe("escalationPolicyAuditHandler", () => {
  it("returns affected services and replacement candidates for a valid stale policy", async () => {
    globalThis.fetch = mockPDAuditEndpoints({
      c1: C1_POLICY,
      c2: C2_SERVICES,
      c3: C3_POLICIES,
      c4: C4_SERVICE_DETAIL,
    });

    const result = await escalationPolicyAuditHandler({ stale_policy_id: "P123456" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Old-Team-Alpha-Policy");
    expect(result.content).toContain("auth-service");
    expect(result.content).toContain("billing-service");
    expect(result.content).not.toContain("notifications-service");
    expect(result.content).toContain("New-Team-Alpha-Policy");
    expect(result.content).toContain("P789012");
    expect(result.content).toContain("2 affected service(s)");
    expect(result.content).toContain("1 replacement candidate(s)");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("1 replacement candidate"))).toBe(true);
    expect(result.hints.some((h) => h.includes("2 service(s) still reference"))).toBe(true);
  });

  it("raises error when stale policy is not found", async () => {
    globalThis.fetch = mockPDAuditEndpoints({
      c1Status: 404,
      stalePolicyId: "PNOTFOUND",
    });

    await expect(
      escalationPolicyAuditHandler({ stale_policy_id: "PNOTFOUND" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns empty affected services when no services use the stale policy", async () => {
    globalThis.fetch = mockPDAuditEndpoints({
      c1: C1_POLICY,
      c2: {
        services: [
          {
            id: "S003",
            name: "notifications-service",
            status: "active",
            description: "Notifications microservice",
            escalation_policy: { id: "P789012", name: "New-Team-Alpha-Policy", type: "escalation_policy" },
            teams: [{ id: "T001", name: "Team Alpha" }],
            created_at: "2022-11-05T14:00:00Z",
          },
        ],
        more: false,
        total: 1,
      },
      c3: {
        escalation_policies: [
          {
            id: "P789012",
            name: "New-Team-Alpha-Policy",
            description: "Post-reorg policy",
            escalation_rules: [{ id: "R002", escalation_delay_in_minutes: 15, targets: [] }],
            teams: [{ id: "T001", name: "Team Alpha" }],
          },
        ],
        more: false,
        total: 1,
      },
      c4Status: 404,
    });

    const result = await escalationPolicyAuditHandler({ stale_policy_id: "P123456" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 affected service(s)");
    expect(result.content).toContain("(none)");
    expect(result.content).toContain("New-Team-Alpha-Policy");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No services are currently assigned"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Old-Team-Alpha-Policy"))).toBe(true);
  });

  it("degrades gracefully when escalation policies list call fails", async () => {
    globalThis.fetch = mockPDAuditEndpoints({
      c1: C1_POLICY,
      c2: {
        services: [
          {
            id: "S001",
            name: "auth-service",
            status: "active",
            description: "Authentication microservice",
            escalation_policy: { id: "P123456", name: "Old-Team-Alpha-Policy", type: "escalation_policy" },
            teams: [{ id: "T001", name: "Team Alpha" }],
            created_at: "2023-01-15T10:00:00Z",
          },
          {
            id: "S002",
            name: "billing-service",
            status: "critical",
            description: "Billing microservice",
            escalation_policy: { id: "P123456", name: "Old-Team-Alpha-Policy", type: "escalation_policy" },
            teams: [{ id: "T001", name: "Team Alpha" }],
            created_at: "2023-03-20T08:30:00Z",
          },
        ],
        more: false,
        total: 2,
      },
      c3Status: 500,
      c4: C4_SERVICE_DETAIL,
    });

    const result = await escalationPolicyAuditHandler({ stale_policy_id: "P123456" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("auth-service");
    expect(result.content).toContain("billing-service");
    expect(result.content).toContain("2 affected service(s)");
    expect(result.content).toContain("0 replacement candidate(s)");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("no replacement candidates"))).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });
});
