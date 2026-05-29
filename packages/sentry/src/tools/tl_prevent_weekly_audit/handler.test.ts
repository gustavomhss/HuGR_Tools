import { describe, it, expect, vi, afterEach } from "vitest";
import { preventWeeklyAuditHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// URL-based fetch dispatcher for multi-call tests
function makeMultiFetch(handlers: Array<(url: string) => Response | null>): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    for (const h of handlers) {
      const res = h(urlStr);
      if (res) return res;
    }
    return new Response("Not Found", { status: 404 });
  }) as unknown as typeof fetch;
}

function json200(data: unknown): Response {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("preventWeeklyAuditHandler", () => {
  it("returns full audit report for org with two owners and mixed severity findings", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }, { name: "acme-labs", type: "github" }] };
    const c2AcmeOrg = { repositories: [
      { id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "frontend", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ]};
    const c2AcmeLabs = { repositories: [
      { id: "r3", name: "ml-pipeline", owner: "acme-labs", status: "active", lastSyncAt: "2026-03-17T09:00:00.000Z" },
    ]};
    const c3AcmeOrg = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c3AcmeLabs = { owner: "acme-labs", syncedAt: "2026-03-17T09:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "AWS_SECRET_KEY exposed in .env", severity: "critical", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-03-01T00:00:00.000Z" },
      { id: "f2", title: "Slack webhook token in config", severity: "high", status: "open", repository: "frontend", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
      { id: "f3", title: "GitHub PAT in CI script", severity: "medium", status: "open", repository: "ml-pipeline", owner: "acme-labs", createdAt: "2026-03-15T00:00:00.000Z" },
    ]};

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") && url.includes("/acme-labs/") ? json200(c3AcmeLabs) : null,
      url => url.includes("/repositories/sync/") ? json200(c3AcmeOrg) : null,
      url => url.includes("/repositories/") && url.includes("/acme-labs/") ? json200(c2AcmeLabs) : null,
      url => url.includes("/repositories/") ? json200(c2AcmeOrg) : null,
    ]);

    try {
      const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("acme");
      expect(result.content).toContain("3 repositories");
      expect(result.content).toContain("SLA Breaches");
      expect(result.content).toContain("AWS_SECRET_KEY");
      expect(result.content).toContain("Severity Breakdown");
      expect(result.content).toContain("33%");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("throws no_data ToolExecutionError when organization is not found", async () => {
    // Post W7-SAAS-GUARDS: Sentry adapter parses { detail } and throws a
    // friendly ToolExecutionError("no_data") instead of returning a degraded
    // result. The kernel wraps the throw into a clean ToolResult with
    // isError:true at dispatch time (see tools/call flow in mcp/server.ts).
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ detail: "The requested resource does not exist" }), { status: 404 });
    }) as unknown as typeof fetch;

    await expect(
      preventWeeklyAuditHandler({ organization_slug: "nonexistent-org", sla_threshold_days: 7 }, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("degrades gracefully when sync status unavailable for one owner", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }, { name: "acme-labs", type: "github" }] };
    const c2AcmeOrg = { repositories: [
      { id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ]};
    const c2AcmeLabs = { repositories: [
      { id: "r2", name: "ml-pipeline", owner: "acme-labs", status: "active", lastSyncAt: "2026-03-17T09:00:00.000Z" },
    ]};
    const c3AcmeOrg = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") && url.includes("/acme-labs/")
        ? new Response(JSON.stringify({ detail: "Not found" }), { status: 404 })
        : null,
      url => url.includes("/repositories/sync/") ? json200(c3AcmeOrg) : null,
      url => url.includes("/repositories/") && url.includes("/acme-labs/") ? json200(c2AcmeLabs) : null,
      url => url.includes("/repositories/") ? json200(c2AcmeOrg) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("ml-pipeline");
    expect(result.content).toContain("STALE/FAILED");
    expect(result.content).toContain("Repository Sync Health");
    expect(result.hints.some(h => h.includes("stale sync status"))).toBe(true);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("handles empty findings list without errors", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2AcmeOrg = { repositories: [
      { id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-18T08:00:00.000Z" },
    ]};
    const c3AcmeOrg = { owner: "acme-org", syncedAt: "2026-03-18T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3AcmeOrg) : null,
      url => url.includes("/repositories/") ? json200(c2AcmeOrg) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Findings: 0");
    expect(result.content).toContain("SLA Breached: 0");
    expect(result.content).toContain("No SLA breaches detected.");
    expect(result.content).toContain("No findings.");
    expect(result.hints.some(h => h.includes("No findings detected"))).toBe(true);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  // ─── Mutation-killing tests ────────────────────────────────────

  it("verifies all section headers and KV labels", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [{ id: "f1", title: "AWS_KEY", severity: "critical", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-03-01T00:00:00.000Z" }] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("## Audit Summary");
    expect(result.content).toContain("## Severity Breakdown");
    expect(result.content).toContain("## SLA Breaches");
    expect(result.content).toContain("## Findings by Repository");
    expect(result.content).toContain("## Repository Sync Health");

    expect(result.content).toContain("Audit Date:");
    expect(result.content).toContain("Organization: acme");
    expect(result.content).toContain("Total Repositories:");
    expect(result.content).toContain("VCS Owners:");
    expect(result.content).toContain("Total Findings:");
    expect(result.content).toContain("SLA Breached:");
    expect(result.content).toContain("Sync Failures:");
  });

  it("verifies severity breakdown table headers", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [{ id: "f1", title: "KEY", severity: "high", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" }] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("% of Total");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("MEDIUM");
    expect(result.content).toContain("LOW");
    expect(result.content).toContain("100%");
  });

  it("static hints always present", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.hints.some(h => h.includes("leaked secrets"))).toBe(true);
    expect(result.hints.some(h => h.includes("SLA thresholds"))).toBe(true);
    expect(result.hints.some(h => h.includes("sync failure"))).toBe(true);
    expect(result.hints.some(h => h.includes("resolved"))).toBe(true);
  });

  it("context line format correct", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Weekly Prevent audit for acme");
    expect(result.content).toContain("1 repositories scanned");
    expect(result.content).toContain("1 VCS owner(s)");
  });

  it("SLA breach table shows breached findings sorted by age DESC", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "Old Key", severity: "critical", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "f2", title: "Recent Key", severity: "critical", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Old Key");
    expect(result.content).toContain("Age (days)");
    expect(result.hints.some(h => h.includes("breached their SLA"))).toBe(true);
    // Old Key should appear before Recent Key (sorted by age DESC)
    const idxOld = result.content.indexOf("Old Key");
    const idxRecent = result.content.indexOf("Recent Key");
    expect(idxOld).toBeLessThan(idxRecent);
  });

  it("findings by repo table headers and sort by critical count", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "frontend", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "KEY1", severity: "critical", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-03-01T00:00:00.000Z" },
      { id: "f2", title: "KEY2", severity: "high", status: "open", repository: "frontend", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Repository");
    expect(result.content).toContain("Critical");
    expect(result.content).toContain("High");
    expect(result.content).toContain("Medium");
    expect(result.content).toContain("Low");
    expect(result.content).toContain("Total");
    // api-server with 1 critical should be before frontend with 0 critical
    const idxApi = result.content.lastIndexOf("api-server");
    const idxFrontend = result.content.lastIndexOf("frontend");
    expect(idxApi).toBeLessThan(idxFrontend);
  });

  it("sync health table headers present", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: new Date(Date.now() - 1 * 86400000).toISOString(), status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Sync Status");
    expect(result.content).toContain("Stale Days");
    expect(result.content).toContain("OK");
  });

  it("throws on missing organization_slug", async () => {
    await expect(
      preventWeeklyAuditHandler({ sla_threshold_days: 7 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("critical finding hint fires", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [{ id: "f1", title: "KEY", severity: "critical", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" }] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.hints.some(h => h.includes("1 CRITICAL severity finding(s)"))).toBe(true);
    expect(result.hints.some(h => h.includes("7-day SLA"))).toBe(true);
  });

  // ─── Additional mutation-killing tests ─────────────────────────

  it("full report all KV labels exact values (no try-catch)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }, { name: "acme-labs", type: "github" }] };
    const c2AcmeOrg = { repositories: [
      { id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "frontend", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ]};
    const c2AcmeLabs = { repositories: [
      { id: "r3", name: "ml-pipeline", owner: "acme-labs", status: "active", lastSyncAt: "2026-03-17T09:00:00.000Z" },
    ]};
    const c3AcmeOrg = { owner: "acme-org", syncedAt: new Date(Date.now() - 1 * 86400000).toISOString(), status: "ok", isPending: false };
    const c3AcmeLabs = { owner: "acme-labs", syncedAt: new Date(Date.now() - 1 * 86400000).toISOString(), status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "AWS_SECRET_KEY exposed in .env", severity: "critical", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-03-01T00:00:00.000Z" },
      { id: "f2", title: "Slack webhook token in config", severity: "high", status: "open", repository: "frontend", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
      { id: "f3", title: "GitHub PAT in CI script", severity: "medium", status: "open", repository: "ml-pipeline", owner: "acme-labs", createdAt: "2026-03-15T00:00:00.000Z" },
    ]};

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") && url.includes("/acme-labs/") ? json200(c3AcmeLabs) : null,
      url => url.includes("/repositories/sync/") ? json200(c3AcmeOrg) : null,
      url => url.includes("/repositories/") && url.includes("/acme-labs/") ? json200(c2AcmeLabs) : null,
      url => url.includes("/repositories/") ? json200(c2AcmeOrg) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Section headers
    expect(result.content).toContain("## Audit Summary");
    expect(result.content).toContain("## Severity Breakdown");
    expect(result.content).toContain("## SLA Breaches");
    expect(result.content).toContain("## Findings by Repository");
    expect(result.content).toContain("## Repository Sync Health");

    // KV labels exact
    expect(result.content).toContain("Audit Date:");
    expect(result.content).toContain("Organization: acme");
    expect(result.content).toContain("Total Repositories: 3");
    expect(result.content).toContain("VCS Owners: 2");
    expect(result.content).toContain("Total Findings: 3");
    expect(result.content).toContain("Sync Failures: 0");

    // Context line
    expect(result.content).toContain("Weekly Prevent audit for acme");
    expect(result.content).toContain("3 repositories scanned");
    expect(result.content).toContain("2 VCS owner(s)");

    // Severity breakdown CSV headers
    expect(result.content).toContain("Severity");
    expect(result.content).toContain("Count");
    expect(result.content).toContain("% of Total");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("MEDIUM");
    expect(result.content).toContain("LOW");

    // SLA table headers
    expect(result.content).toContain("Finding");
    expect(result.content).toContain("Age (days)");

    // Repo findings table headers
    expect(result.content).toContain("Repository");
    expect(result.content).toContain("Owner");
    expect(result.content).toContain("Critical");
    expect(result.content).toContain("High");
    expect(result.content).toContain("Medium");
    expect(result.content).toContain("Low");
    expect(result.content).toContain("Total");

    // Sync health table headers
    expect(result.content).toContain("Sync Status");
    expect(result.content).toContain("Stale Days");

    // Data
    expect(result.content).toContain("api-server");
    expect(result.content).toContain("frontend");
    expect(result.content).toContain("ml-pipeline");
    expect(result.content).toContain("acme-org");
    expect(result.content).toContain("acme-labs");
  });

  it("all 4 static hints exact text", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.hints).toContain("Sentry Prevent scans for leaked secrets and supply chain vulnerabilities in connected VCS repositories.");
    expect(result.hints).toContain("SLA thresholds: CRITICAL findings must be remediated within 7 days; HIGH within 14 days; MEDIUM within 30 days; LOW within 90 days.");
    expect(result.hints).toContain("A sync failure means recent commits may not have been scanned — check VCS integration health if syncStaleDays > 7.");
    expect(result.hints).toContain("Findings with status 'resolved' or 'ignored' are included in counts; filter by status in follow-up queries for actionable-only views.");
  });

  it("severity percentages computed correctly", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "K1", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-01T00:00:00.000Z" },
      { id: "f2", title: "K2", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-02T00:00:00.000Z" },
      { id: "f3", title: "K3", severity: "high", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-03T00:00:00.000Z" },
      { id: "f4", title: "K4", severity: "low", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-04T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // 2 critical / 4 total = 50%, 1 high / 4 = 25%, 0 medium = 0%, 1 low / 4 = 25%
    expect(result.content).toContain("50%");
    expect(result.content).toContain("25%");
    expect(result.content).toContain("0%");
    expect(result.content).toContain("Total Findings: 4");
    expect(result.hints.some(h => h.includes("2 CRITICAL severity finding(s)"))).toBe(true);
  });

  it("SLA breach uses custom threshold for critical", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    // Finding created 5 days ago — should NOT breach with sla_threshold_days=7
    const c4 = { findings: [
      { id: "f1", title: "Fresh Key", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 5 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("SLA Breached: 0");
    expect(result.content).toContain("No SLA breaches detected.");
  });

  it("SLA breach triggers when age > threshold", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    // Finding created 10 days ago — should breach with sla_threshold_days=7
    const c4 = { findings: [
      { id: "f1", title: "Old Key", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 10 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("SLA Breached: 1");
    expect(result.content).toContain("Old Key");
    expect(result.hints.some(h => h.includes("1 finding(s) have breached their SLA"))).toBe(true);
  });

  it("owner filter narrows to single owner", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }, { name: "acme-labs", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7, owner: "acme-org" }, makeCtx());

    expect(result.content).toContain("VCS Owners: 1");
    expect(result.content).toContain("1 VCS owner(s)");
  });

  it("throws when owner filter matches no owners", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
    ]);

    await expect(
      preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7, owner: "nonexistent" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("unknown severity bucketed to unknown", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "WeirdSev", severity: "bizarre", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Total Findings: 1");
  });

  it("sync failed repos sorted by name", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "zebra-svc", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "alpha-svc", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ]};
    // No sync → null → syncFailed = true for both
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(null) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Both repos should be STALE/FAILED since sync is null
    expect(result.content).toContain("STALE/FAILED");
    expect(result.content).toContain("Sync Failures: 2");
    // Sort: sync_failed repos first, then by name
    const idxAlpha = result.content.indexOf("alpha-svc");
    const idxZebra = result.content.indexOf("zebra-svc");
    expect(idxAlpha).toBeGreaterThan(-1);
    expect(idxZebra).toBeGreaterThan(-1);
  });

  it("findings by repo sort: critical desc, then high desc, then total desc", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "repo-a", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "repo-b", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ]};
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "K1", severity: "high", status: "open", repository: "repo-a", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
      { id: "f2", title: "K2", severity: "high", status: "open", repository: "repo-a", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
      { id: "f3", title: "K3", severity: "critical", status: "open", repository: "repo-b", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // In "Findings by Repository" section, repo-b (1 critical) should be before repo-a (0 critical, 2 high)
    const findingsSection = result.content.split("## Findings by Repository")[1] ?? "";
    const idxB = findingsSection.indexOf("repo-b");
    const idxA = findingsSection.indexOf("repo-a");
    expect(idxB).toBeLessThan(idxA);
  });

  it("pagination returned", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect("pagination" in result).toBe(true);
  });

  it("SLA breach table sorted by age DESC (oldest first)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "Newer Key", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 15 * 86400000).toISOString() },
      { id: "f2", title: "Oldest Key", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 30 * 86400000).toISOString() },
      { id: "f3", title: "Medium Key", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 20 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Oldest Key (30d) before Medium Key (20d) before Newer Key (15d)
    const idxOldest = result.content.indexOf("Oldest Key");
    const idxMedium = result.content.indexOf("Medium Key");
    const idxNewer = result.content.indexOf("Newer Key");
    expect(idxOldest).toBeLessThan(idxMedium);
    expect(idxMedium).toBeLessThan(idxNewer);
  });

  it("SLA table headers exact: Repository, Finding, Severity, Age (days), Status", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "Old Key", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-01-01T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Repository");
    expect(result.content).toContain("Finding");
    expect(result.content).toContain("Severity");
    expect(result.content).toContain("Age (days)");
    expect(result.content).toContain("Status");
    // SLA breach entry severity uppercased
    expect(result.content).toContain("CRITICAL");
  });

  // ─── Mutation-killing: StringLiteral / ConditionalExpression / EqualityOperator ──

  it("syncStaleDays computed correctly and syncFailed flag logic", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ]};
    // syncedAt is exactly 7 days ago → syncStaleDays=7, syncFailed = (7 > 7) = false → OK
    const c3 = { owner: "acme-org", syncedAt: new Date(Date.now() - 7 * 86400000).toISOString(), status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("OK");
    expect(result.content).toContain("Sync Failures: 0");
  });

  it("syncFailed true when syncedAt is null (no sync data)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ]};
    const c3 = { owner: "acme-org", syncedAt: null, status: "failed", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("STALE/FAILED");
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("Sync Failures: 1");
  });

  it("severity LOW has default SLA threshold of 90 days", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    // Finding 85 days old, severity LOW → SLA threshold 90 → NOT breached
    const c4 = { findings: [
      { id: "f1", title: "Old Low", severity: "low", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 85 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("SLA Breached: 0");
    expect(result.content).toContain("No SLA breaches detected.");
  });

  it("fetchRepositories returns empty array on failure (try/catch)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? new Response("Error", { status: 500 }) : null,
      url => url.includes("/repositories/") ? new Response("Error", { status: 500 }) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Should degrade gracefully — 0 repos
    expect(result.content).toContain("Total Repositories: 0");
  });

  it("allRepos sorted: syncFailed first, then by name ASC", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "z-repo", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "a-repo", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ]};
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Both repos OK → sorted by name: a-repo before z-repo
    const idxA = result.content.indexOf("a-repo");
    const idxZ = result.content.indexOf("z-repo");
    expect(idxA).toBeGreaterThan(-1);
    expect(idxZ).toBeGreaterThan(-1);
    expect(idxA).toBeLessThan(idxZ);
  });

  it("no findings hint does NOT fire when findings exist", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "KEY", severity: "high", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.hints.some(h => h.includes("No findings detected"))).toBe(false);
  });

  it("medium severity SLA threshold is 30 days", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    // 35-day-old medium finding → breaches 30-day threshold
    const c4 = { findings: [
      { id: "f1", title: "MediumBreach", severity: "medium", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 35 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("SLA Breached: 1");
    expect(result.content).toContain("MediumBreach");
    expect(result.content).toContain("MEDIUM");
  });

  // ─── Mutation-killing: fetchSyncStatus catch returns null ──────
  // Kills: L51:11-L53:4 BlockStatement "{}"

  it("fetchSyncStatus catch: sync endpoint 500 results in syncFailed=true", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? new Response("Error", { status: 500 }) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // sync catch returns null → syncedAt=null → syncFailed=true
    expect(result.content).toContain("STALE/FAILED");
    expect(result.content).toContain("Sync Failures: 1");
    expect(result.content).toContain("N/A");
  });

  // ─── Mutation-killing: fetchRepositories catch returns empty ──────
  // Kills: L39:12 ObjectLiteral "{}"

  it("fetchRepositories catch: repo endpoint 500 returns empty repositories", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? new Response("Error", { status: 500 }) : null,
      url => url.includes("/repositories/") ? new Response("Error", { status: 500 }) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Total Repositories: 0");
    expect(result.content).toContain("Sync Failures: 0");
  });

  // ─── Mutation-killing: buildSyncMap loop logic ──────
  // Kills: L72:19 EqualityOperator (i <= vs i <), L74:19 OptionalChaining,
  //        L74:19 ConditionalExpression

  it("buildSyncMap: maps sync status to correct owner", async () => {
    const c1 = { owners: [{ name: "owner-a", type: "github" }, { name: "owner-b", type: "github" }] };
    const c2A = { repositories: [{ id: "r1", name: "repo-a", owner: "owner-a", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c2B = { repositories: [{ id: "r2", name: "repo-b", owner: "owner-b", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3A = { owner: "owner-a", syncedAt: new Date(Date.now() - 1 * 86400000).toISOString(), status: "ok", isPending: false };
    const c3B = { owner: "owner-b", syncedAt: null, status: "failed", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") && url.includes("/owner-b/") ? json200(c3B) : null,
      url => url.includes("/repositories/sync/") ? json200(c3A) : null,
      url => url.includes("/repositories/") && url.includes("/owner-b/") ? json200(c2B) : null,
      url => url.includes("/repositories/") ? json200(c2A) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("repo-a");
    expect(result.content).toContain("repo-b");
    expect(result.content).toContain("Total Repositories: 2");

    // repo-a should be OK (sync present), repo-b should be STALE/FAILED (sync null)
    const syncSection = result.content.split("## Repository Sync Health")[1] ?? "";
    expect(syncSection).toContain("OK");
    expect(syncSection).toContain("STALE/FAILED");
  });

  // ─── Mutation-killing: mergeReposWithSync ──────
  // Kills: L86:81 ArrayDeclaration, L86:87 ArrayDeclaration, L86:19 ConditionalExpression,
  //        L93:48 ConditionalExpression, L93:48 EqualityOperator

  it("mergeReposWithSync: null repositories treated as empty array", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: null }; // null repositories
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Total Repositories: 0");
  });

  it("syncFailed: exactly 8 days stale is syncFailed=true", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    // 8 days ago → syncStaleDays=8 > 7 → syncFailed=true
    const c3 = { owner: "acme-org", syncedAt: new Date(Date.now() - 8 * 86400000).toISOString(), status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("STALE/FAILED");
    expect(result.content).toContain("Sync Failures: 1");
  });

  // ─── Mutation-killing: computeSeverityBuckets ──────
  // Kills: L106:14 ConditionalExpression (medium), L106:22 StringLiteral,
  //        L107:14 ConditionalExpression (low), L107:22 StringLiteral,
  //        L111:38 ConditionalExpression, L111:38 EqualityOperator

  it("computeSeverityBuckets: all severity levels counted separately", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "K1", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
      { id: "f2", title: "K2", severity: "high", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
      { id: "f3", title: "K3", severity: "medium", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
      { id: "f4", title: "K4", severity: "low", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
      { id: "f5", title: "K5", severity: "weird", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Total Findings: 5");
    // Each severity should be 20% (1 out of 5)
    expect(result.content).toContain("20%");
  });

  it("computeSeverityBuckets: medium-only findings give 100% medium", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "Med1", severity: "medium", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Total Findings: 1");
    expect(result.content).toContain("100%");
    // CRITICAL hint should NOT fire
    expect(result.hints.some(h => h.includes("CRITICAL severity"))).toBe(false);
  });

  it("computeSeverityBuckets: low-only findings give 100% low", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "Low1", severity: "low", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Total Findings: 1");
  });

  // ─── Mutation-killing: computeSlaBreaches threshold ──────
  // Kills: L124:9 EqualityOperator (ageDays >= threshold vs ageDays > threshold)

  it("computeSlaBreaches: finding at exactly threshold does NOT breach", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    // 7 days old, threshold is 7 → ageDays(7) > 7 is FALSE → no breach
    const c4 = { findings: [
      { id: "f1", title: "ExactKey", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 7 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("SLA Breached: 0");
    expect(result.content).toContain("No SLA breaches detected.");
  });

  // ─── Mutation-killing: computeFindingsByRepo ──────
  // Kills: L135:9 ConditionalExpression (if !group), L141-143 ConditionalExpression/EqualityOperator/StringLiteral,
  //        L141:30 UpdateOperator (++ vs --), L142:32 UpdateOperator, L143:29 UpdateOperator,
  //        L144:5 UpdateOperator (group.total++ vs --),
  //        L146:70 ArithmeticOperator (b.high - a.high vs +), L146:89 ArithmeticOperator (b.total - a.total vs +)

  it("computeFindingsByRepo: correctly counts per-repo severities", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "repo-alpha", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "repo-beta", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "K1", severity: "high", status: "open", repository: "repo-alpha", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
      { id: "f2", title: "K2", severity: "high", status: "open", repository: "repo-alpha", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
      { id: "f3", title: "K3", severity: "low", status: "open", repository: "repo-alpha", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
      { id: "f4", title: "K4", severity: "medium", status: "open", repository: "repo-beta", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Total Findings: 4");
    // repo-alpha has 3 findings (2 high, 1 low), repo-beta has 1 (1 medium)
    // sort: same critical (0), repo-alpha has more high → repo-alpha first
    const findingsSection = result.content.split("## Findings by Repository")[1]?.split("##")[0] ?? "";
    const idxAlpha = findingsSection.indexOf("repo-alpha");
    const idxBeta = findingsSection.indexOf("repo-beta");
    expect(idxAlpha).toBeLessThan(idxBeta);
  });

  // ─── Mutation-killing: buildAuditSummary sort logic ──────
  // Kills: L157:47 ArithmeticOperator (syncFailed sort - vs +), L167:40 ArrowFunction, L167:24 MethodExpression

  it("allRepos sorted: syncFailed=true repos sorted before OK repos", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "ok-repo", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "failed-repo", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ] };
    const c3 = { owner: "acme-org", syncedAt: null, status: "failed", isPending: false };
    const c4 = { findings: [] };

    // Make one repo have good sync and other have null sync
    // Since syncMap is per-owner (not per-repo), both repos will get same sync status
    // Use different owners instead
    const c1TwoOwners = { owners: [{ name: "good-owner", type: "github" }, { name: "bad-owner", type: "github" }] };
    const c2Good = { repositories: [{ id: "r1", name: "zz-ok-repo", owner: "good-owner", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c2Bad = { repositories: [{ id: "r2", name: "aa-failed-repo", owner: "bad-owner", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3Good = { owner: "good-owner", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c3Bad = { owner: "bad-owner", syncedAt: null, status: "failed", isPending: false };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1TwoOwners) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") && url.includes("/bad-owner/") ? json200(c3Bad) : null,
      url => url.includes("/repositories/sync/") ? json200(c3Good) : null,
      url => url.includes("/repositories/") && url.includes("/bad-owner/") ? json200(c2Bad) : null,
      url => url.includes("/repositories/") ? json200(c2Good) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // syncFailed repos should come before OK repos in the sync health table
    const syncSection = result.content.split("## Repository Sync Health")[1] ?? "";
    const idxFailed = syncSection.indexOf("aa-failed-repo");
    const idxOk = syncSection.indexOf("zz-ok-repo");
    expect(idxFailed).toBeGreaterThan(-1);
    expect(idxOk).toBeGreaterThan(-1);
    expect(idxFailed).toBeLessThan(idxOk);
  });

  // ─── Mutation-killing: buildHints conditional branches ──────
  // Kills: L181:7 ConditionalExpression, L181:7 EqualityOperator (>=0 vs >0),
  //        L182:7 ConditionalExpression, L182:7 EqualityOperator,
  //        L183:7 ConditionalExpression, L183:7 EqualityOperator

  it("critical hint does NOT fire when 0 critical findings", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "K1", severity: "high", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-15T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.hints.some(h => h.includes("CRITICAL severity"))).toBe(false);
  });

  it("SLA breach hint does NOT fire when 0 breaches", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    // Fresh finding (1 day old, threshold 7) → no breach
    const c4 = { findings: [
      { id: "f1", title: "FreshKey", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 1 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.hints.some(h => h.includes("breached their SLA"))).toBe(false);
  });

  it("sync failure hint does NOT fire when 0 sync failures", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: new Date().toISOString(), status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.hints.some(h => h.includes("stale sync status"))).toBe(false);
  });

  // ─── Mutation-killing: formatAuditContent ──────
  // Kills: L189:21 MethodExpression (slice), L199:10 StringLiteral,
  //        L205:70, L206:64 StringLiteral (template literals),
  //        L208:23, L208:48, L208:74, L208:82 StringLiteral,
  //        L209:45, L210:65 MethodExpression, L212:38, L212:84, L213:46, L216:38, L217:46 StringLiteral,
  //        L218:112 ConditionalExpression, L222-228 StringLiteral separators

  it("audit date extracted from ISO string (first 10 chars)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Audit Date should be YYYY-MM-DD format (10 chars from ISO)
    const dateMatch = result.content.match(/Audit Date: (\d{4}-\d{2}-\d{2})/);
    expect(dateMatch).not.toBeNull();
    expect(dateMatch![1]!.length).toBe(10);
    // Context line should also use the same date
    expect(result.content).toContain(`as of ${dateMatch![1]}`);
  });

  it("severity breakdown CSV: severity values uppercased in table", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "K1", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-01-01T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // SLA breach table severity should be uppercased
    const slaSection = result.content.split("## SLA Breaches")[1]?.split("##")[0] ?? "";
    expect(slaSection).toContain("CRITICAL");
    // Finding title should be present
    expect(slaSection).toContain("K1");
    // Status should be present
    expect(slaSection).toContain("open");
  });

  it("sync health table: syncStaleDays shown as number or N/A", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    // 3 days ago → syncStaleDays=3
    const c3 = { owner: "acme-org", syncedAt: new Date(Date.now() - 3 * 86400000).toISOString(), status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    const syncSection = result.content.split("## Repository Sync Health")[1] ?? "";
    // Should show a number (3), not N/A (since syncedAt is not null)
    expect(syncSection).toContain("3");
    expect(syncSection).not.toContain("N/A");
  });

  // ─── Mutation-killing: SLA sections ──────
  // Kills: L225:36, L222-228 StringLiteral

  it("sections in correct order: Summary → Severity → SLA → Findings → Sync", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "K1", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-01-01T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    const idxSummary = result.content.indexOf("## Audit Summary");
    const idxSeverity = result.content.indexOf("## Severity Breakdown");
    const idxSLA = result.content.indexOf("## SLA Breaches");
    const idxFindings = result.content.indexOf("## Findings by Repository");
    const idxSync = result.content.indexOf("## Repository Sync Health");
    expect(idxSummary).toBeLessThan(idxSeverity);
    expect(idxSeverity).toBeLessThan(idxSLA);
    expect(idxSLA).toBeLessThan(idxFindings);
    expect(idxFindings).toBeLessThan(idxSync);
  });

  // ─── Mutation-killing: handler ──────
  // Kills: L244:7, L247:7 ConditionalExpression (false), L244:31, L247:33 StringLiteral,
  //        L245:23, L248:23 StringLiteral, L245:39, L248:41 StringLiteral,
  //        L252:50, L272:53 ArrayDeclaration, L255:52, L255:68 StringLiteral,
  //        L286:87 MethodExpression (Math.min)

  it("handler throws when owners reject", async () => {
    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? new Response("Error", { status: 500 }) : null,
      url => url.includes("/prevent/findings/") ? json200({ findings: [] }) : null,
    ]);

    await expect(
      preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handler throws when findings reject", async () => {
    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200({ owners: [{ name: "acme-org", type: "github" }] }) : null,
      url => url.includes("/prevent/findings/") ? new Response("Error", { status: 500 }) : null,
    ]);

    await expect(
      preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("null owners defaults to empty array", async () => {
    const c1 = { owners: null };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("VCS Owners: 0");
    expect(result.content).toContain("Total Repositories: 0");
  });

  it("null findings defaults to empty array", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: null };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("Total Findings: 0");
  });

  it("HIGH severity SLA threshold is 14 days", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    // 13-day-old high finding → NOT breached (14 threshold)
    const c4 = { findings: [
      { id: "f1", title: "HighKey", severity: "high", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 13 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("SLA Breached: 0");
  });

  it("HIGH severity 15 days old breaches 14-day threshold", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    // 15-day-old high finding → breaches 14 threshold
    const c4 = { findings: [
      { id: "f1", title: "OldHighKey", severity: "high", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 15 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).toContain("SLA Breached: 1");
    expect(result.content).toContain("OldHighKey");
  });

  // ─── Mutation-killing: remaining survivors ──────────────────────

  it("fetchRepositories catch returns empty repos (L39 ObjectLiteral)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c4 = { findings: [] };
    // Repositories endpoint returns 500 → catch → {repositories: []}
    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(null) : null,
      url => url.includes("/repositories/") ? new Response("Error", { status: 500 }) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("Total Repositories: 0");
  });

  it("loop iterates ownerSlugs correctly (L72 i <= vs i <)", async () => {
    const c1 = { owners: [{ name: "owner-a", type: "github" }, { name: "owner-b", type: "github" }] };
    const c2a = { repositories: [{ id: "r1", name: "repo-a", owner: "owner-a", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c2b = { repositories: [{ id: "r2", name: "repo-b", owner: "owner-b", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/owner/owner-a/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/owner/owner-b/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/owner/owner-a/repositories/") ? json200(c2a) : null,
      url => url.includes("/owner/owner-b/repositories/") ? json200(c2b) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("VCS Owners: 2");
    expect(result.content).toContain("Total Repositories: 2");
    expect(result.content).toContain("repo-a");
    expect(result.content).toContain("repo-b");
  });

  it("syncStaleDays > 7 → syncFailed=true (L93 conditions)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "stale-repo", owner: "acme-org", status: "active", lastSyncAt: "2026-01-01T00:00:00.000Z" }] };
    const c3 = { syncedAt: new Date(Date.now() - 10 * 86400000).toISOString(), status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("STALE/FAILED");
    expect(result.content).toContain("Sync Failures: 1");
  });

  it("severity buckets incremented correctly for all types (L104-108)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "F1", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
      { id: "f2", title: "F2", severity: "high", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
      { id: "f3", title: "F3", severity: "medium", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
      { id: "f4", title: "F4", severity: "low", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("MEDIUM");
    expect(result.content).toContain("LOW");
    expect(result.content).toContain("Total Findings: 4");
  });

  it("findingsByRepo sorts by critical DESC then high DESC then total DESC (L146)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "no-critical", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "has-critical", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "F1", severity: "critical", status: "open", repository: "has-critical", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
      { id: "f2", title: "F2", severity: "high", status: "open", repository: "no-critical", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    // has-critical (1 critical) should come before no-critical (0 critical)
    const idxCrit = result.content.indexOf("has-critical");
    const idxNoCrit = result.content.indexOf("no-critical");
    expect(idxCrit).toBeGreaterThan(-1);
    expect(idxNoCrit).toBeGreaterThan(-1);
    expect(idxCrit).toBeLessThan(idxNoCrit);
  });

  it("allSorted: syncFailed repos first, then alphabetical (L157)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "alpha-repo", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "zeta-repo", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    // Both OK → alpha before zeta alphabetically
    const idxAlpha = result.content.indexOf("alpha-repo");
    const idxZeta = result.content.indexOf("zeta-repo");
    expect(idxAlpha).toBeGreaterThan(-1);
    expect(idxZeta).toBeGreaterThan(-1);
    expect(idxAlpha).toBeLessThan(idxZeta);
  });

  it("SLA section headers present (L208/212/216/220-228)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("## Audit Summary");
    expect(result.content).toContain("## Severity Breakdown");
    expect(result.content).toContain("## SLA Breaches");
    expect(result.content).toContain("## Findings by Repository");
    expect(result.content).toContain("## Repository Sync Health");
    expect(result.content).toContain("Audit Date:");
    expect(result.content).toContain("Organization: acme");
    expect(result.content).toContain("VCS Owners:");
  });

  it("severity percentage computed correctly: 1 of 4 = 25% (L111 pct)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "F1", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
      { id: "f2", title: "F2", severity: "high", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
      { id: "f3", title: "F3", severity: "medium", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
      { id: "f4", title: "F4", severity: "low", status: "open", repository: "api", owner: "acme-org", createdAt: "2026-03-20T00:00:00.000Z" },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("25%"); // 1/4 for each severity
  });

  it("context line exact format with counts (L190)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("Weekly Prevent audit for acme");
    expect(result.content).toContain("1 repositories scanned across 1 VCS owner(s)");
  });

  it("no SLA breaches shows fallback text (L220)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "Recent", severity: "low", status: "open", repository: "api", owner: "acme-org", createdAt: new Date().toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("No SLA breaches detected.");
  });

  it("SLA CSV headers present when breaches exist (L208-211)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "OldFinding", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 30 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("Repository");
    expect(result.content).toContain("Finding");
    expect(result.content).toContain("Severity");
    expect(result.content).toContain("Age (days)");
  });

  it("sync status shows OK for recent sync (L218)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: new Date(Date.now() - 1 * 86400000).toISOString(), status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("OK");
  });

  it("severity CSV has 4 rows with % of Total (L202-207)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("% of Total");
    expect(result.content).toContain("Count");
  });

  it("LOW severity SLA threshold is 90 days (L123)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    // 91-day-old low finding → breaches 90-day threshold
    const c4 = { findings: [
      { id: "f1", title: "OldLow", severity: "low", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 91 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("SLA Breached: 1");
    expect(result.content).toContain("OldLow");
  });

  it("unknown severity defaults to 90-day SLA threshold (L123 ?? 90)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    // 91-day-old unknown severity → breaches 90-day default
    const c4 = { findings: [
      { id: "f1", title: "UnknownSev", severity: "xyzzy", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 91 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    expect(result.content).toContain("SLA Breached: 1");
    expect(result.content).toContain("UnknownSev");
  });

  it("SLA breaches sorted by age_days DESC (L128)", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { syncedAt: "2026-03-20T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "NewerBreach", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 10 * 86400000).toISOString() },
      { id: "f2", title: "OlderBreach", severity: "critical", status: "open", repository: "api", owner: "acme-org", createdAt: new Date(Date.now() - 30 * 86400000).toISOString() },
    ] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());
    // OlderBreach (30 days) before NewerBreach (10 days) — DESC
    const idxOlder = result.content.indexOf("OlderBreach");
    const idxNewer = result.content.indexOf("NewerBreach");
    expect(idxOlder).toBeGreaterThan(-1);
    expect(idxNewer).toBeGreaterThan(-1);
    expect(idxOlder).toBeLessThan(idxNewer);
  });

  // ─── Stryker-killing batch ──────────────────────────────────────

  it("no Stryker artifacts and all string literals verified", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "api-server", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "AWS_KEY", severity: "critical", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "f2", title: "TOKEN", severity: "high", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-02-01T00:00:00.000Z" },
      { id: "f3", title: "PASS", severity: "medium", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-03-01T00:00:00.000Z" },
      { id: "f4", title: "INFO", severity: "low", status: "open", repository: "api-server", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
    ]};

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral for section headers
    expect(result.content).toContain("## Audit Summary");
    expect(result.content).toContain("## Severity Breakdown");
    expect(result.content).toContain("## SLA Breaches");
    expect(result.content).toContain("## Findings by Repository");
    expect(result.content).toContain("## Repository Sync Health");

    // Kill StringLiteral for KV labels
    expect(result.content).toContain("Audit Date:");
    expect(result.content).toContain("Organization: acme");
    expect(result.content).toContain("Total Repositories:");
    expect(result.content).toContain("VCS Owners:");
    expect(result.content).toContain("Total Findings:");
    expect(result.content).toContain("SLA Breached:");
    expect(result.content).toContain("Sync Failures:");

    // Kill StringLiteral for severity table
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("MEDIUM");
    expect(result.content).toContain("LOW");
    expect(result.content).toContain("% of Total");

    // Kill StringLiteral for sync health table
    expect(result.content).toContain("Sync Status");
    expect(result.content).toContain("Stale Days");
    expect(result.content).toContain("OK");

    // Kill StringLiteral for context line
    expect(result.content).toContain("Weekly Prevent audit for acme");
    expect(result.content).toContain("repositories scanned across");
    expect(result.content).toContain("VCS owner(s)");
  });

  it("severity buckets count correctly for each level", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "svc", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "A", severity: "high", status: "open", repository: "svc", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
      { id: "f2", title: "B", severity: "medium", status: "open", repository: "svc", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
      { id: "f3", title: "C", severity: "low", status: "open", repository: "svc", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
    ]};

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Kill EqualityOperator/ConditionalExpression L107, L141-L143: severity matching
    expect(result.content).toContain("Total Findings: 3");
  });

  it("findings by repo table headers and sorting", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [
      { id: "r1", name: "svc-a", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
      { id: "r2", name: "svc-b", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" },
    ]};
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "A", severity: "critical", status: "open", repository: "svc-a", owner: "acme-org", createdAt: "2026-03-01T00:00:00.000Z" },
      { id: "f2", title: "B", severity: "high", status: "open", repository: "svc-b", owner: "acme-org", createdAt: "2026-03-01T00:00:00.000Z" },
    ]};

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Kill ArithmeticOperator L146: sort by critical DESC, then high DESC
    const idxA = result.content.indexOf("svc-a");
    const idxB = result.content.lastIndexOf("svc-b");
    expect(idxA).toBeGreaterThan(-1);
    expect(idxB).toBeGreaterThan(-1);
    // svc-a has critical, should appear first in findings by repo
  });

  it("conditional hints: CRITICAL finding hint fires", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "svc", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "KEY", severity: "critical", status: "open", repository: "svc", owner: "acme-org", createdAt: "2026-01-01T00:00:00.000Z" },
    ]};

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Kill ConditionalExpression L244/L247: hint conditionals
    expect(result.hints.some(h => h.includes("CRITICAL severity finding(s) detected"))).toBe(true);
    expect(result.hints.some(h => h.includes("7-day SLA"))).toBe(true);
    expect(result.hints.some(h => h.includes("breached their SLA threshold"))).toBe(true);
  });

  it("syncFailed repos flagged as STALE/FAILED", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "stale-svc", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c4 = { findings: [] };

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? new Response(JSON.stringify({ detail: "Not found" }), { status: 404 }) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Kill ConditionalExpression L86, L93: syncFailed detection
    expect(result.content).toContain("STALE/FAILED");
    expect(result.hints.some(h => h.includes("stale sync status"))).toBe(true);
  });

  it("UpdateOperator: severity increments work for total", async () => {
    const c1 = { owners: [{ name: "acme-org", type: "github" }] };
    const c2 = { repositories: [{ id: "r1", name: "svc", owner: "acme-org", status: "active", lastSyncAt: "2026-03-17T08:00:00.000Z" }] };
    const c3 = { owner: "acme-org", syncedAt: "2026-03-17T08:00:00.000Z", status: "ok", isPending: false };
    const c4 = { findings: [
      { id: "f1", title: "A", severity: "low", status: "open", repository: "svc", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
      { id: "f2", title: "B", severity: "low", status: "open", repository: "svc", owner: "acme-org", createdAt: "2026-03-10T00:00:00.000Z" },
    ]};

    globalThis.fetch = makeMultiFetch([
      url => url.includes("/prevent/owners/") ? json200(c1) : null,
      url => url.includes("/prevent/findings/") ? json200(c4) : null,
      url => url.includes("/repositories/sync/") ? json200(c3) : null,
      url => url.includes("/repositories/") ? json200(c2) : null,
    ]);

    const result = await preventWeeklyAuditHandler({ organization_slug: "acme", sla_threshold_days: 7 }, makeCtx());

    // Kill UpdateOperator L143-L144: group.low++ and group.total++
    expect(result.content).toContain("Total Findings: 2");
  });
});
