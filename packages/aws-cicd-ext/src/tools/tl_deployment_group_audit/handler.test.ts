import { describe, it, expect, vi, afterEach } from "vitest";
import { deploymentGroupAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-codedeploy", () => ({
  CodeDeployClient: vi.fn(function() {}),
  ListDeploymentGroupsCommand: vi.fn(function() {}),
  GetDeploymentGroupCommand: vi.fn(function() {}),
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

describe("deploymentGroupAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted deployment group audit", async () => {
    const ctx = makeCtx();
    ctx.provider.codedeploy.send
      .mockResolvedValueOnce({
        deploymentGroups: ["prod-group"],
      })
      .mockResolvedValueOnce({
        deploymentGroupInfo: {
          deploymentGroupName: "prod-group",
          deploymentConfigName: "CodeDeployDefault.AllAtOnce",
          computePlatform: "Server",
          serviceRoleArn: "arn:aws:iam::123:role/deploy-role",
          autoRollbackConfiguration: { enabled: true, events: ["DEPLOYMENT_FAILURE"] },
          deploymentStyle: { deploymentType: "IN_PLACE", deploymentOption: "WITHOUT_TRAFFIC_CONTROL" },
          ec2TagFilters: [{ Key: "env", Value: "prod", Type: "KEY_AND_VALUE" }],
        },
      });

    const result = await deploymentGroupAuditHandler({ application_name: "my-app" }, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("prod-group");
    expect(result.content).toContain("AllAtOnce");
    expect(result.content).toContain("Auto Rollback: enabled");
    expect(result.content).toContain("IN_PLACE");
    expect(result.content).toContain("env=prod");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("fetches specific group when name provided", async () => {
    const ctx = makeCtx();
    ctx.provider.codedeploy.send.mockResolvedValueOnce({
      deploymentGroupInfo: {
        deploymentGroupName: "staging-group",
        computePlatform: "ECS",
        ecsServices: [{ clusterName: "main", serviceName: "api" }],
      },
    });

    const result = await deploymentGroupAuditHandler({ application_name: "my-app", deployment_group_name: "staging-group" }, ctx);
    expect(result.content).toContain("staging-group");
    expect(result.content).toContain("main/api");
  });

  it("throws on missing application_name", async () => {
    const ctx = makeCtx();
    await expect(deploymentGroupAuditHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no groups", async () => {
    const ctx = makeCtx();
    ctx.provider.codedeploy.send.mockResolvedValueOnce({ deploymentGroups: [] });
    await expect(deploymentGroupAuditHandler({ application_name: "empty" }, ctx)).rejects.toThrow("No data found");
  });
});
