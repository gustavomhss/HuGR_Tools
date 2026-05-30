import { describe, it, expect, vi, afterEach } from "vitest";
import { eventbridgeBusOverviewHandler } from "./handler.js";
vi.mock("@aws-sdk/client-eventbridge", () => ({ EventBridgeClient: vi.fn(function() {}), ListEventBusesCommand: vi.fn(function() {}), ListRulesCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { eventbridge: { send: vi.fn() }, sfn: { send: vi.fn() }, sns: { send: vi.fn() }, sqs: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("eventbridgeBusOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns bus overview", async () => {
    const ctx = makeCtx();
    ctx.provider.eventbridge.send
      .mockResolvedValueOnce({ EventBuses: [{ Name: "default", Arn: "arn:bus" }] })
      .mockResolvedValueOnce({ Rules: [{ Name: "rule-1", State: "ENABLED" }, { Name: "rule-2", State: "ENABLED" }] });
    const r = await eventbridgeBusOverviewHandler({}, ctx);
    expect(r.content).toContain("default");
    expect(r.content).toContain("2 rules");
  });
  it("throws noDataError when empty", async () => {
    const ctx = makeCtx();
    ctx.provider.eventbridge.send.mockResolvedValueOnce({ EventBuses: [] });
    await expect(eventbridgeBusOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when eventbridge API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.eventbridge.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(eventbridgeBusOverviewHandler({}, ctx)).rejects.toThrow();
  });
});
