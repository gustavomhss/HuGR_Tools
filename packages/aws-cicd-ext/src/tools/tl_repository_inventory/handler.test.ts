import { describe, it, expect, vi, afterEach } from "vitest";
import { repositoryInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-codecommit", () => ({
  CodeCommitClient: vi.fn(function() {}),
  ListRepositoriesCommand: vi.fn(function() {}),
  GetRepositoryCommand: vi.fn(function() {}),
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

describe("repositoryInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("lists all repositories", async () => {
    const ctx = makeCtx();
    ctx.provider.codecommit.send.mockResolvedValueOnce({
      repositories: [
        { repositoryName: "api-service", repositoryId: "repo-001" },
        { repositoryName: "web-frontend", repositoryId: "repo-002" },
      ],
    });

    const result = await repositoryInventoryHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("api-service");
    expect(result.content).toContain("web-frontend");
    expect(result.content).toContain("2 repositories");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("returns detailed info for specific repository", async () => {
    const ctx = makeCtx();
    ctx.provider.codecommit.send.mockResolvedValueOnce({
      repositoryMetadata: {
        repositoryName: "api-service",
        Arn: "arn:aws:codecommit:us-east-1:123:api-service",
        repositoryDescription: "Main API service",
        defaultBranch: "main",
        cloneUrlHttp: "https://git-codecommit.us-east-1.amazonaws.com/v1/repos/api-service",
        cloneUrlSsh: "ssh://git-codecommit.us-east-1.amazonaws.com/v1/repos/api-service",
        creationDate: new Date("2025-06-01"),
        lastModifiedDate: new Date("2026-03-20"),
      },
    });

    const result = await repositoryInventoryHandler({ repository_name: "api-service" }, ctx);
    expect(result.content).toContain("api-service");
    expect(result.content).toContain("Main API service");
    expect(result.content).toContain("main");
  });

  it("throws noDataError when no repositories", async () => {
    const ctx = makeCtx();
    ctx.provider.codecommit.send.mockResolvedValueOnce({ repositories: [] });
    await expect(repositoryInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws noDataError when specific repo not found", async () => {
    const ctx = makeCtx();
    ctx.provider.codecommit.send.mockResolvedValueOnce({ repositoryMetadata: undefined });
    await expect(repositoryInventoryHandler({ repository_name: "missing" }, ctx)).rejects.toThrow("No data found");
  });
});
