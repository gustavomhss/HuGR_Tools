import { describe, it, expect, vi, afterEach } from "vitest";
import { batchCapacityReviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-batch", () => ({
  BatchClient: vi.fn(function() {}),
  DescribeComputeEnvironmentsCommand: vi.fn(function() {}),
  DescribeJobQueuesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { batch: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("batchCapacityReviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns capacity overview", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send
      .mockResolvedValueOnce({
        computeEnvironments: [
          { computeEnvironmentName: "prod-env", status: "VALID", state: "ENABLED", type: "MANAGED", computeResources: { minvCpus: 0, maxvCpus: 256, desiredvCpus: 64 } },
          { computeEnvironmentName: "dev-env", status: "VALID", state: "ENABLED", type: "MANAGED", computeResources: { minvCpus: 0, maxvCpus: 64, desiredvCpus: 0 } },
        ],
      })
      .mockResolvedValueOnce({
        jobQueues: [
          { jobQueueName: "main-queue", status: "VALID", state: "ENABLED" },
        ],
      });

    const result = await batchCapacityReviewHandler({}, ctx);
    expect(result.content).toContain("320"); // 256 + 64 total max
    expect(result.content).toContain("prod-env");
    expect(result.content).toContain("dev-env");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("detects high utilization", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send
      .mockResolvedValueOnce({
        computeEnvironments: [
          { computeEnvironmentName: "hot-env", status: "VALID", state: "ENABLED", type: "MANAGED", computeResources: { minvCpus: 0, maxvCpus: 100, desiredvCpus: 95 } },
        ],
      })
      .mockResolvedValueOnce({ jobQueues: [] });

    const result = await batchCapacityReviewHandler({}, ctx);
    expect(result.content).toContain("Findings");
    expect(result.content).toContain("approaching max capacity");
  });

  it("throws noDataError when no environments found", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({ computeEnvironments: [] });
    await expect(batchCapacityReviewHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
