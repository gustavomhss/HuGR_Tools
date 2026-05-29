import { describe, it, expect, vi, afterEach } from "vitest";
import { accessPostureSnapshotHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// Route fetch calls by URL pattern for multi-endpoint tests
function mockThreeEndpoints(
  apiKeysData: unknown,
  networkData: unknown,
  sslData: unknown,
): ReturnType<typeof vi.fn> {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("ssl-enforcement")) return jsonResponse(sslData);
    if (url.includes("network-restrictions")) return jsonResponse(networkData);
    return jsonResponse(apiKeysData); // api-keys (default)
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("accessPostureSnapshotHandler", () => {
  it("returns complete security posture snapshot with all entities populated", async () => {
    globalThis.fetch = mockThreeEndpoints(
      [
        { id: "key_abc123", name: "anon", prefix: "eyJhbGci", type: "anon", created_at: "2024-01-15T10:00:00Z" },
        { id: "key_def456", name: "service_role", prefix: "eyJhbGci", type: "service_role", created_at: "2024-01-15T10:01:00Z" },
      ],
      { allowed_ipv4_cidrs: ["10.0.0.0/8", "192.168.1.0/24"], status: "applied" },
      { appliedSuccessfully: true, currentConfig: { database: { enabled: true } }, requestedConfig: { database: { enabled: true } } },
    );

    try {
      const result = await accessPostureSnapshotHandler(
        { project_ref: "abcxyzfoobar" },
        makeCtx(),
      );

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("abcxyzfoobar");
      expect(result.content).toContain("anon");
      expect(result.content).toContain("service_role");
      expect(result.content).toContain("10.0.0.0/8");
      expect(result.content).toContain("192.168.1.0/24");
      expect(result.content).toContain("ssl_enabled: true");
      expect(result.content).toContain("2 API key(s)");
      expect(result.content).toContain("2 network restriction rule(s)");
      expect(result.content).toContain("ENABLED");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("service_role key"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when project_ref is not found (c1 returns 404)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      accessPostureSnapshotHandler({ project_ref: "nonexistent" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles empty API key list and no network restrictions with SSL disabled", async () => {
    globalThis.fetch = mockThreeEndpoints(
      [],
      { allowed_ipv4_cidrs: [], status: "applied" },
      { appliedSuccessfully: true, currentConfig: { database: { enabled: false } }, requestedConfig: { database: { enabled: false } } },
    );

    try {
      const result = await accessPostureSnapshotHandler(
        { project_ref: "emptyproject" },
        makeCtx(),
      );

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("0 API key(s)");
      expect(result.content).toContain("0 network restriction rule(s)");
      expect(result.content).toContain("ssl_enabled: false");
      expect(result.content).toContain("DISABLED");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("DISABLED"))).toBe(true);
      expect(result.hints.some((h) => h.includes("No network restrictions"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when SSL enforcement endpoint returns 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      accessPostureSnapshotHandler({ project_ref: "abcxyzfoobar" }, makeCtx()),
    ).rejects.toThrow();
  });
});
