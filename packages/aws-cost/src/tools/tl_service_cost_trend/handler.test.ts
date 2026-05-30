import { describe, it, expect, vi, afterEach } from "vitest";
import { serviceCostTrendHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cost-explorer", () => ({
  CostExplorerClient: vi.fn(function() {}),
  GetCostAndUsageCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("serviceCostTrendHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns monthly service cost trend", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({
      ResultsByTime: [
        { TimePeriod: { Start: "2026-01-01" }, Groups: [{ Keys: ["Amazon EC2"], Metrics: { UnblendedCost: { Amount: "200" } } }] },
        { TimePeriod: { Start: "2026-02-01" }, Groups: [{ Keys: ["Amazon EC2"], Metrics: { UnblendedCost: { Amount: "250" } } }] },
      ],
    });
    const result = await serviceCostTrendHandler({}, ctx);
    expect(result.content).toContain("Service Cost Trend");
    expect(result.content).toContain("Amazon EC2");
  });

  it("throws noDataError when no results", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({ ResultsByTime: [] });
    await expect(serviceCostTrendHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when costexplorer API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(serviceCostTrendHandler({}, ctx)).rejects.toThrow();
  });
});
