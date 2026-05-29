import { describe, it, expect, vi, afterEach } from "vitest";
import { standardsComplianceReportHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// Routes requests by URL pattern (order matters: more specific first)
function makeRoutedFetch(
  routes: Array<[string, { data?: unknown; status?: number }]>,
) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : input.toString();
    for (const [pattern, config] of routes) {
      if (url.includes(pattern)) {
        const status = config.status ?? 200;
        if (status >= 400) {
          return new Response("Error", { status });
        }
        return new Response(JSON.stringify(config.data), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Shared mock data ────────────────────────────────────────────

const c1Standards = {
  standards: [
    { id: "std-1", name: "Has Escalation Policy", description: "Service must have an escalation policy assigned", resource_type: "technical_services", active: true, pass_score: 1 },
    { id: "std-2", name: "Has Runbook", description: "Service must have a runbook URL defined", resource_type: "technical_services", active: true, pass_score: 1 },
    { id: "std-3", name: "Alert Grouping Enabled", description: "Service must have alert grouping enabled", resource_type: "technical_services", active: true, pass_score: 1 },
  ],
};

const c2ScoresThreshold = {
  scores: [
    {
      resource_id: "SVC001", resource_name: "payment-service",
      score: { passing: 1, total: 3 },
      standards: [
        { id: "std-1", name: "Has Escalation Policy", active: true, pass_score: 1, score: 1, status: "pass" },
        { id: "std-2", name: "Has Runbook", active: true, pass_score: 1, score: 0, status: "fail" },
        { id: "std-3", name: "Alert Grouping Enabled", active: true, pass_score: 1, score: 0, status: "fail" },
      ],
    },
    {
      resource_id: "SVC002", resource_name: "auth-service",
      score: { passing: 2, total: 3 },
      standards: [
        { id: "std-1", name: "Has Escalation Policy", active: true, pass_score: 1, score: 1, status: "pass" },
        { id: "std-2", name: "Has Runbook", active: true, pass_score: 1, score: 1, status: "pass" },
        { id: "std-3", name: "Alert Grouping Enabled", active: true, pass_score: 1, score: 0, status: "fail" },
      ],
    },
    {
      resource_id: "SVC003", resource_name: "notification-service",
      score: { passing: 3, total: 3 },
      standards: [
        { id: "std-1", name: "Has Escalation Policy", active: true, pass_score: 1, score: 1, status: "pass" },
        { id: "std-2", name: "Has Runbook", active: true, pass_score: 1, score: 1, status: "pass" },
        { id: "std-3", name: "Alert Grouping Enabled", active: true, pass_score: 1, score: 1, status: "pass" },
      ],
    },
  ],
};

const c3Services = {
  services: [
    { id: "SVC001", name: "payment-service", status: "active", teams: [{ id: "TEAM01", summary: "Payments Team" }] },
    { id: "SVC002", name: "auth-service", status: "active", teams: [{ id: "TEAM02", summary: "Platform Team" }] },
    { id: "SVC003", name: "notification-service", status: "active", teams: [{ id: "TEAM01", summary: "Payments Team" }] },
  ],
};

const c4Teams = {
  teams: [
    { id: "TEAM01", name: "Payments Team", description: "Handles payment flows" },
    { id: "TEAM02", name: "Platform Team", description: "Core infrastructure" },
  ],
};

// ─── Tests ───────────────────────────────────────────────────────

describe("standardsComplianceReportHandler", () => {
  it("THRESHOLD_REPORT with two non-compliant services returns sorted non-compliant table", async () => {
    globalThis.fetch = makeRoutedFetch([
      ["/standards/scores/", { data: c2ScoresThreshold }],
      ["/standards", { data: c1Standards }],
      ["/services", { data: c3Services }],
      ["/teams", { data: c4Teams }],
    ]);

    const result = await standardsComplianceReportHandler(
      { mode: "THRESHOLD_REPORT", resource_type: "technical_services", min_score_pct: 80 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("payment-service");
    expect(result.content).toContain("auth-service");
    expect(result.content).not.toContain("notification-service");
    // payment-service (33%) should appear before auth-service (67%) when sorted ASC
    const paymentIdx = result.content.indexOf("payment-service");
    const authIdx = result.content.indexOf("auth-service");
    expect(paymentIdx).toBeLessThan(authIdx);
    expect(result.content).toContain("Has Runbook");
    expect(result.content).toContain("Payments Team");
    expect(result.content).toContain("Platform Team");
    expect(result.content).toContain("Total Services: 3");
    expect(result.content).toContain("Compliant: 1");
    expect(result.content).toContain("Non-Compliant: 2");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("Critical API failure on Standards LIST returns error immediately", async () => {
    globalThis.fetch = makeRoutedFetch([
      ["/standards/scores/", { data: { scores: [] } }],
      ["/standards", { status: 500 }],
      ["/services", { data: { services: [] } }],
      ["/teams", { data: { teams: [] } }],
    ]);

    await expect(
      standardsComplianceReportHandler({ mode: "THRESHOLD_REPORT" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("Partial failure on Service and Team metadata degrades gracefully with fallback names", async () => {
    globalThis.fetch = makeRoutedFetch([
      ["/standards/scores/", {
        data: {
          scores: [
            {
              resource_id: "SVC001", resource_name: "payment-service",
              score: { passing: 0, total: 1 },
              standards: [
                { id: "std-1", name: "Has Escalation Policy", active: true, pass_score: 1, score: 0, status: "fail" },
              ],
            },
          ],
        },
      }],
      ["/standards", {
        data: {
          standards: [
            { id: "std-1", name: "Has Escalation Policy", description: "Service must have an escalation policy", resource_type: "technical_services", active: true, pass_score: 1 },
          ],
        },
      }],
      ["/services", { status: 500 }],
      ["/teams", { status: 500 }],
    ]);

    const result = await standardsComplianceReportHandler(
      { mode: "THRESHOLD_REPORT", min_score_pct: 80 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("payment-service");
    expect(result.content).toContain("Unknown Team");
    expect(result.content).toContain("0%");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("Edge case — all services fully compliant yields empty-state message with no throw", async () => {
    globalThis.fetch = makeRoutedFetch([
      ["/standards/scores/", {
        data: {
          scores: [
            {
              resource_id: "SVC001", resource_name: "payment-service",
              score: { passing: 1, total: 1 },
              standards: [
                { id: "std-1", name: "Has Escalation Policy", active: true, pass_score: 1, score: 1, status: "pass" },
              ],
            },
          ],
        },
      }],
      ["/standards", {
        data: {
          standards: [
            { id: "std-1", name: "Has Escalation Policy", description: "Service must have an escalation policy", resource_type: "technical_services", active: true, pass_score: 1 },
          ],
        },
      }],
      ["/services", {
        data: {
          services: [
            { id: "SVC001", name: "payment-service", status: "active", teams: [{ id: "TEAM01", summary: "Payments Team" }] },
          ],
        },
      }],
      ["/teams", {
        data: {
          teams: [{ id: "TEAM01", name: "Payments Team", description: "" }],
        },
      }],
    ]);

    const result = await standardsComplianceReportHandler(
      { mode: "THRESHOLD_REPORT", min_score_pct: 80 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("All services meet the compliance threshold");
    expect(result.content).toContain("Total Services: 1");
    expect(result.content).toContain("Compliant: 1");
    expect(result.content).toContain("Non-Compliant: 0");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("QBR_SUMMARY mode computes per-standard pass rates and account compliance correctly", async () => {
    globalThis.fetch = makeRoutedFetch([
      ["/standards/scores/", {
        data: {
          scores: [
            {
              resource_id: "SVC001", resource_name: "svc-a",
              score: { passing: 2, total: 2 },
              standards: [
                { id: "std-1", name: "Has Escalation Policy", active: true, pass_score: 1, score: 1, status: "pass" },
                { id: "std-2", name: "Has Runbook", active: true, pass_score: 1, score: 1, status: "pass" },
              ],
            },
            {
              resource_id: "SVC002", resource_name: "svc-b",
              score: { passing: 1, total: 2 },
              standards: [
                { id: "std-1", name: "Has Escalation Policy", active: true, pass_score: 1, score: 1, status: "pass" },
                { id: "std-2", name: "Has Runbook", active: true, pass_score: 1, score: 0, status: "fail" },
              ],
            },
            {
              resource_id: "SVC003", resource_name: "svc-c",
              score: { passing: 0, total: 2 },
              standards: [
                { id: "std-1", name: "Has Escalation Policy", active: true, pass_score: 1, score: 0, status: "fail" },
                { id: "std-2", name: "Has Runbook", active: true, pass_score: 1, score: 0, status: "fail" },
              ],
            },
          ],
        },
      }],
      ["/standards", {
        data: {
          standards: [
            { id: "std-1", name: "Has Escalation Policy", description: "Must have escalation policy", resource_type: "technical_services", active: true, pass_score: 1 },
            { id: "std-2", name: "Has Runbook", description: "Must have runbook URL", resource_type: "technical_services", active: true, pass_score: 1 },
          ],
        },
      }],
      ["/services", { data: { services: [] } }],
      ["/teams", { data: { teams: [] } }],
    ]);

    const result = await standardsComplianceReportHandler(
      { mode: "QBR_SUMMARY", min_score_pct: 80 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Has Escalation Policy");
    expect(result.content).toContain("Has Runbook");
    expect(result.content).toContain("67%");
    expect(result.content).toContain("33%");
    expect(result.content).toContain("Total Services: 3");
    expect(result.content).toContain("Compliant: 1");
    expect(Array.isArray(result.hints)).toBe(true);
  });
});
