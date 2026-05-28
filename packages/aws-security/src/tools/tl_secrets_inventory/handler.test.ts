import { describe, it, expect, vi, afterEach } from "vitest";
import { secretsInventoryHandler } from "./handler.js";
vi.mock("@aws-sdk/client-secrets-manager", () => ({ SecretsManagerClient: vi.fn(function () {}), ListSecretsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("secretsInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns secrets inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.secrets.send.mockResolvedValueOnce({ SecretList: [{ Name: "db-password", RotationEnabled: true, LastAccessedDate: new Date("2026-01-01") }] });
    const result = await secretsInventoryHandler({}, ctx);
    expect(result.content).toContain("db-password");
    expect(result.content).toContain("YES");
  });
});
