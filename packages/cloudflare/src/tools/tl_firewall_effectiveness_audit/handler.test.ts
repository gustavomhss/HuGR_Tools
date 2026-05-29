import { describe, it, expect, vi, afterEach } from "vitest";
import { firewallEffectivenessAuditHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // DNS firewall cluster returns object
    if (urlStr.includes("/dns_firewall/") && !urlStr.includes("/dns_analytics")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { id: "fw-1", name: "test-fw", upstream_ips: [], dns_firewall_ips: [], deprecate_any_requests: false, ecs_fallback: false, minimum_cache_ttl: 0, maximum_cache_ttl: 0, negative_cache_ttl: null, ratelimit: null },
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

describe("tl_firewall_effectiveness_audit", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await firewallEffectivenessAuditHandler(
        { account_id: "test-acc", dns_firewall_id: "fw-1" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
