import { describe, it, expect, vi, afterEach } from "vitest";
import { tagCostAllocationHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cost-explorer", () => ({
  CostExplorerClient: vi.fn(function() {}),
  GetCostAndUsageCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("tagCostAllocationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns tag-based cost allocation", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({
      ResultsByTime: [{
        Groups: [
          { Keys: ["Environment$production"], Metrics: { UnblendedCost: { Amount: "800" } } },
          { Keys: ["Environment$staging"], Metrics: { UnblendedCost: { Amount: "200" } } },
        ],
      }],
    });
    const result = await tagCostAllocationHandler({ tag_key: "Environment" }, ctx);
    expect(result.content).toContain("Tag Cost Allocation");
    expect(result.content).toContain("production");
  });

  it("throws noDataError when no results", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockResolvedValueOnce({ ResultsByTime: [] });
    await expect(tagCostAllocationHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when costexplorer API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.costexplorer.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(tagCostAllocationHandler({ tag_key: "Environment" }, ctx)).rejects.toThrow();
  });
});
