import { describe, it, expect, vi, afterEach } from "vitest";
import { detectiveFindingGroupsHandler } from "./handler.js";
vi.mock("@aws-sdk/client-detective", () => ({ DetectiveClient: vi.fn(function () {}), ListIndicatorsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { detective: { send: vi.fn() }, fms: { send: vi.fn() }, macie: { send: vi.fn() }, sso: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("detectiveFindingGroupsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns indicators for an entity", async () => {
    const ctx = makeCtx();
    ctx.provider.detective.send.mockResolvedValueOnce({ Indicators: [
      { IndicatorType: "TTP_OBSERVED", IndicatorDetail: { TTPsObservedDetail: { Tactic: "InitialAccess", Technique: "ConsoleLogin" } } },
      { IndicatorType: "IMPOSSIBLE_TRAVEL", IndicatorDetail: { ImpossibleTravelDetail: { StartingIpAddress: "1.2.3.4" } } },
    ] });
    const result = await detectiveFindingGroupsHandler({ graph_arn: "arn:aws:detective:us-east-1:123:graph/abc", entity_arn: "arn:aws:iam::123:role/SuspiciousRole" }, ctx);
    expect(result.content).toContain("Detective Indicators");
    expect(result.content).toContain("TTP_OBSERVED");
    expect(result.content).toContain("IMPOSSIBLE_TRAVEL");
  });
  it("throws on missing graph_arn", async () => {
    const ctx = makeCtx();
    await expect(detectiveFindingGroupsHandler({ entity_arn: "arn:test" }, ctx)).rejects.toThrow();
  });
  it("throws on missing entity_arn", async () => {
    const ctx = makeCtx();
    await expect(detectiveFindingGroupsHandler({ graph_arn: "arn:test" }, ctx)).rejects.toThrow();
  });
  it("throws noDataError when no indicators", async () => {
    const ctx = makeCtx();
    ctx.provider.detective.send.mockResolvedValueOnce({ Indicators: [] });
    await expect(detectiveFindingGroupsHandler({ graph_arn: "arn:test", entity_arn: "arn:entity" }, ctx)).rejects.toThrow("No data found");
  });
});
