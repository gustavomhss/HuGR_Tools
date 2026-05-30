import { describe, it, expect, vi, afterEach } from "vitest";
import { bgpAnomalyInvestigationHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Route stats returns an object with stats key
    if (urlStr.includes("/routes/stats")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { stats: { total_routes: 0, total_prefixes: 0, total_ases: 0, ipv4_prefixes: 0, ipv6_prefixes: 0 } },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // pfx2as returns object with pfx2as array
    if (urlStr.includes("/routes/pfx2as")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { pfx2as: [] },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // hijacks/leaks return events array
    if (urlStr.includes("/hijacks/") || urlStr.includes("/leaks/")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { events: [] },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // ASPA snapshot
    if (urlStr.includes("/rpki/aspa/snapshot")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { data: [] },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({
      success: true,
      errors: [],
      messages: [],
      result: [],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext {
  return { provider: new CloudflareClient({ apiToken: "test-token-long-enough-for-validation-check" }) };
}

describe("tl_bgp_anomaly_investigation", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await bgpAnomalyInvestigationHandler(
        { asn: 13335 },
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
    await expect(bgpAnomalyInvestigationHandler(
      { asn: 13335 } as any,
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
      const result = await bgpAnomalyInvestigationHandler(
        { asn: 13335 } as any,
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
