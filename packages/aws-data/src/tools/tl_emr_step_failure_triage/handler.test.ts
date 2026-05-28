import { describe, it, expect, vi, afterEach } from "vitest";
import { emrStepFailureTriageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-emr", () => ({
  EMRClient: vi.fn(function() {}),
  ListStepsCommand: vi.fn(function() {}),
  DescribeClusterCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("emrStepFailureTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns failure triage with error patterns", async () => {
    const ctx = makeCtx();
    ctx.provider.emr.send
      .mockResolvedValueOnce({
        Cluster: { Name: "spark-prod", ReleaseLabel: "emr-7.0.0", Status: { State: "RUNNING" } },
      })
      .mockResolvedValueOnce({
        Steps: [
          { Id: "s-001", Name: "Spark ETL", Status: { State: "FAILED", FailureDetails: { Reason: "OutOfMemoryError" }, Timeline: { CreationDateTime: new Date("2026-01-01") } }, ActionOnFailure: "CONTINUE" },
          { Id: "s-002", Name: "Hive Query", Status: { State: "COMPLETED", Timeline: { CreationDateTime: new Date("2026-01-01") } }, ActionOnFailure: "CONTINUE" },
          { Id: "s-003", Name: "PySpark Job", Status: { State: "FAILED", StateChangeReason: { Message: "Container killed" }, Timeline: { CreationDateTime: new Date("2026-01-02") } }, ActionOnFailure: "TERMINATE_CLUSTER" },
        ],
      });

    const result = await emrStepFailureTriageHandler({ cluster_id: "j-ABC123" }, ctx);
    expect(result.content).toContain("spark-prod");
    expect(result.content).toContain("FAILED: 2");
    expect(result.content).toContain("OutOfMemoryError");
    expect(result.content).toContain("Container killed");
    expect(result.content).toContain("TERMINATE_CLUSTER");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing cluster_id", async () => {
    const ctx = makeCtx();
    await expect(emrStepFailureTriageHandler({}, ctx)).rejects.toThrow(/required/);
  });

  it("throws noDataError when cluster not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Cluster id is not valid");
    err.name = "InvalidRequestException";
    ctx.provider.emr.send
      .mockResolvedValueOnce({ Cluster: null })
      .mockRejectedValueOnce(err);

    await expect(emrStepFailureTriageHandler({ cluster_id: "j-INVALID" }, ctx))
      .rejects.toThrow("No data found");
  });

  it("handles no failed steps gracefully", async () => {
    const ctx = makeCtx();
    ctx.provider.emr.send
      .mockResolvedValueOnce({ Cluster: { Name: "healthy", Status: { State: "RUNNING" } } })
      .mockResolvedValueOnce({
        Steps: [
          { Id: "s-001", Name: "Step 1", Status: { State: "COMPLETED" }, ActionOnFailure: "CONTINUE" },
        ],
      });

    const result = await emrStepFailureTriageHandler({ cluster_id: "j-ABC" }, ctx);
    expect(result.content).toContain("No failed");
  });
});
