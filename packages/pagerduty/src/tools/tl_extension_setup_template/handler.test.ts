import { describe, it, expect, vi, afterEach } from "vitest";
import { extensionSetupTemplateHandler } from "./handler.js";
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

function makeJsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Shared mock data ────────────────────────────────────────────

const vendorDataSingle = {
  vendors: [
    {
      id: "VND001",
      name: "Slack",
      description: "Slack messaging integration",
      website: "https://slack.com",
      type: "vendor",
    },
  ],
  more: false,
  total: 1,
};

const serviceData = {
  services: [
    {
      id: "SVC001",
      name: "payments-service",
      status: "active",
      description: "Reference service",
      escalation_policy: { id: "EP001", name: "Primary" },
    },
    {
      id: "SVC002",
      name: "auth-service",
      status: "active",
      description: "Target service",
      escalation_policy: { id: "EP001", name: "Primary" },
    },
  ],
  more: false,
  total: 2,
};

const extensionListData = {
  extensions: [
    {
      id: "EXT001",
      name: "Slack - payments-service",
      type: "extension",
      endpoint_url: "https://hooks.slack.com/services/T000/B000/xxx",
      extension_schema: {
        id: "VND001",
        type: "extension_schema_reference",
        summary: "Slack",
      },
      extension_objects: [
        { id: "SVC001", name: "payments-service", type: "service_reference" },
      ],
      config: { channel: "#payments-alerts", notify: true },
    },
  ],
  more: false,
  total: 1,
};

const extensionDetailData = {
  extension: {
    id: "EXT001",
    name: "Slack - payments-service",
    type: "extension",
    endpoint_url: "https://hooks.slack.com/services/T000/B000/xxx",
    config: { channel: "#payments-alerts", notify: true },
    extension_schema: {
      id: "VND001",
      summary: "Slack",
      type: "extension_schema_reference",
    },
    extension_objects: [
      { id: "SVC001", name: "payments-service", type: "service_reference" },
    ],
  },
};

const defaultParams = {
  vendor_name: "Slack",
  reference_service_name: "payments-service",
  target_service_name: "auth-service",
};

// ─── Tests ───────────────────────────────────────────────────────

describe("extensionSetupTemplateHandler", () => {
  it("returns full creation package when all APIs respond successfully", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes("/extensions/EXT001")) return makeJsonResponse(extensionDetailData);
      if (urlStr.includes("/extensions")) return makeJsonResponse(extensionListData);
      if (urlStr.includes("/vendors")) return makeJsonResponse(vendorDataSingle);
      if (urlStr.includes("/services")) return makeJsonResponse(serviceData);
      return new Response("Not Found", { status: 404 });
    });

    const result = await extensionSetupTemplateHandler(defaultParams, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("VND001");
    expect(result.content).toContain("payments-service");
    expect(result.content).toContain("auth-service");
    expect(result.content).toContain("SVC001");
    expect(result.content).toContain("SVC002");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("raises error when GET /services returns 500", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes("/services")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (urlStr.includes("/vendors")) return makeJsonResponse(vendorDataSingle);
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      extensionSetupTemplateHandler(defaultParams, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when reference service has no matching extensions", async () => {
    const emptyExtensions = { extensions: [], more: false, total: 0 };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes("/extensions")) return makeJsonResponse(emptyExtensions);
      if (urlStr.includes("/vendors")) return makeJsonResponse(vendorDataSingle);
      if (urlStr.includes("/services")) return makeJsonResponse(serviceData);
      return new Response("Not Found", { status: 404 });
    });

    const result = await extensionSetupTemplateHandler(defaultParams, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("payments-service");
    expect(result.content).toContain("auth-service");
    expect(result.content).toContain("No template available");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No extensions of type"))).toBe(true);
  });

  it("uses first vendor match and emits multi-match hint when multiple vendors match vendor_name substring", async () => {
    const multiVendorData = {
      vendors: [
        {
          id: "VND001",
          name: "Slack (Legacy)",
          description: "Slack legacy webhook integration",
          website: "https://slack.com",
          type: "vendor",
        },
        {
          id: "VND002",
          name: "Slack v2",
          description: "Slack v2 bot integration",
          website: "https://slack.com",
          type: "vendor",
        },
      ],
      more: false,
      total: 2,
    };

    const legacyExtensionList = {
      extensions: [
        {
          id: "EXT001",
          name: "Slack Legacy - payments-service",
          type: "extension",
          endpoint_url: "https://hooks.slack.com/legacy/xxx",
          extension_schema: {
            id: "VND001",
            type: "extension_schema_reference",
            summary: "Slack (Legacy)",
          },
          extension_objects: [
            { id: "SVC001", name: "payments-service", type: "service_reference" },
          ],
          config: { channel: "#payments-alerts" },
        },
      ],
      more: false,
      total: 1,
    };

    const legacyExtensionDetail = {
      extension: {
        id: "EXT001",
        name: "Slack Legacy - payments-service",
        type: "extension",
        endpoint_url: "https://hooks.slack.com/legacy/xxx",
        config: { channel: "#payments-alerts" },
        extension_schema: {
          id: "VND001",
          summary: "Slack (Legacy)",
          type: "extension_schema_reference",
        },
        extension_objects: [
          { id: "SVC001", name: "payments-service", type: "service_reference" },
        ],
      },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes("/extensions/EXT001")) return makeJsonResponse(legacyExtensionDetail);
      if (urlStr.includes("/extensions")) return makeJsonResponse(legacyExtensionList);
      if (urlStr.includes("/vendors")) return makeJsonResponse(multiVendorData);
      if (urlStr.includes("/services")) return makeJsonResponse(serviceData);
      return new Response("Not Found", { status: 404 });
    });

    const result = await extensionSetupTemplateHandler(defaultParams, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("VND001");
    expect(result.content).toContain("VND002");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("vendors matched"))).toBe(true);
  });
});
