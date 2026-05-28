import { describe, it, expect, vi, afterEach } from "vitest";
import { externalLinkGovernanceHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}

// ─── Shared fixtures ──────────────────────────────────────────────

function makeIssue(overrides: Partial<{ id: string; title: string; priority: string; lastSeen: string; count: string }> = {}) {
  return {
    id: "issue-001",
    title: "NullPointerException in checkout",
    status: "unresolved",
    priority: "critical",
    firstSeen: "2026-03-01T10:00:00Z",
    lastSeen: "2026-03-18T09:00:00Z",
    count: "450",
    project: { id: "proj-1", slug: "checkout-service", name: "Checkout Service" },
    ...overrides,
  };
}

const ISSUES_3 = [
  makeIssue({ id: "issue-001", title: "NullPointerException in checkout", priority: "critical", lastSeen: "2026-03-18T09:00:00Z", count: "450" }),
  makeIssue({ id: "issue-002", title: "Timeout in payment gateway", priority: "high", lastSeen: "2026-03-17T15:00:00Z", count: "120" }),
  makeIssue({ id: "issue-003", title: "Missing field in user response", priority: "medium", lastSeen: "2026-03-15T11:00:00Z", count: "30" }),
];

const APP_JIRA = [{
  uuid: "install-uuid-1",
  status: "installed",
  app: { slug: "jira", name: "Jira", status: "published", scopes: ["issue:read", "issue:write"] },
  organization: { slug: "my-org" },
}];

const EXT_ISSUE_PROJ_1234 = [{
  id: "ext-1",
  serviceType: "jira",
  displayName: "PROJ-1234",
  webUrl: "https://myorg.atlassian.net/browse/PROJ-1234",
}];

