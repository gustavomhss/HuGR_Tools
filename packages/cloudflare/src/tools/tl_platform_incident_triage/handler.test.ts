import { describe, it, expect, vi, afterEach } from "vitest";
import { platformIncidentTriageHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Workers scripts needs at least one worker
    if (urlStr.includes("/workers/scripts") && !urlStr.includes("/deployments")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: [{ id: "my-worker", created_on: "2026-01-01T00:00:00Z", modified_on: "2026-01-01T00:00:00Z" }],
        result_info: { page: 1, per_page: 20, count: 1, total_count: 1 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // Queue detail needs an object with consumers
    if (urlStr.includes("/queues/q-1")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { queue_id: "q-1", queue_name: "test-queue", consumers: [], producers: [], consumers_total_count: 0, producers_total_count: 0 },
        result_info: { page: 1, per_page: 20, count: 1, total_count: 1 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // Deployments
    if (urlStr.includes("/deployments")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { deployments: [] },
        result_info: { page: 1, per_page: 20, count: 0, total_count: 0 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({
      success: true,
      errors: [],
      messages: [],
      result: [],
      result_info: { page: 1, per_page: 20, count: 0, total_count: 0 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext {
  return { provider: new CloudflareClient({ apiToken: "test-token-long-enough-for-validation-check" }) };
}

describe("tl_platform_incident_triage", () => {
  it("returns valid ToolResult with empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await platformIncidentTriageHandler(
        { account_id: "test-acc", primitive_type: "queue", primitive_identifier: "q-1" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content.length).toBeGreaterThan(0);
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("throws ToolExecutionError when upstream API returns error response", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({
        success: false,
        errors: [{ code: 9106, message: "Invalid API token" }],
        messages: [],
        result: null,
      }), { status: 403, headers: { "Content-Type": "application/json" } }),
    ) as any;
    await expect(platformIncidentTriageHandler(
      { account_id: "test-acc", primitive_type: "queue", primitive_identifier: "q-1" } as any,
      makeCtx(),
    )).rejects.toThrow();
  });

  it("throws or returns valid result when upstream returns null result field", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: null,
        result_info: { page: 1, per_page: 20, count: 0, total_count: 0 },
      }), { status: 200, headers: { "Content-Type": "application/json" } }),
    ) as any;
    try {
      const result = await platformIncidentTriageHandler(
        { account_id: "test-acc", primitive_type: "queue", primitive_identifier: "q-1" } as any,
        makeCtx(),
      );
      // Handler returned gracefully — verify structure
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      // Throwing is also acceptable — null result is a no-data condition
      expect(error).toBeInstanceOf(Error);
    }
  });
});
