import { describe, it, expect, vi, afterEach } from "vitest";
import { eventbridgeReplayStatusHandler } from "./handler.js";
vi.mock("@aws-sdk/client-eventbridge", () => ({ EventBridgeClient: vi.fn(function() {}), ListReplaysCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { eventbridge: { send: vi.fn() }, sfn: { send: vi.fn() }, sns: { send: vi.fn() }, sqs: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("eventbridgeReplayStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns replay status", async () => {
    const ctx = makeCtx();
    ctx.provider.eventbridge.send.mockResolvedValueOnce({ Replays: [{ ReplayName: "replay-1", State: "COMPLETED" }] });
    const r = await eventbridgeReplayStatusHandler({}, ctx);
    expect(r.content).toContain("replay-1");
    expect(r.content).toContain("COMPLETED");
  });
});
