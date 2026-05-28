import { describe, it, expect, vi } from "vitest";
import { logToTraceHandler } from "../../src/tools/logToTrace.js";
import { createMockContext } from "./testHelpers.js";

describe("log_to_trace", () => {
  it("returns CSV with trace-correlated logs", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            timestamp: "2024-01-01T12:00:00Z",
            service: "web",
            status: "info",
            message: "Processing request",
            attributes: { trace_id: "abc123", dd: { span_id: "span-1" } },
          },
        },
        {
          attributes: {
            timestamp: "2024-01-01T12:01:00Z",
            service: "web",
            status: "error",
            message: "Failed to process",
            attributes: { trace_id: "def456", dd: { span_id: "span-2" } },
          },
        },
      ],
    });

    const result = await logToTraceHandler(
      { service: "web", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("timestamp,trace_id,span_id,message,status");
    expect(result.content).toContain("abc123");
    expect(result.content).toContain("span-1");
    expect(result.hints).toContain("Found 2 logs correlated with traces");
    expect(result.hints).toContain("2 unique trace IDs");
  });

  it("throws noDataError when no trace-correlated logs", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [],
    });

    await expect(
      logToTraceHandler(
        { service: "web", environment: "production", timeframe: "1h", detail: "concise" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("includes specific trace_id in query when provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            timestamp: "2024-01-01T12:00:00Z",
            status: "info",
            message: "Traced request",
            attributes: { trace_id: "specific-trace", dd: { span_id: "span-99" } },
          },
        },
      ],
    });

    await logToTraceHandler(
      { service: "web", trace_id: "specific-trace", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    const call = (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.filter.query).toContain("@trace_id:specific-trace");
    expect(call.filter.query).toContain("env:production");
  });

  it("includes environment in query", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            timestamp: "2024-01-01T12:00:00Z",
            status: "info",
            message: "test",
            attributes: { trace_id: "t1", dd: { span_id: "s1" } },
          },
        },
      ],
    });

    await logToTraceHandler(
      { service: "web", environment: "staging", timeframe: "1h", detail: "concise" },
      ctx,
    );

    const call = (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.filter.query).toContain("env:staging");
  });

  it("truncates rows at maxResults boundary in concise mode", async () => {
    const ctx = createMockContext();
    const logs = Array.from({ length: 15 }, (_, i) => ({
      attributes: {
        timestamp: `2024-01-01T12:${String(i).padStart(2, "0")}:00Z`,
        service: "web",
        status: "info",
        message: `Trace entry ${i}`,
        attributes: { trace_id: `trace-${i}`, dd: { span_id: `span-${i}` } },
      },
    }));
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: logs });

    const result = await logToTraceHandler(
      { service: "web", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    // Concise mode maxResults=10, so only first 10 should appear
    expect(result.content).toContain("Trace entry 0");
    expect(result.content).toContain("Trace entry 9");
    expect(result.content).not.toContain("Trace entry 10");
    expect(result.content).not.toContain("Trace entry 14");
  });
});
