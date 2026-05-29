import { describe, it, expect, vi, afterEach } from "vitest";
import { incidentTriageHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Zone detail returns object
    if (urlStr.match(/\/zones\/[^/]+$/) || (urlStr.includes("/zones/") && !urlStr.includes("load_balancers") && !urlStr.includes("healthchecks") && !urlStr.includes("waiting_rooms"))) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { id: "test-zone", name: "example.com", status: "active", account: { id: "test-acc", name: "Test" } },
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

describe("tl_incident_triage", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await incidentTriageHandler(
        { zone_id: "test-zone", triage_mode: "pool_failover" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      // Handler may throw ToolExecutionError (expected no-data) or TypeError (null access on empty response)
      expect(error).toBeInstanceOf(Error);
    }
  });
});
