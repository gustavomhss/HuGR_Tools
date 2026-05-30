import { describe, it, expect, vi, afterEach } from "vitest";
import { workflowExecutionTriageHandler } from "./handler.js";
vi.mock("@aws-sdk/client-sfn", () => ({ SFNClient: vi.fn(function() {}), ListExecutionsCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { eventbridge: { send: vi.fn() }, sfn: { send: vi.fn() }, sns: { send: vi.fn() }, sqs: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("workflowExecutionTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns failed executions", async () => {
    const ctx = makeCtx();
    ctx.provider.sfn.send.mockResolvedValueOnce({ executions: [{ name: "fail-001", status: "FAILED" }, { name: "fail-002", status: "TIMED_OUT" }] });
    const r = await workflowExecutionTriageHandler({ state_machine_arn: "arn:sfn:test" }, ctx);
    expect(r.content).toContain("FAILED");
    expect(r.content).toContain("TIMED_OUT");
  });
  it("throws on missing state_machine_arn", async () => {
    await expect(workflowExecutionTriageHandler({}, makeCtx())).rejects.toThrow();
  });

  it("throws when sfn API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sfn.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(workflowExecutionTriageHandler({ state_machine_arn: "arn:sfn:test" }, ctx)).rejects.toThrow();
  });
});
