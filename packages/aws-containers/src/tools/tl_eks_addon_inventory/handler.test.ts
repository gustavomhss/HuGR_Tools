import { describe, it, expect, vi, afterEach } from "vitest";
import { eksAddonInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-eks", () => ({
  EKSClient: vi.fn(function() {}),
  ListAddonsCommand: vi.fn(function() {}),
  DescribeAddonCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      ecs: { send: vi.fn() },
      eks: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("eksAddonInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns addon inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send
      .mockResolvedValueOnce({ addons: ["vpc-cni", "coredns", "kube-proxy"] })
      .mockResolvedValueOnce({ addon: { addonName: "vpc-cni", addonVersion: "v1.16.0", status: "ACTIVE", health: { issues: [] } } })
      .mockResolvedValueOnce({ addon: { addonName: "coredns", addonVersion: "v1.10.1", status: "ACTIVE", health: { issues: [] } } })
      .mockResolvedValueOnce({ addon: { addonName: "kube-proxy", addonVersion: "v1.29.0", status: "ACTIVE", health: { issues: [] } } });

    const result = await eksAddonInventoryHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("vpc-cni");
    expect(result.content).toContain("coredns");
    expect(result.content).toContain("kube-proxy");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing cluster", async () => {
    const ctx = makeCtx();
    await expect(eksAddonInventoryHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no addons", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send.mockResolvedValueOnce({ addons: [] });

    await expect(eksAddonInventoryHandler({ cluster: "prod" }, ctx)).rejects.toThrow("No data found");
  });

  it("warns about degraded addons", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send
      .mockResolvedValueOnce({ addons: ["vpc-cni"] })
      .mockResolvedValueOnce({
        addon: {
          addonName: "vpc-cni", addonVersion: "v1.15.0", status: "DEGRADED",
          health: { issues: [{ code: "InsufficientNumberOfReplicas", message: "Not enough replicas" }] },
        },
      });

    const result = await eksAddonInventoryHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("Health Issues");
    expect(result.hints.some(h => h.includes("health issues"))).toBe(true);
  });
});
