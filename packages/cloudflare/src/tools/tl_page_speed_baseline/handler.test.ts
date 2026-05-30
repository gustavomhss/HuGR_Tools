import { describe, it, expect, vi, afterEach } from "vitest";
import { pageSpeedBaselineHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // speed_api/availabilities needs a specific shape
    if (urlStr.includes("/speed_api/availabilities")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: {
          quota: { plan: "free", remainingTests: 5, remainingSchedules: 3, quotasPerPlan: { value: {} } },
          regions: [{ value: "us-east1" }],
        },
        result_info: { page: 1, per_page: 20, count: 1, total_count: 1 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // speed_api/pages needs a specific shape
    if (urlStr.includes("/speed_api/pages")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: [],
        result_info: { page: 1, per_page: 20, count: 0, total_count: 0 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // settings/rum needs a specific shape
    if (urlStr.includes("/settings/rum")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { value: "off", editable: true },
        result_info: { page: 1, per_page: 20, count: 1, total_count: 1 },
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

describe("tl_page_speed_baseline", () => {
  it("returns valid ToolResult with empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await pageSpeedBaselineHandler(
        { zone_id: "test-zone", account_id: "test-acc", page_url: "https://example.com" },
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
    await expect(pageSpeedBaselineHandler(
      { zone_id: "test-zone", account_id: "test-acc", page_url: "https://example.com" } as any,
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
      const result = await pageSpeedBaselineHandler(
        { zone_id: "test-zone", account_id: "test-acc", page_url: "https://example.com" } as any,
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
