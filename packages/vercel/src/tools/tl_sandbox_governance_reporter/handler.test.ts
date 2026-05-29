import { describe, it, expect, vi, afterEach } from "vitest";
import { sandboxGovernanceReporterHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

describe("sandboxGovernanceReporterHandler", () => {
  it("happy path — cost_analysis mode with metrics and approved templates", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/metrics")) {
        const idMatch = urlStr.match(/sandboxes\/(sb_\w+)\/metrics/);
        const id = idMatch?.[1] ?? "";
        const metricsMap: Record<string, unknown> = {
          sb_aaa: { sandboxId: "sb_aaa", cpu: { usagePct: 45.2 }, memory: { usedBytes: 512000000, totalBytes: 1024000000 }, uptimeSeconds: 7200 },
          sb_bbb: { sandboxId: "sb_bbb", cpu: { usagePct: 0.0 }, memory: { usedBytes: 0, totalBytes: 1024000000 }, uptimeSeconds: 0 },
          sb_ccc: { sandboxId: "sb_ccc", cpu: { usagePct: 62.8 }, memory: { usedBytes: 768000000, totalBytes: 1024000000 }, uptimeSeconds: 3600 },
        };
        return new Response(JSON.stringify(metricsMap[id] ?? null), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/templates")) {
        return new Response(JSON.stringify({
          templates: [
            { id: "tmpl_node18", name: "Node 18 LTS", status: "active", createdAt: "2025-06-01T00:00:00Z" },
            { id: "tmpl_python311", name: "Python 3.11", status: "active", createdAt: "2025-07-01T00:00:00Z" },
          ],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        sandboxes: [
          { sandboxId: "sb_aaa", status: "running", teamId: "team_123", createdAt: "2026-01-01T00:00:00Z", templateId: "tmpl_node18" },
          { sandboxId: "sb_bbb", status: "stopped", teamId: "team_123", createdAt: "2026-01-15T00:00:00Z", templateId: "tmpl_node18" },
          { sandboxId: "sb_ccc", status: "running", teamId: "team_123", createdAt: "2026-02-01T00:00:00Z", templateId: "tmpl_python311" },
        ],
        pagination: { hasNext: false, nextCursor: null },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await sandboxGovernanceReporterHandler(
      { team_id: "team_123", mode: "cost_analysis" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("tmpl_node18");
    expect(result.content).toContain("tmpl_python311");
    expect(result.content).toContain("Node 18 LTS");
    expect(result.content).toContain("Python 3.11");
    expect(result.content).toContain("## Fleet Summary");
    expect(result.content).toContain("## Sandbox Usage by Template");
    expect(result.content).toContain("## Compliance Issues");
    expect(result.content).toContain("Total Sandboxes: 3");
    expect(result.content).toContain("Running: 2");
    expect(result.content).toContain("Stopped: 1");
    expect(result.content).toContain("Error: 0");
    expect(result.content).toContain("Template Groups: 2");
    expect(result.content).toContain("Orphaned Groups: 0");
    expect(result.content).toContain("Deprecated Groups: 0");
    expect(result.content).toContain("Unavailable Compliance: 0");
    expect(result.content).toContain("templateId");
    expect(result.content).toContain("templateName");
    expect(result.content).toContain("catalogStatus");
    expect(result.content).toContain("sandboxCount");
    expect(result.content).toContain("runningCount");
    expect(result.content).toContain("stoppedCount");
    expect(result.content).toContain("errorCount");
    expect(result.content).toContain("avgCpuPct");
    expect(result.content).toContain("totalUptimeHours");
    expect(result.content).toContain("approved");
    expect(result.content).toContain("Sandbox governance report for team team_123");
    expect(result.content).toContain("mode: cost_analysis");
    expect(result.content).toContain("No compliance issues detected.");
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints.some(h => h.includes("Sandbox status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("Orphaned sandboxes reference"))).toBe(true);
    expect(result.hints.some(h => h.includes("Deprecated template sandboxes"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(50);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    expect(result).toHaveProperty("pagination");
    expect(result.content).toMatch(/\d+\.\d/);
  });

  it("error — list sandboxes returns 500", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));
    const result = await sandboxGovernanceReporterHandler({ team_id: "team_123", mode: "cost_analysis" }, makeCtx());
    expect(result.content).toContain("unable to complete check");
  });

  it("edge case — empty sandbox fleet raises noDataError", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/templates")) {
        return new Response(JSON.stringify({ templates: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ sandboxes: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await sandboxGovernanceReporterHandler({ team_id: "team_999", mode: "compliance_audit" }, makeCtx());
    expect(result.content).toContain("unable to complete check");
  });

  it("partial failure — template catalog unavailable sets unavailable status", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/templates")) return new Response("Internal Server Error", { status: 500 });
      if (urlStr.includes("/metrics")) {
        return new Response(JSON.stringify({ sandboxId: "sb_aaa", cpu: { usagePct: 30.0 }, memory: { usedBytes: 256000000, totalBytes: 1024000000 }, uptimeSeconds: 3600 }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        sandboxes: [
          { sandboxId: "sb_aaa", status: "running", teamId: "team_123", createdAt: "2026-01-01T00:00:00Z", templateId: "tmpl_node18" },
          { sandboxId: "sb_bbb", status: "error", teamId: "team_123", createdAt: "2026-01-20T00:00:00Z", templateId: "tmpl_orphan_xyz" },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await sandboxGovernanceReporterHandler(
      { team_id: "team_123", mode: "compliance_audit" },
      makeCtx(),
    );
    expect(result.content).toContain("tmpl_node18");
    expect(result.content).toContain("tmpl_orphan_xyz");
    expect(result.content).toContain("unavailable");
    expect(result.hints.some(h => h.includes("unavailable"))).toBe(true);
    expect(result.hints.some(h => h.includes("error state"))).toBe(true);
    expect(result.hints.some(h => h.includes("TemplateCatalog"))).toBe(true);
    expect(result.content).toContain("Unavailable Compliance:");
    expect(result.content).toContain("Error:");
    expect(result.content).toContain("mode: compliance_audit");
    expect(result.content).toContain("## Compliance Issues");
    expect(result.content).toContain("Total Sandboxes:");
    expect(result.content).toContain("Running:");
    expect(result.content).toContain("Template Groups:");
  });

  it("deprecated and orphaned templates trigger hints and compliance issues", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/metrics")) {
        return new Response(JSON.stringify({ sandboxId: "sb_dep", cpu: { usagePct: 10.0 }, memory: { usedBytes: 100000000, totalBytes: 1024000000 }, uptimeSeconds: 1800 }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/templates")) {
        return new Response(JSON.stringify({
          templates: [{ id: "tmpl_deprecated_v1", name: "Old Node 14", status: "deprecated", createdAt: "2024-01-01T00:00:00Z" }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        sandboxes: [
          { sandboxId: "sb_dep", status: "running", teamId: "team_456", createdAt: "2026-02-01T00:00:00Z", templateId: "tmpl_deprecated_v1" },
          { sandboxId: "sb_orphan", status: "stopped", teamId: "team_456", createdAt: "2026-02-10T00:00:00Z", templateId: "tmpl_unknown_999" },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await sandboxGovernanceReporterHandler(
      { team_id: "team_456", mode: "compliance_audit" },
      makeCtx(),
    );
    expect(result.content).toContain("deprecated");
    expect(result.content).toContain("orphaned");
    expect(result.content).toContain("Old Node 14");
    expect(result.content).toContain("tmpl_deprecated_v1: deprecated");
    expect(result.content).toContain("tmpl_unknown_999: orphaned");
    expect(result.hints.some(h => h.includes("deprecated templates"))).toBe(true);
    expect(result.hints.some(h => h.includes("unknown template IDs"))).toBe(true);
    expect(result.content).toContain("Deprecated Groups:");
    expect(result.content).toContain("Orphaned Groups:");
    expect(result.hints.length).toBeGreaterThanOrEqual(5);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("template_id filter narrows sandboxes to specific template", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/metrics")) return new Response("Not Found", { status: 404 });
      if (urlStr.includes("/templates")) return new Response(JSON.stringify({ templates: [{ id: "tmpl_target", name: "Target", status: "active", createdAt: "2025-01-01T00:00:00Z" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({
        sandboxes: [
          { sandboxId: "sb_x", status: "running", teamId: "team_123", createdAt: "2026-01-01T00:00:00Z", templateId: "tmpl_target" },
          { sandboxId: "sb_y", status: "running", teamId: "team_123", createdAt: "2026-01-02T00:00:00Z", templateId: "tmpl_other" },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await sandboxGovernanceReporterHandler(
      { team_id: "team_123", mode: "cost_analysis", template_id: "tmpl_target" },
      makeCtx(),
    );
    expect(result.content).toContain("tmpl_target");
    expect(result.content).toContain("Total Sandboxes: 1");
  });

  it("status_filter narrows sandboxes by status", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/metrics")) return new Response("Not Found", { status: 404 });
      if (urlStr.includes("/templates")) return new Response(JSON.stringify({ templates: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({
        sandboxes: [
          { sandboxId: "sb_r", status: "running", teamId: "team_123", createdAt: "2026-01-01T00:00:00Z", templateId: "tmpl_a" },
          { sandboxId: "sb_s", status: "stopped", teamId: "team_123", createdAt: "2026-01-02T00:00:00Z", templateId: "tmpl_a" },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await sandboxGovernanceReporterHandler(
      { team_id: "team_123", mode: "cost_analysis", status_filter: "running" },
      makeCtx(),
    );
    expect(result.content).toContain("Total Sandboxes: 1");
    expect(result.content).toContain("Running: 1");
    expect(result.content).toContain("Stopped: 0");
  });

  it("status_filter 'all' does not filter", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/metrics")) return new Response("Not Found", { status: 404 });
      if (urlStr.includes("/templates")) return new Response(JSON.stringify({ templates: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({
        sandboxes: [
          { sandboxId: "sb_r", status: "running", teamId: "team_123", createdAt: "2026-01-01T00:00:00Z", templateId: "tmpl_a" },
          { sandboxId: "sb_s", status: "stopped", teamId: "team_123", createdAt: "2026-01-02T00:00:00Z", templateId: "tmpl_a" },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await sandboxGovernanceReporterHandler(
      { team_id: "team_123", mode: "cost_analysis", status_filter: "all" },
      makeCtx(),
    );
    expect(result.content).toContain("Total Sandboxes: 2");
  });

  it("groups track running/stopped/error counts correctly", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/metrics")) return new Response("Not Found", { status: 404 });
      if (urlStr.includes("/templates")) return new Response(JSON.stringify({ templates: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({
        sandboxes: [
          { sandboxId: "sb_1", status: "running", teamId: "team_123", createdAt: "2026-01-10T00:00:00Z", templateId: "tmpl_a" },
          { sandboxId: "sb_2", status: "stopped", teamId: "team_123", createdAt: "2026-01-05T00:00:00Z", templateId: "tmpl_a" },
          { sandboxId: "sb_3", status: "error", teamId: "team_123", createdAt: "2026-01-15T00:00:00Z", templateId: "tmpl_a" },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await sandboxGovernanceReporterHandler(
      { team_id: "team_123", mode: "cost_analysis" },
      makeCtx(),
    );
    expect(result.content).toContain("Running: 1");
    expect(result.content).toContain("Stopped: 1");
    expect(result.content).toContain("Error: 1");
    expect(result.content).toContain("Total Sandboxes: 3");
    expect(result.hints.some(h => h.includes("error state"))).toBe(true);
  });

  it("sandbox with null templateId is grouped as __unassigned__", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/metrics")) return new Response("Not Found", { status: 404 });
      if (urlStr.includes("/templates")) return new Response(JSON.stringify({ templates: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({
        sandboxes: [
          { sandboxId: "sb_no_tmpl", status: "running", teamId: "team_123", createdAt: "2026-01-01T00:00:00Z", templateId: null },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await sandboxGovernanceReporterHandler(
      { team_id: "team_123", mode: "cost_analysis" },
      makeCtx(),
    );
    expect(result.content).toContain("__unassigned__");
    expect(result.content).toContain("orphaned");
  });
});
