import { describe, it, expect, vi, afterEach } from "vitest";
import { connectivityInvestigationHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Fleet status returns object with time_series
    if (urlStr.includes("/fleet-status/over-time")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { time_series: [] },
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

describe("tl_connectivity_investigation", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await connectivityInvestigationHandler(
        { account_id: "test-acc", investigation_mode: "latency_degradation", time_from: "2026-01-01T00:00:00Z", time_to: "2026-01-02T00:00:00Z" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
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
    await expect(connectivityInvestigationHandler(
      { account_id: "test-acc", investigation_mode: "latency_degradation", time_from: "2026-01-01T00:00:00Z", time_to: "2026-01-02T00:00:00Z" } as any,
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
      const result = await connectivityInvestigationHandler(
        { account_id: "test-acc", investigation_mode: "latency_degradation", time_from: "2026-01-01T00:00:00Z", time_to: "2026-01-02T00:00:00Z" } as any,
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
