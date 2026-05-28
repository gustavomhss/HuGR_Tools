import { describe, it, expect, vi, afterEach } from "vitest";
import { glueCrawlerStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-glue", () => ({
  GlueClient: vi.fn(function() {}),
  GetCrawlersCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("glueCrawlerStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted crawler status", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send.mockResolvedValueOnce({
      Crawlers: [
        { Name: "s3-crawler", State: "READY", DatabaseName: "raw_db", Schedule: { ScheduleExpression: "cron(0 */6 * * ? *)" }, LastCrawl: { Status: "SUCCEEDED", Summary: { TablesCreated: 5, TablesUpdated: 2 } } },
        { Name: "rds-crawler", State: "RUNNING", DatabaseName: "rds_db", LastCrawl: { Status: "FAILED", Summary: { TablesCreated: 0, TablesUpdated: 0 } } },
      ],
    });

    const result = await glueCrawlerStatusHandler({}, ctx);
    expect(result.content).toContain("s3-crawler");
    expect(result.content).toContain("rds-crawler");
    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("READY: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no crawlers", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send.mockResolvedValueOnce({ Crawlers: [] });

    await expect(glueCrawlerStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by name", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send.mockResolvedValueOnce({
      Crawlers: [
        { Name: "s3-crawler", State: "READY", DatabaseName: "db1" },
        { Name: "rds-crawler", State: "READY", DatabaseName: "db2" },
      ],
    });

    const result = await glueCrawlerStatusHandler({ name_filter: "s3" }, ctx);
    expect(result.content).toContain("s3-crawler");
    expect(result.content).not.toContain("rds-crawler");
  });
});
