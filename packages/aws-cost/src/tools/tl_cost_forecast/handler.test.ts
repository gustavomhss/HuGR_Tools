import { describe, it, expect, vi, afterEach } from "vitest";
import { costForecastHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cost-explorer", () => ({
  CostExplorerClient: vi.fn(function() {}),
  GetCostForecastCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("costForecastHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns cost forecast", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({
      Total: { Amount: "3200.00" },
      ForecastResultsByTime: [
        { TimePeriod: { Start: "2026-04-01" }, MeanValue: "3200", PredictionIntervalLowerBound: "2800", PredictionIntervalUpperBound: "3600" },
      ],
    });
    const result = await costForecastHandler({}, ctx);
    expect(result.content).toContain("Cost Forecast");
    expect(result.content).toContain("$3200.00");
  });

  it("throws noDataError when no forecast", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({ ForecastResultsByTime: [] });
    await expect(costForecastHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when costexplorer API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(costForecastHandler({}, ctx)).rejects.toThrow();
  });
});
