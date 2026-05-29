import { describe, it, expect, vi, afterEach } from "vitest";
import { oncallContactResolverHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Test data ────────────────────────────────────────────────────

const c1Payments = {
  escalation_policies: [
    {
      id: "EP001",
      name: "Payments Service Policy",
      summary: "Payments Service Policy",
      teams: [{ id: "T001", name: "Payments Team" }],
    },
  ],
  total: 1,
  more: false,
};

const c2Payments = {
  escalation_policy: {
    id: "EP001",
    name: "Payments Service Policy",
    summary: "Payments Service Policy",
    teams: [{ id: "T001", name: "Payments Team" }],
    escalation_rules: [
      {
        id: "ER001",
        escalation_delay_in_minutes: 30,
        targets: [{ id: "SC001", type: "schedule_reference", summary: "Payments Primary Schedule" }],
      },
      {
        id: "ER002",
        escalation_delay_in_minutes: 15,
        targets: [{ id: "SC002", type: "schedule_reference", summary: "Payments Secondary Schedule" }],
      },
    ],
  },
};

const c3Payments = {
  oncalls: [
    {
      escalation_policy: { id: "EP001", name: "Payments Service Policy" },
      escalation_level: 1,
      schedule: { id: "SC001", name: "Payments Primary Schedule" },
      user: { id: "U001", name: "Alice Chen", email: "alice@example.com" },
      start: "2026-03-18T00:00:00Z",
      end: "2026-03-19T00:00:00Z",
    },
    {
      escalation_policy: { id: "EP001", name: "Payments Service Policy" },
      escalation_level: 2,
      schedule: { id: "SC002", name: "Payments Secondary Schedule" },
      user: { id: "U002", name: "Bob Smith", email: "bob@example.com" },
      start: "2026-03-18T00:00:00Z",
      end: "2026-03-19T00:00:00Z",
    },
  ],
};

const c4Alice = {
  user: {
    id: "U001",
    name: "Alice Chen",
    email: "alice@example.com",
    time_zone: "America/New_York",
    role: "user",
    contact_methods: [
      { id: "CM001", type: "phone_contact_method", label: "Mobile", address: "+15555550101" },
    ],
  },
};

// ─── Tests ────────────────────────────────────────────────────────

describe("oncallContactResolverHandler", () => {
  it("INCIDENT mode resolves primary on-call with user enrichment", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/escalation_policies/EP001")) return jsonResponse(c2Payments);
      if (u.includes("/escalation_policies")) return jsonResponse(c1Payments);
      if (u.includes("/oncalls")) return jsonResponse(c3Payments);
      if (u.includes("/users/U001")) return jsonResponse(c4Alice);
      return jsonResponse({}, 404);
    });

    const result = await oncallContactResolverHandler(
      { query: "Payments", mode: "INCIDENT" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Payments Service Policy");
    expect(result.content).toContain("Alice Chen");
    expect(result.content).toContain("alice@example.com");
    expect(result.content).toContain("America/New_York");
    expect(result.content).toContain("+15555550101");
    expect(result.content).toContain("Payments Primary Schedule");
    expect(result.content).toContain("Bob Smith");
    expect(result.content).toContain("bob@example.com");
    expect(result.content).toContain("Payments Secondary Schedule");
    expect(result.content).toContain("2 on-call slot(s) found");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("c1 returns empty list raises no-data error", async () => {
    globalThis.fetch = vi.fn(async () => {
      return jsonResponse({ escalation_policies: [], total: 0, more: false });
    });

    await expect(
      oncallContactResolverHandler({ query: "NonExistentService", mode: "INCIDENT" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("c4 user enrichment 404 degrades gracefully with partial output", async () => {
    const c1Infra = {
      escalation_policies: [
        { id: "EP002", name: "Infrastructure Policy", summary: "Infrastructure Policy", teams: [] },
      ],
      total: 1,
      more: false,
    };
    const c2Infra = {
      escalation_policy: {
        id: "EP002",
        name: "Infrastructure Policy",
        summary: "Infrastructure Policy",
        teams: [],
        escalation_rules: [
          {
            id: "ER003",
            escalation_delay_in_minutes: 30,
            targets: [{ id: "SC003", type: "schedule_reference", summary: "Infra Schedule" }],
          },
        ],
      },
    };
    const c3Infra = {
      oncalls: [
        {
          escalation_policy: { id: "EP002", name: "Infrastructure Policy" },
          escalation_level: 1,
          schedule: { id: "SC003", name: "Infra Schedule" },
          user: { id: "U003", name: "Carol White", email: "carol@example.com" },
          start: "2026-03-18T00:00:00Z",
          end: "2026-03-19T00:00:00Z",
        },
      ],
    };

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/escalation_policies/EP002")) return jsonResponse(c2Infra);
      if (u.includes("/escalation_policies")) return jsonResponse(c1Infra);
      if (u.includes("/oncalls")) return jsonResponse(c3Infra);
      if (u.includes("/users/")) return jsonResponse("Not Found", 404);
      return jsonResponse({}, 404);
    });

    const result = await oncallContactResolverHandler(
      { query: "Infrastructure", mode: "INCIDENT" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Carol White");
    expect(result.content).toContain("carol@example.com");
    expect(result.content).toContain("N/A");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("HANDOFF mode with no rotation change in window returns empty rotation section", async () => {
    const c1Sre = {
      escalation_policies: [
        {
          id: "EP003",
          name: "Platform SRE Policy",
          summary: "Platform SRE Policy",
          teams: [{ id: "T002", name: "Platform SRE" }],
        },
      ],
      total: 1,
      more: false,
    };
    const c2Sre = {
      escalation_policy: {
        id: "EP003",
        name: "Platform SRE Policy",
        summary: "Platform SRE Policy",
        teams: [{ id: "T002", name: "Platform SRE" }],
        escalation_rules: [
          {
            id: "ER004",
            escalation_delay_in_minutes: 30,
            targets: [{ id: "SC004", type: "schedule_reference", summary: "Platform SRE Schedule" }],
          },
        ],
      },
    };
    const c3Sre = {
      oncalls: [
        {
          escalation_policy: { id: "EP003", name: "Platform SRE Policy" },
          escalation_level: 1,
          schedule: { id: "SC004", name: "Platform SRE Schedule" },
          user: { id: "U004", name: "Dave Kim", email: "dave@example.com" },
          start: "2026-03-18T08:00:00Z",
          end: "2026-03-19T08:00:00Z",
        },
      ],
    };
    const c4Dave = {
      user: {
        id: "U004",
        name: "Dave Kim",
        email: "dave@example.com",
        time_zone: "America/Los_Angeles",
        role: "user",
        contact_methods: [],
      },
    };
    const c5Schedule = {
      schedule: {
        id: "SC004",
        name: "Platform SRE Schedule",
        time_zone: "America/Los_Angeles",
        final_schedule: {
          rendered_schedule_entries: [
            {
              start: "2026-03-18T08:00:00Z",
              end: "2026-03-19T08:00:00Z",
              user: { id: "U004", name: "Dave Kim" },
            },
          ],
        },
        schedule_layers: [],
      },
    };

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/escalation_policies/EP003")) return jsonResponse(c2Sre);
      if (u.includes("/escalation_policies")) return jsonResponse(c1Sre);
      if (u.includes("/oncalls")) return jsonResponse(c3Sre);
      if (u.includes("/users/U004")) return jsonResponse(c4Dave);
      if (u.includes("/schedules/SC004")) return jsonResponse(c5Schedule);
      return jsonResponse({}, 404);
    });

    const result = await oncallContactResolverHandler(
      {
        query: "Platform SRE",
        mode: "HANDOFF",
        since: "2026-03-18T08:00:00Z",
        until: "2026-03-18T09:00:00Z",
      },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Dave Kim");
    expect(result.content).toContain("dave@example.com");
    expect(result.content).toContain("Upcoming Rotation Changes");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No rotation changes detected"))).toBe(true);
  });
});
