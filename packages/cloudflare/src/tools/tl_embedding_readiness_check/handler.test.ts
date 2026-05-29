import { describe, it, expect, vi, afterEach } from "vitest";
import { embeddingReadinessCheckHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Vectorize index detail returns object
    if (urlStr.includes("/vectorize/v2/indexes/")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { name: "my-index", config: { dimensions: 768, metric: "cosine" }, created_on: "2026-01-01T00:00:00Z", modified_on: "2026-01-01T00:00:00Z" },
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

describe("tl_embedding_readiness_check", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await embeddingReadinessCheckHandler(
        { account_id: "test-acc", index_name: "my-index" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
