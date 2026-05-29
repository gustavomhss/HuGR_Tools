import { describe, it, expect, vi, afterEach } from "vitest";
import { dbEventLogHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeEventsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbEventLogHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns events with category distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({
      Events: [
        { Date: new Date("2026-01-15T10:00:00Z"), SourceIdentifier: "prod-db", SourceType: "db-instance", EventCategories: ["availability"], Message: "DB instance started" },
        { Date: new Date("2026-01-15T09:00:00Z"), SourceIdentifier: "prod-db", SourceType: "db-instance", EventCategories: ["backup"], Message: "Automated backup completed" },
      ],
    });

    const result = await dbEventLogHandler({}, ctx);
    expect(result.content).toContain("availability: 1");
    expect(result.content).toContain("backup: 1");
    expect(result.content).toContain("prod-db");
  });

  it("throws noDataError when no events", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({ Events: [] });
    await expect(dbEventLogHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
