import { describe, it, expect, vi, afterEach } from "vitest";
import { ecrRepositoryOverviewHandler } from "./handler.js";
vi.mock("@aws-sdk/client-ecr", () => ({ ECRClient: vi.fn(function() {}), DescribeRepositoriesCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { codepipeline: { send: vi.fn() }, codebuild: { send: vi.fn() }, ecr: { send: vi.fn() }, ssm: { send: vi.fn() }, autoscaling: { send: vi.fn() }, xray: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("ecrRepositoryOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns repo overview", async () => {
    const ctx = makeCtx();
    ctx.provider.ecr.send.mockResolvedValueOnce({ repositories: [{ repositoryName: "my-app", imageTagMutability: "IMMUTABLE", imageScanningConfiguration: { scanOnPush: true } }] });
    const r = await ecrRepositoryOverviewHandler({}, ctx);
    expect(r.content).toContain("my-app");
    expect(r.content).toContain("IMMUTABLE");
  });
  it("throws noDataError when empty", async () => {
    const ctx = makeCtx();
    ctx.provider.ecr.send.mockResolvedValueOnce({ repositories: [] });
    await expect(ecrRepositoryOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when ecr API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.ecr.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(ecrRepositoryOverviewHandler({}, ctx)).rejects.toThrow();
  });
});
