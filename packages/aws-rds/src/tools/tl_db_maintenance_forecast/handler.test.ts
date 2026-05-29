import { describe, it, expect, vi, afterEach } from "vitest";
import { dbMaintenanceForecastHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribePendingMaintenanceActionsCommand: vi.fn(function() {}),
  DescribeDBInstancesCommand: vi.fn(function() {}),
  DescribeEventsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbMaintenanceForecastHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns maintenance forecast with pending actions", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        PendingMaintenanceActions: [{
          ResourceIdentifier: "arn:aws:rds:us-east-1:123:db:prod-db",
          PendingMaintenanceActionDetails: [{
            Action: "system-update", AutoAppliedAfterDate: new Date("2026-02-01"),
            OptInStatus: "next-maintenance", Description: "System update available",
          }],
        }],
      })
      .mockResolvedValueOnce({
        DBInstances: [
          { DBInstanceIdentifier: "prod-db", PreferredMaintenanceWindow: "sun:03:00-sun:04:00" },
        ],
      })
      .mockResolvedValueOnce({ Events: [] });

    const result = await dbMaintenanceForecastHandler({}, ctx);
    expect(result.content).toContain("system-update");
    expect(result.content).toContain("prod-db");
    expect(result.content).toContain("sun:03:00");
  });

  it("handles no pending maintenance", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({ PendingMaintenanceActions: [] })
      .mockResolvedValueOnce({ DBInstances: [{ DBInstanceIdentifier: "db-1", PreferredMaintenanceWindow: "mon:02:00-mon:03:00" }] })
      .mockResolvedValueOnce({ Events: [] });

    const result = await dbMaintenanceForecastHandler({}, ctx);
    expect(result.content).toContain("No pending maintenance");
  });
});
