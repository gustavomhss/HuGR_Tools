import { describe, it, expect, vi, afterEach } from "vitest";
import { dbLogFilesHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBLogFilesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbLogFilesHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns log files list", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({
      DescribeDBLogFiles: [
        { LogFileName: "error/postgresql.log.2026-01-15-10", Size: 10240, LastWritten: Date.now() },
        { LogFileName: "error/postgresql.log.2026-01-15-09", Size: 8192, LastWritten: Date.now() - 3600000 },
      ],
    });

    const result = await dbLogFilesHandler({ db_instance_id: "prod-db" }, ctx);
    expect(result.content).toContain("postgresql.log");
    expect(result.content).toContain("error: 2");
  });

  it("throws on missing db_instance_id", async () => {
    const ctx = makeCtx();
    await expect(dbLogFilesHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no log files", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({ DescribeDBLogFiles: [] });
    await expect(dbLogFilesHandler({ db_instance_id: "no-logs" }, ctx)).rejects.toThrow("No data found");
  });
});
