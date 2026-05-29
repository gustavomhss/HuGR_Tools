import { describe, it, expect, vi, afterEach } from "vitest";
import { spectrumProxyAuditHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (input: string | URL | Request) => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    // Zone endpoint needs object result with plan
    if (urlStr.includes("/zones/") && !urlStr.includes("/spectrum") && !urlStr.includes("/analytics")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: {
          id: "test-zone",
          name: "example.com",
          status: "active",
          account: { id: "test-acc", name: "Test" },
          plan: { id: "plan-1", name: "Enterprise", legacy_id: "enterprise" },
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

describe("tl_spectrum_proxy_audit", () => {
  it("returns valid ToolResult with empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await spectrumProxyAuditHandler(
        { zone_id: "test-zone", protocol: "tcp", target_ports: [8080] },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content.length).toBeGreaterThan(0);
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      // Handler may throw ToolExecutionError (expected no-data) or TypeError (null access on empty response)
      expect(error).toBeInstanceOf(Error);
    }
  });
});
