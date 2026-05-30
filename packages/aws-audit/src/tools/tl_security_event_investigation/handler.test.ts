import { describe, it, expect, vi, afterEach } from "vitest";
import { securityEventInvestigationHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudtrail", () => ({
  CloudTrailClient: vi.fn(function () {}),
  LookupEventsCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return { provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("securityEventInvestigationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns events for investigation", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send.mockResolvedValueOnce({
      Events: [{
        EventTime: new Date("2026-01-01"), EventName: "ConsoleLogin", Username: "admin",
        CloudTrailEvent: JSON.stringify({ sourceIPAddress: "1.2.3.4", errorCode: "" }),
      }],
    });
    const result = await securityEventInvestigationHandler({ event_name: "ConsoleLogin" }, ctx);
    expect(result.content).toContain("ConsoleLogin");
    expect(result.content).toContain("admin");
  });

  it("throws when no events found", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send.mockResolvedValueOnce({ Events: [] });
    await expect(securityEventInvestigationHandler({ event_name: "DeleteTrail" }, ctx)).rejects.toThrow("No data found");
  });

  it("throws when cloudtrail API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send.mockRejectedValueOnce(new Error("Config service error"));
    await expect(securityEventInvestigationHandler({ event_name: "ConsoleLogin" }, ctx)).rejects.toThrow();
  });
});
