import { describe, it, expect, vi, afterEach } from "vitest";
import { keyPairInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeKeyPairsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("keyPairInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns key pair inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      KeyPairs: [
        { KeyName: "prod-key", KeyPairId: "key-001", KeyType: "ed25519", KeyFingerprint: "ab:cd:ef:12:34", CreateTime: new Date("2026-01-01") },
        { KeyName: "dev-key", KeyPairId: "key-002", KeyType: "rsa", KeyFingerprint: "12:34:56:78:90", CreateTime: new Date("2025-06-01") },
      ],
    });

    const result = await keyPairInventoryHandler({}, ctx);
    expect(result.content).toContain("prod-key");
    expect(result.content).toContain("dev-key");
    expect(result.content).toContain("ed25519");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no key pairs found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ KeyPairs: [] });
    await expect(keyPairInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
