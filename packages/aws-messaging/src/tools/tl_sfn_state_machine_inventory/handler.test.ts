import { describe, it, expect, vi, afterEach } from "vitest";
import { sfnStateMachineInventoryHandler } from "./handler.js";
vi.mock("@aws-sdk/client-sfn", () => ({ SFNClient: vi.fn(function() {}), ListStateMachinesCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { eventbridge: { send: vi.fn() }, sfn: { send: vi.fn() }, sns: { send: vi.fn() }, sqs: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("sfnStateMachineInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.sfn.send.mockResolvedValueOnce({ stateMachines: [{ name: "my-workflow", type: "STANDARD" }] });
    const r = await sfnStateMachineInventoryHandler({}, ctx);
    expect(r.content).toContain("my-workflow");
    expect(r.content).toContain("STANDARD");
  });
  it("throws noDataError when empty", async () => {
    const ctx = makeCtx();
    ctx.provider.sfn.send.mockResolvedValueOnce({ stateMachines: [] });
    await expect(sfnStateMachineInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when sfn API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sfn.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(sfnStateMachineInventoryHandler({}, ctx)).rejects.toThrow();
  });
});
