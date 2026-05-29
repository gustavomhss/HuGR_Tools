import { describe, it, expect, vi, afterEach } from "vitest";
import { glueCatalogAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-glue", () => ({
  GlueClient: vi.fn(function() {}),
  GetDatabasesCommand: vi.fn(function() {}),
  GetTablesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("glueCatalogAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("lists databases when no database_name provided", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send
      .mockResolvedValueOnce({
        DatabaseList: [
          { Name: "raw_db", LocationUri: "s3://my-bucket/raw/", CreateTime: new Date("2025-01-01"), Description: "Raw data" },
          { Name: "curated_db", LocationUri: "s3://my-bucket/curated/", CreateTime: new Date("2025-06-01") },
        ],
      })
      .mockResolvedValueOnce({ TableList: [{ Name: "t1" }] })
      .mockResolvedValueOnce({ TableList: [] });

    const result = await glueCatalogAuditHandler({}, ctx);
    expect(result.content).toContain("raw_db");
    expect(result.content).toContain("curated_db");
    expect(result.content).toContain("2 databases");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("lists tables when database_name provided", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send.mockResolvedValueOnce({
      TableList: [
        { Name: "events", TableType: "EXTERNAL_TABLE", StorageDescriptor: { Columns: [{ Name: "id" }, { Name: "ts" }], InputFormat: "org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat", Location: "s3://bucket/events/" }, PartitionKeys: [{ Name: "dt" }] },
        { Name: "users", TableType: "EXTERNAL_TABLE", StorageDescriptor: { Columns: [{ Name: "uid" }], InputFormat: "org.apache.hadoop.mapred.TextInputFormat", Location: "s3://bucket/users/" } },
      ],
    });

    const result = await glueCatalogAuditHandler({ database_name: "raw_db" }, ctx);
    expect(result.content).toContain("events");
    expect(result.content).toContain("users");
    expect(result.content).toContain("raw_db");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no databases", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send.mockResolvedValueOnce({ DatabaseList: [] });

    await expect(glueCatalogAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws noDataError when database has no tables", async () => {
    const ctx = makeCtx();
    ctx.provider.glue.send.mockResolvedValueOnce({ TableList: [] });

    await expect(glueCatalogAuditHandler({ database_name: "empty_db" }, ctx)).rejects.toThrow("No data found");
  });

  it("paginates GetDatabases via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const db = { Name: "db-pg", LocationUri: "s3://bucket/", CreateTime: new Date("2025-01-01"), Description: "" };
    // 10 pages of GetDatabases all returning NextToken (1 db per page = 10 dbs total)
    for (let i = 0; i < 10; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ DatabaseList: [db], NextToken: "more" });
    }
    // GetTables probe calls — one per database (10 dbs collected)
    for (let i = 0; i < 10; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ TableList: [] });
    }

    const result = await glueCatalogAuditHandler({}, ctx);
    // 10 GetDatabases pages + 10 GetTables probes
    expect(ctx.provider.glue.send).toHaveBeenCalledTimes(20);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("accepts cursor input and emits nextCursor for database listing", async () => {
    const ctx = makeCtx();
    const db = { Name: "db-cur", LocationUri: "s3://bucket/", CreateTime: new Date("2025-01-01"), Description: "" };
    // All 10 GetDatabases pages return NextToken
    for (let i = 0; i < 10; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ DatabaseList: [db], NextToken: "cursor-next" });
    }
    // GetTables probe for 10 dbs
    for (let i = 0; i < 10; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ TableList: [] });
    }

    const result = await glueCatalogAuditHandler({ cursor: "cursor-page-1" }, ctx);
    // 10 GetDatabases pages + 10 GetTables probes = 20 calls
    expect(ctx.provider.glue.send).toHaveBeenCalledTimes(20);
    expect(result.pagination?.hasMore).toBe(true);
    expect(result.pagination?.nextCursor).toBe("cursor-next");
    expect(result.hints.some(h => h.includes("cursor"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const db = { Name: "db-env", LocationUri: "s3://bucket/", CreateTime: new Date("2025-01-01"), Description: "" };
    for (let i = 0; i < 2; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ DatabaseList: [db], NextToken: "more" });
    }
    for (let i = 0; i < 2; i++) {
      ctx.provider.glue.send.mockResolvedValueOnce({ TableList: [] });
    }

    await glueCatalogAuditHandler({}, ctx);
    // 2 GetDatabases pages + 2 GetTables probes
    expect(ctx.provider.glue.send).toHaveBeenCalledTimes(4);
  });
});
