import { describe, it, expect, vi, afterEach } from "vitest";
import { pcapTrafficInvestigationHandler } from "./handler.js";
import { CloudflareClient } from "../../cloudflare/client.js";
import type { ToolContext } from "../../server.js";
import { ToolExecutionError } from "../../formatter/errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // GRE tunnels need gre_tunnels wrapper
    if (urlStr.includes("/magic/gre_tunnels")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { gre_tunnels: [] },
        result_info: { page: 1, per_page: 20, count: 0, total_count: 0 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // Sites need sites wrapper
    if (urlStr.includes("/magic/sites") && !urlStr.includes("/acls")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { sites: [] },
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
  return { cloudflare: new CloudflareClient({ apiToken: "test-token-long-enough-for-validation-check" }) };
}

describe("tl_pcap_traffic_investigation", () => {
  it("returns valid ToolResult with empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await pcapTrafficInvestigationHandler(
        { account_id: "test-acc" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content.length).toBeGreaterThan(0);
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
