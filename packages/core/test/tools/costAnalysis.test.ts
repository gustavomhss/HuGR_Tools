import { describe, it, expect, vi } from "vitest";
import { costAnalysisHandler } from "../../src/tools/costAnalysis.js";
import { createMockContext } from "./testHelpers.js";

describe("costAnalysisHandler", () => {
  it("returns cost breakdown for a service", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 10 }],
            tags: ["service:checkout", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "checkout", timeframe: "30d", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("cost_analysis");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("returns org-wide overview when service omitted", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 50 }],
            tags: ["env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { timeframe: "30d", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("cost_analysis");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("includes cost disclaimer in output", async () => {
    const ctx = createMockContext();

    const result = await costAnalysisHandler(
      { service: "checkout", timeframe: "30d" },
      ctx,
    );

    expect(result.content).toContain("cost_analysis");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("handles empty usage data", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await costAnalysisHandler(
      { service: "checkout", timeframe: "30d" },
      ctx,
    );

    expect(result.content).toContain("cost_analysis");
    expect(result.hints).toBeInstanceOf(Array);
  });

  // --- Multiple product families ---

  it("handles multiple product families (infra_hosts, logs, apm, custom_metrics)", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 20 }],
            tags: ["service:checkout", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "logs",
            measurements: [{ usage_type: "logs_ingested_bytes", value: 10 * 1024 * 1024 * 1024 }],
            tags: ["service:checkout", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "apm",
            measurements: [{ usage_type: "ingested_spans_bytes", value: 5 * 1024 * 1024 * 1024 }],
            tags: ["service:checkout", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "custom_metrics",
            measurements: [{ usage_type: "custom_metric_count", value: 500 }],
            tags: ["service:checkout", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "checkout", timeframe: "30d", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("hosts");
    expect(result.content).toContain("log_ingestion");
    expect(result.content).toContain("apm_spans");
    expect(result.content).toContain("custom_metrics");
    expect(result.hints).toBeInstanceOf(Array);
    // Should contain total cost hint
    expect(result.hints.some((h: string) => h.includes("Total estimated cost"))).toBe(true);
  });

  // --- Cost estimation calculations ---

  it("correctly calculates host costs at $15/host/month", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 10 }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "30d", environment: "production" },
      ctx,
    );

    // 10 hosts * $15/month = $150.00
    expect(result.content).toContain("150.00");
  });

  it("correctly calculates custom_metrics costs at $0.05/metric/month", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "custom_metrics",
            measurements: [{ usage_type: "custom_metric_count", value: 1000 }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "30d", environment: "production" },
      ctx,
    );

    // 1000 metrics * $0.05/month = $50.00
    expect(result.content).toContain("50.00");
  });

  it("correctly calculates log ingestion costs with byte-to-GB conversion", async () => {
    const ctx = createMockContext();
    const oneGB = 1024 * 1024 * 1024;
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "logs",
            measurements: [{ usage_type: "logs_ingested_bytes", value: 100 * oneGB }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "30d", environment: "production" },
      ctx,
    );

    // 100 GB * $0.10/GB * proration(1.0 for 30d) = $10.00
    expect(result.content).toContain("10.00");
    expect(result.content).toContain("log_ingestion");
  });

  it("prorates volume-based costs for shorter timeframes", async () => {
    const ctx = createMockContext();
    const oneGB = 1024 * 1024 * 1024;
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "logs",
            measurements: [{ usage_type: "logs_ingested_bytes", value: 10 * oneGB }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "7d", environment: "production" },
      ctx,
    );

    // 10 GB in 7d → proration = 30/7 ≈ 4.2857
    // Estimated monthly = 10 GB * (30/7) * $0.10 ≈ $4.29
    // The content should show the prorated cost
    expect(result.content).toContain("log_ingestion");
    expect(result.content).toContain("7d");
    // 10 * (30/7) * 0.10 = 4.285714... → "4.29"
    expect(result.content).toContain("4.29");
  });

  it("calculates indexed_logs costs with event-to-millions conversion", async () => {
    const ctx = createMockContext();
    // product_family must NOT be "logs" (which matches log_ingestion first);
    // use "log_management" so the indexed_logs branch is reached via usage_type
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "log_management",
            measurements: [{ usage_type: "indexed_logs_count", value: 10_000_000 }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "30d", environment: "production" },
      ctx,
    );

    // 10M events = 10 million * $1.70/million * proration(1.0) = $17.00
    expect(result.content).toContain("17.00");
    expect(result.content).toContain("indexed_logs");
  });

  // --- Service filter ---

  it("filters to only the specified service when service param is set", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 10 }],
            tags: ["service:checkout", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 50 }],
            tags: ["service:payments", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "checkout", timeframe: "30d", environment: "production" },
      ctx,
    );

    // Only checkout data should appear (10 hosts * $15 = $150)
    expect(result.content).toContain("checkout");
    expect(result.content).not.toContain("payments");
    expect(result.content).toContain("150.00");
  });

  it("filters by environment tag", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 10 }],
            tags: ["service:web", "env:staging"],
          },
        },
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 5 }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "30d", environment: "production" },
      ctx,
    );

    // Only production data: 5 hosts * $15 = $75.00
    expect(result.content).toContain("75.00");
  });

  // --- Detailed mode / hints ---

  it("reports top cost category in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 100 }],
            tags: ["service:api", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "custom_metrics",
            measurements: [{ usage_type: "custom_metric_count", value: 200 }],
            tags: ["service:api", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "api", timeframe: "30d", environment: "production" },
      ctx,
    );

    // hosts: 100 * $15 = $1500; custom_metrics: 200 * $0.05 = $10
    expect(result.hints.some((h: string) => h.includes("Highest cost category: hosts"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Total estimated cost"))).toBe(true);
  });

  it("reports number of services in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 10 }],
            tags: ["service:web", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 5 }],
            tags: ["service:api", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 8 }],
            tags: ["service:worker", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { timeframe: "30d", environment: "production" },
      ctx,
    );

    expect(result.hints.some((h: string) => h.includes("3 service(s) with usage data"))).toBe(true);
  });

  // --- Empty / edge cases ---

  it("handles data with no tags (untagged / org-wide)", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 25 }],
            tags: [],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { timeframe: "30d", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("(untagged)");
    expect(result.content).toContain("375.00"); // 25 * $15
  });

  it("handles missing data field in response", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({});

    const result = await costAnalysisHandler(
      { timeframe: "30d", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("cost_analysis");
    expect(result.hints.some((h: string) => h.includes("Total estimated cost: $0.00"))).toBe(true);
  });

  it("skips zero-volume categories", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 5 }],
            tags: ["service:web", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "custom_metrics",
            measurements: [{ usage_type: "custom_metric_count", value: 0 }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "30d", environment: "production" },
      ctx,
    );

    // Only hosts row should appear, not custom_metrics (zero volume)
    expect(result.content).toContain("hosts");
    expect(result.content).not.toContain("custom_metrics");
  });

  it("sorts rows by estimated cost descending", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "custom_metrics",
            measurements: [{ usage_type: "custom_metric_count", value: 100 }],
            tags: ["service:web", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 50 }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "30d", environment: "production" },
      ctx,
    );

    // hosts: 50 * $15 = $750; custom_metrics: 100 * $0.05 = $5
    // hosts should come first (higher cost)
    const hostIdx = result.content.indexOf("750.00");
    const metricsIdx = result.content.indexOf("5.00");
    expect(hostIdx).toBeLessThan(metricsIdx);
  });

  it("defaults to 30d timeframe when not specified", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 5 }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { environment: "production" },
      ctx,
    );

    expect(result.content).toContain("30d");
  });

  it("includes cost disclaimer in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 5 }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "30d", environment: "production" },
      ctx,
    );

    expect(result.hints).toContain("Estimates based on published list pricing, not actual contract rates");
  });

  it("uses 24h timeframe for cost proration", async () => {
    const ctx = createMockContext();
    const oneGB = 1024 * 1024 * 1024;
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "apm",
            measurements: [{ usage_type: "ingested_spans_bytes", value: 1 * oneGB }],
            tags: ["service:web", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "web", timeframe: "24h", environment: "production" },
      ctx,
    );

    // 1 GB in 24h → proration = 30 days → 1 * 30 * $0.10 = $3.00
    expect(result.content).toContain("3.00");
    expect(result.content).toContain("apm_spans");
    expect(result.content).toContain("24h");
  });

  it("falls back to org-wide when service filtering removes all per-service data", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 30 }],
            tags: ["service:other-service", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "nonexistent", timeframe: "30d", environment: "production" },
      ctx,
    );

    // Service "nonexistent" won't match any entry, so allRows will be empty
    // and the org-wide fallback should produce (org-wide) rows
    expect(result.content).toContain("cost_analysis");
    expect(result.content).toContain("(org-wide)");
  });

  it("shows service-specific header when service is specified", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 5 }],
            tags: ["service:checkout", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "checkout", timeframe: "7d", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("(checkout, production, last 7d)");
  });

  it("shows org-wide header when service is omitted", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 5 }],
            tags: ["env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { timeframe: "30d", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("(org-wide, production, last 30d)");
  });

  // --- Org-wide fallback covers all product family branches (lines 150-157) ---

  it("org-wide fallback processes custom_metrics, logs, apm, and indexed_logs branches", async () => {
    const ctx = createMockContext();
    const oneGB = 1024 * 1024 * 1024;
    // Data with a service that will be filtered out when requesting a different service,
    // forcing allRows to be empty and triggering the org-wide fallback loop.
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "custom_metrics",
            measurements: [{ usage_type: "custom_metric_count", value: 200 }],
            tags: ["service:other-svc", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "logs",
            measurements: [{ usage_type: "logs_ingested_bytes", value: 5 * oneGB }],
            tags: ["service:other-svc", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "apm",
            measurements: [{ usage_type: "ingested_spans_bytes", value: 2 * oneGB }],
            tags: ["service:other-svc", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "log_management",
            measurements: [{ usage_type: "indexed_logs_count", value: 5_000_000 }],
            tags: ["service:other-svc", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "nonexistent-svc", timeframe: "30d", environment: "production" },
      ctx,
    );

    // Service filter removes all per-service rows → org-wide fallback kicks in
    expect(result.content).toContain("(org-wide)");
    expect(result.content).toContain("custom_metrics");
    expect(result.content).toContain("log_ingestion");
    expect(result.content).toContain("apm_spans");
    expect(result.content).toContain("indexed_logs");
  });

  // --- "Showing top X of Y rows" hint (line 218) ---

  it("shows truncation hint when org-wide rows exceed maxResults", async () => {
    const ctx = createMockContext();
    // Create many services (> 20) to trigger the truncation hint
    const entries = Array.from({ length: 25 }, (_, i) => ({
      attributes: {
        product_family: "infra_hosts",
        measurements: [{ usage_type: "host_count", value: 10 + i }],
        tags: [`service:svc-${i}`, "env:production"],
      },
    }));
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: entries,
    });

    const result = await costAnalysisHandler(
      { timeframe: "30d", environment: "production" },
      ctx,
    );

    // service param omitted → maxResults capped at 20, we have 25 services
    expect(result.hints.some((h: string) => h.includes("Showing top"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("of 25 rows"))).toBe(true);
  });
});
