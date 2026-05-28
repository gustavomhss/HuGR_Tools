import { describe, it, expect, vi, afterEach } from "vitest";
import { trustedAdvisorRecommendationsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-support", () => ({
  SupportClient: vi.fn(function () {}),
  DescribeTrustedAdvisorChecksCommand: vi.fn(function () {}),
  DescribeTrustedAdvisorCheckResultCommand: vi.fn(function () {}),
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

describe("trustedAdvisorRecommendationsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns detailed recommendations for cost_optimizing", async () => {
    const ctx = makeCtx();
    ctx.provider.support.send
      // DescribeTrustedAdvisorChecks
      .mockResolvedValueOnce({
        checks: [
          { id: "chk-cost-1", name: "Low Utilization EC2 Instances", category: "cost_optimizing", description: "Checks for underutilized EC2 instances" },
          { id: "chk-cost-2", name: "Idle RDS Instances", category: "cost_optimizing", description: "Checks for idle RDS instances" },
          { id: "chk-sec-1", name: "S3 Permissions", category: "security" },
        ],
      })
      // DescribeTrustedAdvisorCheckResult for chk-cost-1
      .mockResolvedValueOnce({
        result: {
          status: "warning",
          flaggedResources: [
            { resourceId: "i-abc123", region: "us-east-1", metadata: ["t3.xlarge", "2.5%", "$75.00/month"] },
            { resourceId: "i-def456", region: "eu-west-1", metadata: ["m5.large", "1.2%", "$42.00/month"] },
          ],
          categorySpecificSummary: { costOptimizing: { estimatedMonthlySavings: 117.00 } },
        },
      })
      // DescribeTrustedAdvisorCheckResult for chk-cost-2
      .mockResolvedValueOnce({
        result: {
          status: "warning",
          flaggedResources: [
            { resourceId: "db-rds-001", region: "us-east-1", metadata: ["db.r5.large", "0 connections"] },
          ],
          categorySpecificSummary: { costOptimizing: { estimatedMonthlySavings: 200.00 } },
        },
      });

    const result = await trustedAdvisorRecommendationsHandler({ category: "cost_optimizing" }, ctx);
    expect(result.content).toContain("cost_optimizing");
    expect(result.content).toContain("Low Utilization EC2");
    expect(result.content).toContain("i-abc123");
    expect(result.content).toContain("$317.00");
    expect(result.content).not.toContain("S3 Permissions");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("returns security recommendations with flagged resources", async () => {
    const ctx = makeCtx();
    ctx.provider.support.send
      .mockResolvedValueOnce({
        checks: [
          { id: "chk-sec-1", name: "Security Groups - Unrestricted Access", category: "security", description: "Checks for open security groups" },
        ],
      })
      .mockResolvedValueOnce({
        result: {
          status: "error",
          flaggedResources: [
            { resourceId: "sg-abc123", region: "us-east-1", metadata: ["port 22", "0.0.0.0/0"] },
          ],
        },
      });

    const result = await trustedAdvisorRecommendationsHandler({ category: "security" }, ctx);
    expect(result.content).toContain("Security Groups");
    expect(result.content).toContain("sg-abc123");
    expect(result.content).toContain("error");
  });

  it("throws noDataError when no checks for category", async () => {
    const ctx = makeCtx();
    ctx.provider.support.send.mockResolvedValueOnce({
      checks: [
        { id: "chk-1", name: "Some Check", category: "security" },
      ],
    });

    await expect(
      trustedAdvisorRecommendationsHandler({ category: "cost_optimizing" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("handles check result fetch failures gracefully", async () => {
    const ctx = makeCtx();
    ctx.provider.support.send
      .mockResolvedValueOnce({
        checks: [
          { id: "chk-perf-1", name: "CloudFront Alt Names", category: "performance" },
        ],
      })
      .mockRejectedValueOnce(new Error("Throttled"));

    const result = await trustedAdvisorRecommendationsHandler({ category: "performance" }, ctx);
    expect(result.content).toContain("CloudFront Alt Names");
    expect(result.content).toContain("unavailable");
  });
});
