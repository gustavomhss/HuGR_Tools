import { describe, it, expect, vi, afterEach } from "vitest";
import { sfnExecutionTimelineHandler } from "./handler.js";

vi.mock("@aws-sdk/client-sfn", () => ({
  SFNClient: vi.fn(function() {}),
  ListExecutionsCommand: vi.fn(function() {}),
  DescribeExecutionCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      eventbridge: { send: vi.fn() },
      sfn: { send: vi.fn() },
      sns: { send: vi.fn() },
      sqs: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("sfnExecutionTimelineHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns execution timeline", async () => {
    const ctx = makeCtx();
    ctx.provider.sfn.send
      .mockResolvedValueOnce({
        executions: [{
          executionArn: "arn:exec:1", name: "exec-001", status: "SUCCEEDED",
          startDate: new Date("2026-01-01T10:00:00Z"), stopDate: new Date("2026-01-01T10:05:00Z"),
        }],
      })
      .mockResolvedValueOnce({
        executionArn: "arn:exec:1", name: "exec-001", status: "SUCCEEDED",
        startDate: new Date("2026-01-01T10:00:00Z"), stopDate: new Date("2026-01-01T10:05:00Z"),
      });

    const result = await sfnExecutionTimelineHandler({ state_machine_arn: "arn:sfn:test" }, ctx);
    expect(result.content).toContain("exec-001");
    expect(result.content).toContain("SUCCEEDED");
  });

  it("throws on missing state_machine_arn", async () => {
    const ctx = makeCtx();
    await expect(sfnExecutionTimelineHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when sfn API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sfn.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(sfnExecutionTimelineHandler({ state_machine_arn: "arn:sfn:test" }, ctx)).rejects.toThrow();
  });
});
