import { describe, it, expect, vi, afterEach } from "vitest";
import { ssmParameterExplorerHandler } from "./handler.js";
vi.mock("@aws-sdk/client-ssm", () => ({ SSMClient: vi.fn(function() {}), DescribeParametersCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { codepipeline: { send: vi.fn() }, codebuild: { send: vi.fn() }, ecr: { send: vi.fn() }, ssm: { send: vi.fn() }, autoscaling: { send: vi.fn() }, xray: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("ssmParameterExplorerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns parameters", async () => {
    const ctx = makeCtx();
    ctx.provider.ssm.send.mockResolvedValueOnce({ Parameters: [{ Name: "/prod/db/password", Type: "SecureString", Version: 3 }] });
    const r = await ssmParameterExplorerHandler({}, ctx);
    expect(r.content).toContain("/prod/db/password");
    expect(r.content).toContain("SecureString");
  });
});
