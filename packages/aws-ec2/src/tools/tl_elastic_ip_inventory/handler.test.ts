import { describe, it, expect, vi, afterEach } from "vitest";
import { elasticIpInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeAddressesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("elasticIpInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns EIP inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      Addresses: [
        { PublicIp: "1.2.3.4", AllocationId: "eipalloc-001", InstanceId: "i-001", AssociationId: "assoc-1", Domain: "vpc" },
        { PublicIp: "5.6.7.8", AllocationId: "eipalloc-002", Domain: "vpc" },
      ],
    });

    const result = await elasticIpInventoryHandler({}, ctx);
    expect(result.content).toContain("1.2.3.4");
    expect(result.content).toContain("Unassociated: 1");
    expect(result.hints.some(h => h.includes("Release"))).toBe(true);
  });

  it("throws noDataError when no EIPs found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ Addresses: [] });
    await expect(elasticIpInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
