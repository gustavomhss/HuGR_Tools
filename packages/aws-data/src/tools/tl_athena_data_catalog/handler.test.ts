import { describe, it, expect, vi, afterEach } from "vitest";
import { athenaDataCatalogHandler } from "./handler.js";

vi.mock("@aws-sdk/client-athena", () => ({
  AthenaClient: vi.fn(function() {}),
  ListDataCatalogsCommand: vi.fn(function() {}),
  GetDataCatalogCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("athenaDataCatalogHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted catalog list with types", async () => {
    const ctx = makeCtx();
    ctx.provider.athena.send
      .mockResolvedValueOnce({
        DataCatalogsSummary: [
          { CatalogName: "AwsDataCatalog", Type: "GLUE", Status: "CREATE_COMPLETE" },
          { CatalogName: "my-hive-connector", Type: "HIVE", Status: "CREATE_COMPLETE" },
        ],
      })
      .mockResolvedValueOnce({
        DataCatalog: { Name: "AwsDataCatalog", Type: "GLUE", Description: "Default AWS Glue Data Catalog" },
      })
      .mockResolvedValueOnce({
        DataCatalog: { Name: "my-hive-connector", Type: "HIVE", Description: "External Hive metastore" },
      });

    const result = await athenaDataCatalogHandler({}, ctx);
    expect(result.content).toContain("AwsDataCatalog");
    expect(result.content).toContain("my-hive-connector");
    expect(result.content).toContain("GLUE: 1");
    expect(result.content).toContain("federated");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no catalogs", async () => {
    const ctx = makeCtx();
    ctx.provider.athena.send.mockResolvedValueOnce({ DataCatalogsSummary: [] });

    await expect(athenaDataCatalogHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("handles detail fetch failures gracefully", async () => {
    const ctx = makeCtx();
    ctx.provider.athena.send
      .mockResolvedValueOnce({
        DataCatalogsSummary: [{ CatalogName: "AwsDataCatalog", Type: "GLUE", Status: "CREATE_COMPLETE" }],
      })
      .mockRejectedValueOnce(new Error("AccessDenied"));

    const result = await athenaDataCatalogHandler({}, ctx);
    expect(result.content).toContain("AwsDataCatalog");
  });
});