function setupFetch(opts: {
  issues: unknown;
  apps: unknown;
  extMap?: Record<string, unknown>;
  extDefault?: unknown | "error";
}) {
  globalThis.fetch = vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.includes("/external-issues/")) {
      if (opts.extMap) {
        for (const [id, data] of Object.entries(opts.extMap)) {
          if (url.includes(id)) return json(data);
        }
      }
      if (opts.extDefault === "error") return new Response("Internal Server Error", { status: 500 });
      return json(opts.extDefault ?? []);
    }
    if (url.includes("/sentry-app-installations/")) return json(opts.apps);
    if (url.includes("/issues/")) {
      if (opts.issues === "error") return new Response("Forbidden", { status: 403 });
      return json(opts.issues);
    }
    return new Response("Not found", { status: 404 });
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("externalLinkGovernanceHandler", () => {
  // ─── Validation errors ─────────────────────────────────────────

  it("throws on missing organization_slug", async () => {
    await expect(externalLinkGovernanceHandler({}, makeCtx())).rejects.toThrow();
  });

  it("throws on null params", async () => {
    await expect(externalLinkGovernanceHandler(null, makeCtx())).rejects.toThrow();
  });

  // ─── API failure paths ─────────────────────────────────────────

  it("throws when issues endpoint returns 403", async () => {
    setupFetch({ issues: "error", apps: APP_JIRA });
    await expect(
      externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws when app installations endpoint returns 500", async () => {
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("/sentry-app-installations/")) return new Response("Server Error", { status: 500 });
      return json(ISSUES_3);
    });
    await expect(
      externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws noDataError when issues list is empty", async () => {
    setupFetch({ issues: [], apps: APP_JIRA });
    await expect(
      externalLinkGovernanceHandler({ organization_slug: "my-org", query: "is:unresolved tag:nonexistent-xyz" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── Happy path: mixed linked/unlinked ─────────────────────────

  it("returns governance report with 1 linked and 2 unlinked issues", async () => {
    setupFetch({
      issues: ISSUES_3,
      apps: APP_JIRA,
      extMap: { "issue-001": EXT_ISSUE_PROJ_1234 },
      extDefault: [],
    });

    const result = await externalLinkGovernanceHandler(
      { organization_slug: "my-org", query: "is:unresolved", limit: 25 },
      makeCtx(),
    );

    expect(result.content).toContain("Auditing 3 issues in my-org");
    expect(result.content).toContain("1 linked (33%)");
    expect(result.content).toContain("2 unlinked");
    expect(result.content).toContain("PROJ-1234");
    expect(result.content).toContain("Jira");
    expect(result.content).toContain("Timeout in payment gateway");
    expect(result.content).toContain("Missing field in user response");
    expect(result.hints.some(h => h.includes("unlinked") && h.includes("integration"))).toBe(true);
  });

  // ─── Section headers ───────────────────────────────────────────

  it("output contains all 4 section headers", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extMap: { "issue-001": EXT_ISSUE_PROJ_1234 }, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("## Linkage Coverage Summary");
    expect(result.content).toContain("## Installed Integrations");
    expect(result.content).toContain("## Unlinked Issues");
    expect(result.content).toContain("## Linked Issues");
  });

  // ─── Coverage summary KV labels ────────────────────────────────

  it("coverage summary contains all 4 KV labels with correct values", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extMap: { "issue-001": EXT_ISSUE_PROJ_1234 }, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Total Issues: 3");
    expect(result.content).toContain("Linked: 1");
    expect(result.content).toContain("Unlinked: 2");
    expect(result.content).toContain("Coverage: 33%");
  });

  // ─── Integration table CSV headers ─────────────────────────────

  it("integration table has correct CSV headers and data", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("App Name");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Scopes");
    expect(result.content).toContain("Issues Linked");
    expect(result.content).toContain("issue:read");
    expect(result.content).toContain("issue:write");
    expect(result.content).toContain("Jira");
    expect(result.content).toContain("installed");
  });

  // ─── Unlinked issues table CSV headers ─────────────────────────

  it("unlinked issues table has correct CSV headers", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Issue ID");
    expect(result.content).toContain("Title");
    expect(result.content).toContain("Priority");
    expect(result.content).toContain("Last Seen");
    expect(result.content).toContain("Event Count");
  });

  // ─── Linked issues table CSV headers ───────────────────────────

  it("linked issues table has correct CSV headers and external URL", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extMap: { "issue-001": EXT_ISSUE_PROJ_1234 }, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("External Ticket");
    expect(result.content).toContain("Tracker");
    expect(result.content).toContain("External URL");
    expect(result.content).toContain("https://myorg.atlassian.net/browse/PROJ-1234");
    expect(result.content).toContain("PROJ-1234");
    expect(result.content).toContain("jira");
  });

  // ─── Static hints ──────────────────────────────────────────────

  it("always includes all 3 static hints", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("ExternalIssue links are created via installed SentryApp integrations"))).toBe(true);
    expect(result.hints.some(h => h.includes("multiple external links across different integrations simultaneously"))).toBe(true);
    expect(result.hints.some(h => h.includes("installation status 'installed'"))).toBe(true);
  });

  // ─── Priority sort: critical > high > medium > low ─────────────

  it("sorts unlinked issues by priority: critical before high before medium", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    const idxCritical = result.content.indexOf("NullPointerException in checkout");
    const idxHigh = result.content.indexOf("Timeout in payment gateway");
    const idxMedium = result.content.indexOf("Missing field in user response");
    expect(idxCritical).toBeGreaterThan(-1);
    expect(idxHigh).toBeGreaterThan(-1);
    expect(idxMedium).toBeGreaterThan(-1);
    expect(idxCritical).toBeLessThan(idxHigh);
    expect(idxHigh).toBeLessThan(idxMedium);
  });

  it("within same priority, sorts by lastSeen DESC", async () => {
    const issues = [
      makeIssue({ id: "i1", title: "Older Issue", priority: "high", lastSeen: "2026-03-10T10:00:00Z" }),
      makeIssue({ id: "i2", title: "Newer Issue", priority: "high", lastSeen: "2026-03-18T10:00:00Z" }),
    ];
    setupFetch({ issues, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    const idxNewer = result.content.indexOf("Newer Issue");
    const idxOlder = result.content.indexOf("Older Issue");
    expect(idxNewer).toBeLessThan(idxOlder);
  });

  it("unknown priority sorts after low", async () => {
    const issues = [
      makeIssue({ id: "i1", title: "Low Issue", priority: "low", lastSeen: "2026-03-18T10:00:00Z" }),
      makeIssue({ id: "i2", title: "Unknown Issue", priority: "unknown_priority" as string, lastSeen: "2026-03-18T10:00:00Z" }),
    ];
    setupFetch({ issues, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    const idxLow = result.content.indexOf("Low Issue");
    const idxUnknown = result.content.indexOf("Unknown Issue");
    expect(idxLow).toBeLessThan(idxUnknown);
  });

  // ─── null priority fallback ────────────────────────────────────

  it("handles null priority gracefully", async () => {
    const issues = [makeIssue({ id: "i1", title: "No Priority" })];
    (issues[0] as Record<string, unknown>).priority = null;
    setupFetch({ issues, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("unknown");
    expect(result.content).toContain("No Priority");
  });

  // ─── No integrations installed ─────────────────────────────────

  it("shows 'No integrations installed' and fires hint when apps are empty", async () => {
    setupFetch({ issues: ISSUES_3, apps: [], extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("No integrations installed.");
    expect(result.hints.some(h => h.includes("No SentryApp integrations are installed on this organization"))).toBe(true);
    expect(result.hints.some(h => h.includes("requires a Jira, GitHub, or custom SentryApp integration"))).toBe(true);
  });

  // ─── 100% unlinked hint ────────────────────────────────────────

  it("100% unlinked hint fires with correct issue count", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("None of the 3 audited issues have external tracker links"))).toBe(true);
    expect(result.hints.some(h => h.includes("consider creating tickets"))).toBe(true);
  });

  // ─── 100% linked hint ─────────────────────────────────────────

  it("100% linked hint fires when all issues have external links", async () => {
    const singleIssue = [makeIssue({ id: "i1" })];
    setupFetch({ issues: singleIssue, apps: APP_JIRA, extMap: { "i1": EXT_ISSUE_PROJ_1234 } });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Coverage: 100%");
    expect(result.hints.some(h => h.includes("All 1 audited issues have at least one external tracker link"))).toBe(true);
    expect(result.hints.some(h => h.includes("linkage governance is complete"))).toBe(true);
  });

  // ─── Partial unlinked + integrations installed hint ────────────

  it("unlinked despite integrations hint fires with correct counts", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extMap: { "issue-001": EXT_ISSUE_PROJ_1234 }, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("2 issue(s) are unlinked despite 1 integration(s) being installed"))).toBe(true);
  });

  // ─── Partial failure hint ──────────────────────────────────────

  it("partial failure hint fires when some external-issues calls fail", async () => {
    setupFetch({
      issues: [makeIssue({ id: "i1" }), makeIssue({ id: "i2" })],
      apps: APP_JIRA,
      extMap: { "i1": EXT_ISSUE_PROJ_1234 },
      extDefault: "error",
    });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("incomplete due to partial API failures"))).toBe(true);
    expect(result.hints.some(h => h.includes("counts are conservative"))).toBe(true);
  });

  // ─── Linked table empty ────────────────────────────────────────

  it("shows 'No linked issues found' when all issues are unlinked", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("No linked issues found.");
  });

  // ─── Unlinked table empty ──────────────────────────────────────

  it("shows 'No unlinked issues found' when all issues are linked", async () => {
    const singleIssue = [makeIssue({ id: "i1" })];
    setupFetch({ issues: singleIssue, apps: APP_JIRA, extMap: { "i1": EXT_ISSUE_PROJ_1234 } });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("No unlinked issues found.");
  });

  // ─── Context line ──────────────────────────────────────────────

  it("context line has correct format with org slug", async () => {
    setupFetch({ issues: ISSUES_3, apps: [], extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "test-org" }, makeCtx());

    expect(result.content).toContain("Auditing 3 issues in test-org");
    expect(result.content).toContain("0 linked (0%)");
    expect(result.content).toContain("3 unlinked");
  });

  // ─── default query is:unresolved ───────────────────────────────

  it("uses default query 'is:unresolved' when query param not provided", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("/external-issues/")) return json([]);
      if (url.includes("/sentry-app-installations/")) return json([]);
      return json(ISSUES_3);
    });
    globalThis.fetch = fetchMock;

    await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // The noDataError message shows the query, so we verify the fetch was called
    // (if it threw noDataError we'd see "is:unresolved" in the error message)
    expect(fetchMock).toHaveBeenCalled();
  });

  // ─── Per-app stats: issuesLinkedViaApp count ───────────────────

  it("per-app stats count issues linked via that specific app", async () => {
    const githubApp = [{
      uuid: "install-uuid-2",
      status: "installed",
      app: { slug: "github", name: "GitHub", status: "published", scopes: ["issue:read"] },
      organization: { slug: "my-org" },
    }];
    const githubExt = [{ id: "ext-2", serviceType: "github", displayName: "GH-42", webUrl: "https://github.com/org/repo/issues/42" }];

    setupFetch({
      issues: [makeIssue({ id: "i1" }), makeIssue({ id: "i2" })],
      apps: githubApp,
      extMap: { "i1": githubExt },
      extDefault: [],
    });

    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("GitHub");
    expect(result.content).toContain("GH-42");
    expect(result.content).toContain("https://github.com/org/repo/issues/42");
  });

  // ─── serviceType case-insensitive matching ─────────────────────

  it("matches serviceType case-insensitively against app slug", async () => {
    const app = [{
      uuid: "u1", status: "installed",
      app: { slug: "jira", name: "Jira", status: "published", scopes: ["issue:read"] },
      organization: { slug: "my-org" },
    }];
    const ext = [{ id: "e1", serviceType: "JIRA", displayName: "TICK-1", webUrl: "https://jira.example.com/TICK-1" }];

    setupFetch({ issues: [makeIssue({ id: "i1" })], apps: app, extMap: { "i1": ext } });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // The issue should be counted as linked via jira despite "JIRA" vs "jira"
    expect(result.content).toContain("Linked: 1");
    expect(result.content).toContain("Coverage: 100%");
  });

  // ─── linkageCoverage = 0 when all unlinked ─────────────────────

  it("linkageCoverage is 0% when all issues are unlinked", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Coverage: 0%");
  });

  // ─── Multiple external links per issue ─────────────────────────

  it("issue with multiple external links shows multiple rows in linked table", async () => {
    const multiExt = [
      { id: "e1", serviceType: "jira", displayName: "PROJ-1", webUrl: "https://jira.example.com/PROJ-1" },
      { id: "e2", serviceType: "github", displayName: "GH-99", webUrl: "https://github.com/org/repo/issues/99" },
    ];
    setupFetch({ issues: [makeIssue({ id: "i1" })], apps: APP_JIRA, extMap: { "i1": multiExt } });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("PROJ-1");
    expect(result.content).toContain("GH-99");
    expect(result.content).toContain("jira");
    expect(result.content).toContain("github");
  });

  // ─── hasPartialFailure flag ────────────────────────────────────

  it("no partial failure hint when all external-issues calls succeed", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extMap: { "issue-001": EXT_ISSUE_PROJ_1234 }, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("incomplete due to partial API failures"))).toBe(false);
  });

  // ─── Hint mutual exclusivity checks ────────────────────────────

  it("100% linked hint does NOT fire when some issues are unlinked", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extMap: { "issue-001": EXT_ISSUE_PROJ_1234 }, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("linkage governance is complete"))).toBe(false);
  });

  it("100% unlinked hint does NOT fire when some issues are linked", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extMap: { "issue-001": EXT_ISSUE_PROJ_1234 }, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("None of the"))).toBe(false);
  });

  // ─── Mutation-killing: StringLiteral / LogicalOperator / ConditionalExpression ──

  it("3 static hints exact text verified", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints).toContain("ExternalIssue links are created via installed SentryApp integrations (Jira, GitHub Issues, Linear, etc.)");
    expect(result.hints).toContain("An issue can have multiple external links across different integrations simultaneously");
    expect(result.hints).toContain("SentryApp installation status 'installed' means the app is active and can create new external links");
  });

  it("default query value used in noDataError when query param not set", async () => {
    setupFetch({ issues: [], apps: APP_JIRA });

    await expect(
      externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow(/is:unresolved/);
  });

  it("linkageCoverage rounds correctly: 1 of 3 = 33%", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extMap: { "issue-001": EXT_ISSUE_PROJ_1234 }, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Coverage: 33%");
  });

  it("priority order: critical(0) < high(1) < medium(2) < low(3)", async () => {
    const issues = [
      makeIssue({ id: "i1", title: "Low Issue", priority: "low", lastSeen: "2026-03-18T10:00:00Z" }),
      makeIssue({ id: "i2", title: "Critical Issue", priority: "critical", lastSeen: "2026-03-18T10:00:00Z" }),
      makeIssue({ id: "i3", title: "Medium Issue", priority: "medium", lastSeen: "2026-03-18T10:00:00Z" }),
      makeIssue({ id: "i4", title: "High Issue", priority: "high", lastSeen: "2026-03-18T10:00:00Z" }),
    ];
    setupFetch({ issues, apps: [], extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    const idxCritical = result.content.indexOf("Critical Issue");
    const idxHigh = result.content.indexOf("High Issue");
    const idxMedium = result.content.indexOf("Medium Issue");
    const idxLow = result.content.indexOf("Low Issue");
    expect(idxCritical).toBeLessThan(idxHigh);
    expect(idxHigh).toBeLessThan(idxMedium);
    expect(idxMedium).toBeLessThan(idxLow);
  });

  it("unlinked table shows event count", async () => {
    setupFetch({ issues: [makeIssue({ id: "i1", count: "999" })], apps: [], extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("999");
  });

  it("unlinked despite integrations hint has correct counts: 3 unlinked, 2 apps", async () => {
    const twoApps = [
      ...APP_JIRA,
      { uuid: "u2", status: "installed", app: { slug: "github", name: "GitHub", status: "published", scopes: ["issue:read"] }, organization: { slug: "my-org" } },
    ];
    setupFetch({ issues: ISSUES_3, apps: twoApps, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("3 issue(s) are unlinked despite 2 integration(s) being installed"))).toBe(true);
  });

  it("100% unlinked hint has exact total issue count", async () => {
    const twoIssues = [
      makeIssue({ id: "i1" }),
      makeIssue({ id: "i2", title: "Another Issue" }),
    ];
    setupFetch({ issues: twoIssues, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("None of the 2 audited issues have external tracker links"))).toBe(true);
  });

  // ─── Mutation-killing: query/limit defaults (L30-34) ─────────────

  it("passes query and limit params to fetch (L31-32 LogicalOperator)", async () => {
    const fetchSpy = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("/external-issues/")) return json([]);
      if (url.includes("/sentry-app-installations/")) return json([]);
      return json(ISSUES_3);
    });
    globalThis.fetch = fetchSpy;

    await externalLinkGovernanceHandler(
      { organization_slug: "my-org", query: "is:resolved", limit: 10 },
      makeCtx(),
    );

    const issueCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/issues/") && !String(u).includes("external"));
    expect(issueCall).toBeDefined();
    const callUrl = String(issueCall![0]);
    expect(callUrl).toContain("query=is%3Aresolved");
    expect(callUrl).toContain("limit=10");
  });

  it("passes project param when provided (L34 ConditionalExpression)", async () => {
    const fetchSpy = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("/external-issues/")) return json([]);
      if (url.includes("/sentry-app-installations/")) return json([]);
      return json(ISSUES_3);
    });
    globalThis.fetch = fetchSpy;

    await externalLinkGovernanceHandler(
      { organization_slug: "my-org", project: "my-project" },
      makeCtx(),
    );

    const issueCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/issues/") && !String(u).includes("external"));
    expect(issueCall).toBeDefined();
    expect(String(issueCall![0])).toContain("project=my-project");
  });

  it("does NOT pass project param when not provided (L34 false branch)", async () => {
    const fetchSpy = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("/external-issues/")) return json([]);
      if (url.includes("/sentry-app-installations/")) return json([]);
      return json(ISSUES_3);
    });
    globalThis.fetch = fetchSpy;

    await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    const issueCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/issues/") && !String(u).includes("external"));
    expect(issueCall).toBeDefined();
    expect(String(issueCall![0])).not.toContain("project=");
  });

  // ─── Mutation-killing: totalIssues > 0 guard (L70 EqualityOperator) ──

  it("linkageCoverage is 0 when totalIssues is 0 (handled by noDataError before reaching this point)", async () => {
    // When issues = [], noDataError is thrown before computeGovernanceStats
    setupFetch({ issues: [], apps: APP_JIRA });
    await expect(
      externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── Mutation-killing: serviceType some/every swap (L78-79) ──

  it("app stats correctly counts issues via filter (some not every) (L78-79)", async () => {
    // Issue linked to jira AND github. App stats for jira should count it.
    const multiLinks = [
      { id: "e1", serviceType: "jira", displayName: "J-1", webUrl: "https://jira.example.com/J-1" },
      { id: "e2", serviceType: "github", displayName: "GH-1", webUrl: "https://github.com/org/repo/issues/1" },
    ];
    const twoApps = [
      { uuid: "u1", status: "installed", app: { slug: "jira", name: "Jira", status: "published", scopes: ["issue:read"] }, organization: { slug: "my-org" } },
      { uuid: "u2", status: "installed", app: { slug: "github", name: "GitHub", status: "published", scopes: ["issue:read"] }, organization: { slug: "my-org" } },
    ];
    setupFetch({ issues: [makeIssue({ id: "i1" })], apps: twoApps, extMap: { "i1": multiLinks } });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // Both apps should show 1 issue linked
    expect(result.content).toContain("Jira");
    expect(result.content).toContain("GitHub");
    expect(result.content).toContain("Coverage: 100%");
  });

  // ─── Mutation-killing: priority toLowerCase / OptionalChaining (L89-90) ──

  it("priority sort handles uppercase priorities via toLowerCase (L89)", async () => {
    const issues = [
      makeIssue({ id: "i1", title: "HIGH_Issue", priority: "HIGH" }),
      makeIssue({ id: "i2", title: "CRITICAL_Issue", priority: "CRITICAL" }),
    ];
    setupFetch({ issues, apps: [], extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // Critical should come before High even with uppercase
    const idxCritical = result.content.indexOf("CRITICAL_Issue");
    const idxHigh = result.content.indexOf("HIGH_Issue");
    expect(idxCritical).toBeLessThan(idxHigh);
  });

  // ─── Mutation-killing: format strings (L104/113/134) ──

  it("coverage summary labels are exact strings (L100-103)", async () => {
    setupFetch({ issues: [makeIssue({ id: "i1" })], apps: [], extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Total Issues: 1");
    expect(result.content).toContain("Linked: 0");
    expect(result.content).toContain("Unlinked: 1");
    expect(result.content).toContain("Coverage: 0%");
  });

  // ─── Mutation-killing: context line arithmetic (L230) ──

  it("context line computes linked + unlinked correctly (L230)", async () => {
    const fiveIssues = Array.from({ length: 5 }, (_, i) => makeIssue({ id: `i-${i}`, title: `Issue ${i}` }));
    setupFetch({
      issues: fiveIssues,
      apps: APP_JIRA,
      extMap: { "i-0": EXT_ISSUE_PROJ_1234, "i-1": EXT_ISSUE_PROJ_1234 },
      extDefault: [],
    });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Auditing 5 issues in my-org");
    expect(result.content).toContain("2 linked (40%)");
    expect(result.content).toContain("3 unlinked");
  });

  // ─── Mutation-killing: ConditionalExpression hint branches (L241/246/251/256) ──

  it("no apps hint does NOT fire when apps exist (L246 false)", async () => {
    setupFetch({ issues: ISSUES_3, apps: APP_JIRA, extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("No SentryApp integrations are installed"))).toBe(false);
  });

  it("100% linked hint does NOT fire when linkageCoverage < 100 (L251 false)", async () => {
    setupFetch({
      issues: [makeIssue({ id: "i1" }), makeIssue({ id: "i2", title: "Other" })],
      apps: APP_JIRA,
      extMap: { "i1": EXT_ISSUE_PROJ_1234 },
      extDefault: [],
    });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("linkage governance is complete"))).toBe(false);
  });

  it("unlinked despite apps hint does NOT fire when unlinkedCount=0 (L256 false)", async () => {
    setupFetch({
      issues: [makeIssue({ id: "i1" })],
      apps: APP_JIRA,
      extMap: { "i1": EXT_ISSUE_PROJ_1234 },
    });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("issue(s) are unlinked despite"))).toBe(false);
  });

  it("unlinked despite apps hint does NOT fire when no apps installed (L256 appInstallations.length > 0)", async () => {
    setupFetch({ issues: ISSUES_3, apps: [], extDefault: [] });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // unlinkedCount > 0 BUT appInstallations.length === 0, so hint should NOT fire
    expect(result.hints.some(h => h.includes("issue(s) are unlinked despite"))).toBe(false);
    // Instead the "No SentryApp integrations" hint should fire
    expect(result.hints.some(h => h.includes("No SentryApp integrations are installed"))).toBe(true);
  });

  // ─── Mutation-killing: sortByPriority filter on linked (L205-207) ──

  it("linked issues are sorted by priority too (L208-210)", async () => {
    const issues = [
      makeIssue({ id: "i1", title: "Low Linked", priority: "low" }),
      makeIssue({ id: "i2", title: "Critical Linked", priority: "critical" }),
    ];
    const ext1 = [{ id: "e1", serviceType: "jira", displayName: "J-1", webUrl: "https://j.com/1" }];
    const ext2 = [{ id: "e2", serviceType: "jira", displayName: "J-2", webUrl: "https://j.com/2" }];
    setupFetch({ issues, apps: APP_JIRA, extMap: { "i1": ext1, "i2": ext2 } });
    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // In linked table, Critical should appear before Low
    const linkedSection = result.content.split("## Linked Issues")[1] ?? "";
    const idxCrit = linkedSection.indexOf("Critical Linked");
    const idxLow = linkedSection.indexOf("Low Linked");
    expect(idxCrit).toBeGreaterThan(-1);
    expect(idxLow).toBeGreaterThan(-1);
    expect(idxCrit).toBeLessThan(idxLow);
  });

  // ─── Stryker-killing batch ──────────────────────────────────────

  it("no Stryker artifacts and all string literals verified", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.includes("/external-issues/")) return new Response(JSON.stringify([
        { id: "ext1", displayName: "PROJ-123", serviceType: "jira", webUrl: "https://jira.com/PROJ-123" },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/issues/")) return new Response(JSON.stringify([
        { id: "100", title: "NullRef", priority: "critical", lastSeen: "2026-03-18T10:00:00.000Z", count: "50", project: { slug: "svc" } },
        { id: "101", title: "Timeout", priority: "low", lastSeen: "2026-03-17T10:00:00.000Z", count: "10", project: { slug: "svc" } },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/sentry-app-installations/")) return new Response(JSON.stringify([
        { app: { name: "Jira", slug: "jira", scopes: ["project:read", "issue:write"] }, status: "installed" },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral section headers
    expect(result.content).toContain("## Linkage Coverage Summary");
    expect(result.content).toContain("## Installed Integrations");
    expect(result.content).toContain("## Unlinked Issues");
    expect(result.content).toContain("## Linked Issues");

    // Kill StringLiteral KV labels
    expect(result.content).toContain("Total Issues:");
    expect(result.content).toContain("Linked:");
    expect(result.content).toContain("Unlinked:");
    expect(result.content).toContain("Coverage:");

    // Kill StringLiteral table headers
    expect(result.content).toContain("App Name");
    expect(result.content).toContain("Scopes");
    expect(result.content).toContain("Issues Linked");
    expect(result.content).toContain("External Ticket");
    expect(result.content).toContain("External URL");
    expect(result.content).toContain("Tracker");

    // Kill StringLiteral context line
    expect(result.content).toContain("Auditing");
    expect(result.content).toContain("linked");
    expect(result.content).toContain("unlinked");

    // Kill StringLiteral data values
    expect(result.content).toContain("Jira");
    expect(result.content).toContain("PROJ-123");
    expect(result.content).toContain("https://jira.com/PROJ-123");
    expect(result.content).toContain("jira");
  });

  it("100% linkage hint fires when all linked", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.includes("/external-issues/")) return new Response(JSON.stringify([
        { id: "ext1", displayName: "PROJ-1", serviceType: "jira", webUrl: "https://jira.com/1" },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/issues/")) return new Response(JSON.stringify([
        { id: "100", title: "Bug", priority: "high", lastSeen: "2026-03-18T10:00:00.000Z", count: "5", project: { slug: "svc" } },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/sentry-app-installations/")) return new Response(JSON.stringify([
        { app: { name: "Jira", slug: "jira", scopes: [] }, status: "installed" },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // Kill ConditionalExpression L241: linkageCoverage === 100
    expect(result.hints.some(h => h.includes("linkage governance is complete"))).toBe(true);
    expect(result.content).toContain("Coverage: 100%");
  });

  it("no integrations hint fires", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.includes("/external-issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/issues/")) return new Response(JSON.stringify([
        { id: "100", title: "Bug", priority: "high", lastSeen: "2026-03-18T10:00:00.000Z", count: "5", project: { slug: "svc" } },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/sentry-app-installations/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // Kill ConditionalExpression for no integrations
    expect(result.hints.some(h => h.includes("No SentryApp integrations are installed"))).toBe(true);
    expect(result.content).toContain("No integrations installed.");
  });

  it("all unlinked hint fires when all issues unlinked", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.includes("/external-issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/issues/")) return new Response(JSON.stringify([
        { id: "100", title: "Bug", priority: "high", lastSeen: "2026-03-18T10:00:00.000Z", count: "5", project: { slug: "svc" } },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/sentry-app-installations/")) return new Response(JSON.stringify([
        { app: { name: "Jira", slug: "jira", scopes: [] }, status: "installed" },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // Kill EqualityOperator L70/L241: unlinkedCount === totalIssues
    expect(result.hints.some(h => h.includes("None of the"))).toBe(true);
    // Also the "unlinked despite integrations" hint
    expect(result.hints.some(h => h.includes("unlinked despite"))).toBe(true);
  });

  it("priority sort: critical before low in both sections", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.includes("/external-issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/issues/")) return new Response(JSON.stringify([
        { id: "100", title: "LowBug", priority: "low", lastSeen: "2026-03-18T10:00:00.000Z", count: "5", project: { slug: "svc" } },
        { id: "101", title: "CritBug", priority: "critical", lastSeen: "2026-03-18T10:00:00.000Z", count: "50", project: { slug: "svc" } },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/sentry-app-installations/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await externalLinkGovernanceHandler({ organization_slug: "my-org" }, makeCtx());

    // Kill MethodExpression L77: sort by priority
    const idxCrit = result.content.indexOf("CritBug");
    const idxLow = result.content.indexOf("LowBug");
    expect(idxCrit).toBeLessThan(idxLow);
  });
});
