import { describe, it, expect, vi, afterEach } from "vitest";
import { sagemakerEndpointHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-sagemaker", () => ({
  SageMakerClient: vi.fn(function () {}),
  ListEndpointsCommand: vi.fn(function () {}),
  DescribeEndpointCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { sagemaker: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("sagemakerEndpointHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns endpoint list with status distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      Endpoints: [
        { EndpointName: "ep-1", EndpointStatus: "InService", CreationTime: new Date("2026-01-01"), LastModifiedTime: new Date("2026-01-15") },
        { EndpointName: "ep-2", EndpointStatus: "InService", CreationTime: new Date("2026-02-01"), LastModifiedTime: new Date("2026-02-10") },
        { EndpointName: "ep-3", EndpointStatus: "Failed", CreationTime: new Date("2026-03-01"), LastModifiedTime: new Date("2026-03-01") },
      ],
    });

    const result = await sagemakerEndpointHealthHandler({}, ctx);
    expect(result.content).toContain("ep-1");
    expect(result.content).toContain("InService: 2");
    expect(result.content).toContain("Failed: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("returns detailed info for a specific endpoint", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      EndpointName: "my-endpoint",
      EndpointStatus: "InService",
      EndpointArn: "arn:aws:sagemaker:us-east-1:123456789:endpoint/my-endpoint",
      CreationTime: new Date("2026-01-01"),
      LastModifiedTime: new Date("2026-01-15"),
      ProductionVariants: [
        { VariantName: "primary", CurrentInstanceCount: 2, DesiredInstanceCount: 2, CurrentWeight: 1.0 },
      ],
    });

    const result = await sagemakerEndpointHealthHandler({ endpoint_name: "my-endpoint" }, ctx);
    expect(result.content).toContain("my-endpoint");
    expect(result.content).toContain("InService");
    expect(result.content).toContain("HEALTHY");
    expect(result.content).toContain("primary");
  });

  it("throws noDataError when no endpoints found", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({ Endpoints: [] });

    await expect(sagemakerEndpointHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("detects unhealthy endpoint with instance mismatch", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      EndpointName: "sick-endpoint",
      EndpointStatus: "InService",
      EndpointArn: "arn:aws:sagemaker:us-east-1:123:endpoint/sick-endpoint",
      CreationTime: new Date("2026-01-01"),
      LastModifiedTime: new Date("2026-01-15"),
      ProductionVariants: [
        { VariantName: "primary", CurrentInstanceCount: 1, DesiredInstanceCount: 3, CurrentWeight: 1.0 },
      ],
    });

    const result = await sagemakerEndpointHealthHandler({ endpoint_name: "sick-endpoint" }, ctx);
    expect(result.content).toContain("UNHEALTHY");
    expect(result.content).toContain("fewer instances than desired");
  });

  it("filters by status", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      Endpoints: [
        { EndpointName: "ep-fail", EndpointStatus: "Failed", CreationTime: new Date("2026-01-01"), LastModifiedTime: new Date("2026-01-01") },
      ],
    });

    const result = await sagemakerEndpointHealthHandler({ status_filter: "Failed" }, ctx);
    expect(result.content).toContain("ep-fail");
    expect(result.content).toContain("Failed");
  });
});
