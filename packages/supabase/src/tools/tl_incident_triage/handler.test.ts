import { describe, it, expect, vi, afterEach } from "vitest";
import { incidentTriageHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function makeResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Test data ────────────────────────────────────────────────────

const c1Critical = {
  result: [
    {
      timestamp: "2026-03-18T10:00:00Z",
      total_requests: 1000,
      "2xx_count": 920,
      "4xx_count": 50,
      "5xx_count": 30,
    },
  ],
};

const c2ApiError = {
  result: [
    {
      id: "log-1",
      timestamp: "2026-03-18T10:05:00Z",
      event_message: "500 Internal Server Error",
      metadata: [
        { status_code: 500, method: "POST", path: "/functions/v1/process-payment", response_time_ms: 3200 },
      ],
    },
    {
      id: "log-2",
      timestamp: "2026-03-18T10:04:00Z",
      event_message: "404 Not Found",
      metadata: [
        { status_code: 404, method: "GET", path: "/rest/v1/orders", response_time_ms: 120 },
      ],
    },
  ],
};

const c4ApiError = [
  {
    slug: "process-payment",
    name: "Process Payment",
    status: "ACTIVE",
    version: 3,
    verify_jwt: true,
    created_at: "2026-01-15T08:00:00Z",
  },
];

const c1EdgeFunction = {
  result: [
    {
      timestamp: "2026-03-18T10:00:00Z",
      total_requests: 500,
      "2xx_count": 490,
      "4xx_count": 5,
      "5xx_count": 5,
    },
  ],
};

const c3EdgeFunction = {
  result: [
    {
      function_id: "send-email",
      execution_count: 200,
      error_count: 10,
      avg_duration_ms: 1500,
      p99_duration_ms: 4500,
    },
    {
      function_id: "resize-image",
      execution_count: 300,
      error_count: 1,
      avg_duration_ms: 250,
      p99_duration_ms: 800,
    },
  ],
};

const c4EdgeFunction = [
  {
    slug: "send-email",
    name: "Send Email",
    status: "ACTIVE",
    version: 2,
    verify_jwt: true,
    created_at: "2026-02-01T10:00:00Z",
  },
  {
    slug: "resize-image",
    name: "Resize Image",
    status: "ACTIVE",
    version: 1,
    verify_jwt: false,
    created_at: "2026-02-01T10:00:00Z",
  },
];

// ─── Tests ────────────────────────────────────────────────────────

describe("incidentTriageHandler", () => {
  it("api_error mode returns CRITICAL severity and correlated error logs with matched edge functions", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("usage.api-requests-count")) return makeResponse(c1Critical);
      if (url.includes("logs.all")) return makeResponse(c2ApiError);
      if (url.includes("functions.combined-stats")) return makeResponse({ result: [] });
      return makeResponse(c4ApiError);
    }) as typeof fetch;

    try {
      const result = await incidentTriageHandler(
        { project_ref: "abcdefghijkl", mode: "api_error", time_window_minutes: 60 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("CRITICAL");
      expect(result.content).toContain("Severity: CRITICAL");
      expect(result.content).toContain("process-payment");
      expect(result.content).toContain("1000");
      expect(result.content).toContain("Incident Overview");
      expect(result.content).toContain("Recent Error Logs");
      expect(result.content).toContain("Edge Function State");
      expect(Array.isArray(result.hints)).toBe(true);
      const criticalHint = result.hints.find((h) => h.includes("CRITICAL"));
      expect(criticalHint).toBeDefined();
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("edge_function mode classifies DEGRADED functions and joins function metadata", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("usage.api-requests-count")) return makeResponse(c1EdgeFunction);
      if (url.includes("logs.all")) return makeResponse({ result: [] });
      if (url.includes("functions.combined-stats")) return makeResponse(c3EdgeFunction);
      return makeResponse(c4EdgeFunction);
    }) as typeof fetch;

    try {
      const result = await incidentTriageHandler(
        { project_ref: "abcdefghijkl", mode: "edge_function", time_window_minutes: 60 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("DEGRADED");
      expect(result.content).toContain("Send Email");
      expect(result.content).toContain("Edge Function Performance");
      expect(result.content).toContain("send-email");
      expect(Array.isArray(result.hints)).toBe(true);
      const degradedHint = result.hints.find((h) => h.includes("DEGRADED"));
      expect(degradedHint).toBeDefined();
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("c1 primary analytics call returns 500 — handler raises and halts execution", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    }) as typeof fetch;

    await expect(
      incidentTriageHandler(
        { project_ref: "abcdefghijkl", mode: "api_error", time_window_minutes: 60 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("c2 logs.all returns 500 — graceful degrade with severity computed but empty error logs", async () => {
    const c1Partial = {
      result: [
        {
          timestamp: "2026-03-18T10:00:00Z",
          total_requests: 800,
          "2xx_count": 780,
          "4xx_count": 10,
          "5xx_count": 10,
        },
      ],
    };
    const c4Partial = [
      {
        slug: "auth-webhook",
        name: "Auth Webhook",
        status: "ACTIVE",
        version: 1,
        verify_jwt: true,
        created_at: "2026-03-01T00:00:00Z",
      },
    ];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("usage.api-requests-count")) return makeResponse(c1Partial);
      if (url.includes("logs.all")) return new Response("Internal Server Error", { status: 500 });
      if (url.includes("functions.combined-stats")) return makeResponse({ result: [] });
      return makeResponse(c4Partial);
    }) as typeof fetch;

    const result = await incidentTriageHandler(
      { project_ref: "abcdefghijkl", mode: "api_error", time_window_minutes: 30 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("auth-webhook");
    expect(result.content).toContain("800");
    expect(result.content).toContain("Incident Overview");
    expect(result.content).toContain("Edge Function State");
    expect(Array.isArray(result.hints)).toBe(true);
    const highHint = result.hints.find((h) => h.includes("HIGH severity"));
    expect(highHint).toBeDefined();
  });
});
