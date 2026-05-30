import { describe, it, expect, vi, afterEach } from "vitest";
import { monthlyCostBreakdownHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cost-explorer", () => ({
  CostExplorerClient: vi.fn(function() {}),
  GetCostAndUsageCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      costexplorer: { send: vi.fn() },
      organizations: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("monthlyCostBreakdownHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns cost breakdown by service", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({
      ResultsByTime: [{
        TimePeriod: { Start: "2026-01-01", End: "2026-02-01" },
        Groups: [
          { Keys: ["Amazon EC2"], Metrics: { UnblendedCost: { Amount: "150.50", Unit: "USD" } } },
          { Keys: ["Amazon S3"], Metrics: { UnblendedCost: { Amount: "25.30", Unit: "USD" } } },
          { Keys: ["AWS Lambda"], Metrics: { UnblendedCost: { Amount: "10.00", Unit: "USD" } } },
        ],
      }],
    });

    const result = await monthlyCostBreakdownHandler({}, ctx);
    expect(result.content).toContain("Monthly Cost Breakdown");
    expect(result.content).toContain("Amazon EC2");
    expect(result.content).toContain("$150.50");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no results", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({ ResultsByTime: [] });
    await expect(monthlyCostBreakdownHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when costexplorer API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(monthlyCostBreakdownHandler({}, ctx)).rejects.toThrow();
  });
});
