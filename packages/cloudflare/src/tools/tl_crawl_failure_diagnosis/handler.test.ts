import { describe, it, expect, vi, afterEach } from "vitest";
import { crawlFailureDiagnosisHandler } from "./handler.js";
import { CloudflareClient } from "../../cloudflare/client.js";
import type { ToolContext } from "../../server.js";
import { ToolExecutionError } from "../../formatter/errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async () => {
    // Crawl job returns null result to trigger noDataError
    return new Response(JSON.stringify({
      success: true,
      errors: [],
      messages: [],
      result: null,
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext {
  return { cloudflare: new CloudflareClient({ apiToken: "test-token-long-enough-for-validation-check" }) };
}

describe("tl_crawl_failure_diagnosis", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await crawlFailureDiagnosisHandler(
        { account_id: "test-acc", failed_job_id: "fail-1", successful_job_id: "ok-1" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
