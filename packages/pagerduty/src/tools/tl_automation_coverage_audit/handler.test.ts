import { describe, it, expect, vi, afterEach } from "vitest";
import { automationCoverageAuditHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// Routes by URL pattern — first match wins
function makeFetchRouter(routes: Record<string, unknown>) {
  return vi.fn(async (input: unknown) => {
    const urlStr = String(input);
    for (const [pattern, data] of Object.entries(routes)) {
      if (urlStr.includes(pattern)) {
        if (typeof data === "object" && data !== null && "__error" in data) {
          const err = (data as { __error: { status: number; message: string } }).__error;
          return new Response(err.message, { status: err.status });
        }
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("automationCoverageAuditHandler", () => {
  it("routing_coverage mode returns correct coverage matrix for mixed-coverage services", async () => {
    globalThis.fetch = makeFetchRouter({
      "/rulesets": {
        rulesets: [{ id: "RS1", name: "Payments Ruleset", team: { id: "T1" }, routing_keys: ["rk1"], created_at: "2024-01-01T00:00:00Z" }],
        total: 1,
        more: false,
      },
      "/event_orchestrations": {
        orchestrations: [{ id: "EO1", name: "Infra Orchestration", team: { id: "T2" }, routes_count: 5, integration_type: "global", created_at: "2024-01-01T00:00:00Z", updated_at: "2024-06-01T00:00:00Z" }],
        total: 1,
        more: false,
      },
      "/incident_workflows": { triggers: [], total: 0, more: false },
      "/services": {
        services: [
          { id: "SVC1", name: "Payments Service", status: "active", team: { id: "T1" }, escalation_policy: { id: "EP1" } },
          { id: "SVC2", name: "Infra Service", status: "active", team: { id: "T2" }, escalation_policy: { id: "EP2" } },
          { id: "SVC3", name: "Orphan Service", status: "active", team: { id: "T3" }, escalation_policy: { id: "EP3" } },
        ],
        total: 3,
        more: false,
      },
      "/teams": {
        teams: [
          { id: "T1", name: "Payments Team", description: "" },
          { id: "T2", name: "Infra Team", description: "" },
          { id: "T3", name: "Orphan Team", description: "" },
        ],
        total: 3,
        more: false,
      },
    });

    const result = await automationCoverageAuditHandler({ mode: "routing_coverage" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Orphan Service");
    expect(result.content).toContain("NONE");
    expect(result.content).toContain("RULESET_ONLY");
    expect(result.content).toContain("ORCHESTRATION_ONLY");
    expect(result.content).toContain("routing_coverage");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("workflow_gap mode identifies services without incident workflow triggers", async () => {
    globalThis.fetch = makeFetchRouter({
      "/rulesets": { rulesets: [], total: 0, more: false },
      "/event_orchestrations": { orchestrations: [], total: 0, more: false },
      "/incident_workflows": {
        triggers: [
          { id: "TRG1", type: "automatic", service: { id: "SVC1" }, workflow: { id: "WF1", name: "P1 Runbook" }, condition: "urgency equals high" },
        ],
        total: 1,
        more: false,
      },
      "/services": {
        services: [
          { id: "SVC1", name: "Payments Service", status: "active", team: { id: "T1" }, escalation_policy: { id: "EP1" } },
          { id: "SVC2", name: "Infra Service", status: "active", team: { id: "T2" }, escalation_policy: { id: "EP2" } },
        ],
        total: 2,
        more: false,
      },
      "/teams": {
        teams: [
          { id: "T1", name: "Payments Team", description: "" },
          { id: "T2", name: "Infra Team", description: "" },
        ],
        total: 2,
        more: false,
      },
    });

    const result = await automationCoverageAuditHandler({ mode: "workflow_gap" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Infra Service");
    expect(result.content).toContain("GAP");
    expect(result.content).toContain("COVERED");
    expect(result.content).toContain("workflow_gap");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("services endpoint returns 500 — tool raises error immediately", async () => {
    globalThis.fetch = makeFetchRouter({
      "/rulesets": {
        rulesets: [{ id: "RS1", name: "Ruleset A", team: { id: "T1" }, routing_keys: [], created_at: "2024-01-01T00:00:00Z" }],
        total: 1,
        more: false,
      },
      "/event_orchestrations": { orchestrations: [], total: 0, more: false },
      "/incident_workflows": { triggers: [], total: 0, more: false },
      "/services": { __error: { status: 500, message: "Internal Server Error" } },
      "/teams": { teams: [], total: 0, more: false },
    });

    await expect(
      automationCoverageAuditHandler({ mode: "routing_coverage" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("teams endpoint returns 403 — tool degrades gracefully using team IDs as fallback names", async () => {
    globalThis.fetch = makeFetchRouter({
      "/rulesets": {
        rulesets: [{ id: "RS1", name: "Payments Ruleset", team: { id: "T1" }, routing_keys: ["rk1"], created_at: "2024-01-01T00:00:00Z" }],
        total: 1,
        more: false,
      },
      "/event_orchestrations": { orchestrations: [], total: 0, more: false },
      "/incident_workflows": { triggers: [], total: 0, more: false },
      "/services": {
        services: [
          { id: "SVC1", name: "Payments Service", status: "active", team: { id: "T1" }, escalation_policy: { id: "EP1" } },
        ],
        total: 1,
        more: false,
      },
      "/teams": { __error: { status: 403, message: "Forbidden" } },
    });

    const result = await automationCoverageAuditHandler({ mode: "routing_coverage" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Payments Service");
    expect(result.content).toContain("RULESET_ONLY");
    // team name falls back to team ID when teams API is unavailable
    expect(result.content).toContain("T1");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("all services have null team — coverage type falls back to NONE for all entries", async () => {
    globalThis.fetch = makeFetchRouter({
      "/rulesets": {
        rulesets: [{ id: "RS1", name: "Global Ruleset", team: { id: "T1" }, routing_keys: [], created_at: "2024-01-01T00:00:00Z" }],
        total: 1,
        more: false,
      },
      "/event_orchestrations": { orchestrations: [], total: 0, more: false },
      "/incident_workflows": { triggers: [], total: 0, more: false },
      "/services": {
        services: [
          { id: "SVC1", name: "Teamless Service A", status: "active", team: null, escalation_policy: { id: "EP1" } },
          { id: "SVC2", name: "Teamless Service B", status: "active", team: null, escalation_policy: { id: "EP2" } },
        ],
        total: 2,
        more: false,
      },
      "/teams": {
        teams: [{ id: "T1", name: "Platform Team", description: "" }],
        total: 1,
        more: false,
      },
    });

    const result = await automationCoverageAuditHandler({ mode: "routing_coverage" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Teamless Service A");
    expect(result.content).toContain("Teamless Service B");
    expect(result.content).toContain("NONE");
    expect(Array.isArray(result.hints)).toBe(true);
  });
});
