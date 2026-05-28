import { describe, it, expect, vi, afterEach } from "vitest";
import { athenaQueryPerformanceHandler } from "./handler.js";

vi.mock("@aws-sdk/client-athena", () => ({
  AthenaClient: vi.fn(function() {}),
  ListQueryExecutionsCommand: vi.fn(function() {}),
  BatchGetQueryExecutionCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("athenaQueryPerformanceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted query performance with cost estimate", async () => {
    const ctx = makeCtx();
    ctx.provider.athena.send
      .mockResolvedValueOnce({
        QueryExecutionIds: ["q-001", "q-002"],
      })
      .mockResolvedValueOnce({
        QueryExecutions: [
          {
            QueryExecutionId: "q-001", Status: { State: "SUCCEEDED" },
            QueryExecutionContext: { Database: "analytics" },
            Statistics: { DataScannedInBytes: 1073741824, EngineExecutionTimeInMillis: 5000 },
            Query: "SELECT * FROM events WHERE dt = '2026-01-01'",
          },
          {
            QueryExecutionId: "q-002", Status: { State: "FAILED" },
            QueryExecutionContext: { Database: "analytics" },
            Statistics: { DataScannedInBytes: 0, EngineExecutionTimeInMillis: 100 },
            Query: "SELECT FROM invalid",
          },
        ],
      });

    const result = await athenaQueryPerformanceHandler({ workgroup: "primary" }, ctx);
    expect(result.content).toContain("primary");
    expect(result.content).toContain("SUCCEEDED: 1");
    expect(result.content).toContain("FAILED: 1");
    expect(result.content).toContain("GB");
    expect(result.hints.length).toBeGreaterThan(0);
    // 1GB exactly triggers the >1GB warning only for strictly greater
    expect(result.hints.some(h => h.includes("FAILED"))).toBe(true);
  });

  it("throws noDataError when no query executions", async () => {
    const ctx = makeCtx();
    ctx.provider.athena.send.mockResolvedValueOnce({ QueryExecutionIds: [] });

    await expect(athenaQueryPerformanceHandler({ workgroup: "empty" }, ctx)).rejects.toThrow("No data found");
  });

  it("uses default workgroup when none specified", async () => {
    const ctx = makeCtx();
    ctx.provider.athena.send
      .mockResolvedValueOnce({ QueryExecutionIds: ["q-001"] })
      .mockResolvedValueOnce({
        QueryExecutions: [{
          QueryExecutionId: "q-001", Status: { State: "SUCCEEDED" },
          QueryExecutionContext: { Database: "default" },
          Statistics: { DataScannedInBytes: 1024, EngineExecutionTimeInMillis: 100 },
          Query: "SHOW TABLES",
        }],
      });

    const result = await athenaQueryPerformanceHandler({}, ctx);
    expect(result.content).toContain("primary");
  });
});
