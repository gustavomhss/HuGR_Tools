import { describe, it, expect, vi, afterEach } from "vitest";
import { statusPostReadyHandler } from "./handler.js";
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

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(status: number): Response {
  return new Response("Error", { status });
}

/** Routes fetch calls by URL substring. Routes checked in order — first match wins. */
function mockRoutes(routes: Array<[string, unknown | null, number?]>) {
  return vi.fn(async (url: string | Request) => {
    const urlStr = typeof url === "string" ? url : (url as Request).url;
    for (const [pattern, data, status] of routes) {
      if (urlStr.includes(pattern)) {
        if (status !== undefined && status >= 400) return errorResponse(status);
        return jsonResponse(data);
      }
    }
    return errorResponse(404);
  });
}

// ─── Shared mock data ─────────────────────────────────────────────

const c1Data = {
  status_pages: [
    {
      id: "SP001",
      name: "Production Status",
      type: "public",
      published: true,
      url: "https://status.example.com",
      updated_at: "2026-03-18T10:00:00Z",
    },
  ],
};

const c2Data = {
  services: [
    { id: "SVC001", name: "Payments API", type: "service" },
    { id: "SVC002", name: "Auth Service", type: "service" },
  ],
};

const c3Data = {
  business_services: [
    {
      id: "BS001",
      name: "Payments",
      description: "Payment processing",
      point_of_contact: "payments-team@example.com",
      team: { id: "T001" },
    },
    {
      id: "BS002",
      name: "Authentication",
      description: "Auth platform",
      point_of_contact: "auth-team@example.com",
      team: { id: "T002" },
    },
  ],
};

const c4DataTriggered = {
  incident: {
    id: "INC001",
    title: "Payments service degraded",
    status: "triggered",
    urgency: "high",
    created_at: "2026-03-18T09:45:00Z",
    resolved_at: null,
    service: { id: "SRVC001", summary: "Payments API" },
    escalation_policy: { id: "EP001", summary: "Payments On-Call" },
    teams: [{ id: "T001", summary: "Payments Team" }],
  },
};

const c4DataResolved = {
  incident: {
    id: "INC001",
    title: "Payments service degraded",
    status: "resolved",
    urgency: "high",
    created_at: "2026-03-18T09:45:00Z",
    resolved_at: "2026-03-18T11:30:00Z",
    service: { id: "SRVC001", summary: "Payments API" },
    escalation_policy: { id: "EP001", summary: "Payments On-Call" },
    teams: [{ id: "T001", summary: "Payments Team" }],
  },
};

// ─── Tests ────────────────────────────────────────────────────────

