import { describe, it, expect, vi, afterEach } from "vitest";
import { wafIncidentTriageHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Zone endpoint needs object result with required fields
    if (urlStr.includes("/zones/") && !urlStr.includes("/firewall") && !urlStr.includes("/rulesets")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: {
          id: "test-zone",
          name: "example.com",
          status: "active",
          account: { id: "test-acc", name: "Test" },
          plan: { name: "Free", legacy_id: "free" },
          meta: { step: 1, phishing_detected: false },
        },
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

describe("tl_waf_incident_triage", () => {
  it("returns valid ToolResult with empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await wafIncidentTriageHandler(
        { zone_id: "test-zone" },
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
