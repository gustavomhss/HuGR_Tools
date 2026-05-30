import { describe, it, expect, vi, afterEach } from "vitest";
import { guarddutyDetectorStatusHandler } from "./handler.js";
vi.mock("@aws-sdk/client-guardduty", () => ({ GuardDutyClient: vi.fn(function () {}), ListDetectorsCommand: vi.fn(function () {}), GetDetectorCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("guarddutyDetectorStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns detector status", async () => {
    const ctx = makeCtx();
    ctx.provider.guardduty.send.mockResolvedValueOnce({ DetectorIds: ["abc123"] }).mockResolvedValueOnce({ Status: "ENABLED", FindingPublishingFrequency: "FIFTEEN_MINUTES", CreatedAt: "2026-01-01", Features: [{ Name: "S3_DATA_EVENTS", Status: "ENABLED" }] });
    const result = await guarddutyDetectorStatusHandler({}, ctx);
    expect(result.content).toContain("abc123");
    expect(result.content).toContain("ENABLED");
  });
  it("throws when no detectors", async () => {
    const ctx = makeCtx();
    ctx.provider.guardduty.send.mockResolvedValueOnce({ DetectorIds: [] });
    await expect(guarddutyDetectorStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when guardduty API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.guardduty.send.mockRejectedValueOnce(new Error("Security API error"));
    await expect(guarddutyDetectorStatusHandler({}, ctx)).rejects.toThrow();
  });
});
