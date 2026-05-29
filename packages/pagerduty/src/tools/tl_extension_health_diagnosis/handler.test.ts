import { describe, it, expect, vi, afterEach } from "vitest";
import { extensionHealthDiagnosisHandler } from "./handler.js";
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
  return new Response(JSON.stringify({ error: { message: "Error", code: status } }), {
    status,
  });
}

interface EndpointMocks {
  c1?: unknown;
  c1Status?: number;
  c2?: unknown;
  c2Status?: number;
  c3?: unknown;
  c3Status?: number;
}

function mockPDEndpoints(mocks: EndpointMocks) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/vendors/")) {
      return mocks.c3Status ? err(mocks.c3Status) : ok(mocks.c3 ?? { vendor: null });
    }
    if (url.match(/\/extensions\/\w+/)) {
      return mocks.c2Status ? err(mocks.c2Status) : ok(mocks.c2 ?? { extension: {} });
    }
    return mocks.c1Status ? err(mocks.c1Status) : ok(mocks.c1 ?? { extensions: [] });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Fixtures ─────────────────────────────────────────────────────

const EXTENSION_EXT001_LIST = {
  id: "EXT001",
  name: "Slack Integration",
  enabled: false,
  endpoint_url: "https://hooks.slack.com/services/abc123",
  extension_schema: { id: "PJFWPEP", type: "extension_schema_reference" },
  extension_objects: [{ id: "SVC001", type: "service_reference", name: "Payment Service" }],
};

const EXTENSION_EXT001_DETAIL = {
  id: "EXT001",
  name: "Slack Integration",
  enabled: false,
  endpoint_url: "https://hooks.slack.com/services/abc123",
  config: { notify: "alerts" },
  extension_schema: { id: "PJFWPEP", type: "extension_schema_reference", summary: "Slack" },
  extension_objects: [{ id: "SVC001", type: "service_reference", name: "Payment Service" }],
  created_at: "2024-01-10T08:00:00Z",
  updated_at: "2024-03-15T14:00:00Z",
};

const VENDOR_SLACK = {
  id: "PJFWPEP",
  name: "Slack",
  type: "vendor",
  website: "https://slack.com",
  logo_url: "https://pagerduty.com/logos/slack.png",
  description: "Slack integration for PagerDuty",
};

const EXTENSION_EXT002_LIST = {
  id: "EXT002",
  name: "Legacy Integration",
  enabled: true,
  endpoint_url: "https://legacy.example.com/hook",
  extension_schema: { id: "DEPRECATED_SCHEMA", type: "extension_schema_reference" },
  extension_objects: [{ id: "SVC001", type: "service_reference", name: "Payment Service" }],
};

const EXTENSION_EXT002_DETAIL = {
  id: "EXT002",
  name: "Legacy Integration",
  enabled: true,
  endpoint_url: "https://legacy.example.com/hook",
  config: { token: "abc123" },
  extension_schema: {
    id: "DEPRECATED_SCHEMA",
    type: "extension_schema_reference",
    summary: "Legacy Webhook",
  },
  extension_objects: [{ id: "SVC001", type: "service_reference", name: "Payment Service" }],
  created_at: "2022-05-01T10:00:00Z",
  updated_at: "2022-05-01T10:00:00Z",
};

// ─── Tests ────────────────────────────────────────────────────────

describe("extensionHealthDiagnosisHandler", () => {
  it("returns AUTO_DISABLED diagnosis for a disabled extension with vendor details available", async () => {
    globalThis.fetch = mockPDEndpoints({
      c1: { extensions: [EXTENSION_EXT001_LIST] },
      c2: { extension: EXTENSION_EXT001_DETAIL },
      c3: { vendor: VENDOR_SLACK },
    });

    const result = await extensionHealthDiagnosisHandler(
      { service_id: "SVC001", extension_name: "Slack" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Extension Health Summary");
    expect(result.content).toContain("Root Cause Classification");
    expect(result.content).toContain("AUTO_DISABLED");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("Slack Integration");
    expect(result.content).toContain("EXT001");
    expect(result.content).toContain("SVC001");
    expect(result.content).toContain("Slack");
    expect(result.content).toContain("POST /extensions/EXT001/enable");
    expect(result.content).toContain("Vendor & Schema Details");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("auto-disabled"))).toBe(true);
  });

  it("raises error when extension GET_ONE returns 404", async () => {
    globalThis.fetch = mockPDEndpoints({
      c1: {
        extensions: [
          {
            id: "EXT999",
            name: "Jira Integration",
            enabled: true,
            endpoint_url: "https://jira.example.com/pagerduty",
            extension_schema: { id: "PJFWPEP", type: "extension_schema_reference" },
            extension_objects: [{ id: "SVC001", type: "service_reference", name: "Payment Service" }],
          },
        ],
      },
      c2Status: 404,
    });

    await expect(
      extensionHealthDiagnosisHandler(
        { service_id: "SVC001", extension_name: "Jira" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully and returns SCHEMA_DEPRECATED when vendor lookup returns 404", async () => {
    globalThis.fetch = mockPDEndpoints({
      c1: { extensions: [EXTENSION_EXT002_LIST] },
      c2: { extension: EXTENSION_EXT002_DETAIL },
      c3Status: 404,
    });

    const result = await extensionHealthDiagnosisHandler(
      { service_id: "SVC001" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Extension Health Summary");
    expect(result.content).toContain("Root Cause Classification");
    expect(result.content).toContain("SCHEMA_DEPRECATED");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("Unknown");
    expect(result.content).toContain("false");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unresolvable"))).toBe(true);
  });

  it("raises noDataError when no extensions match the given service_id", async () => {
    globalThis.fetch = mockPDEndpoints({
      c1: {
        extensions: [
          {
            id: "EXT010",
            name: "Slack Integration",
            enabled: true,
            endpoint_url: "https://hooks.slack.com/services/xyz",
            extension_schema: { id: "PJFWPEP", type: "extension_schema_reference" },
            extension_objects: [{ id: "SVC999", type: "service_reference", name: "Other Service" }],
          },
        ],
      },
    });

    await expect(
      extensionHealthDiagnosisHandler({ service_id: "SVC_MISSING" }, makeCtx()),
    ).rejects.toThrow();
  });
});
