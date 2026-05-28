import { describe, it, expect, vi, afterEach } from "vitest";
import { athenaWorkgroupUsageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-athena", () => ({
  AthenaClient: vi.fn(function() {}),
  ListWorkGroupsCommand: vi.fn(function() {}),
  GetWorkGroupCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("athenaWorkgroupUsageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted workgroup usage with cost warnings", async () => {
    const ctx = makeCtx();
    ctx.provider.athena.send
      .mockResolvedValueOnce({
        WorkGroups: [
          { Name: "primary", State: "ENABLED", EngineVersion: { EffectiveEngineVersion: "Athena engine version 3" } },
          { Name: "analytics", State: "ENABLED", EngineVersion: { EffectiveEngineVersion: "Athena engine version 3" } },
        ],
      })
      .mockResolvedValueOnce({
        WorkGroup: { Name: "primary", Configuration: { ResultConfiguration: { OutputLocation: "s3://athena-results/" }, BytesScannedCutoffPerQuery: 10737418240, EnforceWorkGroupConfiguration: true } },
      })
      .mockResolvedValueOnce({
        WorkGroup: { Name: "analytics", Configuration: { ResultConfiguration: { OutputLocation: "s3://analytics-results/" }, EnforceWorkGroupConfiguration: false } },
      });

    const result = await athenaWorkgroupUsageHandler({}, ctx);
    expect(result.content).toContain("primary");
    expect(result.content).toContain("analytics");
    expect(result.content).toContain("WARNING");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no workgroups", async () => {
    const ctx = makeCtx();
    ctx.provider.athena.send.mockResolvedValueOnce({ WorkGroups: [] });

    await expect(athenaWorkgroupUsageHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("handles detail fetch failures gracefully", async () => {
    const ctx = makeCtx();
    ctx.provider.athena.send
      .mockResolvedValueOnce({
        WorkGroups: [{ Name: "primary", State: "ENABLED", EngineVersion: { EffectiveEngineVersion: "Athena engine version 3" } }],
      })
      .mockRejectedValueOnce(new Error("AccessDenied"));

    const result = await athenaWorkgroupUsageHandler({}, ctx);
    expect(result.content).toContain("primary");
  });
});
