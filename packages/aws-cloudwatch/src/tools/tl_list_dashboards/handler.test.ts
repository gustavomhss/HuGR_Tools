import { describe, it, expect, vi, afterEach } from "vitest";
import { listDashboardsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch", () => ({
  CloudWatchClient: vi.fn(function() {}),
  ListDashboardsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      metrics: { send: vi.fn() },
      logs: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("listDashboardsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns dashboard list with size info", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({
      DashboardEntries: [
        { DashboardName: "prod-overview", Size: 4096, LastModified: new Date("2026-01-15") },
        { DashboardName: "staging-api", Size: 2048, LastModified: new Date("2026-02-01") },
      ],
    });

    const result = await listDashboardsHandler({}, ctx);
    expect(result.content).toContain("prod-overview");
    expect(result.content).toContain("staging-api");
    expect(result.content).toContain("2");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no dashboards", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({ DashboardEntries: [] });
    await expect(listDashboardsHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
