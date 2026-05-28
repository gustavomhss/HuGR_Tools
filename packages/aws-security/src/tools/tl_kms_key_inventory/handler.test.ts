import { describe, it, expect, vi, afterEach } from "vitest";
import { kmsKeyInventoryHandler } from "./handler.js";
vi.mock("@aws-sdk/client-kms", () => ({ KMSClient: vi.fn(function () {}), ListKeysCommand: vi.fn(function () {}), DescribeKeyCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("kmsKeyInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns key inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.kms.send.mockResolvedValueOnce({ Keys: [{ KeyId: "key-1" }] }).mockResolvedValueOnce({ KeyMetadata: { KeyId: "key-1", Description: "Main key", KeyState: "Enabled", KeyManager: "CUSTOMER", KeySpec: "SYMMETRIC_DEFAULT" } });
    const result = await kmsKeyInventoryHandler({}, ctx);
    expect(result.content).toContain("key-1");
    expect(result.content).toContain("Enabled");
  });
});
