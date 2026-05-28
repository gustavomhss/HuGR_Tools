import { describe, it, expect, vi, afterEach } from "vitest";
import { logErrorInvestigationHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch-logs", () => ({
  CloudWatchLogsClient: vi.fn(function() {}),
  FilterLogEventsCommand: vi.fn(function() {}),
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

describe("logErrorInvestigationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("classifies and groups errors", async () => {
    const ctx = makeCtx();
    const now = Date.now();
    ctx.provider.logs.send.mockResolvedValueOnce({
      events: [
        { timestamp: now - 5000, logStreamName: "s1", message: "ERROR: connection refused to database" },
        { timestamp: now - 4000, logStreamName: "s1", message: "ERROR: timeout waiting for response" },
        { timestamp: now - 3000, logStreamName: "s2", message: "ERROR: timeout on API call" },
        { timestamp: now - 2000, logStreamName: "s2", message: "ERROR: permission denied for resource" },
        { timestamp: now - 1000, logStreamName: "s3", message: "ERROR: connection reset by peer" },
      ],
    });

    const result = await logErrorInvestigationHandler({
      log_group_name: "/aws/lambda/api",
    }, ctx);

    expect(result.content).toContain("Error Investigation");
    expect(result.content).toContain("Events: 5");
    expect(result.content).toContain("Timeout");
    expect(result.content).toContain("ConnectionError");
    expect(result.content).toContain("PermissionDenied");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("validates log_group_name", async () => {
    const ctx = makeCtx();
    await expect(logErrorInvestigationHandler({}, ctx)).rejects.toThrow("Log group name");
  });

  it("throws noDataError when no errors found", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({ events: [] });
    await expect(logErrorInvestigationHandler({
      log_group_name: "/aws/lambda/api",
    }, ctx)).rejects.toThrow("No data found");
  });
});
