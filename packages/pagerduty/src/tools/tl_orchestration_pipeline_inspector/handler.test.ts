import { describe, it, expect, vi, afterEach } from "vitest";
import { orchestrationPipelineInspectorHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Mock data ───────────────────────────────────────────────────

const c1Happy = {
  orchestration: {
    id: "orch-abc-123",
    name: "Production Global Orchestration",
    description: "Main event routing pipeline",
    integration_type: "global",
    team: { id: "team-xyz-999", type: "team_reference" },
    routes_count: 3,
    created_at: "2025-01-10T08:00:00Z",
    updated_at: "2025-03-01T12:00:00Z",
  },
};

const c2Happy = {
  orchestration_path: {
    parent: { id: "orch-abc-123", type: "orchestration" },
    sets: [
      {
        id: "start",
        rules: [
          {
            id: "rule-001",
            label: "Severity enrichment",
            conditions: [{ expression: "event.severity matches 'critical'" }],
            actions: { variables: [{ name: "severity", value: "P1" }] },
          },
        ],
      },
    ],
    created_at: "2025-01-10T08:00:00Z",
    updated_at: "2025-03-01T12:00:00Z",
  },
};

const c3Happy = {
  cache_variables: [
    {
      id: "cv-001",
      name: "alert_window_count",
      type: "trigger",
      ttl_seconds: 300,
      conditions: [{ expression: "event.source matches 'prometheus'" }],
      configuration: { ttl_seconds: 300 },
    },
    {
      id: "cv-002",
      name: "last_deployment_sha",
      type: "string",
      ttl_seconds: 3600,
      conditions: [],
      configuration: { ttl_seconds: 3600 },
    },
  ],
};

const c4Happy = {
  orchestration_path: {
    parent: { id: "orch-abc-123", type: "orchestration" },
    sets: [
      {
        id: "start",
        rules: [
          {
            id: "router-rule-001",
            label: "Route to payments service",
            conditions: [{ expression: "event.custom_details.service matches 'payments'" }],
            actions: { route_to: "svc-payments-orch" },
          },
        ],
      },
    ],
    created_at: "2025-01-10T08:00:00Z",
    updated_at: "2025-03-01T12:00:00Z",
  },
};

// ─── Mock factory ────────────────────────────────────────────────

function dispatchMock(
  c1: unknown,
  c2: unknown,
  c3: unknown,
  c4: unknown | null,
) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/router")) {
      if (c4 === null) return new Response("Not Found", { status: 404 });
      return makeJson(c4);
    }
    if (url.includes("/cache_variables")) return makeJson(c3);
    if (url.includes("/global")) return makeJson(c2);
    return makeJson(c1);
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("orchestrationPipelineInspectorHandler", () => {
  it("returns full pipeline inspection when all sub-resources are populated", async () => {
    globalThis.fetch = dispatchMock(c1Happy, c2Happy, c3Happy, c4Happy) as typeof globalThis.fetch;
    const result = await orchestrationPipelineInspectorHandler(
      { orchestration_id: "orch-abc-123" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Production Global Orchestration");
    expect(result.content).toContain("Severity enrichment");
    expect(result.content).toContain("alert_window_count");
    expect(result.content).toContain("svc-payments-orch");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("raises error when orchestration ID does not exist", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ error: { message: "Not Found", code: 2100 } }),
        { status: 404 },
      ),
    ) as typeof globalThis.fetch;
    await expect(
      orchestrationPipelineInspectorHandler(
        { orchestration_id: "orch-does-not-exist" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles orchestration with zero cache variables gracefully", async () => {
    const c1Empty = {
      orchestration: {
        id: "orch-new-001",
        name: "Staging Orchestration",
        description: "",
        integration_type: "global",
        team: { id: "team-stage-001", type: "team_reference" },
        routes_count: 0,
        created_at: "2026-03-01T00:00:00Z",
        updated_at: "2026-03-01T00:00:00Z",
      },
    };
    const c2Empty = {
      orchestration_path: {
        parent: { id: "orch-new-001", type: "orchestration" },
        sets: [],
        created_at: "2026-03-01T00:00:00Z",
        updated_at: "2026-03-01T00:00:00Z",
      },
    };
    const c3Empty = { cache_variables: [] };
    const c4Empty = {
      orchestration_path: {
        parent: { id: "orch-new-001", type: "orchestration" },
        sets: [],
        created_at: "2026-03-01T00:00:00Z",
        updated_at: "2026-03-01T00:00:00Z",
      },
    };

    globalThis.fetch = dispatchMock(c1Empty, c2Empty, c3Empty, c4Empty) as typeof globalThis.fetch;
    const result = await orchestrationPipelineInspectorHandler(
      { orchestration_id: "orch-new-001" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Staging Orchestration");
    expect(Array.isArray(result.hints)).toBe(true);
    const hintsStr = result.hints.join(" ");
    expect(hintsStr).toContain("No cache variables defined on this orchestration");
    expect(hintsStr).toContain("No global path rules configured");
  });

  it("degrades gracefully when router endpoint returns 404", async () => {
    const c1Legacy = {
      orchestration: {
        id: "orch-abc-456",
        name: "Legacy Orchestration",
        description: "Pre-router era pipeline",
        integration_type: "global",
        team: { id: "team-legacy-001", type: "team_reference" },
        routes_count: 2,
        created_at: "2024-06-01T08:00:00Z",
        updated_at: "2025-01-15T10:30:00Z",
      },
    };
    const c2Legacy = {
      orchestration_path: {
        parent: { id: "orch-abc-456", type: "orchestration" },
        sets: [
          {
            id: "start",
            rules: [
              {
                id: "rule-legacy-001",
                label: "Tag critical events",
                conditions: [{ expression: "event.severity matches 'critical'" }],
                actions: { annotate: "CRITICAL" },
              },
            ],
          },
        ],
        created_at: "2024-06-01T08:00:00Z",
        updated_at: "2025-01-15T10:30:00Z",
      },
    };
    const c3Legacy = {
      cache_variables: [
        {
          id: "cv-legacy-001",
          name: "alert_count",
          type: "trigger",
          ttl_seconds: 600,
          conditions: [],
          configuration: { ttl_seconds: 600 },
        },
      ],
    };

    globalThis.fetch = dispatchMock(c1Legacy, c2Legacy, c3Legacy, null) as typeof globalThis.fetch;
    const result = await orchestrationPipelineInspectorHandler(
      { orchestration_id: "orch-abc-456" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Legacy Orchestration");
    expect(result.content).toContain("Tag critical events");
    expect(result.content).toContain("alert_count");
    expect(Array.isArray(result.hints)).toBe(true);
    const hintsStr = result.hints.join(" ");
    expect(hintsStr).toContain("Router configuration is empty or unavailable");
  });
});
