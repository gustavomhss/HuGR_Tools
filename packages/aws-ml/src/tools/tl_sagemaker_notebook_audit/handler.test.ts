import { describe, it, expect, vi, afterEach } from "vitest";
import { sagemakerNotebookAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-sagemaker", () => ({
  SageMakerClient: vi.fn(function () {}),
  ListNotebookInstancesCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { sagemaker: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("sagemakerNotebookAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns notebook list with security and cost audit", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      NotebookInstances: [
        {
          NotebookInstanceName: "nb-1", NotebookInstanceStatus: "InService",
          InstanceType: "ml.t3.medium", DirectInternetAccess: "Enabled",
          RootAccess: "Enabled", CreationTime: new Date("2026-01-01"),
        },
        {
          NotebookInstanceName: "nb-2", NotebookInstanceStatus: "Stopped",
          InstanceType: "ml.p3.2xlarge", DirectInternetAccess: "Disabled",
          RootAccess: "Disabled", CreationTime: new Date("2026-02-01"),
        },
      ],
    });

    const result = await sagemakerNotebookAuditHandler({}, ctx);
    expect(result.content).toContain("nb-1");
    expect(result.content).toContain("nb-2");
    expect(result.content).toContain("InService: 1");
    expect(result.content).toContain("DIRECT INTERNET ACCESS");
    expect(result.content).toContain("ROOT ACCESS");
  });

  it("throws noDataError when no notebooks found", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({ NotebookInstances: [] });

    await expect(sagemakerNotebookAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("detects GPU cost risk", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      NotebookInstances: [
        {
          NotebookInstanceName: "gpu-nb", NotebookInstanceStatus: "InService",
          InstanceType: "ml.p3.2xlarge", DirectInternetAccess: "Disabled",
          RootAccess: "Disabled", CreationTime: new Date("2026-01-01"),
        },
      ],
    });

    const result = await sagemakerNotebookAuditHandler({}, ctx);
    expect(result.content).toContain("GPU");
    expect(result.hints.some(h => h.includes("GPU"))).toBe(true);
  });

  it("shows clean security audit when no issues", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      NotebookInstances: [
        {
          NotebookInstanceName: "secure-nb", NotebookInstanceStatus: "Stopped",
          InstanceType: "ml.t3.medium", DirectInternetAccess: "Disabled",
          RootAccess: "Disabled", CreationTime: new Date("2026-01-01"),
        },
      ],
    });

    const result = await sagemakerNotebookAuditHandler({}, ctx);
    expect(result.content).toContain("No security issues detected");
  });
});
