import { describe, it, expect, vi, afterEach } from "vitest";
import { failedJobTriageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-batch", () => ({
  BatchClient: vi.fn(function() {}),
  ListJobsCommand: vi.fn(function() {}),
  DescribeJobsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { batch: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("failedJobTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns failed job details with reasons", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send
      .mockResolvedValueOnce({
        jobSummaryList: [
          { jobId: "job-001", jobName: "etl-run", status: "FAILED", statusReason: "Essential container exited", createdAt: 1700000000000 },
          { jobId: "job-002", jobName: "etl-run", status: "FAILED", statusReason: "OutOfMemoryError", createdAt: 1700001000000 },
        ],
      })
      .mockResolvedValueOnce({
        jobs: [
          { jobId: "job-001", statusReason: "Essential container exited" },
          { jobId: "job-002", statusReason: "OutOfMemoryError" },
        ],
      });

    const result = await failedJobTriageHandler({ job_queue: "prod-queue" }, ctx);
    expect(result.content).toContain("job-001");
    expect(result.content).toContain("Failure Reasons");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing job_queue", async () => {
    const ctx = makeCtx();
    await expect(failedJobTriageHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no failed jobs found", async () => {
    const ctx = makeCtx();
    ctx.provider.batch.send.mockResolvedValueOnce({ jobSummaryList: [] });
    await expect(failedJobTriageHandler({ job_queue: "clean-queue" }, ctx)).rejects.toThrow("No data found");
  });
});
