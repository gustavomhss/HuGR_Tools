import { describe, it, expect, vi, afterEach } from "vitest";
import { computeEnvironmentStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-batch", () => ({
  BatchClient: vi.fn(function() {}),
  DescribeComputeEnvironmentsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { batch: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("computeEnvironmentStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns compute environment status", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({
      computeEnvironments: [
        { computeEnvironmentName: "prod-env", status: "VALID", state: "ENABLED", type: "MANAGED", computeResources: { minvCpus: 0, maxvCpus: 256, desiredvCpus: 4 } },
        { computeEnvironmentName: "dev-env", status: "VALID", state: "ENABLED", type: "MANAGED", computeResources: { minvCpus: 0, maxvCpus: 64, desiredvCpus: 0 } },
      ],
    });

    const result = await computeEnvironmentStatusHandler({}, ctx);
    expect(result.content).toContain("prod-env");
    expect(result.content).toContain("dev-env");
    expect(result.content).toContain("256");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("detects INVALID compute environments", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({
      computeEnvironments: [
        { computeEnvironmentName: "broken-env", status: "INVALID", state: "ENABLED", type: "MANAGED", statusReason: "Service role error", computeResources: { minvCpus: 0, maxvCpus: 128 } },
      ],
    });

    const result = await computeEnvironmentStatusHandler({}, ctx);
    expect(result.content).toContain("INVALID");
    expect(result.content).toContain("Findings");
    expect(result.hints.some(h => h.includes("INVALID"))).toBe(true);
  });

  it("throws noDataError when no environments found", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({ computeEnvironments: [] });
    await expect(computeEnvironmentStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
