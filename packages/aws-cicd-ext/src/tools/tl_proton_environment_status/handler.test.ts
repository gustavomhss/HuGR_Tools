import { describe, it, expect, vi, afterEach } from "vitest";
import { protonEnvironmentStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-proton", () => ({
  ProtonClient: vi.fn(function() {}),
  ListEnvironmentsCommand: vi.fn(function() {}),
  GetEnvironmentCommand: vi.fn(function() {}),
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

describe("protonEnvironmentStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("lists all environments", async () => {
    const ctx = makeCtx();
    ctx.provider.proton.send.mockResolvedValueOnce({
      environments: [
        {
          name: "prod",
          deploymentStatus: "SUCCEEDED",
          templateName: "fargate-env",
          templateMajorVersion: "1",
          lastDeploymentAttemptedAt: new Date("2026-03-20"),
        },
        {
          name: "staging",
          deploymentStatus: "IN_PROGRESS",
          templateName: "fargate-env",
          templateMajorVersion: "1",
        },
      ],
    });

    const result = await protonEnvironmentStatusHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("prod");
    expect(result.content).toContain("staging");
    expect(result.content).toContain("SUCCEEDED");
    expect(result.content).toContain("IN_PROGRESS");
    expect(result.content).toContain("2 environments");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("returns detailed info for specific environment", async () => {
    const ctx = makeCtx();
    ctx.provider.proton.send.mockResolvedValueOnce({
      environment: {
        name: "prod",
        deploymentStatus: "SUCCEEDED",
        templateName: "fargate-env",
        templateMajorVersion: "1",
        templateMinorVersion: "3",
        arn: "arn:aws:proton:us-east-1:123:environment/prod",
        description: "Production environment",
        protonServiceRoleArn: "arn:aws:iam::123:role/proton-role",
        createdAt: new Date("2025-06-01"),
        lastDeploymentAttemptedAt: new Date("2026-03-20"),
      },
    });

    const result = await protonEnvironmentStatusHandler({ environment_name: "prod" }, ctx);
    expect(result.content).toContain("prod");
    expect(result.content).toContain("fargate-env v1.3");
    expect(result.content).toContain("Production environment");
  });

  it("throws noDataError when no environments", async () => {
    const ctx = makeCtx();
    ctx.provider.proton.send.mockResolvedValueOnce({ environments: [] });
    await expect(protonEnvironmentStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws noDataError when specific environment not found", async () => {
    const ctx = makeCtx();
    ctx.provider.proton.send.mockResolvedValueOnce({ environment: undefined });
    await expect(protonEnvironmentStatusHandler({ environment_name: "missing" }, ctx)).rejects.toThrow("No data found");
  });
});
