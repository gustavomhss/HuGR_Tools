import { describe, it, expect, vi, afterEach } from "vitest";
import { accessPointAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-efs", () => ({
  EFSClient: vi.fn(function() {}),
  DescribeAccessPointsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { efs: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("accessPointAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns access point audit results", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({
      AccessPoints: [
        {
          AccessPointId: "fsap-001",
          FileSystemId: "fs-001",
          LifeCycleState: "available",
          RootDirectory: { Path: "/data/app1", CreationInfo: { Permissions: "755" } },
          PosixUser: { Uid: 1000, Gid: 1000 },
        },
        {
          AccessPointId: "fsap-002",
          FileSystemId: "fs-001",
          LifeCycleState: "available",
          RootDirectory: { Path: "/" },
          PosixUser: {},
        },
      ],
    });

    const result = await accessPointAuditHandler({}, ctx);
    expect(result.content).toContain("fsap-001");
    expect(result.content).toContain("fsap-002");
    expect(result.content).toContain("Findings");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no access points found", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({ AccessPoints: [] });
    await expect(accessPointAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
