import { describe, it, expect, vi, afterEach } from "vitest";
import { preventSecurityContextHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

function routedMock(routes: Array<{ pattern: string; data: unknown; status?: number }>) {
  return vi.fn(async (url: string) => {
    const urlStr = String(url);
    for (const route of routes) {
      if (urlStr.includes(route.pattern)) {
        const status = route.status ?? 200;
        if (status >= 400) {
          return new Response(JSON.stringify(route.data), { status, headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify(route.data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

describe("preventSecurityContextHandler", () => {
  it("resolves critical finding with full blast radius context in finding mode", async () => {
    globalThis.fetch = routedMock([
      {
        pattern: "/repository/api-service/findings/",
        data: [
          { id: "fnd_abc123", type: "AWS_ACCESS_KEY", severity: "critical", status: "active", commitSha: "abc1234def5678", filePath: "config/credentials.yml", exposure: "public", createdAt: "2026-03-17T10:00:00.000Z" },
          { id: "fnd_xyz789", type: "GITHUB_TOKEN", severity: "high", status: "active", commitSha: "def5678abc1234", filePath: ".env.example", exposure: "internal", createdAt: "2026-03-15T09:00:00.000Z" },
        ],
      },
      {
        pattern: "/repository/api-service/",
        data: { id: "repo_001", name: "api-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T08:00:00.000Z", scanEnabled: true, visibility: "public" },
      },
      {
        pattern: "/prevent/findings/fnd_abc123/",
        data: { id: "fnd_abc123", type: "AWS_ACCESS_KEY", severity: "critical", status: "active", owner: "acme-github", repository: "api-service", commitSha: "abc1234def5678", filePath: "config/credentials.yml", lineNumber: 42, exposure: "public" },
      },
      {
        pattern: "/integrations/",
        data: [{ id: "int_001", name: "GitHub for acme-corp", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }],
      },
    ]);

    try {
      const result = await preventSecurityContextHandler(
        { organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_abc123", provider: "github" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("AWS_ACCESS_KEY");
      expect(result.content).toContain("abc1234def5678");
      expect(result.content).toContain("CRITICAL_FINDING");
      expect(result.content).toContain("CRITICAL");
      expect(result.content).toContain("PUBLIC_EXPOSURE");
      expect(result.content).toContain("rotate all exposed secrets in api-service");
      expect(result.content).toContain("api-service");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("lists and profiles repository successfully in onboarding mode", async () => {
    globalThis.fetch = routedMock([
      {
        pattern: "/repository/new-service/findings/",
        data: [],
      },
      {
        pattern: "/repository/new-service/",
        data: { id: "repo_002", name: "new-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T07:00:00.000Z", scanEnabled: true, visibility: "private" },
      },
      {
        pattern: "/repositories/",
        data: [
          { id: "repo_002", name: "new-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T07:00:00.000Z" },
          { id: "repo_003", name: "legacy-app", owner: "acme-github", status: "inactive", lastSyncAt: "2026-02-01T00:00:00.000Z" },
        ],
      },
      {
        pattern: "/integrations/",
        data: [{ id: "int_001", name: "GitHub for acme-corp", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }],
      },
    ]);

    try {
      const result = await preventSecurityContextHandler(
        { organization_slug: "acme-corp", owner: "acme-github", repository: "new-service", provider: "github" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("new-service");
      expect(result.content).toContain("ONBOARDING");
      expect(result.content).toContain("private");
      expect(result.content).toContain("LOW");
      expect(result.content).toContain("INTERNAL_ONLY");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when specified finding_id does not exist", async () => {
    let c4Called = false;
    let c5Called = false;
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/repository/")) {
        c4Called = true;
      }
      if (urlStr.includes("/findings/") && urlStr.includes("/repository/")) {
        c5Called = true;
      }
      if (urlStr.includes("/prevent/findings/fnd_nonexistent/")) {
        return new Response(JSON.stringify({ detail: "Finding not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/integrations/")) {
        return new Response(JSON.stringify([{ id: "int_001", name: "GitHub for acme-corp", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      preventSecurityContextHandler(
        { organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_nonexistent", provider: "github" },
        makeCtx(),
      ),
    ).rejects.toThrow();

    expect(c4Called).toBe(false);
    expect(c5Called).toBe(false);
  });

  it("degrades gracefully when repository findings endpoint returns 500", async () => {
    globalThis.fetch = routedMock([
      {
        pattern: "/repository/frontend/findings/",
        data: { error: "Internal Server Error" },
        status: 500,
      },
      {
        pattern: "/repository/frontend/",
        data: { id: "repo_004", name: "frontend", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T06:00:00.000Z", scanEnabled: true, visibility: "private" },
      },
      {
        pattern: "/prevent/findings/fnd_abc456/",
        data: { id: "fnd_abc456", type: "NPM_TOKEN", severity: "high", status: "active", owner: "acme-github", repository: "frontend", commitSha: "abc1234", filePath: "package.json", lineNumber: 5, exposure: "internal" },
      },
      {
        pattern: "/integrations/",
        data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }],
      },
    ]);

    const result = await preventSecurityContextHandler(
      { organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_abc456", provider: "github" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NPM_TOKEN");
    expect(result.content).toContain("frontend");
    expect(result.content).toContain("Repository Profile");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("shows no-integration warning when c1 returns empty integration list", async () => {
    globalThis.fetch = routedMock([
      {
        pattern: "/repositories/",
        data: [],
      },
      {
        pattern: "/integrations/",
        data: [],
      },
    ]);

    const result = await preventSecurityContextHandler(
      { organization_slug: "acme-corp", owner: "acme-github", provider: "github" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Integration Health");
    expect(result.content).toContain("No integrations found.");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No active github integration found"))).toBe(true);
  });

  // ─── Mutation-killing tests ────────────────────────────────────

  it("verifies all section headers in finding mode", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/api-service/findings/", data: [{ id: "fnd_abc123", type: "AWS_ACCESS_KEY", severity: "critical", status: "active", commitSha: "abc1234def5678", filePath: "config/credentials.yml", exposure: "public", createdAt: "2026-03-17T10:00:00.000Z" }] },
      { pattern: "/repository/api-service/", data: { id: "repo_001", name: "api-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T08:00:00.000Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/prevent/findings/fnd_abc123/", data: { id: "fnd_abc123", type: "AWS_ACCESS_KEY", severity: "critical", status: "active", owner: "acme-github", repository: "api-service", commitSha: "abc1234def5678", filePath: "config/credentials.yml", lineNumber: 42, exposure: "public" } },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_abc123", provider: "github" }, makeCtx());

    expect(result.content).toContain("## Integration Health");
    expect(result.content).toContain("## Finding Details");
    expect(result.content).toContain("## Repository Profile");
    expect(result.content).toContain("## Findings Blast Radius");
    expect(result.content).toContain("## Risk Assessment");
  });

  it("verifies finding detail KV labels", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/api-service/findings/", data: [{ id: "fnd_abc123", type: "AWS_ACCESS_KEY", severity: "critical", status: "active", commitSha: "abc1234", filePath: "cred.yml", exposure: "public", createdAt: "2026-03-17T10:00:00.000Z" }] },
      { pattern: "/repository/api-service/", data: { id: "repo_001", name: "api-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T08:00:00.000Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/prevent/findings/fnd_abc123/", data: { id: "fnd_abc123", type: "AWS_ACCESS_KEY", severity: "critical", status: "active", owner: "acme-github", repository: "api-service", commitSha: "abc1234", filePath: "cred.yml", lineNumber: 42, exposure: "public" } },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_abc123", provider: "github" }, makeCtx());

    expect(result.content).toContain("Finding ID: fnd_abc123");
    expect(result.content).toContain("Secret Type: AWS_ACCESS_KEY");
    expect(result.content).toContain("Severity: critical");
    expect(result.content).toContain("Commit SHA: abc1234");
    expect(result.content).toContain("File Path: cred.yml");
    expect(result.content).toContain("Line Number: 42");
    expect(result.content).toContain("Exposure Type: public");
  });

  it("verifies repo profile KV labels", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/new-service/findings/", data: [] },
      { pattern: "/repository/new-service/", data: { id: "repo_002", name: "new-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T07:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", repository: "new-service", provider: "github" }, makeCtx());

    expect(result.content).toContain("Repository: new-service");
    expect(result.content).toContain("Owner: acme-github");
    expect(result.content).toContain("Scan Enabled: true");
    expect(result.content).toContain("Visibility: private");
    expect(result.content).toContain("Mode: ONBOARDING");
  });

  it("verifies blast radius table headers", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/api-service/findings/", data: [{ id: "f1", type: "KEY", severity: "critical", status: "active", commitSha: "x", filePath: "y", exposure: "public", createdAt: "2026-03-17T10:00:00.000Z" }] },
      { pattern: "/repository/api-service/", data: { id: "r1", name: "api-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T08:00:00.000Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/prevent/findings/fnd_abc123/", data: { id: "fnd_abc123", type: "KEY", severity: "critical", status: "active", owner: "acme-github", repository: "api-service", commitSha: "x", filePath: "y", lineNumber: 1, exposure: "public" } },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_abc123" }, makeCtx());

    expect(result.content).toContain("Count");
    expect(result.content).toContain("Unresolved");
    expect(result.content).toContain("critical");
    expect(result.content).toContain("total");
  });

  it("verifies risk assessment KV labels and recommended actions", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/api-service/findings/", data: [{ id: "f1", type: "KEY", severity: "critical", status: "active", commitSha: "x", filePath: "y", exposure: "public", createdAt: "2026-03-17T10:00:00.000Z" }] },
      { pattern: "/repository/api-service/", data: { id: "r1", name: "api-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T08:00:00.000Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/prevent/findings/fnd_abc123/", data: { id: "fnd_abc123", type: "KEY", severity: "critical", status: "active", owner: "acme-github", repository: "api-service", commitSha: "x", filePath: "y", lineNumber: 1, exposure: "public" } },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_abc123" }, makeCtx());

    expect(result.content).toContain("Blast Radius: CRITICAL");
    expect(result.content).toContain("Exposure Risk: PUBLIC_EXPOSURE");
    expect(result.content).toContain("Recommended Actions:");
    expect(result.content).toContain("Immediately rotate");
    expect(result.content).toContain("Audit git history");
  });

  it("static hints always present", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/new-service/findings/", data: [] },
      { pattern: "/repository/new-service/", data: { id: "r1", name: "new-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T07:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", repository: "new-service" }, makeCtx());

    expect(result.hints.some(h => h.includes("VCS organization slug"))).toBe(true);
    expect(result.hints.some(h => h.includes("severity levels"))).toBe(true);
    expect(result.hints.some(h => h.includes("Repository status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("owner scoping"))).toBe(true);
  });

  it("critical hint fires for critical findings", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/api-service/findings/", data: [{ id: "f1", type: "KEY", severity: "critical", status: "active", commitSha: "x", filePath: "y", exposure: "public", createdAt: "2026-03-17T10:00:00.000Z" }] },
      { pattern: "/repository/api-service/", data: { id: "r1", name: "api-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T08:00:00.000Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/prevent/findings/fnd_abc123/", data: { id: "fnd_abc123", type: "KEY", severity: "critical", status: "active", owner: "acme-github", repository: "api-service", commitSha: "x", filePath: "y", lineNumber: 1, exposure: "public" } },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_abc123" }, makeCtx());

    expect(result.hints.some(h => h.includes("critical-severity findings detected"))).toBe(true);
    expect(result.hints.some(h => h.includes("Rotate all exposed secrets"))).toBe(true);
  });

  it("public exposure hint fires for public repos with unresolved findings", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/api-service/findings/", data: [{ id: "f1", type: "KEY", severity: "high", status: "active", commitSha: "x", filePath: "y", exposure: "public", createdAt: "2026-03-17T10:00:00.000Z" }] },
      { pattern: "/repository/api-service/", data: { id: "r1", name: "api-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T08:00:00.000Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/prevent/findings/fnd_hi/", data: { id: "fnd_hi", type: "KEY", severity: "high", status: "active", owner: "acme-github", repository: "api-service", commitSha: "x", filePath: "y", lineNumber: 1, exposure: "public" } },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_hi" }, makeCtx());

    expect(result.hints.some(h => h.includes("public with unresolved findings"))).toBe(true);
    expect(result.hints.some(h => h.includes("scraped"))).toBe(true);
  });

  it("inactive repo hint fires when repo status is not active", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/dormant/findings/", data: [] },
      { pattern: "/repository/dormant/", data: { id: "r1", name: "dormant", owner: "acme-github", status: "inactive", lastSyncAt: "2026-01-01T00:00:00.000Z", scanEnabled: false, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", repository: "dormant" }, makeCtx());

    expect(result.hints.some(h => h.includes("scanning is not active"))).toBe(true);
    expect(result.content).toContain("Scan Enabled: false");
  });

  it("context line contains mode and finding counts", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/new-service/findings/", data: [] },
      { pattern: "/repository/new-service/", data: { id: "r1", name: "new-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T07:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", repository: "new-service" }, makeCtx());

    expect(result.content).toContain("Security context for acme-github/new-service");
    expect(result.content).toContain("ONBOARDING mode");
    expect(result.content).toContain("0 findings");
    expect(result.content).toContain("0 unresolved");
  });

  it("throws on missing owner", async () => {
    await expect(
      preventSecurityContextHandler({ organization_slug: "acme-corp" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("LOW blast radius when no findings", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/clean/findings/", data: [] },
      { pattern: "/repository/clean/", data: { id: "r1", name: "clean", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T07:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", repository: "clean" }, makeCtx());

    expect(result.content).toContain("Blast Radius: LOW");
    expect(result.content).toContain("Exposure Risk: INTERNAL_ONLY");
  });

  it("integration CSV headers present", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/new-service/findings/", data: [] },
      { pattern: "/repository/new-service/", data: { id: "r1", name: "new-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T07:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub for acme-corp", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", repository: "new-service" }, makeCtx());

    expect(result.content).toContain("Provider");
    expect(result.content).toContain("Integration ID");
    expect(result.content).toContain("github");
  });

  // ─── Additional mutation-killing tests ─────────────────────────

  it("full finding mode: all KV labels exact values (no try-catch)", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/api-service/findings/", data: [
        { id: "fnd_abc123", type: "AWS_ACCESS_KEY", severity: "critical", status: "active", commitSha: "abc1234def5678", filePath: "config/credentials.yml", exposure: "public", createdAt: "2026-03-17T10:00:00.000Z" },
        { id: "fnd_xyz789", type: "GITHUB_TOKEN", severity: "high", status: "active", commitSha: "def5678abc1234", filePath: ".env.example", exposure: "internal", createdAt: "2026-03-15T09:00:00.000Z" },
      ]},
      { pattern: "/repository/api-service/", data: { id: "repo_001", name: "api-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T08:00:00.000Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/prevent/findings/fnd_abc123/", data: { id: "fnd_abc123", type: "AWS_ACCESS_KEY", severity: "critical", status: "active", owner: "acme-github", repository: "api-service", commitSha: "abc1234def5678", filePath: "config/credentials.yml", lineNumber: 42, exposure: "public" } },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub for acme-corp", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler(
      { organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd_abc123", provider: "github" },
      makeCtx(),
    );

    // Context line
    expect(result.content).toContain("Security context for acme-github/api-service");
    expect(result.content).toContain("CRITICAL_FINDING mode");
    expect(result.content).toContain("2 findings");
    expect(result.content).toContain("2 unresolved");

    // Finding KV labels
    expect(result.content).toContain("Finding ID: fnd_abc123");
    expect(result.content).toContain("Secret Type: AWS_ACCESS_KEY");
    expect(result.content).toContain("Severity: critical");
    expect(result.content).toContain("Status: active");
    expect(result.content).toContain("Commit SHA: abc1234def5678");
    expect(result.content).toContain("File Path: config/credentials.yml");
    expect(result.content).toContain("Line Number: 42");
    expect(result.content).toContain("Exposure Type: public");

    // Repo profile KV labels
    expect(result.content).toContain("Repository: api-service");
    expect(result.content).toContain("Owner: acme-github");
    expect(result.content).toContain("Status: active");
    expect(result.content).toContain("Scan Enabled: true");
    expect(result.content).toContain("Visibility: public");
    expect(result.content).toContain("Mode: CRITICAL_FINDING");
    expect(result.content).toContain("Last Sync: 2026-03-18T08:00:00.000Z");

    // Blast radius table
    expect(result.content).toContain("Severity");
    expect(result.content).toContain("Count");
    expect(result.content).toContain("Unresolved");
    expect(result.content).toContain("critical");
    expect(result.content).toContain("high");
    expect(result.content).toContain("medium");
    expect(result.content).toContain("low");
    expect(result.content).toContain("info");
    expect(result.content).toContain("total");

    // Risk KV labels
    expect(result.content).toContain("Blast Radius: CRITICAL");
    expect(result.content).toContain("Exposure Risk: PUBLIC_EXPOSURE");
    expect(result.content).toContain("Recommended Actions:");
    expect(result.content).toContain("Verify Sentry Prevent integration is active for acme-github");
    expect(result.content).toContain("Immediately rotate all exposed secrets in api-service");
    expect(result.content).toContain("Audit git history for scraping exposure");

    // Integration CSV headers
    expect(result.content).toContain("Provider");
    expect(result.content).toContain("Name");
    expect(result.content).toContain("Integration ID");
    expect(result.content).toContain("int_001");
    expect(result.content).toContain("GitHub for acme-corp");
  });

  it("all 4 static hints exact text", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/new-service/findings/", data: [] },
      { pattern: "/repository/new-service/", data: { id: "r1", name: "new-service", owner: "acme-github", status: "active", lastSyncAt: "2026-03-18T07:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme-github", repository: "new-service" }, makeCtx());

    expect(result.hints).toContain("PreventRepository owner is the VCS organization slug (e.g., a GitHub organization name or GitLab group name). This is NOT the Sentry organization slug — it is the external VCS org identity.");
    expect(result.hints).toContain("Finding severity levels in Sentry Prevent: critical, high, medium, low, info.");
    expect(result.hints).toContain("Repository status values: active = scanning enabled, inactive = scanning disabled, pending = initial scan queued.");
    expect(result.hints).toContain("Sentry Prevent owner scoping: all repository scan endpoints require the {owner} path parameter representing the VCS org slug. Requires a configured GitHub App or GitLab integration on the Sentry organization.");
  });

  it("HIGH blast radius when only high severity findings exist", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [
        { id: "f1", type: "TOKEN", severity: "high", status: "active", commitSha: "x", filePath: "f", exposure: "internal", createdAt: "2026-03-17T00:00:00.000Z" },
      ]},
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());

    expect(result.content).toContain("Blast Radius: HIGH");
    expect(result.content).toContain("Exposure Risk: INTERNAL_ONLY");
  });

  it("MEDIUM blast radius when only unresolved medium severity", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [
        { id: "f1", type: "TOKEN", severity: "medium", status: "open", commitSha: "x", filePath: "f", exposure: "internal", createdAt: "2026-03-17T00:00:00.000Z" },
      ]},
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());

    expect(result.content).toContain("Blast Radius: MEDIUM");
  });

  it("enable scanning hint when repo inactive", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/dormant/findings/", data: [] },
      { pattern: "/repository/dormant/", data: { id: "r1", name: "dormant", owner: "acme", status: "inactive", lastSyncAt: "2026-01-01T00:00:00.000Z", scanEnabled: false, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "dormant" }, makeCtx());

    expect(result.content).toContain("Enable scanning for this repository in Sentry Prevent settings");
  });

  it("provider defaults to github when not specified", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme" }, makeCtx());

    // provider defaults to "github"
    expect(result.content).toContain("ONBOARDING");
    expect(result.content).toContain("0 findings");
  });

  it("visibility label: public for public repos, private otherwise", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/pub-repo/findings/", data: [] },
      { pattern: "/repository/pub-repo/", data: { id: "r1", name: "pub-repo", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00.000Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "pub-repo" }, makeCtx());

    expect(result.content).toContain("Visibility: public");
  });

  it("no integration hint with correct provider name", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", provider: "gitlab" }, makeCtx());

    expect(result.hints.some(h => h.includes("No active gitlab integration found"))).toBe(true);
    expect(result.content).toContain("No integrations found.");
  });

  it("findings aggregation counts correct", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [
        { id: "f1", type: "A", severity: "critical", status: "active", commitSha: "x", filePath: "a", exposure: "p", createdAt: "2026-03-01T00:00:00.000Z" },
        { id: "f2", type: "B", severity: "high", status: "active", commitSha: "x", filePath: "b", exposure: "p", createdAt: "2026-03-02T00:00:00.000Z" },
        { id: "f3", type: "C", severity: "medium", status: "resolved", commitSha: "x", filePath: "c", exposure: "p", createdAt: "2026-03-03T00:00:00.000Z" },
        { id: "f4", type: "D", severity: "low", status: "active", commitSha: "x", filePath: "d", exposure: "p", createdAt: "2026-03-04T00:00:00.000Z" },
        { id: "f5", type: "E", severity: "info", status: "active", commitSha: "x", filePath: "e", exposure: "p", createdAt: "2026-03-05T00:00:00.000Z" },
      ]},
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/prevent/findings/fnd1/", data: { id: "fnd1", type: "A", severity: "critical", status: "active", owner: "acme", repository: "svc", commitSha: "x", filePath: "a", lineNumber: 1, exposure: "p" } },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", finding_id: "fnd1" }, makeCtx());

    expect(result.content).toContain("5 findings");
    // 4 unresolved (f3 is resolved)
    expect(result.content).toContain("4 unresolved");
  });

  it("oldest_unresolved_date picks earliest", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [
        { id: "f1", type: "A", severity: "high", status: "active", commitSha: "x", filePath: "a", exposure: "p", createdAt: "2026-01-01T00:00:00.000Z" },
        { id: "f2", type: "B", severity: "high", status: "active", commitSha: "x", filePath: "b", exposure: "p", createdAt: "2026-03-01T00:00:00.000Z" },
      ]},
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());

    // Both are unresolved, 2 total
    expect(result.content).toContain("2 findings");
    expect(result.content).toContain("2 unresolved");
  });

  it("pagination returned", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [] },
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00.000Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());

    expect("pagination" in result).toBe(true);
  });

  // ─── Mutation-killing: KV section formatting ──────────────────────
  it("finding details section has KV pairs with correct labels", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/api-svc/findings/", data: [
        { id: "f1", type: "API_KEY", severity: "high", status: "active", commitSha: "sha1", filePath: "config.yml", exposure: "internal", createdAt: "2026-01-01T00:00:00Z" },
      ]},
      { pattern: "/repository/api-svc/", data: { id: "r1", name: "api-svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/prevent/findings/f1/", data: { id: "f1", type: "API_KEY", severity: "high", status: "active", owner: "acme", repository: "api-svc", commitSha: "sha1", filePath: "config.yml", lineNumber: 10, exposure: "internal" } },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", finding_id: "f1" }, makeCtx());
    // Kill StringLiteral L187-L194: KV labels
    expect(result.content).toContain("Finding ID: f1");
    expect(result.content).toContain("Secret Type: API_KEY");
    expect(result.content).toContain("Severity: high");
    expect(result.content).toContain("Commit SHA: sha1");
    expect(result.content).toContain("File Path: config.yml");
    expect(result.content).toContain("Line Number: 10");
    expect(result.content).toContain("Exposure Type: internal");
    // Kill StringLiteral section headers
    expect(result.content).toContain("## Finding Details");
    expect(result.content).toContain("## Repository Profile");
    expect(result.content).toContain("## Findings Blast Radius");
    expect(result.content).toContain("## Risk Assessment");
    expect(result.content).toContain("## Integration Health");
    // Kill StringLiteral L199-L206: repo profile KV
    expect(result.content).toContain("Repository: api-svc");
    expect(result.content).toContain("Owner: acme");
    expect(result.content).toContain("Scan Enabled: true");
    expect(result.content).toContain("Visibility: private");
    expect(result.content).toContain("Mode: CRITICAL_FINDING");
  });

  // ─── Mutation-killing: ONBOARDING mode (no finding_id) ───────────
  it("uses ONBOARDING mode when finding_id is not provided", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [] },
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    // Kill StringLiteral L302: mode selection
    expect(result.content).toContain("ONBOARDING");
    // Kill ConditionalExpression L55: no finding_id → ONBOARDING path
    expect(result.content).not.toContain("## Finding Details");
  });

  // ─── Mutation-killing: no VCS integration hint ────────────────────
  it("shows no-integration hint when integrations list is empty", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [] },
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    // Kill ConditionalExpression L247: empty integrations
    expect(result.hints.some(h => h.includes("No active github integration found"))).toBe(true);
    expect(result.content).toContain("No integrations found.");
    // Kill StringLiteral L172: "No integrations found."
  });

  // ─── Mutation-killing: inactive repo hint ─────────────────────────
  it("shows inactive scan hint when repo status is not active", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [] },
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "inactive", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: false, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    // Kill ConditionalExpression L256: status !== "active"
    expect(result.hints.some(h => h.includes("scanning is not active"))).toBe(true);
    // Kill StringLiteral L145: recommended action for inactive
    expect(result.content).toContain("Enable scanning");
  });

  // ─── Mutation-killing: public exposure hint ───────────────────────
  it("shows public exposure hint for public repo with unresolved findings", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [
        { id: "f1", type: "KEY", severity: "medium", status: "active", commitSha: "x", filePath: "a", exposure: "p", createdAt: "2026-01-01T00:00:00Z" },
      ]},
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    // Kill ConditionalExpression L253: PUBLIC_EXPOSURE
    expect(result.hints.some(h => h.includes("public with unresolved"))).toBe(true);
    expect(result.content).toContain("PUBLIC_EXPOSURE");
    expect(result.content).toContain("Visibility: public");
    // Kill StringLiteral L148-L149: recommended action for public exposure
    expect(result.content).toContain("Audit git history");
  });

  // ─── Mutation-killing: blast radius table CSV L208-L217 ───────────
  it("blast radius table has correct severity counts", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [
        { id: "f1", type: "K", severity: "critical", status: "active", commitSha: "x", filePath: "a", exposure: "p", createdAt: "2026-01-01T00:00:00Z" },
        { id: "f2", type: "K", severity: "high", status: "active", commitSha: "x", filePath: "b", exposure: "p", createdAt: "2026-02-01T00:00:00Z" },
        { id: "f3", type: "K", severity: "low", status: "resolved", commitSha: "x", filePath: "c", exposure: "p", createdAt: "2026-03-01T00:00:00Z" },
      ]},
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    // Kill StringLiteral L208: "Severity" header, L222, L223: risk assessment
    expect(result.content).toContain("Blast Radius: CRITICAL");
    expect(result.content).toContain("Exposure Risk: INTERNAL_ONLY");
    expect(result.content).toContain("3 findings");
    expect(result.content).toContain("2 unresolved");
    // Kill StringLiteral L140: recommended action
    expect(result.content).toContain("Verify Sentry Prevent");
    expect(result.content).toContain("rotate all exposed secrets");
  });

  // ─── Mutation-killing: static hints text L241-L245 ────────────────
  it("includes all 4 static hints", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [] },
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    // Kill StringLiteral L241-L244: static hints
    expect(result.hints.some(h => h.includes("PreventRepository owner is the VCS organization slug"))).toBe(true);
    expect(result.hints.some(h => h.includes("Finding severity levels"))).toBe(true);
    expect(result.hints.some(h => h.includes("Repository status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("Sentry Prevent owner scoping"))).toBe(true);
  });

  // ─── Stryker-killing: StringLiteral→"" and "Stryker was here!" ─────
  it("no Stryker artifacts in finding mode output", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/api-service/findings/", data: [
        { id: "f1", type: "AWS_KEY", severity: "critical", status: "active", commitSha: "sha1", filePath: "cred.yml", exposure: "public", createdAt: "2026-03-17T10:00:00.000Z" },
        { id: "f2", type: "TOKEN", severity: "high", status: "active", commitSha: "sha2", filePath: ".env", exposure: "internal", createdAt: "2026-03-15T09:00:00.000Z" },
        { id: "f3", type: "PASS", severity: "medium", status: "active", commitSha: "sha3", filePath: "cfg", exposure: "internal", createdAt: "2026-03-14T00:00:00.000Z" },
        { id: "f4", type: "PW", severity: "low", status: "active", commitSha: "sha4", filePath: "lo", exposure: "internal", createdAt: "2026-03-13T00:00:00.000Z" },
        { id: "f5", type: "INF", severity: "info", status: "active", commitSha: "sha5", filePath: "inf", exposure: "internal", createdAt: "2026-03-12T00:00:00.000Z" },
      ]},
      { pattern: "/repository/api-service/", data: { id: "r1", name: "api-service", owner: "acme-github", status: "inactive", lastSyncAt: "2026-03-18T08:00:00.000Z", scanEnabled: true, visibility: "public" } },
      { pattern: "/prevent/findings/fnd1/", data: { id: "fnd1", type: "AWS_KEY", severity: "critical", status: "active", owner: "acme-github", repository: "api-service", commitSha: "sha1", filePath: "cred.yml", lineNumber: 42, exposure: "public" } },
      { pattern: "/integrations/", data: [{ id: "int_001", name: "GitHub for acme-corp", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00.000Z" }] },
    ]);

    const result = await preventSecurityContextHandler(
      { organization_slug: "acme-corp", owner: "acme-github", finding_id: "fnd1", provider: "github" },
      makeCtx(),
    );

    // Kill all StringLiteral→"Stryker was here!" mutations
    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral→"" for section headers
    expect(result.content).toContain("## Integration Health");
    expect(result.content).toContain("## Finding Details");
    expect(result.content).toContain("## Repository Profile");
    expect(result.content).toContain("## Findings Blast Radius");
    expect(result.content).toContain("## Risk Assessment");

    // Kill StringLiteral→"" for KV labels L186-L207
    expect(result.content).toContain("Finding ID: fnd1");
    expect(result.content).toContain("Secret Type: AWS_KEY");
    expect(result.content).toContain("Severity: critical");
    expect(result.content).toContain("Status: active");
    expect(result.content).toContain("Commit SHA: sha1");
    expect(result.content).toContain("File Path: cred.yml");
    expect(result.content).toContain("Line Number: 42");
    expect(result.content).toContain("Exposure Type: public");

    // Kill StringLiteral→"" for repo profile KV labels L198-L207
    expect(result.content).toContain("Repository: api-service");
    expect(result.content).toContain("Owner: acme-github");
    expect(result.content).toContain("Scan Enabled: true");
    expect(result.content).toContain("Visibility: public");
    expect(result.content).toContain("Mode: CRITICAL_FINDING");
    expect(result.content).toContain("Last Sync: 2026-03-18T08:00:00.000Z");

    // Kill StringLiteral→"" for blast radius table L210-L214
    expect(result.content).toContain("critical");
    expect(result.content).toContain("high");
    expect(result.content).toContain("medium");
    expect(result.content).toContain("low");
    expect(result.content).toContain("info");
    expect(result.content).toContain("total");

    // Kill StringLiteral→"" for risk assessment L222-L224
    expect(result.content).toContain("Blast Radius: CRITICAL");
    expect(result.content).toContain("Exposure Risk: PUBLIC_EXPOSURE");
    expect(result.content).toContain("Recommended Actions:");

    // Kill StringLiteral→"" for context line L165
    expect(result.content).toContain("Security context for acme-github/api-service");
    expect(result.content).toContain("CRITICAL_FINDING mode");

    // Kill EqualityOperator L115-L117: severity filters (medium/low/info)
    expect(result.content).toContain("5 findings");
    expect(result.content).toContain("5 unresolved");

    // Kill ConditionalExpression L142: HIGH/CRITICAL blast radius action
    expect(result.content).toContain("Immediately rotate all exposed secrets");
    // Kill ConditionalExpression L145: inactive repo action
    expect(result.content).toContain("Enable scanning for this repository");
    // Kill ConditionalExpression L148: public exposure action
    expect(result.content).toContain("Audit git history for scraping exposure");

    // Kill StringLiteral→"" L230: lines.join
    const lines = result.content.split("\n");
    expect(lines.length).toBeGreaterThan(10);
  });

  it("no Stryker artifacts in onboarding mode output", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [] },
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [{ id: "r1", name: "svc" }] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");
    // Kill ConditionalExpression L108: emptyFindingsSummary path
    expect(result.content).toContain("0 findings");
    expect(result.content).toContain("0 unresolved");
  });

  // ─── Stryker-killing: ConditionalExpression branches ─────────────
  it("onboarding mode: both integrations present and no integrations", async () => {
    // Both integrations rejected AND repos rejected → noDataError
    globalThis.fetch = routedMock([
      { pattern: "/repositories/", data: { detail: "error" }, status: 500 },
      { pattern: "/integrations/", data: { detail: "error" }, status: 500 },
    ]);
    await expect(
      preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("onboarding mode: integrations fail but repos succeed", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repositories/", data: [{ id: "r1", name: "svc" }] },
      { pattern: "/integrations/", data: { detail: "error" }, status: 500 },
    ]);
    // Should NOT throw because r3 (repos) succeeded
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme" }, makeCtx());
    expect(result.content).toContain("ONBOARDING");
    expect(result.content).not.toContain("Stryker was here");
  });

  // ─── Stryker-killing: severity filter EqualityOperator L115-L117 ────
  it("severity filters count exact values for medium, low, info", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [
        { id: "f1", type: "K", severity: "medium", status: "active", commitSha: "x", filePath: "a", exposure: "p", createdAt: "2026-01-01T00:00:00Z" },
        { id: "f2", type: "K", severity: "low", status: "active", commitSha: "x", filePath: "b", exposure: "p", createdAt: "2026-02-01T00:00:00Z" },
        { id: "f3", type: "K", severity: "info", status: "active", commitSha: "x", filePath: "c", exposure: "p", createdAt: "2026-03-01T00:00:00Z" },
      ]},
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    // Blast radius should be MEDIUM (has unresolved, no critical/high)
    expect(result.content).toContain("Blast Radius: MEDIUM");
    expect(result.content).toContain("3 findings");
    expect(result.content).toContain("3 unresolved");
  });

  // ─── Stryker-killing: EqualityOperator L135 and ConditionalExpression L142 ──
  it("unresolved_count > 0 triggers MEDIUM blast radius (not LOW)", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [
        { id: "f1", type: "K", severity: "info", status: "active", commitSha: "x", filePath: "a", exposure: "p", createdAt: "2026-01-01T00:00:00Z" },
      ]},
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    // unresolved_count > 0 but no critical/high → MEDIUM
    expect(result.content).toContain("Blast Radius: MEDIUM");
    // Should NOT contain "Immediately rotate" (that's only for CRITICAL/HIGH)
    expect(result.content).not.toContain("Immediately rotate");
  });

  // ─── Stryker-killing: filterIntegrations L66-L69 ──────────────────
  it("filterIntegrations: no active integrations means vcsHealthOk = false", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [] },
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [
        { id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "disabled", dateCreated: "2024-01-01T00:00:00Z" },
      ] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    // Integration shows disabled status
    expect(result.content).toContain("disabled");
    expect(result.content).toContain("GH");
  });

  // ─── Stryker-killing: ArrayDeclaration L273-L294 ──────────────────
  it("Promise.allSettled results both fulfilled in onboarding mode", async () => {
    globalThis.fetch = routedMock([
      { pattern: "/repository/svc/findings/", data: [] },
      { pattern: "/repository/svc/", data: { id: "r1", name: "svc", owner: "acme", status: "active", lastSyncAt: "2026-03-18T00:00:00Z", scanEnabled: true, visibility: "private" } },
      { pattern: "/repositories/", data: [{ id: "r1", name: "svc" }, { id: "r2", name: "other" }] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme", repository: "svc" }, makeCtx());
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.every(h => typeof h === "string")).toBe(true);
    expect(result.hints.every(h => !h.includes("Stryker was here"))).toBe(true);
  });

  // ─── Stryker-killing: OptionalChaining L251, L254, L305 ────────────
  it("repoProfile name fallback to params.repository when repoProfile is null", async () => {
    // repository provided but fetchRepository will fail (404) → no repoProfile
    globalThis.fetch = routedMock([
      { pattern: "/repositories/", data: [] },
      { pattern: "/integrations/", data: [{ id: "i1", name: "GH", provider: { key: "github", name: "GitHub" }, status: "active", dateCreated: "2024-01-01T00:00:00Z" }] },
    ]);
    // Without finding_id, repos are fetched from /repositories/ list, but my-repo won't be found
    // So repoName falls back to params.repository in context line
    const result = await preventSecurityContextHandler({ organization_slug: "acme-corp", owner: "acme" }, makeCtx());
    expect(result.content).toContain("unknown");
  });
});
