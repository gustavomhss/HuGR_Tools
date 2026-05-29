import { describe, it, expect, vi, afterEach } from "vitest";
import { incidentHealthSnapshotHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

const DASHBOARD_FIXTURE = {
  status_dashboard: {
    id: "PDQ1W2E3",
    name: "Production Health",
    url_slug: "production-health",
    updated_at: "2026-03-18T10:00:00Z",
  },
};

// ─── Tests ────────────────────────────────────────────────────────

describe("incidentHealthSnapshotHandler", () => {
  it("blast radius mode returns full health snapshot with dependencies", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/service_dependencies/business_services/")) {
        return jsonResponse({
          relationships: [
            {
              supporting_service: { id: "SVC002", type: "technical_service", summary: "Payment Gateway" },
              dependent_service: { id: "BSVC001", type: "business_service", summary: "Payment API" },
            },
          ],
        });
      }
      if (url.includes("/status_dashboards/PDQ1W2E3/service_impacts")) {
        return jsonResponse({
          service_impacts: [
            { id: "BSVC001", name: "Payment API", type: "business_service", status: "impacted", additional_fields: { status_score: 2 } },
            { id: "SVC002", name: "Payment Gateway", type: "technical_service", status: "critical", additional_fields: { status_score: 3 } },
          ],
        });
      }
      if (url.includes("/status_dashboards/PDQ1W2E3")) {
        return jsonResponse(DASHBOARD_FIXTURE);
      }
      if (url.includes("/business_services/impacts")) {
        return jsonResponse({
          business_services: [
            { id: "BSVC001", name: "Payment API", description: "Core payment processing", point_of_contact: "payments-team", team: { id: "TEAM001" }, status: "impacted" },
          ],
        });
      }
      return jsonResponse({});
    });

    const result = await incidentHealthSnapshotHandler(
      { dashboard_id: "PDQ1W2E3", mode: "BLAST_RADIUS" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Production Health");
    expect(result.content).toContain("Payment API");
    expect(result.content).toContain("Payment Gateway");
    expect(result.content).toContain("HIGH");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("HIGH severity blast radius"))).toBe(true);
  });

  it("raises error when dashboard_id does not exist", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: "Not Found" }), { status: 404 });
    });

    await expect(
      incidentHealthSnapshotHandler({ dashboard_id: "NONEXISTENT", mode: "BLAST_RADIUS" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when business service impacts call returns 500", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/status_dashboards/PDQ1W2E3/service_impacts")) {
        return jsonResponse({
          service_impacts: [
            { id: "BSVC001", name: "Payment API", type: "business_service", status: "impacted", additional_fields: { status_score: 2 } },
          ],
        });
      }
      if (url.includes("/status_dashboards/PDQ1W2E3")) {
        return jsonResponse(DASHBOARD_FIXTURE);
      }
      if (url.includes("/business_services/impacts")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return jsonResponse({});
    });

    const result = await incidentHealthSnapshotHandler(
      { dashboard_id: "PDQ1W2E3", mode: "BLAST_RADIUS" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Production Health");
    expect(result.content).toContain("NOMINAL");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("returns NOMINAL severity when no services are impacted", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/status_dashboards/PDQ1W2E3/service_impacts")) {
        return jsonResponse({ service_impacts: [] });
      }
      if (url.includes("/status_dashboards/PDQ1W2E3")) {
        return jsonResponse(DASHBOARD_FIXTURE);
      }
      if (url.includes("/business_services/impacts")) {
        return jsonResponse({ business_services: [] });
      }
      return jsonResponse({});
    });

    const result = await incidentHealthSnapshotHandler(
      { dashboard_id: "PDQ1W2E3", mode: "BLAST_RADIUS" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NOMINAL");
    expect(result.content).toContain("no impacted business services");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.every((h) => !h.includes("CRITICAL blast radius") && !h.includes("HIGH severity"))).toBe(true);
  });

  it("recovery verification mode computes correct recovery percentage and flags remaining impact", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/service_dependencies/business_services/")) {
        return jsonResponse({ relationships: [] });
      }
      if (url.includes("/status_dashboards/PDQ1W2E3/service_impacts")) {
        return jsonResponse({
          service_impacts: [
            { id: "BSVC001", name: "Payment API", type: "business_service", status: "active", additional_fields: { status_score: 0 } },
            { id: "BSVC002", name: "Auth Service", type: "business_service", status: "impacted", additional_fields: { status_score: 2 } },
          ],
        });
      }
      if (url.includes("/status_dashboards/PDQ1W2E3")) {
        return jsonResponse({
          status_dashboard: {
            id: "PDQ1W2E3",
            name: "Production Health",
            url_slug: "production-health",
            updated_at: "2026-03-18T11:00:00Z",
          },
        });
      }
      if (url.includes("/business_services/impacts")) {
        return jsonResponse({
          business_services: [
            { id: "BSVC002", name: "Auth Service", description: "Authentication service", point_of_contact: "auth-team", team: { id: "TEAM002" }, status: "impacted" },
          ],
        });
      }
      return jsonResponse({});
    });

    const result = await incidentHealthSnapshotHandler(
      { dashboard_id: "PDQ1W2E3", mode: "RECOVERY_VERIFICATION" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("RECOVERY_VERIFICATION");
    expect(result.content).toContain("50%");
    expect(result.content).toContain("Auth Service");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("still showing impact"))).toBe(true);
    expect(result.hints.every((h) => !h.includes("fully recovered"))).toBe(true);
  });
});
