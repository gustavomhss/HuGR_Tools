import { describe, it, expect, vi, afterEach } from "vitest";
import { secretsRotationComplianceHandler } from "./handler.js";
vi.mock("@aws-sdk/client-secrets-manager", () => ({ SecretsManagerClient: vi.fn(function () {}), ListSecretsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("secretsRotationComplianceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("checks rotation compliance", async () => {
    const ctx = makeCtx();
    ctx.provider.secrets.send.mockResolvedValueOnce({ SecretList: [{ Name: "api-key", RotationEnabled: true, LastRotatedDate: new Date(Date.now() - 30 * 86400000) }] });
    const result = await secretsRotationComplianceHandler({ max_age_days: 90 }, ctx);
    expect(result.content).toContain("api-key");
    expect(result.content).toContain("YES");
  });
});
