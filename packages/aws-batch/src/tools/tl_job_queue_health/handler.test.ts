import { describe, it, expect, vi, afterEach } from "vitest";
import { jobQueueHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-batch", () => ({
  BatchClient: vi.fn(function() {}),
  DescribeJobQueuesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { batch: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("jobQueueHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns job queue details", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({
      jobQueues: [
        { jobQueueName: "high-priority", status: "VALID", state: "ENABLED", priority: 10, computeEnvironmentOrder: [{ computeEnvironment: "prod-env", order: 1 }] },
        { jobQueueName: "low-priority", status: "VALID", state: "ENABLED", priority: 1, computeEnvironmentOrder: [{ computeEnvironment: "dev-env", order: 1 }] },
      ],
    });

    const result = await jobQueueHealthHandler({}, ctx);
    expect(result.content).toContain("high-priority");
    expect(result.content).toContain("low-priority");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("detects disabled queues", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({
      jobQueues: [
        { jobQueueName: "disabled-q", status: "VALID", state: "DISABLED", priority: 1, computeEnvironmentOrder: [{ computeEnvironment: "env1", order: 1 }] },
      ],
    });

    const result = await jobQueueHealthHandler({}, ctx);
    expect(result.content).toContain("DISABLED");
    expect(result.content).toContain("Findings");
  });

  it("throws noDataError when no queues found", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({ jobQueues: [] });
    await expect(jobQueueHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