describe("statusPostReadyHandler", () => {
  it("assembles initial_post kit with full data from all APIs", async () => {
    globalThis.fetch = mockRoutes([
      ["/business_services", c3Data],
      ["/incidents/", c4DataTriggered],
      ["/services", c2Data],
      ["/status_pages", c1Data],
    ]);

    const result = await statusPostReadyHandler(
      { incident_id: "INC001", status_page_id: "SP001", mode: "initial_post" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Target Status Page");
    expect(result.content).toContain("SP001");
    expect(result.content).toContain("Incident Summary");
    expect(result.content).toContain("Payments service degraded");
    expect(result.content).toContain("Service Impact Map");
    expect(result.content).toContain("Payments API");
    expect(result.content).toContain("Posting Guidance");
    expect(result.content).toContain("investigating");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("assembles postmortem kit for resolved incident", async () => {
    const c2Single = { services: [{ id: "SVC001", name: "Payments API", type: "service" }] };
    const c3Single = {
      business_services: [
        {
          id: "BS001",
          name: "Payments",
          description: "Payment processing",
          point_of_contact: "payments-team@example.com",
          team: { id: "T001" },
        },
      ],
    };

    globalThis.fetch = mockRoutes([
      ["/business_services", c3Single],
      ["/incidents/", c4DataResolved],
      ["/services", c2Single],
      ["/status_pages", c1Data],
    ]);

    const result = await statusPostReadyHandler(
      { incident_id: "INC001", status_page_id: "SP001", mode: "postmortem" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("resolved");
    expect(result.content).toContain("2026-03-18T11:30:00Z");
    expect(result.content).toContain("/postmortem");
    expect(Array.isArray(result.hints)).toBe(true);
    // No unresolved-incident warning because status is 'resolved'
    const warnHints = result.hints.filter((h: string) =>
      h.includes("postmortem is typically published"),
    );
    expect(warnHints).toHaveLength(0);
  });

  it("raises error when incident_id does not exist", async () => {
    globalThis.fetch = mockRoutes([
      ["/business_services", { business_services: [] }],
      ["/incidents/", null, 404],
      ["/services", { services: [{ id: "SVC001", name: "Payments API", type: "service" }] }],
      ["/status_pages", c1Data],
    ]);

    await expect(
      statusPostReadyHandler(
        { incident_id: "INC_NONEXISTENT", status_page_id: "SP001", mode: "initial_post" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when business services API returns 500", async () => {
    globalThis.fetch = mockRoutes([
      ["/business_services", null, 500],
      ["/incidents/", c4DataTriggered],
      ["/services", { services: [{ id: "SVC001", name: "Payments API", type: "service" }] }],
      ["/status_pages", c1Data],
    ]);

    const result = await statusPostReadyHandler(
      { incident_id: "INC001", status_page_id: "SP001", mode: "initial_post" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Target Status Page");
    expect(result.content).toContain("Incident Summary");
    expect(result.content).toContain("Payments service degraded");
    // Service impact map — business service fields should be null (shown as "—")
    expect(result.content).toContain("Service Impact Map");
    expect(Array.isArray(result.hints)).toBe(true);
    const noMatchHint = result.hints.find((h: string) =>
      h.includes("No business service name matches found"),
    );
    expect(noMatchHint).toBeDefined();
  });

  it("lists all status pages when status_page_id is omitted", async () => {
    const c1TwoPages = {
      status_pages: [
        {
          id: "SP001",
          name: "Production Status",
          type: "public",
          published: true,
          url: "https://status.example.com",
          updated_at: "2026-03-18T10:00:00Z",
        },
        {
          id: "SP002",
          name: "Internal Status",
          type: "private",
          published: true,
          url: "https://internal-status.example.com",
          updated_at: "2026-03-18T08:00:00Z",
        },
      ],
    };
    const c4Auth = {
      incident: {
        id: "INC002",
        title: "Auth latency spike",
        status: "triggered",
        urgency: "low",
        created_at: "2026-03-18T10:15:00Z",
        resolved_at: null,
        service: { id: "SRVC002", summary: "Auth Service" },
        escalation_policy: { id: "EP002", summary: "Auth On-Call" },
        teams: [],
      },
    };

    globalThis.fetch = mockRoutes([
      ["/business_services", { business_services: [] }],
      ["/incidents/", c4Auth],
      ["/services", { services: [] }],
      ["/status_pages", c1TwoPages],
    ]);

    const result = await statusPostReadyHandler(
      { incident_id: "INC002", mode: "initial_post" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("SP001");
    expect(result.content).toContain("SP002");
    expect(result.content).toContain("Auth latency spike");
    expect(Array.isArray(result.hints)).toBe(true);
    const pageSelectHint = result.hints.find((h: string) =>
      h.includes("provide the status_page_id parameter"),
    );
    expect(pageSelectHint).toBeDefined();
  });

  it("raises error when status pages API fails", async () => {
    globalThis.fetch = mockRoutes([
      ["/business_services", c3Data],
      ["/incidents/", c4DataTriggered],
      ["/status_pages", null, 500],
    ]);

    await expect(
      statusPostReadyHandler(
        { incident_id: "INC001", status_page_id: "SP001", mode: "initial_post" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });
});
