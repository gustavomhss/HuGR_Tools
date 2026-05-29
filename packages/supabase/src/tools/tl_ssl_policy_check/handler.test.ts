import { describe, it, expect, vi, afterEach } from "vitest";
import { sslPolicyCheckHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("sslPolicyCheckHandler", () => {
  it("returns mandatory SSL enforcement state with COMPLIANT status", async () => {
    globalThis.fetch = mockApiResponse({ enforced: true });
    try {
      const result = await sslPolicyCheckHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("SSL Enforcement Policy");
      expect(result.content).toContain("COMPLIANT");
      expect(result.content).toContain("mandatory");
      expect(result.content).toContain("Mandatory (SSL required)");
      expect(result.content).toContain(
        "SSL enforcement policy for project abcdefghijklmnop — COMPLIANT",
      );
      expect(Array.isArray(result.hints)).toBe(true);
      const compliantHint = result.hints.find((h) =>
        h.includes("post-remediation evidence artifact"),
      );
      expect(compliantHint).toBeDefined();
      const nonCompliantHint = result.hints.find((h) =>
        h.includes("NOT mandatory"),
      );
      expect(nonCompliantHint).toBeUndefined();
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("returns optional SSL enforcement state with NON_COMPLIANT status", async () => {
    globalThis.fetch = mockApiResponse({ enforced: false });
    try {
      const result = await sslPolicyCheckHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("SSL Enforcement Policy");
      expect(result.content).toContain("NON_COMPLIANT");
      expect(result.content).toContain("optional");
      expect(result.content).toContain("Optional (plaintext permitted)");
      expect(result.content).toContain(
        "SSL enforcement policy for project abcdefghijklmnop — NON_COMPLIANT",
      );
      expect(Array.isArray(result.hints)).toBe(true);
      const nonCompliantHint = result.hints.find((h) =>
        h.includes("NOT mandatory"),
      );
      expect(nonCompliantHint).toBeDefined();
      const compliantHint = result.hints.find((h) =>
        h.includes("post-remediation evidence artifact"),
      );
      expect(compliantHint).toBeUndefined();
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when project ref is not found (404)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ status: 404, error: "Project not found" }),
        { status: 404 },
      );
    });
    await expect(
      sslPolicyCheckHandler({ project_ref: "nonexistent-ref-xyz" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles response with missing enforced field (absent or null)", async () => {
    globalThis.fetch = mockApiResponse({});
    try {
      const result = await sslPolicyCheckHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("SSL Enforcement Policy");
      expect(result.content).toContain("NON_COMPLIANT");
      expect(result.content).toContain("optional");
      expect(Array.isArray(result.hints)).toBe(true);
      const nonCompliantHint = result.hints.find((h) =>
        h.includes("NOT mandatory"),
      );
      expect(nonCompliantHint).toBeDefined();
      const warningHint = result.hints.find((h) =>
        h.includes("enforced field absent"),
      );
      expect(warningHint).toBeDefined();
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
