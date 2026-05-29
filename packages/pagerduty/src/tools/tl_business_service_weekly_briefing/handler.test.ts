import { describe, it, expect, vi, afterEach } from "vitest";
import { businessServiceWeeklyBriefingHandler } from "./handler.js";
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

// Routes fetch calls to different responses based on URL substring.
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

describe("businessServiceWeeklyBriefingHandler", () => {
  it("returns correlated briefing table when all APIs return valid data", async () => {
    globalThis.fetch = makeUrlRouter([
      {
        pattern: "/business_services",
        data: {
          business_services: [
            {
              id: "BS001",
              name: "Checkout",
              description: "E-commerce checkout flow",
              point_of_contact: "Alice",
              team: { id: "T001", name: "Payments Team" },
            },
            {
              id: "BS002",
              name: "Authentication",
              description: "User login and SSO",
              point_of_contact: "Bob",
              team: { id: "T002", name: "Platform Team" },
            },
          ],
          total: 2,
          more: false,
        },
      },
      {
        pattern: "/incidents",
        data: {
          incidents: [
            {
              id: "INC001",
              title: "Payment gateway timeout",
              status: "triggered",
              urgency: "high",
              created_at: "2026-03-17T10:00:00Z",
              service: { id: "SVC001", name: "payment-svc" },
              business_services: [{ id: "BS001", name: "Checkout" }],
            },
            {
              id: "INC002",
              title: "Auth latency elevated",
              status: "acknowledged",
              urgency: "low",
              created_at: "2026-03-16T08:00:00Z",
              service: { id: "SVC002", name: "auth-svc" },
              business_services: [{ id: "BS002", name: "Authentication" }],
            },
          ],
          total: 2,
          more: false,
        },
      },
    ]);
    const result = await businessServiceWeeklyBriefingHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Checkout");
    expect(result.content).toContain("Authentication");
    expect(result.content).toContain("Showing 2 business services with 2 incidents");
    expect(Array.isArray(result.hints)).toBe(true);
    // Checkout should appear before Authentication (sorted by triggered_count DESC)
    const checkoutIdx = result.content.indexOf("Checkout");
    const authIdx = result.content.indexOf("Authentication");
    expect(checkoutIdx).toBeLessThan(authIdx);
    // Dynamic hint for triggered services
    const triggeredHint = result.hints.some((h) => h.includes("business service(s) have at least one triggered"));
    expect(triggeredHint).toBe(true);
    // Dynamic hint for high urgency
    const urgencyHint = result.hints.some((h) => h.includes("high-urgency active incident"));
    expect(urgencyHint).toBe(true);
  });

  it("raises error when business services API returns 500", async () => {
    globalThis.fetch = makeUrlRouter([
      {
        pattern: "/business_services",
        data: { error: "Internal Server Error" },
        status: 500,
      },
      {
        pattern: "/incidents",
        data: { incidents: [], total: 0, more: false },
      },
    ]);
    await expect(
      businessServiceWeeklyBriefingHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("raises error when incidents API returns 500", async () => {
    globalThis.fetch = makeUrlRouter([
      {
        pattern: "/business_services",
        data: {
          business_services: [
            {
              id: "BS001",
              name: "Checkout",
              description: "E-commerce checkout flow",
              point_of_contact: "Alice",
              team: { id: "T001", name: "Payments Team" },
            },
          ],
          total: 1,
          more: false,
        },
      },
      {
        pattern: "/incidents",
        data: { error: "Internal Server Error" },
        status: 500,
      },
    ]);
    await expect(
      businessServiceWeeklyBriefingHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("renders all-zero counts when no incidents exist in the review period", async () => {
    globalThis.fetch = makeUrlRouter([
      {
        pattern: "/business_services",
        data: {
          business_services: [
            {
              id: "BS001",
              name: "Checkout",
              description: "E-commerce",
              point_of_contact: "Alice",
              team: { id: "T001", name: "Payments Team" },
            },
          ],
          total: 1,
          more: false,
        },
      },
      {
        pattern: "/incidents",
        data: { incidents: [], total: 0, more: false },
      },
    ]);
    const result = await businessServiceWeeklyBriefingHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Checkout");
    expect(result.content).toContain("0 incidents");
    // No triggered or high urgency hints
    const triggeredHint = result.hints.some((h) => h.includes("business service(s) have at least one triggered"));
    expect(triggeredHint).toBe(false);
    const urgencyHint = result.hints.some((h) => h.includes("high-urgency active incident"));
    expect(urgencyHint).toBe(false);
    // Active incidents section shows no active incidents
    expect(result.content).toContain("no active incidents");
  });

  it("fires unassigned hint when incidents have no business service association", async () => {
    globalThis.fetch = makeUrlRouter([
      {
        pattern: "/business_services",
        data: {
          business_services: [
            {
              id: "BS001",
              name: "Checkout",
              description: "E-commerce",
              point_of_contact: "Alice",
              team: { id: "T001", name: "Payments Team" },
            },
          ],
          total: 1,
          more: false,
        },
      },
      {
        pattern: "/incidents",
        data: {
          incidents: [
            {
              id: "INC001",
              title: "Orphan incident with no business service",
              status: "triggered",
              urgency: "high",
              created_at: "2026-03-17T10:00:00Z",
              service: { id: "SVC999", name: "unmapped-svc" },
              business_services: [],
            },
          ],
          total: 1,
          more: false,
        },
      },
    ]);
    const result = await businessServiceWeeklyBriefingHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("1 incident");
    // Checkout row should have all zero counts (incident is unassigned)
    expect(result.content).toContain("Checkout");
    // Unassigned hint fires
    const unassignedHint = result.hints.some((h) => h.includes("not associated with any business service"));
    expect(unassignedHint).toBe(true);
  });
});
