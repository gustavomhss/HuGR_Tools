import { describe, it, expect, vi, afterEach } from "vitest";
import { storageComplianceSnapshotHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function makeUrlAwareFetch(
  configData: unknown,
  bucketsData: unknown,
  configStatus = 200,
  bucketsStatus = 200,
) {
  return vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.includes("/config/storage")) {
      return new Response(
        configStatus >= 400 ? "Error" : JSON.stringify(configData),
        { status: configStatus, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(
      bucketsStatus >= 400 ? "Error" : JSON.stringify(bucketsData),
      { status: bucketsStatus, headers: { "Content-Type": "application/json" } },
    );
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("storageComplianceSnapshotHandler", () => {
  it("returns storage config and bucket list when both API calls succeed", async () => {
    globalThis.fetch = makeUrlAwareFetch(
      {
        file_size_limit: 52428800,
        allowed_mime_types: ["image/jpeg", "image/png", "application/pdf"],
        s3_enabled: true,
        features: { image_transformation: { enabled: true } },
      },
      [
        {
          id: "bucket-001",
          name: "avatars",
          public: true,
          file_size_limit: null,
          allowed_mime_types: null,
          created_at: "2024-01-15T10:00:00Z",
          updated_at: "2024-06-01T08:00:00Z",
        },
        {
          id: "bucket-002",
          name: "private-docs",
          public: false,
          file_size_limit: 10485760,
          allowed_mime_types: ["application/pdf"],
          created_at: "2024-02-20T14:30:00Z",
          updated_at: "2024-06-10T12:00:00Z",
        },
      ],
    );

    try {
      const result = await storageComplianceSnapshotHandler(
        { project_ref: "abcdefghijklmnop" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Storage Service Configuration");
      expect(result.content).toContain("50.00 MB");
      expect(result.content).toContain("Bucket Inventory");
      expect(result.content).toContain("avatars");
      expect(result.content).toContain("Public");
      expect(result.content).toContain("private-docs");
      expect(result.content).toContain("Private");
      expect(result.content).toContain("10.00 MB");
      expect(result.content).toContain("Inherits global");
      expect(result.content).toContain("2 buckets (1 public, 1 private)");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("1 public bucket(s) detected"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when storage config returns 404", async () => {
    globalThis.fetch = makeUrlAwareFetch(
      { message: "Project not found" },
      [],
      404,
      200,
    );

    await expect(
      storageComplianceSnapshotHandler({ project_ref: "nonexistentref1" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles empty bucket list gracefully with null limits", async () => {
    globalThis.fetch = makeUrlAwareFetch(
      {
        file_size_limit: null,
        allowed_mime_types: null,
        s3_enabled: false,
        features: { image_transformation: { enabled: false } },
      },
      [],
    );

    try {
      const result = await storageComplianceSnapshotHandler(
        { project_ref: "emptybucketref1" },
        makeCtx(),
      );
      expect(result.content).toContain("Unlimited");
      expect(result.content).toContain("All types allowed");
      expect(result.content).toContain("0 buckets (0 public, 0 private)");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("No storage buckets found"))).toBe(true);
      expect(result.hints.some((h) => h.includes("No global file size limit"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("degrades gracefully when bucket list API call returns 500", async () => {
    globalThis.fetch = makeUrlAwareFetch(
      {
        file_size_limit: 104857600,
        allowed_mime_types: null,
        s3_enabled: true,
        features: { image_transformation: { enabled: false } },
      },
      { message: "Internal server error" },
      200,
      500,
    );

    const result = await storageComplianceSnapshotHandler(
      { project_ref: "partialfailref1" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("100.00 MB");
    expect(result.content).toContain("All types allowed");
    expect(result.content).toContain("0 buckets (0 public, 0 private)");
    expect(Array.isArray(result.hints)).toBe(true);
  });
});
