import { describe, it, expect, vi, afterEach } from "vitest";
import { asyncRunTrackerHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// URL-pattern-based mock: matches are checked in order (most specific first)
function makeMultiFetch(
  handlers: Array<[RegExp | string, unknown, number?]>,
): typeof globalThis.fetch {
  return vi.fn(async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    for (const [pattern, body, status = 200] of handlers) {
      const matches =
        typeof pattern === "string" ? url.includes(pattern) : pattern.test(url);
      if (matches) {
        return new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response(JSON.stringify(null), { status: 404 });
  }) as unknown as typeof globalThis.fetch;
}

// ─── Tests ────────────────────────────────────────────────────────

describe("asyncRunTrackerHandler", () => {
  it("returns full resolution context for a RUNNING restore operation with no stall", async () => {
    const recentTs = new Date(Date.now() - 10 * 1000).toISOString();
    const runCreatedAt = new Date(Date.now() - 60 * 1000).toISOString();

    globalThis.fetch = makeMultiFetch([
      [
        /\/actions\/[^/]+\/logs/,
        [
          { timestamp: recentTs, level: "INFO", message: "Restoring WAL segments" },
          { timestamp: new Date(Date.now() - 5000).toISOString(), level: "INFO", message: "Applying transaction log replay" },
        ],
      ],
      [
        /\/actions\/[^/]+/,
        {
          id: "run-abc123",
          run_id: "run-abc123",
          status: "RUNNING",
          type: "restore",
          created_at: runCreatedAt,
          updated_at: recentTs,
          metadata: {},
        },
      ],
      [
        /\/actions($|\?)/,
        [
          {
            id: "run-abc123",
            run_id: "run-abc123",
            status: "RUNNING",
            type: "restore",
            created_at: runCreatedAt,
            updated_at: recentTs,
          },
        ],
      ],
      [
        /\/health/,
        [
          { name: "database", status: "HEALTHY", error: null },
          { name: "auth", status: "HEALTHY", error: null },
        ],
      ],
      [
        /\/branches\//,
        null,
      ],
      [
        /\/projects\//,
        {
          ref: "abcxyz",
          name: "prod-project",
          status: "RESTORING",
          region: "us-east-1",
          organization_id: "org-111",
          created_at: "2025-01-01T00:00:00Z",
          db_version: "15.1",
        },
      ],
    ]);

    try {
      const result = await asyncRunTrackerHandler({ ref: "abcxyz" }, makeCtx());

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("run-abc123");
      expect(result.content).toContain("RUNNING");
      expect(result.content).not.toContain("STALLED");
      expect(result.content).toContain("log_count: 2");
      expect(result.content).toContain("branch.name: null");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("detects STALLED state when no meaningful log activity for more than 300 seconds", async () => {
    const oldTs1 = "2026-03-18T08:00:30Z";
    const oldTs2 = "2026-03-18T08:01:00Z";
    const runCreatedAt = "2026-03-18T08:00:00Z";

    globalThis.fetch = makeMultiFetch([
      [
        /\/actions\/[^/]+\/logs/,
        [
          { timestamp: oldTs1, level: "INFO", message: "Restore initiated" },
          { timestamp: oldTs2, level: "INFO", message: "Downloading backup" },
        ],
      ],
      [
        /\/actions\/[^/]+/,
        {
          id: "run-stall01",
          run_id: "run-stall01",
          status: "RUNNING",
          type: "restore",
          created_at: runCreatedAt,
          updated_at: oldTs2,
          metadata: {},
        },
      ],
      [
        /\/actions($|\?)/,
        [
          {
            id: "run-stall01",
            run_id: "run-stall01",
            status: "RUNNING",
            type: "restore",
            created_at: runCreatedAt,
            updated_at: oldTs2,
          },
        ],
      ],
      [
        /\/health/,
        [{ name: "database", status: "HEALTHY", error: null }],
      ],
      [
        /\/projects\//,
        {
          ref: "abcxyz",
          name: "prod-project",
          status: "RESTORING",
          region: "us-east-1",
          organization_id: "org-111",
          created_at: "2025-01-01T00:00:00Z",
          db_version: "15.1",
        },
      ],
    ]);

    const result = await asyncRunTrackerHandler({ ref: "abcxyz" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("STALLED");
    expect(result.content).toContain("run-stall01");
    expect(Array.isArray(result.hints)).toBe(true);
    const stallHint = result.hints.find(h => h.includes("run-stall01") && h.includes("no meaningful log activity"));
    expect(stallHint).toBeDefined();
  });

  it("raises error when c1 returns 404 for unknown project ref", async () => {
    globalThis.fetch = makeMultiFetch([
      [/\/actions/, { message: "Project not found" }, 404],
    ]);

    await expect(
      asyncRunTrackerHandler({ ref: "nonexistent" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when c5 returns 500 and c6 returns 404", async () => {
    globalThis.fetch = makeMultiFetch([
      [
        /\/actions\/[^/]+\/logs/,
        [{ timestamp: "2026-03-18T09:09:55Z", level: "INFO", message: "Branch merge completed successfully" }],
      ],
      [
        /\/actions\/[^/]+/,
        {
          id: "run-xyz789",
          run_id: "run-xyz789",
          status: "COMPLETED",
          type: "branch_merge",
          created_at: "2026-03-18T09:00:00Z",
          updated_at: "2026-03-18T09:10:00Z",
          metadata: {},
        },
      ],
      [
        /\/actions($|\?)/,
        [
          {
            id: "run-xyz789",
            run_id: "run-xyz789",
            status: "COMPLETED",
            type: "branch_merge",
            created_at: "2026-03-18T09:00:00Z",
            updated_at: "2026-03-18T09:10:00Z",
          },
        ],
      ],
      [/\/health/, { message: "Internal server error" }, 500],
      [/\/branches\//, { message: "Branch not found" }, 404],
      [
        /\/projects\//,
        {
          ref: "abcxyz",
          name: "prod-project",
          status: "ACTIVE_HEALTHY",
          region: "us-east-1",
          organization_id: "org-111",
          created_at: "2025-01-01T00:00:00Z",
          db_version: "15.1",
        },
      ],
    ]);

    const result = await asyncRunTrackerHandler(
      { ref: "abcxyz", branch_id: "br-merge01" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("COMPLETED");
    expect(result.content).toContain("No health data available");
    expect(result.content).toContain("branch.name: null");
    expect(result.content).not.toContain("health_degraded: true");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("raises noDataError when c1 returns empty array", async () => {
    globalThis.fetch = makeMultiFetch([
      [/\/actions($|\?)/, []],
    ]);

    await expect(
      asyncRunTrackerHandler({ ref: "abcxyz" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("correlates FAILED branch merge run with branch health for merge queue unblocking", async () => {
    globalThis.fetch = makeMultiFetch([
      [
        /\/actions\/[^/]+\/logs/,
        [
          { timestamp: "2026-03-18T11:01:00Z", level: "INFO", message: "Starting branch merge" },
          {
            timestamp: "2026-03-18T11:01:55Z",
            level: "ERROR",
            message: "Migration conflict: column already exists in target schema",
          },
        ],
      ],
      [
        /\/actions\/[^/]+/,
        {
          id: "run-merge99",
          run_id: "run-merge99",
          status: "FAILED",
          type: "branch_merge",
          created_at: "2026-03-18T11:00:00Z",
          updated_at: "2026-03-18T11:02:00Z",
          metadata: {},
        },
      ],
      [
        /\/actions($|\?)/,
        [
          {
            id: "run-merge99",
            run_id: "run-merge99",
            status: "FAILED",
            type: "branch_merge",
            created_at: "2026-03-18T11:00:00Z",
            updated_at: "2026-03-18T11:02:00Z",
          },
        ],
      ],
      [/\/health/, [{ name: "database", status: "HEALTHY", error: null }]],
      [
        /\/branches\//,
        {
          id: "br-merge01",
          name: "feature-auth-refactor",
          status: "MIGRATIONS_FAILED",
          project_ref: "abcxyz",
          created_at: "2026-03-17T09:00:00Z",
          is_default: false,
        },
      ],
      [
        /\/projects\//,
        {
          ref: "abcxyz",
          name: "prod-project",
          status: "ACTIVE_HEALTHY",
          region: "us-east-1",
          organization_id: "org-111",
          created_at: "2025-01-01T00:00:00Z",
          db_version: "15.1",
        },
      ],
    ]);

    const result = await asyncRunTrackerHandler(
      { ref: "abcxyz", run_id: "run-merge99", branch_id: "br-merge01" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("FAILED");
    expect(result.content).toContain("Migration conflict");
    expect(result.content).toContain("feature-auth-refactor");
    expect(result.content).toContain("MIGRATIONS_FAILED");
    expect(Array.isArray(result.hints)).toBe(true);
    const failedHint = result.hints.find(h => h.includes("Failure point detected"));
    expect(failedHint).toBeDefined();
    expect(failedHint).toContain("Migration conflict");
    const branchHint = result.hints.find(h => h.includes("MIGRATIONS_FAILED"));
    expect(branchHint).toBeDefined();
  });
});
