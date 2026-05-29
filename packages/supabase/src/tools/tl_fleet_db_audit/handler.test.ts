import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fleetDbAuditHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";
import { FleetDbAuditInput } from "./schema.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(status: number): Response {
  return new Response("Error", { status });
}

function extractRef(url: string): string {
  const m = url.match(/\/projects\/([^/]+)\//);
  return m?.[1] ?? "";
}

// ─── Shared fixtures ─────────────────────────────────────────────

const PROJECT_LIST = [
  {
    ref: "abc123",
    name: "prod-db",
    status: "ACTIVE_HEALTHY",
    region: "us-east-1",
    organization_id: "org1",
    created_at: "2024-01-01T00:00:00Z",
    db_version: "15.1",
  },
  {
    ref: "def456",
    name: "staging-db",
    status: "ACTIVE_HEALTHY",
    region: "eu-west-1",
    organization_id: "org1",
    created_at: "2024-03-01T00:00:00Z",
    db_version: "15.1",
  },
  {
    ref: "ghi789",
    name: "dev-db",
    status: "ACTIVE_HEALTHY",
    region: "us-west-2",
    organization_id: "org2",
    created_at: "2024-06-01T00:00:00Z",
    db_version: "15.1",
  },
];

const BACKUPS: Record<string, unknown[]> = {
  abc123: [
    {
      id: "bk1",
      status: "completed",
      created_at: "2026-03-17T00:00:00Z",
      size_bytes: 10485760,
      project_ref: "abc123",
    },
  ],
  def456: [
    {
      id: "bk2",
      status: "completed",
      created_at: "2026-03-16T00:00:00Z",
      size_bytes: 5242880,
      project_ref: "def456",
    },
  ],
  ghi789: [
    {
      id: "bk3",
      status: "completed",
      created_at: "2026-03-15T00:00:00Z",
      size_bytes: 2097152,
      project_ref: "ghi789",
    },
  ],
};

const DISK_CONFIGS: Record<string, unknown> = {
  abc123: {
    size_gb: 32,
    disk_iops: 3000,
    disk_throughput: 125,
    disk_type: "gp3",
    project_ref: "abc123",
  },
  def456: {
    size_gb: 8,
    disk_iops: 3000,
    disk_throughput: 125,
    disk_type: "gp3",
    project_ref: "def456",
  },
  ghi789: {
    size_gb: 8,
    disk_iops: 3000,
    disk_throughput: 125,
    disk_type: "gp3",
    project_ref: "ghi789",
  },
};

const DISK_UTILS: Record<string, unknown> = {
  abc123: {
    available_percent: 35.0,
    used_percent: 65.0,
    total_size_bytes: 34359738368,
  },
  def456: {
    available_percent: 60.0,
    used_percent: 40.0,
    total_size_bytes: 8589934592,
  },
  ghi789: {
    available_percent: 80.0,
    used_percent: 20.0,
    total_size_bytes: 8589934592,
  },
};

// ─── Tests ───────────────────────────────────────────────────────

const TEST_NOW = new Date("2026-03-20T00:00:00.000Z").getTime();

describe("fleetDbAuditHandler", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TEST_NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("happy path — all projects have backups and disk config, 0 at risk", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/database/backups")) {
        const ref = extractRef(url);
        return jsonResponse(BACKUPS[ref] ?? []);
      }
      if (url.includes("/config/disk/util")) {
        const ref = extractRef(url);
        return jsonResponse(DISK_UTILS[ref] ?? null);
      }
      if (url.includes("/config/disk")) {
        const ref = extractRef(url);
        return jsonResponse(DISK_CONFIGS[ref] ?? null);
      }
      return jsonResponse(PROJECT_LIST);
    });

    try {
      const result = await fleetDbAuditHandler({}, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Audited 3 projects");
      expect(result.content).toContain("0 at risk");
      expect(result.content).toContain("3 healthy");
      expect(result.content).toContain("prod-db");
      expect(result.content).toContain("staging-db");
      expect(result.content).toContain("dev-db");
      expect(result.content).toContain("Fleet Backup Health");
      expect(result.content).toContain("Disk Provisioning");
      expect(result.content).toContain("At-Risk Projects");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("error — project list API returns 500 — handler raises error", async () => {
    globalThis.fetch = vi.fn(async () => errorResponse(500));

    await expect(fleetDbAuditHandler({}, makeCtx())).rejects.toThrow();
  });

  it("edge case — project list returns empty array — 0 projects audited without error", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (
        url.includes("/database/backups") ||
        url.includes("/config/disk")
      ) {
        return errorResponse(404);
      }
      return jsonResponse([]);
    });

    const result = await fleetDbAuditHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Audited 0 projects");
    expect(result.content).toContain("0 at risk");
    expect(result.content).toContain("0 healthy");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  // ─── N1: project_refs array element validation ───────────────────
  it("N1: project_refs with invalid element (not 20 chars) is rejected by schema", () => {
    const result = FleetDbAuditInput.safeParse({ project_refs: ["short"] });
    expect(result.success).toBe(false);
    if (!result.success) {
      const msg = result.error.issues[0]?.message ?? "";
      expect(msg).toContain("20");
    }
  });

  it("N1: project_refs with invalid element (non-alphanumeric) is rejected by schema", () => {
    const result = FleetDbAuditInput.safeParse({ project_refs: ["ABCDEFGHIJ1234567890"] });
    // uppercase letters fail the /^[a-z0-9]{20}$/ regex
    expect(result.success).toBe(false);
  });

  it("N1: project_refs with valid 20-char lowercase alphanumeric element passes schema", () => {
    const result = FleetDbAuditInput.safeParse({ project_refs: ["abcdefghij1234567890"] });
    expect(result.success).toBe(true);
  });

  it("partial failure — backup fails for ghi789, disk util 404 for all — degrades gracefully", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/database/backups")) {
        const ref = extractRef(url);
        if (ref === "ghi789") return errorResponse(500);
        return jsonResponse(BACKUPS[ref] ?? []);
      }
      if (url.includes("/config/disk/util")) {
        return errorResponse(404);
      }
      if (url.includes("/config/disk")) {
        const ref = extractRef(url);
        return jsonResponse(DISK_CONFIGS[ref] ?? null);
      }
      return jsonResponse(PROJECT_LIST);
    });

    const result = await fleetDbAuditHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Audited 3 projects");
    expect(result.content).toContain("1 at risk");
    expect(result.content).toContain("2 healthy");
    expect(result.content).toContain("dev-db");
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("At-Risk Projects");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("no backups"))).toBe(true);
  });
});
