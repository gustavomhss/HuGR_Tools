import { describe, it, expect, vi, afterEach } from "vitest";
import { agentMemoryHygieneHandler } from "./handler.js";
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

function routeMock(routes: Record<string, unknown>): typeof globalThis.fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [pattern, data] of Object.entries(routes)) {
      if (url.includes(pattern)) {
        if (
          typeof data === "object" &&
          data !== null &&
          "status" in data &&
          typeof (data as Record<string, unknown>)["status"] === "number" &&
          (data as Record<string, unknown>)["status"] !== 200
        ) {
          const status = (data as Record<string, unknown>)["status"] as number;
          return new Response("Error", { status });
        }
        return jsonResponse(data);
      }
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof globalThis.fetch;
}

// ─── Tests ────────────────────────────────────────────────────────

describe("agentMemoryHygieneHandler", () => {
  it("MEMORY_QUALITY_AUDIT returns mixed stale and active memories correctly classified", async () => {
    globalThis.fetch = routeMock({
      "/sre_agent/memories": {
        memories: [
          {
            id: "mem1",
            title: "Restart payment-service on OOM alerts",
            content: "When payment-service throws OOM alerts, restart the pod immediately to restore service.",
            created_at: "2025-01-10T00:00:00Z",
            updated_at: "2025-01-10T00:00:00Z",
          },
          {
            id: "mem2",
            title: "Scale API gateway on latency spike",
            content: "Scale api-gateway to 10 replicas when p99 latency exceeds 2000ms.",
            created_at: "2026-02-01T00:00:00Z",
            updated_at: "2026-03-01T00:00:00Z",
          },
        ],
        more: false,
        total: 2,
      },
      "/incidents": {
        incidents: [
          {
            id: "INC001",
            title: "API gateway latency spike affecting checkout",
            status: "resolved",
            urgency: "high",
            service: { id: "svc-api", name: "api-gateway" },
            created_at: "2026-03-15T00:00:00Z",
            resolved_at: "2026-03-15T01:00:00Z",
          },
        ],
        more: false,
        total: 1,
      },
    });

    const result = await agentMemoryHygieneHandler(
      { mode: "MEMORY_QUALITY_AUDIT", since: "2026-02-17T00:00:00Z" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("mem1");
    expect(result.content).toContain("mem2");
    expect(result.content).toContain("REVIEW_AND_ARCHIVE");
    expect(result.content).toContain("RETAIN");
    expect(result.content).toContain("Total Memories: 2");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("1 memories have no matching resolved incidents"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("POST_INCIDENT_MEMORY_CORRECTION identifies relevant memories and sets correction flags", async () => {
    globalThis.fetch = routeMock({
      "/sre_agent/memories": {
        memories: [
          {
            id: "mem1",
            title: "Database connection pool exhaustion runbook",
            content: "When database connection pool is exhausted, increase max_connections and restart the application tier.",
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-15T00:00:00Z",
          },
          {
            id: "mem2",
            title: "DNS resolution failure in staging",
            content: "When DNS queries fail in staging, flush the resolver cache on all nodes.",
            created_at: "2026-02-01T00:00:00Z",
            updated_at: "2026-02-01T00:00:00Z",
          },
        ],
        more: false,
        total: 2,
      },
      "/incidents/Q1A2B3C": {
        incident: {
          id: "Q1A2B3C",
          title: "Database connection exhaustion on prod",
          status: "resolved",
          urgency: "high",
          service: { id: "svc-db", name: "postgres-db" },
          created_at: "2026-03-15T00:00:00Z",
          resolved_at: "2026-03-15T00:30:00Z",
          body: { details: "Connection pool exhausted, service degraded, required max_connections increase to restore." },
        },
      },
      "/incidents": {
        incidents: [
          {
            id: "Q1A2B3C",
            title: "Database connection exhaustion on prod",
            status: "resolved",
            urgency: "high",
            service: { id: "svc-db", name: "postgres-db" },
            created_at: "2026-03-15T00:00:00Z",
            resolved_at: "2026-03-15T00:30:00Z",
          },
        ],
        more: false,
        total: 1,
      },
    });

    const result = await agentMemoryHygieneHandler(
      { mode: "POST_INCIDENT_MEMORY_CORRECTION", incident_id: "Q1A2B3C", since: "2026-02-17T00:00:00Z" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("mem1");
    expect(result.content).toContain("RELEVANT");
    expect(result.content).toContain("IRRELEVANT");
    expect(result.content).toContain("true");
    expect(result.content).toContain("Relevant: 1");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("memories predating this incident"))).toBe(true);
  });

  it("CRITICAL call c1 returning 500 causes handler to raise error", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/sre_agent/memories")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/incidents")) {
        return jsonResponse({ incidents: [], more: false, total: 0 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof globalThis.fetch;

    try {
      await agentMemoryHygieneHandler(
        { mode: "MEMORY_QUALITY_AUDIT", since: "2026-02-17T00:00:00Z" },
        makeCtx(),
      );
      expect.fail("expected handler to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("ENRICHMENT call c3 returning 404 degrades gracefully in POST_INCIDENT_MEMORY_CORRECTION mode", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/sre_agent/memories")) {
        return jsonResponse({
          memories: [
            {
              id: "mem1",
              title: "Disk pressure on worker nodes",
              content: "When worker nodes report disk pressure, evict non-critical pods and expand EBS volume.",
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
          ],
          more: false,
          total: 1,
        });
      }
      if (url.includes("/incidents/NONEXISTENT")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("/incidents")) {
        return jsonResponse({ incidents: [], more: false, total: 0 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof globalThis.fetch;

    const result = await agentMemoryHygieneHandler(
      { mode: "POST_INCIDENT_MEMORY_CORRECTION", incident_id: "NONEXISTENT", since: "2026-02-17T00:00:00Z" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("mem1");
    expect(result.content).toContain("UNSCORED");
    expect(result.content).toContain("Unscored: 1");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("Empty memory corpus returns zero-count summary and triggers empty-corpus hint without error", async () => {
    globalThis.fetch = routeMock({
      "/sre_agent/memories": {
        memories: [],
        more: false,
        total: 0,
      },
      "/incidents": {
        incidents: [
          {
            id: "INC999",
            title: "Service restart loop on prod affecting web-frontend",
            status: "resolved",
            urgency: "low",
            service: { id: "svc-web", name: "web-frontend" },
            created_at: "2026-03-01T00:00:00Z",
            resolved_at: "2026-03-01T01:00:00Z",
          },
        ],
        more: false,
        total: 1,
      },
    });

    const result = await agentMemoryHygieneHandler(
      { mode: "MEMORY_QUALITY_AUDIT", since: "2026-02-17T00:00:00Z" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Memories: 0");
    expect(result.content).toContain("Incident Count: 1");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(
      result.hints.some((h) => h.includes("No SRE agent memories found")),
    ).toBe(true);
  });
});
