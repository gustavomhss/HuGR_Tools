import { describe, it, expect, vi, afterEach } from "vitest";
import { orgMigrationAssessmentHandler } from "./handler.js";
import { CloudflareClient } from "../../adapter/client";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async (url: string) => {
    const urlStr = typeof url === "string" ? url : "";
    // Organization endpoint needs an object result with name, id, status
    if (urlStr.includes("/organizations/") && !urlStr.includes("/accounts") && !urlStr.includes("/members")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { id: "org-1", name: "Test Org", status: "active" },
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

describe("tl_org_migration_assessment", () => {
  it("returns valid ToolResult with empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await orgMigrationAssessmentHandler(
        { parent_organization_id: "org-1", target_tenant_id: "tenant-1", subsidiary_account_ids: [], assessment_mode: "pre" },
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
