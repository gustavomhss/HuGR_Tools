import { describe, it, expect, vi, afterEach } from "vitest";
import { schedulingPolicyAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-batch", () => ({
  BatchClient: vi.fn(function() {}),
  DescribeSchedulingPoliciesCommand: vi.fn(function() {}),
  ListSchedulingPoliciesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { batch: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("schedulingPolicyAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns scheduling policy details", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send
      .mockResolvedValueOnce({
        schedulingPolicies: [{ arn: "arn:aws:batch:us-east-1:123:scheduling-policy/fair-share" }],
      })
      .mockResolvedValueOnce({
        schedulingPolicies: [
          {
            name: "fair-share",
            arn: "arn:aws:batch:us-east-1:123:scheduling-policy/fair-share",
            fairsharePolicy: {
              shareDecaySeconds: 3600,
              computeReservation: 10,
              shareDistribution: [
                { shareIdentifier: "teamA", weightFactor: 0.5 },
                { shareIdentifier: "teamB", weightFactor: 0.5 },
              ],
            },
          },
        ],
      });

    const result = await schedulingPolicyAuditHandler({}, ctx);
    expect(result.content).toContain("fair-share");
    expect(result.content).toContain("teamA");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no policies found", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({ schedulingPolicies: [] });
    await expect(schedulingPolicyAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
