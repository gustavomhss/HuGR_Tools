import { describe, it, expect, vi, afterEach } from "vitest";
import { macieFindingSummaryHandler } from "./handler.js";
vi.mock("@aws-sdk/client-macie2", () => ({ Macie2Client: vi.fn(function () {}), ListFindingsCommand: vi.fn(function () {}), GetFindingStatisticsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { detective: { send: vi.fn() }, fms: { send: vi.fn() }, macie: { send: vi.fn() }, sso: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("macieFindingSummaryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns finding statistics and IDs", async () => {
    const ctx = makeCtx();
    ctx.provider.macie.send
      .mockResolvedValueOnce({ countsByGroup: [{ groupKey: "High", count: 3 }, { groupKey: "Medium", count: 7 }] })
      .mockResolvedValueOnce({ findingIds: ["f1", "f2", "f3"] });
    const result = await macieFindingSummaryHandler({}, ctx);
    expect(result.content).toContain("Macie Finding Summary");
    expect(result.content).toContain("High");
    expect(result.content).toContain("3");
    expect(result.hints.length).toBeGreaterThan(0);
  });
  it("throws noDataError when no findings exist", async () => {
    const ctx = makeCtx();
    ctx.provider.macie.send
      .mockResolvedValueOnce({ countsByGroup: [] })
      .mockResolvedValueOnce({ findingIds: [] });
    await expect(macieFindingSummaryHandler({}, ctx)).rejects.toThrow("No data found");
  });
  it("respects severity filter", async () => {
    const ctx = makeCtx();
    ctx.provider.macie.send
      .mockResolvedValueOnce({ countsByGroup: [{ groupKey: "High", count: 5 }] })
      .mockResolvedValueOnce({ findingIds: ["f1"] });
    const result = await macieFindingSummaryHandler({ severity: "high" }, ctx);
    expect(result.content).toContain("severity >= High");
  });
});
