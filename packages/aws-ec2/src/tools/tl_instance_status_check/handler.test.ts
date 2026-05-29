import { describe, it, expect, vi, afterEach } from "vitest";
import { instanceStatusCheckHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeInstanceStatusCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("instanceStatusCheckHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns status check results", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      InstanceStatuses: [
        { InstanceId: "i-001", InstanceState: { Name: "running" }, SystemStatus: { Status: "ok" }, InstanceStatus: { Status: "ok" }, AvailabilityZone: "us-east-1a", Events: [] },
        { InstanceId: "i-002", InstanceState: { Name: "running" }, SystemStatus: { Status: "impaired" }, InstanceStatus: { Status: "ok" }, AvailabilityZone: "us-east-1b", Events: [] },
      ],
    });

    const result = await instanceStatusCheckHandler({}, ctx);
    expect(result.content).toContain("i-001");
    expect(result.content).toContain("impaired");
    expect(result.hints.some(h => h.includes("impaired"))).toBe(true);
  });

  it("throws noDataError when no statuses found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ InstanceStatuses: [] });
    await expect(instanceStatusCheckHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
