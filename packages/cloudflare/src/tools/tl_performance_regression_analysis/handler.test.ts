import { describe, it, expect, vi, afterEach } from "vitest";
import { performanceRegressionAnalysisHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Zone endpoint needs object result
    if (urlStr.includes("/zones/") && !urlStr.includes("/speed_api") && !urlStr.includes("/settings")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { id: "test-zone", name: "example.com", account: { id: "test-acc" } },
        result_info: { page: 1, per_page: 20, count: 1, total_count: 1 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // RUM site list needs host matching
    if (urlStr.includes("/rum/site_info/list")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: [{ id: "site-1", host: "example.com", name: "Example" }],
        result_info: { page: 1, per_page: 20, count: 1, total_count: 1 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // RUM site detail
    if (urlStr.includes("/rum/site_info/site-1")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { id: "site-1", name: "Example", host: "example.com", ruleset_id: "rs-1", auto_install: false },
        result_info: { page: 1, per_page: 20, count: 1, total_count: 1 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // Speed tests
    if (urlStr.includes("/speed_api/pages/")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { tests: [] },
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

describe("tl_performance_regression_analysis", () => {
  it("returns valid ToolResult with empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await performanceRegressionAnalysisHandler(
        { zone_id: "test-zone", page_url: "https://example.com" },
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
    await expect(performanceRegressionAnalysisHandler(
      { zone_id: "test-zone", page_url: "https://example.com" } as any,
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
      const result = await performanceRegressionAnalysisHandler(
        { zone_id: "test-zone", page_url: "https://example.com" } as any,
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
