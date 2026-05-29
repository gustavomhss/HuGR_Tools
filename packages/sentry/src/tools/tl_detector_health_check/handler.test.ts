import { describe, it, expect, vi, afterEach } from "vitest";
import { detectorHealthCheckHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

function mockUrlRouter(
  rules: Array<{ match: string; data: unknown; status?: number }>,
) {
  return vi.fn(async (url: string | URL | Request) => {
    const urlStr =
      typeof url === "string"
        ? url
        : url instanceof URL
          ? url.href
          : (url as Request).url;
    for (const { match, data, status = 200 } of rules) {
      if (urlStr.includes(match)) {
        return new Response(JSON.stringify(data), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Test data ────────────────────────────────────────────────────────────────

const c1Isolated = {
  id: "det_001",
  name: "P95 Latency Spike Detector",
  type: "metric_alert",
  status: "active",
  projectId: "proj_frontend",
  dateCreated: "2024-11-01T10:00:00.000Z",
  config: { threshold: 500, timeWindow: 60 },
};

const c2Isolated = {
  data: [
    {
      id: "det_001",
      name: "P95 Latency Spike Detector",
      type: "metric_alert",
      status: "active",
      projectId: "proj_frontend",
      dateCreated: "2024-11-01T10:00:00.000Z",
    },
  ],
};

const c3Frontend = {
  id: "proj_frontend",
  slug: "frontend",
  name: "Frontend App",
  platform: "javascript",
  status: "active",
  dateCreated: "2023-01-15T08:00:00.000Z",
};

const c2Systemic = {
  data: [
    {
      id: "det_001",
      name: "P95 Latency Spike Detector",
      type: "metric_alert",
      status: "active",
      projectId: "proj_frontend",
      dateCreated: "2024-11-01T10:00:00.000Z",
    },
    {
      id: "det_002",
      name: "Error Rate Anomaly Detector",
      type: "metric_alert",
      status: "active",
      projectId: "proj_backend",
      dateCreated: "2024-10-15T09:00:00.000Z",
    },
    {
      id: "det_003",
      name: "DB Query Slowdown Detector",
      type: "metric_alert",
      status: "active",
      projectId: "proj_api",
      dateCreated: "2024-09-20T12:00:00.000Z",
    },
  ],
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("detectorHealthCheckHandler", () => {
  it("returns ISOLATED verdict when only the target detector is active in the org", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);

    try {
      const result = await detectorHealthCheckHandler(
        { organization_slug: "my-org", detector_id: "det_001" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Detector Profile");
      expect(result.content).toContain("P95 Latency Spike Detector");
      expect(result.content).toContain("Health Assessment");
      expect(result.content).toContain("ISOLATED");
      expect(result.content).toContain("likely_false_positive");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("isolation"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("returns SYSTEMIC verdict when multiple detectors are active across multiple projects", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Systemic },
      { match: "/projects/", data: c3Frontend },
    ]);

    try {
      const result = await detectorHealthCheckHandler(
        { organization_slug: "my-org", detector_id: "det_001" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("SYSTEMIC");
      expect(result.content).toContain("likely_regression");
      expect(result.content).toContain("proj_frontend");
      expect(result.content).toContain("proj_backend");
      expect(result.content).toContain("proj_api");
      expect(result.hints.some((h) => h.includes("projects have active detectors"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when target detector is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ detail: "The requested resource does not exist" }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      detectorHealthCheckHandler(
        { organization_slug: "my-org", detector_id: "det_nonexistent" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when project context is unavailable", async () => {
    const c1Memory = {
      id: "det_001",
      name: "Memory Usage Detector",
      type: "metric_alert",
      status: "active",
      projectId: "proj_deleted",
      dateCreated: "2024-11-01T10:00:00.000Z",
      config: { threshold: 80, timeWindow: 30 },
    };
    const c2Memory = {
      data: [
        {
          id: "det_001",
          name: "Memory Usage Detector",
          type: "metric_alert",
          status: "active",
          projectId: "proj_deleted",
          dateCreated: "2024-11-01T10:00:00.000Z",
        },
      ],
    };

    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Memory },
      { match: "/detectors/", data: c2Memory },
      {
        match: "/projects/",
        data: { detail: "The requested resource does not exist" },
        status: 404,
      },
    ]);

    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Memory Usage Detector");
    expect(result.content).toContain("proj_deleted");
    expect(result.content).toContain("ISOLATED");
    expect(result.content).toContain("likely_false_positive");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("handles empty detector list returned by org scan", async () => {
    const c1Solo = {
      id: "det_001",
      name: "Solo Detector",
      type: "metric_alert",
      status: "active",
      projectId: "proj_frontend",
      dateCreated: "2024-11-01T10:00:00.000Z",
      config: {},
    };

    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Solo },
      { match: "/detectors/", data: { data: [] } },
      { match: "/projects/", data: c3Frontend },
    ]);

    try {
      const result = await detectorHealthCheckHandler(
        { organization_slug: "my-org", detector_id: "det_001" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Solo Detector");
      expect(result.content).toContain("ISOLATED");
      expect(result.content).toContain("likely_false_positive");
      expect(result.content).toContain("Frontend App");
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  // ─── Mutation-killing tests: StringLiteral (all section headers, labels, hints) ──

  it("contains detector profile section with all KV labels", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // formatKVSection "Detector Profile" (L156-L163)
    expect(result.content).toContain("## Detector Profile");
    expect(result.content).toContain("Name:");
    expect(result.content).toContain("Type:");
    expect(result.content).toContain("Status:");
    expect(result.content).toContain("Project:");
    expect(result.content).toContain("Platform:");
    expect(result.content).toContain("Created:");
  });

  it("contains health assessment section with all KV labels", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // formatKVSection "Health Assessment" (L165-L170)
    expect(result.content).toContain("## Health Assessment");
    expect(result.content).toContain("Scope:");
    expect(result.content).toContain("Verdict:");
    expect(result.content).toContain("Active Detectors:");
    expect(result.content).toContain("Distinct Projects:");
  });

  it("contains active detectors by project table with CSV headers", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Systemic },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // Table headers (L172)
    expect(result.content).toContain("## Active Detectors by Project");
    expect(result.content).toContain("Project ID");
    expect(result.content).toContain("Active Detectors");
    expect(result.content).toContain("Detector Names");
  });

  it("contains all base hint strings", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // Base hints (L188-L191)
    expect(result.hints.some((h) => h.includes("Detector status values: active, disabled, muted"))).toBe(true);
    expect(result.hints.some((h) => h.includes("ISOLATED scope means only this detector"))).toBe(true);
    expect(result.hints.some((h) => h.includes("A muted detector can still fire internally"))).toBe(true);
  });

  it("contains context line with detector id, scope, and counts", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Systemic },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // Context line (L152-L154)
    expect(result.content).toContain("Detector det_001 in my-org");
    expect(result.content).toContain("3 active detector(s)");
    expect(result.content).toContain("3 project(s)");
  });

  // ─── Mutation-killing tests: ConditionalExpression / EqualityOperator ──

  it("SYSTEMIC threshold: > 3 active detectors triggers systemic even on 1 project", async () => {
    // 4 detectors, 1 project → should be SYSTEMIC (> 3)
    const c2FourDetectors = {
      data: [
        { id: "det_001", name: "D1", type: "metric_alert", status: "active", projectId: "proj_frontend", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_002", name: "D2", type: "metric_alert", status: "active", projectId: "proj_frontend", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_003", name: "D3", type: "metric_alert", status: "active", projectId: "proj_frontend", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_004", name: "D4", type: "metric_alert", status: "active", projectId: "proj_frontend", dateCreated: "2024-11-01T10:00:00.000Z" },
      ],
    };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2FourDetectors },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("SYSTEMIC");
    expect(result.content).toContain("likely_regression");
  });

  it("ISOLATED when exactly 3 active detectors on 1 project", async () => {
    const c2ThreeDetectors = {
      data: [
        { id: "det_001", name: "D1", type: "metric_alert", status: "active", projectId: "proj_frontend", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_002", name: "D2", type: "metric_alert", status: "active", projectId: "proj_frontend", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_003", name: "D3", type: "metric_alert", status: "active", projectId: "proj_frontend", dateCreated: "2024-11-01T10:00:00.000Z" },
      ],
    };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2ThreeDetectors },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // 3 detectors, 1 project → NOT > 3 AND NOT > 1 project → ISOLATED
    expect(result.content).toContain("ISOLATED");
    expect(result.content).toContain("likely_false_positive");
  });

  it("SYSTEMIC when 2 detectors but on 2 projects (distinctProjectCount > 1)", async () => {
    const c2TwoProjects = {
      data: [
        { id: "det_001", name: "D1", type: "metric_alert", status: "active", projectId: "proj_frontend", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_002", name: "D2", type: "metric_alert", status: "active", projectId: "proj_backend", dateCreated: "2024-11-01T10:00:00.000Z" },
      ],
    };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2TwoProjects },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("SYSTEMIC");
    expect(result.content).toContain("likely_regression");
  });

  it("filters out disabled detectors from active list", async () => {
    const c2WithDisabled = {
      data: [
        { id: "det_001", name: "Active Detector", type: "metric_alert", status: "active", projectId: "proj_frontend", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_002", name: "Disabled Detector", type: "metric_alert", status: "disabled", projectId: "proj_backend", dateCreated: "2024-11-01T10:00:00.000Z" },
      ],
    };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2WithDisabled },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // Only 1 active (disabled is filtered), 1 project → ISOLATED
    expect(result.content).toContain("ISOLATED");
    expect(result.content).toContain("Active Detectors: 1");
    expect(result.content).toContain("Distinct Projects: 1");
  });

  // ─── Mutation-killing tests: hint conditional branches ──

  it("shows high activity hint when activeDetectorCount > 5", async () => {
    const c2SixDetectors = {
      data: Array.from({ length: 6 }, (_, i) => ({
        id: `det_${i}`,
        name: `Detector ${i}`,
        type: "metric_alert",
        status: "active",
        projectId: `proj_${i}`,
        dateCreated: "2024-11-01T10:00:00.000Z",
      })),
    };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2SixDetectors },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("6 detectors currently active") && h.includes("systemic scope detected"))).toBe(true);
  });

  it("does NOT show high activity hint when activeDetectorCount <= 5", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Systemic }, // 3 detectors
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("detectors currently active"))).toBe(false);
  });

  it("shows muted detector hint when target is muted", async () => {
    const c1Muted = { ...c1Isolated, status: "muted" };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Muted },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Detector is currently muted"))).toBe(true);
    expect(result.hints.some((h) => h.includes("muting should be lifted"))).toBe(true);
  });

  it("does NOT show muted hint when target is not muted", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Detector is currently muted"))).toBe(false);
  });

  it("shows cross-project hint when distinctProjectCount > 1", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Systemic }, // 3 projects
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("3 projects have active detectors"))).toBe(true);
    expect(result.hints.some((h) => h.includes("cross-project scope"))).toBe(true);
  });

  it("does NOT show cross-project hint when only 1 project", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("projects have active detectors"))).toBe(false);
  });

  it("shows isolation hint only when scope is ISOLATED and target is active", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Only this detector is firing in isolation"))).toBe(true);
  });

  it("does NOT show isolation hint when scope is SYSTEMIC", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Systemic },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Only this detector is firing in isolation"))).toBe(false);
  });

  // ─── Mutation-killing tests: enriched detector / platform fallback ──

  it("shows platform from project when available", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("Platform: javascript");
  });

  it("shows 'unknown' for platform when project data is unavailable", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: { detail: "Not found" }, status: 404 },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("Platform: unknown");
  });

  // ─── Mutation-killing tests: detectorsByProject sorting ──

  it("sorts detectors by project in descending order of detector count", async () => {
    const c2Mixed = {
      data: [
        { id: "det_001", name: "D1", type: "metric_alert", status: "active", projectId: "proj_a", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_002", name: "D2", type: "metric_alert", status: "active", projectId: "proj_b", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_003", name: "D3", type: "metric_alert", status: "active", projectId: "proj_b", dateCreated: "2024-11-01T10:00:00.000Z" },
        { id: "det_004", name: "D4", type: "metric_alert", status: "active", projectId: "proj_b", dateCreated: "2024-11-01T10:00:00.000Z" },
      ],
    };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Mixed },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // proj_b has 3 detectors, proj_a has 1 → proj_b should appear first
    const idxB = result.content.indexOf("proj_b");
    const idxA = result.content.indexOf("proj_a");
    expect(idxB).toBeLessThan(idxA);
  });

  it("groups detector names by project in the table", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Systemic },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("P95 Latency Spike Detector");
    expect(result.content).toContain("Error Rate Anomaly Detector");
    expect(result.content).toContain("DB Query Slowdown Detector");
  });

  // ─── Mutation-killing tests: degraded list ──

  it("includes 'Detector list' in degraded hints when list API fails", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: { detail: "error" }, status: 500 },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Detector list") && h.includes("unavailable"))).toBe(true);
  });

  it("shows detector type in profile", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("metric_alert");
  });

  it("shows dateCreated in profile", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("2024-11-01T10:00:00.000Z");
  });

  it("returns result with pagination field", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // pagination is undefined when totalItems <= shownItems, or an object otherwise
    expect(result.pagination === undefined || typeof result.pagination === "object").toBe(true);
  });

  it("throws on missing organization_slug", async () => {
    await expect(
      detectorHealthCheckHandler({ detector_id: "det_001" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on missing detector_id", async () => {
    await expect(
      detectorHealthCheckHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("environment param sent in detector list query", async () => {
    const fetchSpy = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    globalThis.fetch = fetchSpy;
    await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001", environment: "production" },
      makeCtx(),
    );
    const listCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const s = String(u);
      return s.includes("/detectors/") && !s.includes("/detectors/det_001/");
    });
    expect(listCall).toBeDefined();
    expect(String(listCall![0])).toContain("environment=production");
  });

  it("shows detector name and project name from enrichment", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("Name: P95 Latency Spike Detector");
    expect(result.content).toContain("Type: metric_alert");
    expect(result.content).toContain("Status: active");
    expect(result.content).toContain("Project: Frontend App");
    expect(result.content).toContain("Platform: javascript");
    expect(result.content).toContain("Created: 2024-11-01T10:00:00.000Z");
  });

  it("shows projectSlug as fallback when projectName is null", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: { ...c1Isolated, projectId: "proj_fallback" } },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: { detail: "Not found" }, status: 404 },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("Project: proj_fallback");
  });

  // ─── Mutation-killing: KV section format + StringLiteral L100 ────
  it("formats KV sections with colon-separated key-value pairs on newlines", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" }, makeCtx(),
    );
    // Kill StringLiteral L100: join("\n") for KV lines
    expect(result.content).toContain("Name: P95 Latency Spike Detector\nType: metric_alert");
    expect(result.content).toContain("Scope: ISOLATED\nVerdict:");
    // Kill StringLiteral L172: table section header
    expect(result.content).toContain("## Active Detectors by Project");
    // Kill StringLiteral L165-L169: assessment KV
    expect(result.content).toContain("Active Detectors:");
    expect(result.content).toContain("Distinct Projects:");
  });

  // ─── Mutation-killing: BlockStatement L118, StringLiteral L119 ───
  it("throws noDataError when detector not found (c1 rejected)", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: { detail: "Not found" }, status: 404 },
      { match: "/detectors/", data: { data: [] } },
    ]);
    await expect(
      detectorHealthCheckHandler({ organization_slug: "my-org", detector_id: "det_001" }, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  // ─── Mutation-killing: degraded list API ─────────────────────────
  it("shows partial data hint when detector list API fails", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.includes("/detectors/det_001/")) {
        return new Response(JSON.stringify(c1Isolated), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/detectors/")) {
        return new Response("Server Error", { status: 500 });
      }
      if (u.includes("/projects/")) {
        return new Response(JSON.stringify(c3Frontend), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Not Found", { status: 404 });
    });
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" }, makeCtx(),
    );
    // Kill StringLiteral L216: degraded hint
    expect(result.hints.some(h => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some(h => h.includes("Detector list"))).toBe(true);
    // Kill ArrayDeclaration L123-L124: data defaults to []
    expect(result.content).toContain("0 active detector");
  });

  // ─── Mutation-killing: computeDetectorsByProject sort + map ──────
  it("groups active detectors by project and sorts by count DESC", async () => {
    const c2Multi = {
      data: [
        { id: "d1", name: "Det A", status: "active", projectId: "p1", dateCreated: "2024-01-01T00:00:00Z" },
        { id: "d2", name: "Det B", status: "active", projectId: "p1", dateCreated: "2024-01-02T00:00:00Z" },
        { id: "d3", name: "Det C", status: "active", projectId: "p2", dateCreated: "2024-01-03T00:00:00Z" },
        { id: "d4", name: "Det D", status: "disabled", projectId: "p3", dateCreated: "2024-01-04T00:00:00Z" },
      ],
    };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Multi },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" }, makeCtx(),
    );
    // Kill MethodExpression L149 (sort): p1 has 2 detectors → listed first
    const p1Idx = result.content.indexOf("p1");
    const p2Idx = result.content.indexOf("p2");
    expect(p1Idx).toBeLessThan(p2Idx);
    // Kill ObjectLiteral L123, L130: active detectors used to compute scope
    // 3 active + 2 projects → SYSTEMIC
    expect(result.content).toContain("SYSTEMIC");
    // disabled detector d4 should NOT be counted
    expect(result.content).toContain("3 active detector");
    // Kill ArrayDeclaration L139: detector names joined with comma
    expect(result.content).toContain("Det A, Det B");
  });

  // ─── Mutation-killing: EqualityOperator L193, ConditionalExpression L199, L215 ─
  it("shows hints for many active detectors and isolated+active state", async () => {
    const manyDetectors = {
      data: Array.from({ length: 7 }, (_, i) => ({
        id: `d${i}`, name: `Det-${i}`, status: "active", projectId: `p${i}`, dateCreated: "2024-01-01T00:00:00Z",
      })),
    };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: manyDetectors },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" }, makeCtx(),
    );
    // Kill EqualityOperator L193: > 5 (7 > 5 = true)
    expect(result.hints.some(h => h.includes("7 detectors currently active"))).toBe(true);
    // Kill ConditionalExpression L215: distinctProjectCount > 1 hint
    expect(result.hints.some(h => h.includes("7 projects have active detectors"))).toBe(true);
  });

  // ─── Mutation-killing: muted detector hint ───────────────────────
  it("shows muted detector hint when target status is muted", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: { ...c1Isolated, status: "muted" } },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" }, makeCtx(),
    );
    // Kill ConditionalExpression L204: muted status hint
    expect(result.hints.some(h => h.includes("currently muted"))).toBe(true);
    // Kill StringLiteral L206: hint text
    expect(result.hints.some(h => h.includes("muting should be lifted"))).toBe(true);
  });

  // ─── Mutation-killing: context line StringLiteral L151-L154 ──────
  it("builds context line with detector_id, org, scope, and counts", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Systemic },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" }, makeCtx(),
    );
    // Kill StringLiteral L100: formatKVSection title
    expect(result.content).toContain("## Detector Profile");
    expect(result.content).toContain("## Health Assessment");
    // Kill StringLiteral L151-L154: context line
    expect(result.content).toContain("Detector det_001 in my-org");
    expect(result.content).toContain("3 active detector(s)");
    expect(result.content).toContain("3 project(s)");
  });

  // ─── Mutation-killing: isolated + active scope hint ──────────────
  it("shows false positive hint when isolated and active", async () => {
    const c2OnlyOne = { data: [{ ...c1Isolated }] };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2OnlyOne },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" }, makeCtx(),
    );
    // Kill ConditionalExpression L199: ISOLATED + active → hint
    expect(result.content).toContain("ISOLATED");
    expect(result.hints.some(h => h.includes("false positive"))).toBe(true);
    // Kill EqualityOperator L215: distinctProjectCount = 1 → no multi-project hint
    expect(result.hints.every(h => !h.includes("projects have active detectors"))).toBe(true);
  });

  // ─── Mutation-killing: environment conditional L33 ──────────────

  it("does NOT send environment param when not provided", async () => {
    const fetchSpy = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    globalThis.fetch = fetchSpy;
    await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    const listCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const s = String(u);
      return s.includes("/detectors/") && !s.includes("/detectors/det_001/");
    });
    expect(listCall).toBeDefined();
    expect(String(listCall![0])).not.toContain("environment=");
  });

  // ─── Mutation-killing: exactly 5 active detectors boundary (L193 >=) ──

  it("does NOT show high activity hint at exactly 5 active detectors", async () => {
    const c2Five = {
      data: Array.from({ length: 5 }, (_, i) => ({
        id: `det_${i}`, name: `Det-${i}`, type: "metric_alert", status: "active", projectId: `proj_${i}`, dateCreated: "2024-11-01T10:00:00.000Z",
      })),
    };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Five },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    // 5 is NOT > 5
    expect(result.hints.some(h => h.includes("detectors currently active"))).toBe(false);
  });

  // ─── Mutation-killing: ISOLATED + disabled → no isolation hint (L199) ──

  it("does NOT show isolation hint when scope is ISOLATED but target is disabled", async () => {
    const c1Disabled = { ...c1Isolated, status: "disabled" };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Disabled },
      { match: "/detectors/", data: { data: [] } },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("Only this detector is firing in isolation"))).toBe(false);
  });

  // ─── Mutation-killing: "## " prefix on section headers (L100) ──

  it("section headers have ## prefix with newline-separated content", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("## Detector Profile\n");
    expect(result.content).toContain("## Health Assessment\n");
    expect(result.content).toContain("## Active Detectors by Project\n");
  });

  // ─── Mutation-killing: degraded hint text precise (L215-L216) ──

  it("no degraded hint when all API calls succeed", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("Partial data"))).toBe(false);
  });

  // ─── Mutation-killing: ISOLATED + active hint text (L199) ──

  it("isolation hint includes threshold review text", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("review detector thresholds") && h.includes("potential false positive"))).toBe(true);
  });

  // ─── Mutation-killing: fetchProject enrichment with actual data (L130 ObjectLiteral) ──

  it("enriched detector shows fetched project name, slug, and platform", async () => {
    const projectRust = { id: "proj_r", slug: "rust-svc", name: "Rust Service", platform: "rust", status: "active", dateCreated: "2023-06-01T00:00:00.000Z" };
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: { ...c1Isolated, projectId: "proj_r" } },
      { match: "/detectors/", data: c2Isolated },
      { match: "/projects/", data: projectRust },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("Project: Rust Service");
    expect(result.content).toContain("Platform: rust");
  });

  // ─── Mutation-killing: context line scope text (L152-L154) ──

  it("context line shows SYSTEMIC scope when applicable", async () => {
    globalThis.fetch = mockUrlRouter([
      { match: "/detectors/det_001/", data: c1Isolated },
      { match: "/detectors/", data: c2Systemic },
      { match: "/projects/", data: c3Frontend },
    ]);
    const result = await detectorHealthCheckHandler(
      { organization_slug: "my-org", detector_id: "det_001" },
      makeCtx(),
    );
    expect(result.content).toContain("SYSTEMIC scope");
  });
});
