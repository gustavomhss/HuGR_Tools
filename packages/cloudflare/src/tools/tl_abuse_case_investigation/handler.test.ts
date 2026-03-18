import { describe, it, expect, vi, afterEach } from "vitest";
import { abuseCaseInvestigationHandler } from "./handler.js";
import { CloudflareClient } from "../../cloudflare/client.js";
import type { ToolContext } from "../../server.js";
import { ToolExecutionError } from "../../formatter/errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Abuse report detail returns single object — return null to trigger noDataError
    if (urlStr.includes("/abuse-reports/") && !urlStr.includes("/emails") && !urlStr.includes("/mitigations")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: null,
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

describe("tl_abuse_case_investigation", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await abuseCaseInvestigationHandler(
        { account_id: "test-acc", report_id: "test-report" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
