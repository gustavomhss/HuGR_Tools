import { describe, it, expect, vi, afterEach } from "vitest";
import { reservedInstanceUtilizationHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cost-explorer", () => ({
  CostExplorerClient: vi.fn(function() {}),
  GetReservationUtilizationCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("reservedInstanceUtilizationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns RI utilization data", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({
      UtilizationsByTime: [{ Groups: [{ Key: "Amazon EC2", Utilization: { UtilizationPercentage: "85.5", TotalActualHours: "720" } }] }],
      Total: { UtilizationPercentage: "85.5", NetRISavings: "1200" },
    });
    const result = await reservedInstanceUtilizationHandler({}, ctx);
    expect(result.content).toContain("Reserved Instance Utilization");
    expect(result.content).toContain("85.5");
  });

  it("throws noDataError when no utilization data", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({ UtilizationsByTime: [] });
    await expect(reservedInstanceUtilizationHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
