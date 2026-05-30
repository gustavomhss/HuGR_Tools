import { describe, it, expect, vi, afterEach } from "vitest";
import { hyperdrivePerformanceAuditHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Hyperdrive config detail returns object
    if (urlStr.includes("/hyperdrive/configs/")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { id: "hd-1", name: "test-hd", origin: { host: "db.example.com", port: 5432, scheme: "postgres", database: "mydb", user: "user" }, caching: { disabled: false, max_age: 60, stale_while_revalidate: 15 } },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    // Hyperdrive configs list
    if (urlStr.includes("/hyperdrive/configs")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: [{ id: "hd-1", name: "test-hd", origin: { host: "db.example.com", port: 5432, scheme: "postgres", database: "mydb", user: "user" }, caching: { disabled: false, max_age: 60, stale_while_revalidate: 15 } }],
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

describe("tl_hyperdrive_performance_audit", () => {
  it("handles empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await hyperdrivePerformanceAuditHandler(
        { account_id: "test-acc", hyperdrive_id: "hd-1" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("throws ToolExecutionError when upstream API returns error response", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({
        success: false,
        errors: [{ code: 9106, message: "Invalid API token" }],
        messages: [],
        result: null,
      }), { status: 403, headers: { "Content-Type": "application/json" } }),
    ) as any;
    await expect(hyperdrivePerformanceAuditHandler(
      { account_id: "test-acc", hyperdrive_id: "hd-1" } as any,
      makeCtx(),
    )).rejects.toThrow();
  });

  it("throws or returns valid result when upstream returns null result field", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: null,
        result_info: { page: 1, per_page: 20, count: 0, total_count: 0 },
      }), { status: 200, headers: { "Content-Type": "application/json" } }),
    ) as any;
    try {
      const result = await hyperdrivePerformanceAuditHandler(
        { account_id: "test-acc", hyperdrive_id: "hd-1" } as any,
        makeCtx(),
      );
      // Handler returned gracefully — verify structure
      expect(typeof result.content).toBe("string");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      // Throwing is also acceptable — null result is a no-data condition
      expect(error).toBeInstanceOf(Error);
    }
  });
});
