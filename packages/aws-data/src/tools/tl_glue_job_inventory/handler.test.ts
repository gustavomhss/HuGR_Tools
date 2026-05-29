import { describe, it, expect, vi, afterEach } from "vitest";
import { glueJobInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-glue", () => ({
  GlueClient: vi.fn(function() {}),
  GetJobsCommand: vi.fn(function() {}),
  GetJobRunsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("glueJobInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted job inventory with run info", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send
      .mockResolvedValueOnce({
        Jobs: [
          { Name: "etl-daily", Command: { Name: "glueetl" }, GlueVersion: "4.0", WorkerType: "G.1X", NumberOfWorkers: 10, Timeout: 120 },
          { Name: "etl-hourly", Command: { Name: "glueetl" }, GlueVersion: "4.0", WorkerType: "G.2X", NumberOfWorkers: 5, Timeout: 60 },
        ],
      })
      .mockResolvedValueOnce({ JobRuns: [{ JobRunState: "SUCCEEDED", ExecutionTime: 300 }] })
      .mockResolvedValueOnce({ JobRuns: [{ JobRunState: "FAILED", ExecutionTime: 120 }] });

    const result = await glueJobInventoryHandler({}, ctx);
    expect(result.content).toContain("etl-daily");
    expect(result.content).toContain("etl-hourly");
    expect(result.content).toContain("glueetl: 2");
    expect(result.content).toContain("WARNING");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no jobs", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send.mockResolvedValueOnce({ Jobs: [] });

    await expect(glueJobInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by name", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send
      .mockResolvedValueOnce({
        Jobs: [
          { Name: "etl-daily", Command: { Name: "glueetl" }, GlueVersion: "4.0" },
          { Name: "stream-proc", Command: { Name: "gluestreaming" }, GlueVersion: "4.0" },
        ],
      })
      .mockResolvedValueOnce({ JobRuns: [] });

    const result = await glueJobInventoryHandler({ name_filter: "etl" }, ctx);
    expect(result.content).toContain("etl-daily");
    expect(result.content).not.toContain("stream-proc");
  });

  it("handles run fetch failures gracefully", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send
      .mockResolvedValueOnce({
        Jobs: [{ Name: "test-job", Command: { Name: "glueetl" }, GlueVersion: "3.0" }],
      })
      .mockRejectedValueOnce(new Error("AccessDenied"));

    const result = await glueJobInventoryHandler({}, ctx);
    expect(result.content).toContain("test-job");
    expect(result.content).toContain("NEVER_RUN");
  });

  it("paginates GetJobs via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const job = { Name: "job-pg", Command: { Name: "glueetl" }, GlueVersion: "4.0" };
    // 10 pages of GetJobs all returning NextToken (1 job per page = 10 jobs total)
    for (let i = 0; i < 10; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ Jobs: [job], NextToken: "more" });
    }
    // GetJobRuns calls — one per job (10 jobs collected)
    for (let i = 0; i < 10; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ JobRuns: [] });
    }

    const result = await glueJobInventoryHandler({}, ctx);
    // 10 GetJobs pages + 10 GetJobRuns calls
    expect(ctx.provider.glue.send).toHaveBeenCalledTimes(20);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const job = { Name: "job-env", Command: { Name: "glueetl" }, GlueVersion: "4.0" };
    for (let i = 0; i < 2; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ Jobs: [job], NextToken: "more" });
    }
    for (let i = 0; i < 2; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ JobRuns: [] });
    }

    await glueJobInventoryHandler({}, ctx);
    // 2 GetJobs pages + 2 GetJobRuns calls
    expect(ctx.provider.glue.send).toHaveBeenCalledTimes(4);
  });
});
