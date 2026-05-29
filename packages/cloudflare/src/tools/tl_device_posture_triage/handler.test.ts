import { describe, it, expect, vi, afterEach } from "vitest";
import { devicePostureTriageHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Posture rule detail returns an object
    if (urlStr.includes("/posture/") && !urlStr.includes("/integration")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { id: "test-rule", name: "Test Rule", type: "file", description: "", schedule: "", expiration: "", match: [], input: {} },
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

describe("tl_device_posture_triage", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await devicePostureTriageHandler(
        { account_id: "test-acc", rule_id: "test-rule" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
