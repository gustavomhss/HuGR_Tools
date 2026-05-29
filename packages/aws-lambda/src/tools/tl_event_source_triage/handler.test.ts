import { describe, it, expect, vi, afterEach } from "vitest";
import { eventSourceTriageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListEventSourceMappingsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("eventSourceTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted event source mappings", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({
      EventSourceMappings: [
        { UUID: "abc12345-6789", EventSourceArn: "arn:aws:sqs:us-east-1:123:queue1", FunctionArn: "arn:aws:lambda:us-east-1:123:function:my-func", State: "Enabled", BatchSize: 10, LastProcessingResult: "OK" },
        { UUID: "def12345-6789", EventSourceArn: "arn:aws:kinesis:us-east-1:123:stream/s1", FunctionArn: "arn:aws:lambda:us-east-1:123:function:kinesis-func", State: "Disabled", BatchSize: 100, LastProcessingResult: "PROBLEM: Function error", ParallelizationFactor: 5 },
      ],
    });

    const result = await eventSourceTriageHandler({}, ctx);
    expect(result.content).toContain("sqs");
    expect(result.content).toContain("kinesis");
    expect(result.content).toContain("WARNING");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no mappings found", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({ EventSourceMappings: [] });

    await expect(eventSourceTriageHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by function name", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({
      EventSourceMappings: [
        { UUID: "abc-123", EventSourceArn: "arn:aws:sqs:us-east-1:123:q", FunctionArn: "arn:aws:lambda:us-east-1:123:function:f", State: "Enabled", BatchSize: 10, LastProcessingResult: "OK" },
      ],
    });

    const result = await eventSourceTriageHandler({ function_name: "my-func" }, ctx);
    expect(result.content).toContain("1");
  });
});
