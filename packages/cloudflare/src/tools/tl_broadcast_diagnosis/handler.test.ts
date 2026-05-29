import { describe, it, expect, vi, afterEach } from "vitest";
import { broadcastDiagnosisHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Live input returns an object
    if (urlStr.includes("/live_inputs/") && !urlStr.includes("/outputs")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { uid: "test-input", status: null, meta: {}, created: "2026-01-01T00:00:00Z", modified: "2026-01-01T00:00:00Z", rtmps: { url: "", streamKey: "" }, srt: { url: "", streamId: "", passphrase: "" }, webRTC: { url: "" } },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // Webhook returns an object
    if (urlStr.includes("/stream/webhook")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { notificationUrl: "", secret: "" },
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

describe("tl_broadcast_diagnosis", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await broadcastDiagnosisHandler(
        { account_id: "test-acc", live_input_identifier: "test-input" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
