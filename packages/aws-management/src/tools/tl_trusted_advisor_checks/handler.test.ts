import { describe, it, expect, vi, afterEach } from "vitest";
import { trustedAdvisorChecksHandler } from "./handler.js";

vi.mock("@aws-sdk/client-support", () => ({
  SupportClient: vi.fn(function () {}),
  DescribeTrustedAdvisorChecksCommand: vi.fn(function () {}),
  DescribeTrustedAdvisorCheckSummariesCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: {
      cloudformation: { send: vi.fn() },
      servicecatalog: { send: vi.fn() },
      support: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("trustedAdvisorChecksHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns checks overview with category and status distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.support.send
      // DescribeTrustedAdvisorChecks
      .mockResolvedValueOnce({
        checks: [
          { id: "chk-1", name: "S3 Bucket Permissions", category: "security" },
          { id: "chk-2", name: "Low Utilization EC2", category: "cost_optimizing" },
          { id: "chk-3", name: "ELB Security Groups", category: "security" },
        ],
      })
      // DescribeTrustedAdvisorCheckSummaries
      .mockResolvedValueOnce({
        summaries: [
          { checkId: "chk-1", status: "error", resourcesSummary: { resourcesFlagged: 5 } },
          { checkId: "chk-2", status: "warning", resourcesSummary: { resourcesFlagged: 3 }, categorySpecificSummary: { costOptimizing: { estimatedMonthlySavings: 150.00 } } },
          { checkId: "chk-3", status: "ok", resourcesSummary: { resourcesFlagged: 0 } },
        ],
      });

    const result = await trustedAdvisorChecksHandler({}, ctx);
    expect(result.content).toContain("3 total");
    expect(result.content).toContain("S3 Bucket Permissions");
    expect(result.content).toContain("security: 2");
    expect(result.content).toContain("1 errors");
    expect(result.content).toContain("1 warnings");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("shows cost savings information", async () => {
    const ctx = makeCtx();
    ctx.provider.support.send
      .mockResolvedValueOnce({
        checks: [
          { id: "chk-cost", name: "Idle RDS Instances", category: "cost_optimizing" },
        ],
      })
      .mockResolvedValueOnce({
        summaries: [
          { checkId: "chk-cost", status: "warning", resourcesSummary: { resourcesFlagged: 2 }, categorySpecificSummary: { costOptimizing: { estimatedMonthlySavings: 250.50 } } },
        ],
      });

    const result = await trustedAdvisorChecksHandler({}, ctx);
    expect(result.content).toContain("$250.50");
  });

  it("throws noDataError when no checks available", async () => {
    const ctx = makeCtx();
    ctx.provider.support.send.mockResolvedValueOnce({ checks: [] });

    await expect(trustedAdvisorChecksHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
