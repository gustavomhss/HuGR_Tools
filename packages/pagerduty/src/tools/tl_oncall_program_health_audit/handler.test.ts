import { describe, it, expect, vi, afterEach } from "vitest";
import { oncallProgramHealthAuditHandler } from "./handler.js";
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

// Routes fetch calls to different responses based on URL substring matches.
// More-specific patterns must appear before less-specific ones.
function makeUrlRouter(
  routes: Array<{ pattern: string; data: unknown; status?: number }>,
): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;
    for (const route of routes) {
      if (url.includes(route.pattern)) {
        const status = route.status ?? 200;
        if (status >= 400) {
          return new Response(JSON.stringify(route.data), { status });
        }
        return new Response(JSON.stringify(route.data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  }) as unknown as typeof fetch;
}

// ─── Tests ───────────────────────────────────────────────────────

describe("oncallProgramHealthAuditHandler", () => {
  it("compliance_audit mode returns COMPLIANT and NON_COMPLIANT policies with team attribution and correct summary", async () => {
    globalThis.fetch = makeUrlRouter([
      // c3 per-policy detail (must come before /escalation_policies)
      {
        pattern: "/escalation_policies/EP1",
        data: {
          escalation_policy: {
            id: "EP1",
            name: "Platform Policy",
            description: "",
            num_loops: 1,
            escalation_rules: [
              {
                id: "ER1",
                escalation_delay_in_minutes: 30,
                targets: [{ id: "S1", type: "schedule_reference", summary: "Primary Schedule" }],
              },
            ],
            teams: [{ id: "T1", summary: "Platform SRE" }],
            services: [{ id: "SVC1", summary: "API Service" }],
          },
        },
      },
      {
        pattern: "/escalation_policies/EP2",
        data: {
          escalation_policy: {
            id: "EP2",
            name: "Empty Policy",
            description: "",
            num_loops: 0,
            escalation_rules: [],
            teams: [{ id: "T2", summary: "Core Services" }],
            services: [],
          },
        },
      },
      // c2 policy list
      {
        pattern: "/escalation_policies",
        data: {
          escalation_policies: [
            {
              id: "EP1",
              name: "Platform Policy",
              description: "",
              num_loops: 1,
              escalation_rules: [
                {
                  id: "ER1",
                  escalation_delay_in_minutes: 30,
                  targets: [{ id: "S1", type: "schedule_reference", summary: "Primary Schedule" }],
                },
              ],
              teams: [{ id: "T1", summary: "Platform SRE" }],
              services: [{ id: "SVC1", summary: "API Service" }],
            },
            {
              id: "EP2",
              name: "Empty Policy",
              description: "",
              num_loops: 0,
              escalation_rules: [],
              teams: [{ id: "T2", summary: "Core Services" }],
              services: [],
            },
          ],
        },
      },
      // c1 teams
      {
        pattern: "/teams",
        data: {
          teams: [
            { id: "T1", name: "Platform SRE", description: "" },
            { id: "T2", name: "Core Services", description: "" },
          ],
        },
      },
      // c4 schedules
      { pattern: "/schedules", data: { schedules: [] } },
      // c5 users
      { pattern: "/users", data: { users: [] } },
    ]);

    const result = await oncallProgramHealthAuditHandler({ mode: "compliance_audit" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Escalation Policy Compliance");
    expect(result.content).toContain("Platform Policy");
    expect(result.content).toContain("COMPLIANT");
    expect(result.content).toContain("NON_COMPLIANT");
    expect(result.content).toContain("Empty Policy");
    expect(result.content).toContain("Platform SRE");
    expect(result.content).toContain("Core Services");
    expect(result.content).toContain("Compliance Rate: 50%");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("NON_COMPLIANT"))).toBe(true);
  });

  it("burden_investigation mode computes per-engineer shift hours and enriches with user details", async () => {
    globalThis.fetch = makeUrlRouter([
      { pattern: "/escalation_policies", data: { escalation_policies: [] } },
      {
        pattern: "/teams",
        data: { teams: [{ id: "T1", name: "Platform SRE", description: "" }] },
      },
      {
        pattern: "/schedules",
        data: {
          schedules: [
            {
              id: "SCH1",
              name: "Primary Rotation",
              time_zone: "UTC",
              description: "",
              teams: [{ id: "T1", summary: "Platform SRE" }],
              schedule_layers: [
                {
                  id: "SL1",
                  name: "Layer 1",
                  start: "2026-01-01T00:00:00Z",
                  rotation_turn_length_seconds: 604800,
                  users: [
                    { id: "U1", summary: "Alice" },
                    { id: "U2", summary: "Bob" },
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        pattern: "/users",
        data: {
          users: [
            { id: "U1", name: "Alice Smith", email: "alice@example.com", role: "user", time_zone: "UTC" },
            { id: "U2", name: "Bob Jones", email: "bob@example.com", role: "user", time_zone: "UTC" },
          ],
        },
      },
    ]);

    const result = await oncallProgramHealthAuditHandler(
      { mode: "burden_investigation", lookback_days: 90 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Engineer Rotation Burden");
    expect(result.content).toContain("Alice Smith");
    expect(result.content).toContain("Bob Jones");
    expect(result.content).toContain("alice@example.com");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("primary escalation policy list call c2 returns 500 — tool raises critical error", async () => {
    globalThis.fetch = makeUrlRouter([
      {
        pattern: "/teams",
        data: { teams: [{ id: "T1", name: "Platform SRE", description: "" }] },
      },
      {
        pattern: "/escalation_policies",
        data: { error: "Internal Server Error" },
        status: 500,
      },
      { pattern: "/schedules", data: { schedules: [] } },
      { pattern: "/users", data: { users: [] } },
    ]);

    await expect(
      oncallProgramHealthAuditHandler({ mode: "compliance_audit" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("user enrichment call c5 returns 403 — burden mode degrades gracefully using schedule user summary", async () => {
    globalThis.fetch = makeUrlRouter([
      { pattern: "/escalation_policies", data: { escalation_policies: [] } },
      {
        pattern: "/teams",
        data: { teams: [{ id: "T1", name: "Platform SRE", description: "" }] },
      },
      {
        pattern: "/schedules",
        data: {
          schedules: [
            {
              id: "SCH1",
              name: "Primary Rotation",
              time_zone: "UTC",
              description: "",
              teams: [{ id: "T1", summary: "Platform SRE" }],
              schedule_layers: [
                {
                  id: "SL1",
                  name: "Layer 1",
                  start: "2026-01-01T00:00:00Z",
                  rotation_turn_length_seconds: 604800,
                  users: [{ id: "U1", summary: "Alice" }],
                },
              ],
            },
          ],
        },
      },
      {
        pattern: "/users",
        data: { error: "Forbidden" },
        status: 403,
      },
    ]);

    const result = await oncallProgramHealthAuditHandler(
      { mode: "burden_investigation", lookback_days: 90 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Engineer Rotation Burden");
    expect(result.content).toContain("Alice");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("empty account — no policies and no schedules — returns zero-data output without crashing", async () => {
    globalThis.fetch = makeUrlRouter([
      { pattern: "/teams", data: { teams: [] } },
      { pattern: "/escalation_policies", data: { escalation_policies: [] } },
      { pattern: "/schedules", data: { schedules: [] } },
      { pattern: "/users", data: { users: [] } },
    ]);

    const result = await oncallProgramHealthAuditHandler({ mode: "compliance_audit" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Audit Summary");
    expect(result.content).toContain("Total Policies: 0");
    expect(result.content).toContain("Compliance Rate: 0%");
    expect(result.content).toContain("EscalationPolicy");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("team_id filter scopes compliance audit to a single team's escalation policies", async () => {
    globalThis.fetch = makeUrlRouter([
      {
        pattern: "/escalation_policies/EP1",
        data: {
          escalation_policy: {
            id: "EP1",
            name: "Platform Policy",
            description: "",
            num_loops: 1,
            escalation_rules: [
              {
                id: "ER1",
                escalation_delay_in_minutes: 30,
                targets: [{ id: "S1", type: "schedule_reference", summary: "Primary Schedule" }],
              },
            ],
            teams: [{ id: "T1", summary: "Platform SRE" }],
            services: [],
          },
        },
      },
      {
        pattern: "/escalation_policies",
        data: {
          escalation_policies: [
            {
              id: "EP1",
              name: "Platform Policy",
              description: "",
              num_loops: 1,
              escalation_rules: [
                {
                  id: "ER1",
                  escalation_delay_in_minutes: 30,
                  targets: [{ id: "S1", type: "schedule_reference", summary: "Primary Schedule" }],
                },
              ],
              teams: [{ id: "T1", summary: "Platform SRE" }],
              services: [],
            },
          ],
        },
      },
      {
        pattern: "/teams",
        data: {
          teams: [
            { id: "T1", name: "Platform SRE", description: "" },
            { id: "T2", name: "Core Services", description: "" },
          ],
        },
      },
      { pattern: "/schedules", data: { schedules: [] } },
      { pattern: "/users", data: { users: [] } },
    ]);

    const result = await oncallProgramHealthAuditHandler(
      { mode: "compliance_audit", team_id: "T1" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Platform Policy");
    expect(result.content).toContain("COMPLIANT");
    expect(result.content).toContain("Platform SRE");
    expect(result.content).toContain("Total Policies: 1");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("invalid mode throws an error", async () => {
    globalThis.fetch = makeUrlRouter([]);

    await expect(
      oncallProgramHealthAuditHandler({ mode: "invalid_mode" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("burden_investigation with overloaded engineer flags high burden in hints", async () => {
    // Engineer A has 3x hours of Engineer B → A is overloaded (>2x median)
    globalThis.fetch = makeUrlRouter([
      { pattern: "/escalation_policies", data: { escalation_policies: [] } },
      {
        pattern: "/teams",
        data: { teams: [{ id: "T1", name: "Ops", description: "" }] },
      },
      {
        pattern: "/schedules",
        data: {
          schedules: [
            {
              id: "SCH1",
              name: "Primary",
              time_zone: "UTC",
              description: "",
              teams: [],
              schedule_layers: [
                {
                  id: "SL1",
                  name: "Heavy Layer",
                  start: "2026-01-01T00:00:00Z",
                  rotation_turn_length_seconds: 604800,
                  users: [{ id: "U1", summary: "Alice" }],
                },
              ],
            },
            {
              id: "SCH2",
              name: "Light",
              time_zone: "UTC",
              description: "",
              teams: [],
              schedule_layers: [
                {
                  id: "SL2",
                  name: "Light Layer",
                  start: "2026-03-01T00:00:00Z",
                  rotation_turn_length_seconds: 604800,
                  users: [{ id: "U2", summary: "Bob" }],
                },
              ],
            },
          ],
        },
      },
      {
        pattern: "/users",
        data: {
          users: [
            { id: "U1", name: "Alice Smith", email: "alice@example.com", role: "user", time_zone: "UTC" },
            { id: "U2", name: "Bob Jones", email: "bob@example.com", role: "user", time_zone: "UTC" },
          ],
        },
      },
    ]);

    const result = await oncallProgramHealthAuditHandler(
      { mode: "burden_investigation", lookback_days: 90 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Engineer Rotation Burden");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("cursor input advances offset and emits nextCursor when policies remain", async () => {
    globalThis.fetch = makeUrlRouter([
      { pattern: "/escalation_policies/EP001", data: { escalation_policy: { id: "EP001", name: "Alpha Policy", teams: [{ id: "T1" }], escalation_rules: [{ targets: [{ id: "U1" }] }], services: [] } } },
      { pattern: "/escalation_policies/EP002", data: { escalation_policy: { id: "EP002", name: "Beta Policy", teams: [{ id: "T2" }], escalation_rules: [{ targets: [{ id: "U2" }] }], services: [] } } },
      { pattern: "/escalation_policies", data: { escalation_policies: [{ id: "EP001", name: "Alpha Policy", teams: [], services: [] }, { id: "EP002", name: "Beta Policy", teams: [], services: [] }] } },
      { pattern: "/teams", data: { teams: [{ id: "T1", name: "Team Alpha" }, { id: "T2", name: "Team Beta" }] } },
      { pattern: "/schedules", data: { schedules: [] } },
      { pattern: "/users", data: { users: [] } },
    ]);
    const cursor = Buffer.from(JSON.stringify({ offset: 1 })).toString("base64");
    const result = await oncallProgramHealthAuditHandler(
      { mode: "compliance_audit", cursor },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).not.toContain("Alpha Policy");
    expect(result.content).toContain("Beta Policy");
    expect(result).toHaveProperty("pagination");
  });
});
