import { describe, it, expect, vi } from "vitest";
import {
  nullMetricsSink,
  recordToolMetrics,
  toolCallLabels,
  toolErrorLabels,
} from "../../src/mcp/metrics.js";
import type { MetricsSink } from "../../src/mcp/metrics.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeSink(): MetricsSink {
  return {
    inc: vi.fn(),
    observe: vi.fn(),
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("toolCallLabels", () => {
  it("returns flat label map with tool_name, plan, status", () => {
    const labels = toolCallLabels("cf_zones", "pro", "ok");
    expect(labels).toEqual({ tool_name: "cf_zones", plan: "pro", status: "ok" });
  });
});

describe("toolErrorLabels", () => {
  it("adds an error_code dimension with status=error", () => {
    expect(toolErrorLabels("cf_zones", "pro", "provider_auth_error")).toEqual({
      tool_name: "cf_zones",
      plan: "pro",
      status: "error",
      error_code: "provider_auth_error",
    });
  });

  it("defaults error_code to 'unknown'", () => {
    expect(toolErrorLabels("t", "free").error_code).toBe("unknown");
  });
});

describe("nullMetricsSink", () => {
  it("inc is a no-op and does not throw", () => {
    expect(() => nullMetricsSink.inc("tool_calls", { tool_name: "t", plan: "free", status: "ok" })).not.toThrow();
  });

  it("observe is a no-op and does not throw", () => {
    expect(() => nullMetricsSink.observe("tool_duration_ms", 100, { tool_name: "t", plan: "pro", status: "ok" })).not.toThrow();
  });
});

describe("recordToolMetrics", () => {
  it("calls inc('tool_calls') and observe('tool_duration_ms') on success", () => {
    const sink = makeSink();
    recordToolMetrics(sink, "echo", "pro", 42, "ok");

    expect(sink.inc).toHaveBeenCalledWith("tool_calls", {
      tool_name: "echo",
      plan: "pro",
      status: "ok",
    });
    expect(sink.observe).toHaveBeenCalledWith("tool_duration_ms", 42, {
      tool_name: "echo",
      plan: "pro",
      status: "ok",
    });
  });

  it("does NOT call inc('tool_errors') on success path", () => {
    const sink = makeSink();
    recordToolMetrics(sink, "echo", "pro", 42, "ok");

    const incCalls = (sink.inc as ReturnType<typeof vi.fn>).mock.calls as Array<[string, unknown]>;
    const errorIncs = incCalls.filter(([m]) => m === "tool_errors");
    expect(errorIncs).toHaveLength(0);
  });

  it("calls inc('tool_calls') AND inc('tool_errors') on error path", () => {
    const sink = makeSink();
    recordToolMetrics(sink, "cf_zones", "free", 500, "error");

    const incCalls = (sink.inc as ReturnType<typeof vi.fn>).mock.calls as Array<[string, unknown]>;
    const metrics = incCalls.map(([m]) => m);
    expect(metrics).toContain("tool_calls");
    expect(metrics).toContain("tool_errors");
  });

  it("observe receives the exact durationMs value", () => {
    const sink = makeSink();
    recordToolMetrics(sink, "my_tool", "enterprise", 1234, "ok");

    expect(sink.observe).toHaveBeenCalledWith(
      "tool_duration_ms",
      1234,
      expect.objectContaining({ tool_name: "my_tool" }),
    );
  });

  it("total call count is 2 on success (inc once + observe once)", () => {
    const sink = makeSink();
    recordToolMetrics(sink, "t", "pro", 1, "ok");
    expect(sink.inc).toHaveBeenCalledTimes(1);
    expect(sink.observe).toHaveBeenCalledTimes(1);
  });

  it("total call count is 3 on error (inc twice + observe once)", () => {
    const sink = makeSink();
    recordToolMetrics(sink, "t", "pro", 1, "error");
    expect(sink.inc).toHaveBeenCalledTimes(2);
    expect(sink.observe).toHaveBeenCalledTimes(1);
  });

  it("error path WITHOUT errorCode keeps the legacy 3-label shape on tool_errors", () => {
    const sink = makeSink();
    recordToolMetrics(sink, "cf_zones", "free", 500, "error");
    expect(sink.inc).toHaveBeenCalledWith("tool_errors", {
      tool_name: "cf_zones",
      plan: "free",
      status: "error",
    });
  });

  it("error path WITH errorCode tags tool_errors with error_code", () => {
    const sink = makeSink();
    recordToolMetrics(sink, "cf_zones", "free", 500, "error", "rate_limited");
    expect(sink.inc).toHaveBeenCalledWith("tool_errors", {
      tool_name: "cf_zones",
      plan: "free",
      status: "error",
      error_code: "rate_limited",
    });
    // tool_calls counter is unaffected by the error_code dimension.
    expect(sink.inc).toHaveBeenCalledWith("tool_calls", {
      tool_name: "cf_zones",
      plan: "free",
      status: "error",
    });
  });

  it("errorCode is ignored on the success path", () => {
    const sink = makeSink();
    recordToolMetrics(sink, "t", "pro", 1, "ok", "should_be_ignored");
    const incCalls = (sink.inc as ReturnType<typeof vi.fn>).mock.calls as Array<[string, unknown]>;
    expect(incCalls.map(([m]) => m)).not.toContain("tool_errors");
  });
});
