import { describe, it, expect, vi, afterEach } from "vitest";
import { policyOverprivilegeScanHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  ListPoliciesCommand: vi.fn(function() {}),
  GetPolicyVersionCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("policyOverprivilegeScanHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("detects admin policies", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send
      .mockResolvedValueOnce({
        Policies: [
          { PolicyName: "AdminAccess", Arn: "arn:aws:iam::123:policy/AdminAccess", DefaultVersionId: "v1" },
        ],
      })
      .mockResolvedValueOnce({
        PolicyVersion: {
          Document: encodeURIComponent(JSON.stringify({
            Statement: [{ Effect: "Allow", Action: "*", Resource: "*" }],
          })),
        },
      });

    const result = await policyOverprivilegeScanHandler({}, ctx);
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("Full admin");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });

  it("detects privilege escalation actions", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send
      .mockResolvedValueOnce({
        Policies: [
          { PolicyName: "DangerousPolicy", Arn: "arn:aws:iam::123:policy/Dangerous", DefaultVersionId: "v1" },
        ],
      })
      .mockResolvedValueOnce({
        PolicyVersion: {
          Document: encodeURIComponent(JSON.stringify({
            Statement: [{ Effect: "Allow", Action: ["iam:CreateUser", "iam:AttachUserPolicy"], Resource: "*" }],
          })),
        },
      });

    const result = await policyOverprivilegeScanHandler({}, ctx);
    expect(result.content).toContain("Privilege escalation");
  });

  it("throws noDataError when no policies", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({ Policies: [] });

    await expect(policyOverprivilegeScanHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
