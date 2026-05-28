import { describe, it, expect, vi } from "vitest";
import { logTailHandler } from "../../src/tools/logTail.js";
import { createMockContext } from "./testHelpers.js";

describe("log_tail", () => {
  it("returns CSV with recent logs", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: "2024-01-01T12:00:00Z", service: "checkout", tags: ["source:python"], status: "info", message: "Order created" } },
        { attributes: { timestamp: "2024-01-01T12:01:00Z", service: "checkout", tags: ["source:python"], status: "warn", message: "Slow payment" } },
      ],
    });

    const result = await logTailHandler(
      { service: "checkout", environment: "production", limit: 20, detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("timestamp,source,status,message");
    expect(result.hints).toContain("Found 2 logs for checkout");
  });

  it("throws noDataError when no logs found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      logTailHandler(
        { service: "checkout", environment: "production", limit: 20, detail: "concise" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("uses 5-minute window regardless of other params", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: "2024-01-01T12:00:00Z", service: "svc", status: "info", message: "test" } },
      ],
    });

    await logTailHandler(
      { service: "svc", environment: "production", limit: 10, detail: "concise" },
      ctx,
    );

    const mockFn = ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>;
    const call = mockFn.mock.calls[0]![0];
    const fromMs = new Date(call.filter.from).getTime();
    const toMs = new Date(call.filter.to).getTime();
    const diffMs = toMs - fromMs;

    expect(diffMs).toBe(300_000); // 5 minutes in ms
    expect(call.filter.query).toContain("env:production");
  });

  it("truncates rows at maxResults boundary in concise mode", async () => {
    const ctx = createMockContext();
    const logs = Array.from({ length: 15 }, (_, i) => ({
      attributes: {
        timestamp: `2024-01-01T12:${String(i).padStart(2, "0")}:00Z`,
        service: "web",
        tags: ["source:java"],
        status: "info",
        message: `Log entry ${i}`,
      },
    }));
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: logs });

    const result = await logTailHandler(
      { service: "web", environment: "production", limit: 20, detail: "concise" },
      ctx,
    );

    // Concise mode maxResults=10, so only first 10 should appear
    expect(result.content).toContain("Log entry 0");
    expect(result.content).toContain("Log entry 9");
    expect(result.content).not.toContain("Log entry 10");
    expect(result.content).not.toContain("Log entry 14");
  });
});
