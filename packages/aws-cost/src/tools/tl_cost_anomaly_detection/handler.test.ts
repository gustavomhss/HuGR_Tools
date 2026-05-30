import { describe, it, expect, vi, afterEach } from "vitest";
import { costAnomalyDetectionHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cost-explorer", () => ({
  CostExplorerClient: vi.fn(function() {}),
  GetAnomalyMonitorsCommand: vi.fn(function() {}),
  GetAnomaliesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("costAnomalyDetectionHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns monitors and anomalies", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send
      .mockResolvedValueOnce({ AnomalyMonitors: [{ MonitorName: "main-monitor", MonitorType: "DIMENSIONAL", MonitorDimension: "SERVICE" }] })
      .mockResolvedValueOnce({ Anomalies: [{ AnomalyId: "a-123", Impact: { TotalImpact: "500.00" }, AnomalyStartDate: "2026-01-15", RootCauses: [{ Service: "Amazon EC2" }] }] });

    const result = await costAnomalyDetectionHandler({}, ctx);
    expect(result.content).toContain("Cost Anomaly Detection");
    expect(result.content).toContain("main-monitor");
    expect(result.content).toContain("$500.00");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no monitors", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send
      .mockResolvedValueOnce({ AnomalyMonitors: [] })
      .mockResolvedValueOnce({ Anomalies: [] });
    await expect(costAnomalyDetectionHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when costexplorer API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(costAnomalyDetectionHandler({}, ctx)).rejects.toThrow();
  });
});
