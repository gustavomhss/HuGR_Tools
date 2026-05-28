import { describe, it, expect, vi, afterEach } from "vitest";
import { deploymentHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-codedeploy", () => ({
  CodeDeployClient: vi.fn(function() {}),
  ListDeploymentsCommand: vi.fn(function() {}),
  GetDeploymentCommand: vi.fn(function() {}),
  BatchGetDeploymentInstancesCommand: vi.fn(function() {}),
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

describe("deploymentHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted deployment health", async () => {
    const ctx = makeCtx();
    ctx.provider.codedeploy.send
      .mockResolvedValueOnce({
        deployments: ["d-ABC123"],
      })
      .mockResolvedValueOnce({
        deploymentInfo: {
          deploymentId: "d-ABC123",
          status: "Succeeded",
          deploymentGroupName: "prod",
          creator: "user",
          createTime: new Date("2026-01-01"),
          completeTime: new Date("2026-01-01"),
          description: "Release v1.0",
          deploymentOverview: {
            Succeeded: 3,
            Failed: 0,
            InProgress: 0,
            Skipped: 0,
            Pending: 0,
          },
        },
      });

    const result = await deploymentHealthHandler({ application_name: "my-app" }, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("d-ABC123");
    expect(result.content).toContain("Succeeded");
    expect(result.content).toContain("prod");
    expect(result.content).toContain("OK:3");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("fetches specific deployment when ID provided", async () => {
    const ctx = makeCtx();
    ctx.provider.codedeploy.send.mockResolvedValueOnce({
      deploymentInfo: {
        deploymentId: "d-SPECIFIC",
        status: "InProgress",
        deploymentGroupName: "staging",
        deploymentOverview: { Succeeded: 1, Failed: 0, InProgress: 2, Skipped: 0, Pending: 0 },
      },
    });

    const result = await deploymentHealthHandler({ application_name: "my-app", deployment_id: "d-SPECIFIC" }, ctx);
    expect(result.content).toContain("d-SPECIFIC");
    expect(result.content).toContain("InProgress");
  });

  it("throws on missing application_name", async () => {
    const ctx = makeCtx();
    await expect(deploymentHealthHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no deployments", async () => {
    const ctx = makeCtx();
    ctx.provider.codedeploy.send.mockResolvedValueOnce({ deployments: [] });
    await expect(deploymentHealthHandler({ application_name: "empty" }, ctx)).rejects.toThrow("No data found");
  });
});
