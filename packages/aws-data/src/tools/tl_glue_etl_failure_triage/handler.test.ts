import { describe, it, expect, vi, afterEach } from "vitest";
import { glueEtlFailureTriageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-glue", () => ({
  GlueClient: vi.fn(function() {}),
  GetJobCommand: vi.fn(function() {}),
  GetJobRunsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("glueEtlFailureTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns failure triage with error patterns", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send
      .mockResolvedValueOnce({
        Job: { Name: "etl-daily", Command: { Name: "glueetl" }, GlueVersion: "4.0", WorkerType: "G.1X", NumberOfWorkers: 10, Timeout: 120, MaxRetries: 1 },
      })
      .mockResolvedValueOnce({
        JobRuns: [
          { Id: "run-001", JobRunState: "FAILED", StartedOn: new Date("2026-01-01"), ExecutionTime: 300, Attempt: 0, ErrorMessage: "OutOfMemoryError: GC overhead limit exceeded" },
          { Id: "run-002", JobRunState: "FAILED", StartedOn: new Date("2026-01-02"), ExecutionTime: 120, Attempt: 0, ErrorMessage: "OutOfMemoryError: GC overhead limit exceeded" },
          { Id: "run-003", JobRunState: "SUCCEEDED", StartedOn: new Date("2026-01-03"), ExecutionTime: 600, Attempt: 0 },
        ],
      });

    const result = await glueEtlFailureTriageHandler({ job_name: "etl-daily" }, ctx);
    expect(result.content).toContain("etl-daily");
    expect(result.content).toContain("2 failed");
    expect(result.content).toContain("OutOfMemoryError");
    expect(result.content).toContain("2x");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing job_name", async () => {
    const ctx = makeCtx();
    await expect(glueEtlFailureTriageHandler({}, ctx)).rejects.toThrow(/required/);
  });

  it("throws noDataError when job not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Job not found");
    err.name = "EntityNotFoundException";
    ctx.provider.glue.send
      .mockResolvedValueOnce({ Job: null })
      .mockRejectedValueOnce(err);

    await expect(glueEtlFailureTriageHandler({ job_name: "nonexistent" }, ctx))
      .rejects.toThrow("No data found");
  });

  it("handles no failed runs gracefully", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send
      .mockResolvedValueOnce({ Job: { Name: "healthy-job", Command: { Name: "glueetl" } } })
      .mockResolvedValueOnce({
        JobRuns: [
          { Id: "run-001", JobRunState: "SUCCEEDED", ExecutionTime: 120 },
        ],
      });

    const result = await glueEtlFailureTriageHandler({ job_name: "healthy-job" }, ctx);
    expect(result.content).toContain("No failed runs");
    expect(result.hints.some(h => h.includes("healthy"))).toBe(true);
  });
});
