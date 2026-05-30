import { describe, it, expect, vi, afterEach } from "vitest";
import { savingsPlanCoverageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cost-explorer", () => ({
  CostExplorerClient: vi.fn(function() {}),
  GetSavingsPlansCoverageCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("savingsPlanCoverageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns savings plan coverage", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({
      SavingsPlansCoverages: [
        { TimePeriod: { Start: "2026-01-01" }, Coverage: { CoveragePercentage: "72.5", SpendCoveredBySavingsPlans: "1500", OnDemandCost: "570" } },
      ],
    });
    const result = await savingsPlanCoverageHandler({}, ctx);
    expect(result.content).toContain("Savings Plans Coverage");
    expect(result.content).toContain("72.5");
  });

  it("throws noDataError when empty", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({ SavingsPlansCoverages: [] });
    await expect(savingsPlanCoverageHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when costexplorer API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(savingsPlanCoverageHandler({}, ctx)).rejects.toThrow();
  });
});
