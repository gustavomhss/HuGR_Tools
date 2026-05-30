import { describe, it, expect, vi, afterEach } from "vitest";
import { trailEventSelectorsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudtrail", () => ({
  CloudTrailClient: vi.fn(function () {}),
  GetEventSelectorsCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return { provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("trailEventSelectorsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns event selectors for trail", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send.mockResolvedValueOnce({
      EventSelectors: [{ ReadWriteType: "All", IncludeManagementEvents: true, DataResources: [] }],
    });
    const result = await trailEventSelectorsHandler({ trail_name: "my-trail" }, ctx);
    expect(result.content).toContain("All");
    expect(result.content).toContain("Management");
  });

  it("throws on missing trail_name", async () => {
    const ctx = makeCtx();
    await expect(trailEventSelectorsHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when cloudtrail API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send.mockRejectedValueOnce(new Error("Config service error"));
    await expect(trailEventSelectorsHandler({ trail_name: "my-trail" }, ctx)).rejects.toThrow();
  });
});
