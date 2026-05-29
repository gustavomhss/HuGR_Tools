import { describe, it, expect, vi, afterEach } from "vitest";
import { ecsTaskDefinitionInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ecs", () => ({
  ECSClient: vi.fn(function() {}),
  ListTaskDefinitionsCommand: vi.fn(function() {}),
  DescribeTaskDefinitionCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      ecs: { send: vi.fn() },
      eks: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("ecsTaskDefinitionInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns task definition inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({ taskDefinitionArns: ["arn:td/api:5"] })
      .mockResolvedValueOnce({
        taskDefinition: {
          family: "api", revision: 5, cpu: "256", memory: "512",
          networkMode: "awsvpc", requiresCompatibilities: ["FARGATE"],
          containerDefinitions: [
            { name: "app", image: "123.dkr.ecr.us-east-1.amazonaws.com/api:v1", cpu: 256, memory: 512, essential: true, portMappings: [{ containerPort: 8080, protocol: "tcp" }] },
          ],
        },
      });

    const result = await ecsTaskDefinitionInventoryHandler({}, ctx);
    expect(result.content).toContain("api:5");
    expect(result.content).toContain("FARGATE");
    expect(result.content).toContain("8080/tcp");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no task definitions", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send.mockResolvedValueOnce({ taskDefinitionArns: [] });

    await expect(ecsTaskDefinitionInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by family", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({ taskDefinitionArns: ["arn:td/web:3"] })
      .mockResolvedValueOnce({
        taskDefinition: {
          family: "web", revision: 3, cpu: "512", memory: "1024",
          networkMode: "awsvpc", requiresCompatibilities: ["FARGATE"],
          containerDefinitions: [{ name: "web", image: "nginx:latest", essential: true }],
        },
      });

    const result = await ecsTaskDefinitionInventoryHandler({ family: "web" }, ctx);
    expect(result.content).toContain("web:3");
  });

  it("paginates ListTaskDefinitions via nextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    // 10 pages each returning nextToken
    for (let i = 0; i < 10; i++) {
      ctx.provider.ecs.send.mockResolvedValueOnce({ taskDefinitionArns: [`arn:td/svc:${i}`], nextToken: "more" });
    }
    // DescribeTaskDefinition calls — one for each of the up-to-maxResults ARNs collected
    const td = { family: "svc", revision: 0, cpu: "256", memory: "512", networkMode: "awsvpc", requiresCompatibilities: ["FARGATE"], containerDefinitions: [] };
    for (let i = 0; i < 10; i++) {
      ctx.provider.ecs.send.mockResolvedValueOnce({ taskDefinition: td });
    }

    const result = await ecsTaskDefinitionInventoryHandler({}, ctx);
    // At least 10 list calls + at least 1 describe
    expect(ctx.provider.ecs.send.mock.calls.length).toBeGreaterThanOrEqual(11);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    for (let i = 0; i < 2; i++) {
      ctx.provider.ecs.send.mockResolvedValueOnce({ taskDefinitionArns: [`arn:td/svc:${i}`], nextToken: "more" });
    }
    const td = { family: "svc", revision: 0, cpu: "256", memory: "512", networkMode: "awsvpc", requiresCompatibilities: ["FARGATE"], containerDefinitions: [] };
    for (let i = 0; i < 2; i++) {
      ctx.provider.ecs.send.mockResolvedValueOnce({ taskDefinition: td });
    }

    await ecsTaskDefinitionInventoryHandler({}, ctx);
    // 2 list calls + 2 describe calls
    expect(ctx.provider.ecs.send).toHaveBeenCalledTimes(4);
  });
});
