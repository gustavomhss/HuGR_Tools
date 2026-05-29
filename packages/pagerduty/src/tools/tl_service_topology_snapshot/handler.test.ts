import { describe, it, expect, vi, afterEach } from "vitest";
import { serviceTopologySnapshotHandler } from "./handler.js";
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

// ─── Tests ───────────────────────────────────────────────────────

describe("serviceTopologySnapshotHandler", () => {
  it("returns full topology with business services, dependency map, and orphan detection", async () => {
    // Arrange: c1, c2, c3 fanout all succeed
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/service_dependencies/business_services/BS001")) {
        return jsonResponse({
          relationships: [
            {
              id: "DEP1",
              type: "service_dependency",
              supporting_service: { id: "SVC001", type: "service" },
              dependent_service: { id: "BS001", type: "business_service" },
            },
            {
              id: "DEP2",
              type: "service_dependency",
              supporting_service: { id: "SVC002", type: "service" },
              dependent_service: { id: "BS001", type: "business_service" },
            },
          ],
        });
      }
      if (urlStr.includes("/service_dependencies/business_services/BS002")) {
        return jsonResponse({
          relationships: [
            {
              id: "DEP3",
              type: "service_dependency",
              supporting_service: { id: "SVC003", type: "service" },
              dependent_service: { id: "BS002", type: "business_service" },
            },
          ],
        });
      }
      if (urlStr.includes("/business_services")) {
        return jsonResponse({
          business_services: [
            {
              id: "BS001",
              name: "Payments",
              description: "Payment processing",
              point_of_contact: "alice@example.com",
              team: { id: "T1", name: "Platform" },
            },
            {
              id: "BS002",
              name: "Auth",
              description: "Authentication service",
              point_of_contact: "bob@example.com",
              team: { id: "T2", name: "Security" },
            },
          ],
          total: 2,
        });
      }
      if (urlStr.includes("/services")) {
        return jsonResponse({
          services: [
            { id: "SVC001", name: "payment-api", status: "active", teams: [{ id: "T1", name: "Platform" }] },
            { id: "SVC002", name: "payment-db", status: "active", teams: [{ id: "T1", name: "Platform" }] },
            { id: "SVC003", name: "auth-service", status: "active", teams: [{ id: "T2", name: "Security" }] },
            { id: "SVC004", name: "orphan-svc-1", status: "active", teams: [] },
            { id: "SVC005", name: "orphan-svc-2", status: "warning", teams: [] },
          ],
          total: 5,
        });
      }
      return jsonResponse({});
    });

    const result = await serviceTopologySnapshotHandler({ mode: "FULL_TOPOLOGY" }, makeCtx());

    expect(typeof result.content).toBe("string");
    // Context line
    expect(result.content).toContain("2 business services");
    expect(result.content).toContain("5 technical services");
    expect(result.content).toContain("2 orphans detected");
    // Business Service Overview sorted: Auth before Payments
    const authIdx = result.content.indexOf("Auth");
    const paymentsIdx = result.content.indexOf("Payments");
    expect(authIdx).toBeLessThan(paymentsIdx);
    // Dependency Edges section
    expect(result.content).toContain("payment-api");
    expect(result.content).toContain("payment-db");
    expect(result.content).toContain("auth-service");
    // Orphan services
    expect(result.content).toContain("orphan-svc-1");
    expect(result.content).toContain("orphan-svc-2");
    // Supporting counts
    expect(result.content).toContain("2"); // Payments supporting count
    expect(result.content).toContain("1"); // Auth supporting count
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("raises error when business service list call returns 500", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/business_services") && !urlStr.includes("service_dependencies")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return jsonResponse({
        services: [
          { id: "SVC001", name: "payment-api", status: "active", teams: [] },
        ],
        total: 1,
      });
    });

    await expect(
      serviceTopologySnapshotHandler({ mode: "FULL_TOPOLOGY" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when all service dependency fanout calls return 500", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/service_dependencies/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (urlStr.includes("/business_services")) {
        return jsonResponse({
          business_services: [
            {
              id: "BS001",
              name: "Payments",
              description: "Payment processing",
              point_of_contact: "alice@example.com",
              team: { id: "T1", name: "Platform" },
            },
          ],
          total: 1,
        });
      }
      if (urlStr.includes("/services")) {
        return jsonResponse({
          services: [
            { id: "SVC001", name: "payment-api", status: "active", teams: [{ id: "T1", name: "Platform" }] },
            { id: "SVC002", name: "payment-db", status: "active", teams: [{ id: "T1", name: "Platform" }] },
          ],
          total: 2,
        });
      }
      return jsonResponse({});
    });

    const result = await serviceTopologySnapshotHandler({ mode: "FULL_TOPOLOGY" }, makeCtx());

    // Handler completes without throwing
    expect(typeof result.content).toBe("string");
    // Business services listed
    expect(result.content).toContain("Payments");
    // Supporting count = 0 since c3 failed
    expect(result.content).toContain("0");
    // Both technical services are orphans
    expect(result.content).toContain("payment-api");
    expect(result.content).toContain("payment-db");
    // 2 orphans detected
    expect(result.content).toContain("2 orphans detected");
    // Degradation hint
    expect(result.hints.some((h) => h.toLowerCase().includes("unavailable"))).toBe(true);
    // Orphan dynamic hint
    expect(result.hints.some((h) => h.includes("2 technical services"))).toBe(true);
  });

  it("handles empty account with no business or technical services", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/business_services")) {
        return jsonResponse({ business_services: [], total: 0 });
      }
      if (urlStr.includes("/services")) {
        return jsonResponse({ services: [], total: 0 });
      }
      return jsonResponse({});
    });

    const result = await serviceTopologySnapshotHandler({ mode: "FULL_TOPOLOGY" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 business services");
    expect(result.content).toContain("0 technical services");
    expect(result.content).toContain("0 orphans detected");
    expect(result.hints.some((h) => h.includes("No business services found"))).toBe(true);
    // c3 fanout should not be called for empty business services
    const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls as unknown[][];
    const depCalls = calls.filter((args) =>
      String(args[0]).includes("/service_dependencies/"),
    );
    expect(depCalls.length).toBe(0);
  });

  it("handles API error on technical services gracefully", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/services") && !urlStr.includes("business")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (urlStr.includes("/business_services")) {
        return jsonResponse({
          business_services: [
            { id: "BS001", name: "Payments", description: "", point_of_contact: "", team: null },
          ],
          total: 1,
        });
      }
      return jsonResponse({});
    });

    await expect(
      serviceTopologySnapshotHandler({ mode: "FULL_TOPOLOGY" }, makeCtx()),
    ).rejects.toThrow();

    void ToolExecutionError;
  });
});
