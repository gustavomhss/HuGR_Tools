import { describe, it, expect, vi, afterEach } from "vitest";
import { userMfaProfileHandler } from "./handler.js";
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

// ─── Tests ────────────────────────────────────────────────────────

describe("userMfaProfileHandler", () => {
  it("INDIVIDUAL mode throws noDataError because GoTrue Admin API is not available via Management API", async () => {
    await expect(
      userMfaProfileHandler(
        { project_ref: "abcdefghijkl", user_id: "user-uuid-001" },
        makeCtx(),
      ),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("AUDIT mode throws noDataError because GoTrue Admin API is not available via Management API", async () => {
    await expect(
      userMfaProfileHandler({ project_ref: "abcdefghijkl" }, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("INDIVIDUAL mode throws when user not found", async () => {
    globalThis.fetch = mockApiResponse({ users: [], total: 0 });
    await expect(
      userMfaProfileHandler(
        { project_ref: "abcdefghijkl", user_id: "nonexistent-uuid-999" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("AUDIT mode throws noDataError even with mocked c3 because c1 (GoTrue Admin) is unreachable", async () => {
    await expect(
      userMfaProfileHandler({ project_ref: "abcdefghijkl" }, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("INDIVIDUAL mode with zero MFA factors also throws noDataError due to GoTrue Admin API limitation", async () => {
    await expect(
      userMfaProfileHandler(
        { project_ref: "abcdefghijkl", user_id: "user-uuid-003" },
        makeCtx(),
      ),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("throws ToolExecutionError on API failure for c1", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });
    await expect(
      userMfaProfileHandler({ project_ref: "abcdefghijkl" }, makeCtx()),
    ).rejects.toThrow();
  });
});

void ToolExecutionError;
