import { describe, it, expect, vi, afterEach } from "vitest";
import { relatedIncidentAuditHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ─── Mock helpers ─────────────────────────────────────────────────

function ok(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function err(status: number): Response {
  return new Response(JSON.stringify({ error: { message: "Error", code: status } }), { status });
}

interface EndpointMocks {
  c1?: unknown;
  c1Status?: number;
  c2?: unknown;
  c3?: unknown;
  c3Status?: number;
}

function mockEndpoints(mocks: EndpointMocks) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("related_incidents")) {
      return mocks.c1Status ? err(mocks.c1Status) : ok(mocks.c1 ?? { related_incidents: [] });
    }
    if (url.includes("/incidents/") && url.includes("log_entries")) {
      return ok(mocks.c2 ?? { log_entries: [] });
    }
    // c3: GET /log_entries (global endpoint)
    return mocks.c3Status ? err(mocks.c3Status) : ok(mocks.c3 ?? { log_entries: [] });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Fixtures ─────────────────────────────────────────────────────

const C1_TWO_CANDIDATES = {
  related_incidents: [
    {
      incident: {
        id: "P1ABC01",
        title: "Database connection pool exhausted",
        status: "triggered",
        urgency: "high",
        created_at: "2024-01-15T10:02:00Z",
        service: { id: "SVC001", summary: "payments-service" },
      },
      relationships: [{ type: "machine_learning_inferred" }],
    },
    {
      incident: {
        id: "P1ABC02",
        title: "CPU spike on worker node",
        status: "acknowledged",
        urgency: "low",
        created_at: "2024-01-15T09:00:00Z",
        service: { id: "SVC002", summary: "infra-worker" },
      },
      relationships: [{ type: "machine_learning_inferred" }],
    },
  ],
};

// Primary log entries: window [10:01:00, 10:08:00]
const C2_PRIMARY_LOGS = {
  log_entries: [
    { id: "LE001", type: "notify_log_entry", summary: "Notified user Alice", created_at: "2024-01-15T10:01:00Z", incident: { id: "P1MAIN" } },
    { id: "LE002", type: "acknowledge_log_entry", summary: "Acknowledged by Alice", created_at: "2024-01-15T10:08:00Z", incident: { id: "P1MAIN" } },
  ],
};

// P1ABC01: window [10:01:30, 10:07:30] → overlap with [10:01:00,10:08:00] = 360s > 300 → MERGE_CANDIDATE
// P1ABC02: single entry at 09:01:00 → no overlap with primary window → SEPARATE_TRACK
const C3_RELATED_LOGS = {
  log_entries: [
    { id: "LE003", type: "notify_log_entry", summary: "Notified user Bob", created_at: "2024-01-15T10:01:30Z", incident: { id: "P1ABC01" } },
    { id: "LE004", type: "acknowledge_log_entry", summary: "Acknowledged by Bob", created_at: "2024-01-15T10:07:30Z", incident: { id: "P1ABC01" } },
    { id: "LE005", type: "notify_log_entry", summary: "Notified on-call", created_at: "2024-01-15T09:01:00Z", incident: { id: "P1ABC02" } },
  ],
};

// ─── Tests ────────────────────────────────────────────────────────

describe("relatedIncidentAuditHandler", () => {
  it("returns merge candidates with log entry overlap and ML signal", async () => {
    globalThis.fetch = mockEndpoints({ c1: C1_TWO_CANDIDATES, c2: C2_PRIMARY_LOGS, c3: C3_RELATED_LOGS });

    const result = await relatedIncidentAuditHandler(
      { incident_id: "P1MAIN", since: "2024-01-15T09:00:00Z", until: "2024-01-15T11:00:00Z", limit: 20 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Analyzing 2 ML-suggested related incidents for incident P1MAIN");
    expect(result.content).toContain("Related Incident Candidates");
    expect(result.content).toContain("P1ABC01");
    expect(result.content).toContain("MERGE_CANDIDATE");
    expect(result.content).toContain("P1ABC02");
    expect(result.content).toContain("SEPARATE_TRACK");
    expect(result.content).toContain("Primary Incident Log Activity");
    expect(result.content).toContain("Notified user Alice");
    expect(result.content).toContain("Acknowledged by Alice");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("candidate(s) recommended for merge"))).toBe(true);
  });

  it("raises error when primary incident is not found", async () => {
    globalThis.fetch = mockEndpoints({ c1Status: 404 });

    await expect(
      relatedIncidentAuditHandler({ incident_id: "P1INVALID", limit: 20 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns empty candidate list when no related incidents exist", async () => {
    globalThis.fetch = mockEndpoints({
      c1: { related_incidents: [] },
      c2: {
        log_entries: [
          { id: "LE001", type: "notify_log_entry", summary: "Notified on-call", created_at: "2024-01-15T10:01:00Z", incident: { id: "P1ISOLATED" } },
        ],
      },
      c3: { log_entries: [] },
    });

    const result = await relatedIncidentAuditHandler(
      { incident_id: "P1ISOLATED", limit: 20 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Analyzing 0 ML-suggested related incidents for incident P1ISOLATED");
    expect(result.content).toContain("Related Incident Candidates");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No ML-suggested related incidents found"))).toBe(true);
  });

  it("degrades gracefully when log entries endpoint returns 500", async () => {
    globalThis.fetch = mockEndpoints({
      c1: {
        related_incidents: [
          {
            incident: {
              id: "P1REL01",
              title: "Memory OOM on auth service",
              status: "triggered",
              urgency: "high",
              created_at: "2024-01-15T10:03:00Z",
              service: { id: "SVC003", summary: "auth-service" },
            },
            relationships: [{ type: "machine_learning_inferred" }],
          },
        ],
      },
      c2: {
        log_entries: [
          { id: "LE001", type: "notify_log_entry", summary: "Notified on-call", created_at: "2024-01-15T10:01:00Z", incident: { id: "P1MAIN" } },
        ],
      },
      c3Status: 500,
    });

    const result = await relatedIncidentAuditHandler(
      { incident_id: "P1MAIN", limit: 20 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("P1REL01");
    expect(result.content).toContain("SEPARATE_TRACK");
    expect(result.content).toContain("Related Incident Candidates");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No log entry data retrieved for related candidates"))).toBe(true);
  });
});
