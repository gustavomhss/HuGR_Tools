import { describe, it, expect } from "vitest";
import { TOOL_SCHEMAS } from "../src/schemas/index.js";

describe("Logs schemas", () => {
  it("exports 18 tool schemas", () => {
    expect(Object.keys(TOOL_SCHEMAS)).toHaveLength(18);
  });

  it("validates log_search with defaults", () => {
    const result = TOOL_SCHEMAS.log_search.parse({ query: "test" });
    expect(result.environment).toBe("production");
    expect(result.timeframe).toBe("1h");
    expect(result.limit).toBe(10);
    expect(result.detail).toBe("concise");
  });

  it("rejects log_search without query", () => {
    expect(() => TOOL_SCHEMAS.log_search.parse({})).toThrow();
  });

  it("validates log_tail with required service", () => {
    const result = TOOL_SCHEMAS.log_tail.parse({ service: "my-service" });
    expect(result.service).toBe("my-service");
    expect(result.limit).toBe(20);
  });

  it("rejects log_tail without service", () => {
    expect(() => TOOL_SCHEMAS.log_tail.parse({})).toThrow();
  });

  it("validates log_analytics with all required fields", () => {
    const result = TOOL_SCHEMAS.log_analytics.parse({
      query: "test",
      group_by: "service",
      compute: "count",
    });
    expect(result.compute).toBe("count");
  });

  it("validates log_archive_roles with archive_id", () => {
    const result = TOOL_SCHEMAS.log_archive_roles.parse({ archive_id: "abc123" });
    expect(result.archive_id).toBe("abc123");
  });

  it("validates log_restriction_roles with restriction_query_id", () => {
    const result = TOOL_SCHEMAS.log_restriction_roles.parse({ restriction_query_id: "rq-1" });
    expect(result.restriction_query_id).toBe("rq-1");
  });

  it("validates log_user_restrictions with user_id", () => {
    const result = TOOL_SCHEMAS.log_user_restrictions.parse({ user_id: "usr-1" });
    expect(result.user_id).toBe("usr-1");
  });

  it("log_errors: requires service, defaults environment", () => {
    const result = TOOL_SCHEMAS.log_errors.safeParse({ service: "api" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.environment).toBe("production");
      expect(result.data.detail).toBe("concise");
    }
    expect(TOOL_SCHEMAS.log_errors.safeParse({}).success).toBe(false);
  });

  it("log_patterns: requires service, defaults timeframe", () => {
    const result = TOOL_SCHEMAS.log_patterns.safeParse({ service: "web" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.timeframe).toBe("1h");
      expect(result.data.detail).toBe("concise");
    }
    expect(TOOL_SCHEMAS.log_patterns.safeParse({}).success).toBe(false);
  });

  it("log_volume: service is optional, defaults timeframe", () => {
    const result = TOOL_SCHEMAS.log_volume.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.timeframe).toBe("1h");
      expect(result.data.detail).toBe("concise");
    }
  });

  it("log_to_trace: requires service, trace_id is optional", () => {
    const result = TOOL_SCHEMAS.log_to_trace.safeParse({ service: "api" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.trace_id).toBeUndefined();
      expect(result.data.environment).toBe("production");
    }
    expect(TOOL_SCHEMAS.log_to_trace.safeParse({}).success).toBe(false);
  });

  it("log_indexes: only has detail field", () => {
    const result = TOOL_SCHEMAS.log_indexes.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.detail).toBe("concise");
    }
  });

  it("log_pipelines: only has detail field", () => {
    const result = TOOL_SCHEMAS.log_pipelines.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.detail).toBe("concise");
    }
  });

  it("log_facets: requires service, query is optional", () => {
    const result = TOOL_SCHEMAS.log_facets.safeParse({ service: "api" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.query).toBeUndefined();
      expect(result.data.environment).toBe("production");
    }
    expect(TOOL_SCHEMAS.log_facets.safeParse({}).success).toBe(false);
  });

  it("log_anomalies: requires service", () => {
    const result = TOOL_SCHEMAS.log_anomalies.safeParse({ service: "api" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.environment).toBe("production");
      expect(result.data.timeframe).toBe("1h");
    }
    expect(TOOL_SCHEMAS.log_anomalies.safeParse({}).success).toBe(false);
  });

  it("log_metrics: only has detail", () => {
    const result = TOOL_SCHEMAS.log_metrics.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.detail).toBe("concise");
    }
  });

  it("log_custom_destinations: only has detail", () => {
    const result = TOOL_SCHEMAS.log_custom_destinations.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.detail).toBe("concise");
    }
  });

  it("log_archives: only has detail", () => {
    const result = TOOL_SCHEMAS.log_archives.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.detail).toBe("concise");
    }
  });

  it("log_restriction_queries: only has detail", () => {
    const result = TOOL_SCHEMAS.log_restriction_queries.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.detail).toBe("concise");
    }
  });
});
