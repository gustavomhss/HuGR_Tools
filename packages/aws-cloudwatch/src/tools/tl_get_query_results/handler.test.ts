import { describe, it, expect, vi, afterEach } from "vitest";
import { getQueryResultsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch-logs", () => ({
  CloudWatchLogsClient: vi.fn(function() {}),
  StartQueryCommand: vi.fn(function() {}),
  GetQueryResultsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      metrics: { send: vi.fn() },
      logs: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("getQueryResultsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns Insights query results", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send
      .mockResolvedValueOnce({ queryId: "q-123" }) // StartQuery
      .mockResolvedValueOnce({
        status: "Complete",
        results: [
          [{ field: "@timestamp", value: "2026-03-23T12:00:00" }, { field: "@message", value: "ERROR timeout" }],
          [{ field: "@timestamp", value: "2026-03-23T12:01:00" }, { field: "@message", value: "ERROR connection" }],
        ],
      }); // GetQueryResults

    const result = await getQueryResultsHandler({
      log_group_name: "/aws/lambda/api",
      query_string: "fields @timestamp, @message | filter @message like /ERROR/",
    }, ctx);

    expect(result.content).toContain("Insights Query Results");
    expect(result.content).toContain("Results: 2");
    expect(result.content).toContain("timeout");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("validates required params", async () => {
    const ctx = makeCtx();
    await expect(getQueryResultsHandler({}, ctx)).rejects.toThrow("Log group name");
    await expect(getQueryResultsHandler({ log_group_name: "/test" }, ctx)).rejects.toThrow("Query string");
  });

  it("throws on query start failure", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({ queryId: undefined });
    await expect(getQueryResultsHandler({
      log_group_name: "/test",
      query_string: "fields @timestamp",
    }, ctx)).rejects.toThrow("Failed to start");
  });

  it("throws noDataError on empty results", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send
      .mockResolvedValueOnce({ queryId: "q-456" })
      .mockResolvedValueOnce({ status: "Complete", results: [] });

    await expect(getQueryResultsHandler({
      log_group_name: "/test",
      query_string: "fields @timestamp",
    }, ctx)).rejects.toThrow("No data found");
  });
});
