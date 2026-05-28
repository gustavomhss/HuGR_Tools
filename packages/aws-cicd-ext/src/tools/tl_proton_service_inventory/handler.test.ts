import { describe, it, expect, vi, afterEach } from "vitest";
import { protonServiceInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-proton", () => ({
  ProtonClient: vi.fn(function() {}),
  ListServicesCommand: vi.fn(function() {}),
  GetServiceCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      codedeploy: { send: vi.fn() },
      codecommit: { send: vi.fn() },
      codeartifact: { send: vi.fn() },
      proton: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
    clock: { now: () => new Date() },
  } as any;
}

describe("protonServiceInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("lists all services", async () => {
    const ctx = makeCtx();
    ctx.provider.proton.send.mockResolvedValueOnce({
      services: [
        {
          name: "api-service",
          status: "ACTIVE",
          templateName: "fargate-svc",
          createdAt: new Date("2025-06-01"),
        },
        {
          name: "worker-service",
          status: "ACTIVE",
          templateName: "lambda-svc",
          createdAt: new Date("2025-07-01"),
        },
      ],
    });

    const result = await protonServiceInventoryHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("api-service");
    expect(result.content).toContain("worker-service");
    expect(result.content).toContain("2 services");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("returns detailed info for specific service", async () => {
    const ctx = makeCtx();
    ctx.provider.proton.send.mockResolvedValueOnce({
      service: {
        name: "api-service",
        status: "ACTIVE",
        templateName: "fargate-svc",
        arn: "arn:aws:proton:us-east-1:123:service/api-service",
        description: "Main API service",
        repositoryConnectionArn: "arn:aws:codestar:us-east-1:123:connection/abc",
        branchName: "main",
        createdAt: new Date("2025-06-01"),
        lastModifiedAt: new Date("2026-03-20"),
        pipeline: { deploymentStatus: "SUCCEEDED" },
      },
    });

    const result = await protonServiceInventoryHandler({ service_name: "api-service" }, ctx);
    expect(result.content).toContain("api-service");
    expect(result.content).toContain("Main API service");
    expect(result.content).toContain("Pipeline Status: SUCCEEDED");
    expect(result.content).toContain("main");
  });

  it("throws noDataError when no services", async () => {
    const ctx = makeCtx();
    ctx.provider.proton.send.mockResolvedValueOnce({ services: [] });
    await expect(protonServiceInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws noDataError when specific service not found", async () => {
    const ctx = makeCtx();
    ctx.provider.proton.send.mockResolvedValueOnce({ service: undefined });
    await expect(protonServiceInventoryHandler({ service_name: "missing" }, ctx)).rejects.toThrow("No data found");
  });
});
