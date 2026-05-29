import { describe, it, expect } from "vitest";
import { TOOL_SCHEMAS, tools } from "../src/manifest.js";

const TOOL_DESCRIPTIONS = Object.fromEntries(tools.map((t) => [t.name, t.description]));

describe("APM Schemas", () => {
  const schemaNames = Object.keys(TOOL_SCHEMAS);

  it("has exactly 17 schemas", () => {
    expect(schemaNames.length).toBe(17);
  });

  it("has a description for every schema", () => {
    for (const name of schemaNames) {
      expect(TOOL_DESCRIPTIONS[name as keyof typeof TOOL_DESCRIPTIONS]).toBeDefined();
      expect(TOOL_DESCRIPTIONS[name as keyof typeof TOOL_DESCRIPTIONS].length).toBeGreaterThan(400);
    }
  });

  it("all descriptions are >= 400 chars (G7 gate)", () => {
    for (const [name, desc] of Object.entries(TOOL_DESCRIPTIONS)) {
      expect(desc.length, `${name} description is ${desc.length} chars`).toBeGreaterThanOrEqual(400);
    }
  });

  const expectedTools = [
    "trace_search", "trace_detail", "apm_service_list",
    "span_analysis", "service_operations", "trace_errors",
    "latency_breakdown", "trace_comparison", "p99_deep_dive",
    "trace_outliers", "slow_db_queries", "external_calls",
    "service_entry_spans", "trace_map", "error_tracking_issues",
    "span_metrics", "apm_retention_filters",
  ];

  for (const tool of expectedTools) {
    it(`schema exists for ${tool}`, () => {
      expect(TOOL_SCHEMAS[tool as keyof typeof TOOL_SCHEMAS]).toBeDefined();
    });
  }

  it("trace_search validates required service", () => {
    const result = TOOL_SCHEMAS.trace_search.safeParse({});
    expect(result.success).toBe(false);
  });

  it("trace_search accepts valid input with defaults", () => {
    const result = TOOL_SCHEMAS.trace_search.safeParse({ service: "web-api" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.timeframe).toBe("1h");
      expect(result.data.environment).toBe("production");
      expect(result.data.limit).toBe(10);
    }
  });

  it("trace_search rejects limit > 50", () => {
    const result = TOOL_SCHEMAS.trace_search.safeParse({ service: "web", limit: 100 });
    expect(result.success).toBe(false);
  });

  it("trace_outliers enforces sigma range 2-5", () => {
    expect(TOOL_SCHEMAS.trace_outliers.safeParse({ service: "web", threshold_sigma: 1 }).success).toBe(false);
    expect(TOOL_SCHEMAS.trace_outliers.safeParse({ service: "web", threshold_sigma: 6 }).success).toBe(false);
    expect(TOOL_SCHEMAS.trace_outliers.safeParse({ service: "web", threshold_sigma: 3 }).success).toBe(true);
  });

  it("trace_detail requires trace_id", () => {
    expect(TOOL_SCHEMAS.trace_detail.safeParse({}).success).toBe(false);
    expect(TOOL_SCHEMAS.trace_detail.safeParse({ trace_id: "abc" }).success).toBe(true);
  });

  it("trace_comparison requires both trace IDs", () => {
    expect(TOOL_SCHEMAS.trace_comparison.safeParse({}).success).toBe(false);
    expect(TOOL_SCHEMAS.trace_comparison.safeParse({ trace_id_a: "a" }).success).toBe(false);
    expect(TOOL_SCHEMAS.trace_comparison.safeParse({ trace_id_a: "a", trace_id_b: "b" }).success).toBe(true);
  });

  it("span_metrics has only detail param", () => {
    const result = TOOL_SCHEMAS.span_metrics.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.detail).toBe("concise");
    }
  });
});
