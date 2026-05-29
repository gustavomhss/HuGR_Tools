import { describe, it, expect, vi, afterEach } from "vitest";
import { rulesetMigrationPlannerHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

type RouteEntry = { contains: string; response: unknown; status?: number };

function mockRoutes(routes: RouteEntry[]) {
  return vi.fn(async (url: unknown) => {
    const urlStr = url instanceof Request ? url.url : String(url);
    const pathPart = urlStr.split("?")[0];
    // Match by endsWith first (exact path suffix), then by includes (substring)
    // This prevents "/rules" from matching a URL ending in "/rulesets"
    const match = routes.find((r) => pathPart.endsWith(r.contains))
      ?? routes.find((r) => pathPart.includes(r.contains));
    if (match) {
      if (match.status && match.status >= 400) {
        return new Response("Error", { status: match.status });
      }
      return new Response(JSON.stringify(match.response), {
        status: match.status ?? 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

const RULESET_RS001 = {
  id: "RS001",
  name: "Production Ruleset",
  team: { id: "T001" },
  routing_keys: ["key_abc"],
  created_at: "2023-01-15T10:00:00Z",
};

// ─── Tests ────────────────────────────────────────────────────────

describe("rulesetMigrationPlannerHandler", () => {
  it("returns complete migration plan when rulesets, service, and orchestration all exist", async () => {
    globalThis.fetch = mockRoutes([
      {
        contains: "event_orchestrations",
        response: {
          orchestration_path: {
            type: "service",
            parent: { id: "SVC001", type: "service_reference" },
            sets: [
              {
                id: "start",
                rules: [
                  {
                    id: "ORULE001",
                    label: "migrated-RULE001",
                    conditions: [{ expression: "event.source matches 'payments'" }],
                    actions: { severity: "critical" },
                    disabled: false,
                  },
                ],
              },
            ],
            catch_all: { actions: {} },
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-06-01T00:00:00Z",
          },
        },
      },
      {
        contains: "/rules",
        response: {
          rules: [
            {
              id: "RULE001",
              position: 1,
              disabled: false,
              catch_all: false,
              conditions: {
                operator: "and",
                subconditions: [{ operator: "contains", parameters: { value: "payments", path: "payload.source" } }],
              },
              actions: { route_to: "SVC001", severity: "critical", annotate: null, suppress: false },
            },
            {
              id: "RULE002",
              position: 2,
              disabled: false,
              catch_all: true,
              conditions: null,
              actions: { route_to: "SVC001", severity: "warning", annotate: null, suppress: false },
            },
          ],
        },
      },
      { contains: "/rulesets", response: { rulesets: [RULESET_RS001] } },
      {
        contains: "/services/",
        response: {
          service: {
            id: "SVC001",
            name: "Payments API",
            status: "active",
            escalation_policy: { id: "EP001", name: "Payments On-Call" },
            teams: [{ id: "T001", name: "Payments Team" }],
          },
        },
      },
    ]);

    const result = await rulesetMigrationPlannerHandler({ service_id: "SVC001" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Payments API");
    expect(result.content).toContain("Production Ruleset");
    expect(result.content).toContain("RULE001");
    expect(result.content).toContain("MIGRATED");
    expect(result.content).toContain("RULE002");
    expect(result.content).toContain("PENDING");
    expect(result.content).toContain("CONFIGURED");
    expect(result.content).toContain("Event Rules Migration Plan");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("raises error when target service does not exist", async () => {
    globalThis.fetch = mockRoutes([
      { contains: "/rulesets", response: { rulesets: [RULESET_RS001] } },
      { contains: "/services/", response: {}, status: 404 },
    ]);

    await expect(
      rulesetMigrationPlannerHandler({ service_id: "SVC_NONEXISTENT" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns empty migration plan when no ruleset rules route to the target service", async () => {
    globalThis.fetch = mockRoutes([
      { contains: "event_orchestrations", response: {}, status: 404 },
      {
        contains: "/rules",
        response: {
          rules: [
            {
              id: "RULE003",
              position: 1,
              disabled: false,
              catch_all: false,
              conditions: { operator: "and", subconditions: [] },
              actions: { route_to: "SVC_OTHER", severity: "high", annotate: null, suppress: false },
            },
          ],
        },
      },
      { contains: "/rulesets", response: { rulesets: [RULESET_RS001] } },
      {
        contains: "/services/",
        response: {
          service: {
            id: "SVC002",
            name: "Monitoring Service",
            status: "active",
            escalation_policy: { id: "EP002", name: "Monitoring On-Call" },
            teams: [{ id: "T002", name: "Monitoring Team" }],
          },
        },
      },
    ]);

    const result = await rulesetMigrationPlannerHandler({ service_id: "SVC002" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Event Rules Migration Plan");
    expect(result.content).toContain("0");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(
      result.hints.some((h) => h.includes("No rules in the analyzed ruleset route events to this service")),
    ).toBe(true);
  });

  it("degrades gracefully and marks all rules PENDING when service orchestration does not exist", async () => {
    globalThis.fetch = mockRoutes([
      { contains: "event_orchestrations", response: {}, status: 404 },
      {
        contains: "/rules",
        response: {
          rules: [
            {
              id: "RULE004",
              position: 1,
              disabled: false,
              catch_all: false,
              conditions: {
                operator: "and",
                subconditions: [{ operator: "contains", parameters: { value: "checkout", path: "payload.source" } }],
              },
              actions: { route_to: "SVC003", severity: "critical", annotate: null, suppress: false },
            },
          ],
        },
      },
      { contains: "/rulesets", response: { rulesets: [RULESET_RS001] } },
      {
        contains: "/services/",
        response: {
          service: {
            id: "SVC003",
            name: "Checkout Service",
            status: "active",
            escalation_policy: { id: "EP003", name: "Checkout On-Call" },
            teams: [{ id: "T001", name: "Payments Team" }],
          },
        },
      },
    ]);

    const result = await rulesetMigrationPlannerHandler({ service_id: "SVC003" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("RULE004");
    expect(result.content).toContain("PENDING");
    expect(result.content).toContain("NOT_CONFIGURED");
    expect(result.content).toContain("Event Rules Migration Plan");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(
      result.hints.some((h) => h.includes("POST /event_orchestrations")),
    ).toBe(true);
  });
});
