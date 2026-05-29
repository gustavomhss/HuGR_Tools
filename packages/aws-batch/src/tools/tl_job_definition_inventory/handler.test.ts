import { describe, it, expect, vi, afterEach } from "vitest";
import { jobDefinitionInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-batch", () => ({
  BatchClient: vi.fn(function() {}),
  DescribeJobDefinitionsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { batch: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("jobDefinitionInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns job definition inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({
      jobDefinitions: [
        { jobDefinitionName: "etl-job", revision: 5, type: "container", status: "ACTIVE", containerProperties: { image: "123.dkr.ecr.us-east-1.amazonaws.com/etl:latest", vcpus: 4, memory: 8192 }, platformCapabilities: ["EC2"] },
        { jobDefinitionName: "ml-train", revision: 3, type: "container", status: "ACTIVE", containerProperties: { image: "ml-image:v2", vcpus: 8, memory: 16384 }, platformCapabilities: ["FARGATE"] },
      ],
    });

    const result = await jobDefinitionInventoryHandler({}, ctx);
    expect(result.content).toContain("etl-job");
    expect(result.content).toContain("ml-train");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("detects privileged containers", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({
      jobDefinitions: [
        { jobDefinitionName: "risky-job", revision: 1, type: "container", status: "ACTIVE", containerProperties: { image: "img", vcpus: 2, memory: 4096, privileged: true } },
      ],
    });

    const result = await jobDefinitionInventoryHandler({}, ctx);
    expect(result.content).toContain("Findings");
    expect(result.content).toContain("privileged");
  });

  it("throws noDataError when no definitions found", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({ jobDefinitions: [] });
    await expect(jobDefinitionInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("paginates via nextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const def = { jobDefinitionName: "def-pg", revision: 1, type: "container", status: "ACTIVE", containerProperties: { image: "img", vcpus: 2, memory: 4096 }, platformCapabilities: ["EC2"] };
    for (let i = 0; i < 10; i++) {
      ctx.provider.batch.send.mockResolvedValueOnce({ jobDefinitions: [def], nextToken: "more" });
    }

    const result = await jobDefinitionInventoryHandler({}, ctx);
    expect(ctx.provider.batch.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });
});
