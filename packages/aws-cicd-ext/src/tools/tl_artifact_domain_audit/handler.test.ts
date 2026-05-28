import { describe, it, expect, vi, afterEach } from "vitest";
import { artifactDomainAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-codeartifact", () => ({
  CodeartifactClient: vi.fn(function() {}),
  ListDomainsCommand: vi.fn(function() {}),
  ListRepositoriesCommand: vi.fn(function() {}),
  DescribeDomainCommand: vi.fn(function() {}),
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

describe("artifactDomainAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("lists all domains", async () => {
    const ctx = makeCtx();
    ctx.provider.codeartifact.send.mockResolvedValueOnce({
      domains: [
        { name: "my-domain", status: "Active", owner: "123456789012" },
        { name: "shared-domain", status: "Active", owner: "123456789012" },
      ],
    });

    const result = await artifactDomainAuditHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("my-domain");
    expect(result.content).toContain("shared-domain");
    expect(result.content).toContain("2 domains");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("returns detailed info for specific domain with repos", async () => {
    const ctx = makeCtx();
    ctx.provider.codeartifact.send
      .mockResolvedValueOnce({
        domain: {
          name: "my-domain",
          status: "Active",
          owner: "123456789012",
          arn: "arn:aws:codeartifact:us-east-1:123:domain/my-domain",
          repositoryCount: 2,
          assetSizeBytes: 52428800,
          createdTime: new Date("2025-06-01"),
          encryptionKey: "arn:aws:kms:us-east-1:123:key/abc",
        },
      })
      .mockResolvedValueOnce({
        repositories: [
          { name: "npm-store", domainName: "my-domain", description: "NPM packages" },
          { name: "pypi-store", domainName: "my-domain", description: "Python packages" },
          { name: "other-repo", domainName: "other-domain" },
        ],
      });

    const result = await artifactDomainAuditHandler({ domain: "my-domain" }, ctx);
    expect(result.content).toContain("my-domain");
    expect(result.content).toContain("Active");
    expect(result.content).toContain("npm-store");
    expect(result.content).toContain("pypi-store");
    expect(result.content).not.toContain("other-repo");
    expect(result.content).toContain("50 MB");
  });

  it("throws noDataError when no domains", async () => {
    const ctx = makeCtx();
    ctx.provider.codeartifact.send.mockResolvedValueOnce({ domains: [] });
    await expect(artifactDomainAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws noDataError when specific domain not found", async () => {
    const ctx = makeCtx();
    ctx.provider.codeartifact.send.mockResolvedValueOnce({ domain: undefined });
    await expect(artifactDomainAuditHandler({ domain: "missing" }, ctx)).rejects.toThrow("No data found");
  });
});
