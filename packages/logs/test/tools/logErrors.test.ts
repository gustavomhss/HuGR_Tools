import { describe, it, expect, vi } from "vitest";
import { logErrorsHandler } from "../../src/tools/logErrors.js";
import { createMockContext } from "./testHelpers.js";

describe("log_errors", () => {
  it("returns CSV with error logs", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: "2024-01-01T12:00:00Z", service: "api", tags: ["source:python"], status: "error", message: "ValueError: invalid input", attributes: { error: { kind: "ValueError" } } } },
        { attributes: { timestamp: "2024-01-01T12:01:00Z", service: "api", tags: ["source:python"], status: "critical", message: "OutOfMemory", attributes: { error: { type: "OOM" } } } },
      ],
    });

    const result = await logErrorsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("timestamp,source,message,error_kind");
    expect(result.hints).toContain("Found 2 error/critical logs in 1h");

    // Verify env is in the query
    const mockFn = ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>;
    const call = mockFn.mock.calls[0]![0];
    expect(call.filter.query).toContain("env:production");
  });

  it("throws noDataError when no errors found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      logErrorsHandler(
        { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("identifies top source in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: "2024-01-01T12:00:00Z", service: "api", tags: ["source:python"], status: "error", message: "err1" } },
        { attributes: { timestamp: "2024-01-01T12:01:00Z", service: "api", tags: ["source:python"], status: "error", message: "err2" } },
        { attributes: { timestamp: "2024-01-01T12:02:00Z", service: "api", tags: ["source:java"], status: "error", message: "err3" } },
      ],
    });

    const result = await logErrorsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("python"))).toBe(true);
  });

  it("truncates long messages to 200 chars", async () => {
    const ctx = createMockContext();
    const longMessage = "A".repeat(300);
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: "2024-01-01T12:00:00Z", service: "api", tags: ["source:python"], status: "error", message: longMessage } },
      ],
    });

    const result = await logErrorsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    // Message should be truncated, not full 300 chars
    expect(result.content).not.toContain("A".repeat(300));
    // truncate(msg, 200) keeps 197 chars + "..."
    expect(result.content).toContain("A".repeat(197) + "...");
  });

  it("truncates rows at maxResults boundary in concise mode", async () => {
    const ctx = createMockContext();
    const logs = Array.from({ length: 15 }, (_, i) => ({
      attributes: {
        timestamp: `2024-01-01T12:${String(i).padStart(2, "0")}:00Z`,
        service: "api",
        tags: ["source:python"],
        status: "error",
        message: `Error entry ${i}`,
        attributes: { error: { kind: "RuntimeError" } },
      },
    }));
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: logs });

    const result = await logErrorsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    // Concise mode maxResults=10, so only first 10 should appear
    expect(result.content).toContain("Error entry 0");
    expect(result.content).toContain("Error entry 9");
    expect(result.content).not.toContain("Error entry 10");
    expect(result.content).not.toContain("Error entry 14");
  });
});
