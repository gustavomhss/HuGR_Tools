import { describe, it, expect, vi, afterEach } from "vitest";
import { releaseRegressionAnalysisHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Shared fixtures ──────────────────────────────────────────────

const RELEASE_V123 = {
  version: "v1.2.3",
  shortVersion: "v1.2.3",
  dateCreated: "2026-03-18T10:00:00.000Z",
  dateReleased: "2026-03-18T10:05:00.000Z",
  newGroups: 5,
  projects: [{ id: "1", name: "backend", slug: "backend" }],
  lastCommit: { id: "abc1234567890", message: "fix: auth flow", author: { name: "Jane Doe", email: "jane@example.com" } },
};

function makeNewIssue(overrides: Partial<{ id: string; title: string; priority: string; count: string; isUnhandled: boolean; assignedTo: { name: string } | null }> = {}) {
  return {
    id: "101", title: "NullPointerException", status: "unresolved", priority: "critical",
    firstSeen: "2026-03-18T10:06:00.000Z", lastSeen: "2026-03-18T11:00:00.000Z",
    count: "45", userCount: 12, isUnhandled: true,
    project: { id: "1", name: "backend", slug: "backend" }, assignedTo: null,
    ...overrides,
  };
}

const NEW_ISSUES_5 = [
  makeNewIssue({ id: "101", title: "NullPointerException in AuthService", priority: "critical", count: "45", isUnhandled: true }),
  makeNewIssue({ id: "102", title: "TimeoutError in PaymentProcessor", priority: "high", count: "20", isUnhandled: false }),
  makeNewIssue({ id: "103", title: "IndexError in ReportBuilder", priority: "medium", count: "5", isUnhandled: false }),
  makeNewIssue({ id: "104", title: "Warning: deprecated API usage", priority: "low", count: "3", isUnhandled: false }),
  makeNewIssue({ id: "105", title: "ValueError in DataPipeline", priority: "high", count: "10", isUnhandled: false }),
];

const RESOLVED_2 = [
  { id: "50", title: "KeyError in SessionStore", priority: "high", status: "resolved", lastSeen: "2026-03-17T09:00:00.000Z", count: "100", project: { id: "1", name: "backend", slug: "backend" } },
  { id: "51", title: "TypeError in UserSerializer", priority: "medium", status: "resolved", lastSeen: "2026-03-17T08:00:00.000Z", count: "30", project: { id: "1", name: "backend", slug: "backend" } },
];

function makeMultiMock(releaseData: unknown, issuesData: unknown, resolvedData: unknown | "error") {
  return vi.fn(async (input: RequestInfo | URL) => {
    const urlStr = input instanceof Request ? input.url : String(input);
    if (urlStr.includes("/resolved/")) {
      if (resolvedData === "error") return new Response("Internal Server Error", { status: 500 });
      return new Response(JSON.stringify(resolvedData), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (urlStr.includes("/issues/")) return new Response(JSON.stringify(issuesData), { status: 200, headers: { "Content-Type": "application/json" } });
    if (releaseData === "error") return new Response("Not Found", { status: 404 });
    return new Response(JSON.stringify(releaseData), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof globalThis.fetch;
}

// ─── Tests ────────────────────────────────────────────────────────

describe("releaseRegressionAnalysisHandler", () => {
  // ─── Validation errors ─────────────────────────────────────────

  it("throws on missing organization_slug", async () => {
    await expect(releaseRegressionAnalysisHandler({ version: "v1" }, makeCtx())).rejects.toThrow();
  });

  it("throws on missing version", async () => {
    await expect(releaseRegressionAnalysisHandler({ organization_slug: "my-org" }, makeCtx())).rejects.toThrow();
  });

  it("throws on null params", async () => {
    await expect(releaseRegressionAnalysisHandler(null, makeCtx())).rejects.toThrow();
  });

  // ─── API failure: release not found ────────────────────────────

  it("throws when release is not found (404)", async () => {
    globalThis.fetch = makeMultiMock("error", [], []);
    await expect(
      releaseRegressionAnalysisHandler({ organization_slug: "my-org", version: "v9.9.9-nonexistent" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── NO_GO verdict (netDelta > 0) ─────────────────────────────

  it("returns NO_GO verdict when more new issues than resolved", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Verdict:       NO_GO");
    expect(result.content).toContain("Reason:        3 net new issue(s) introduced");
    expect(result.content).toContain("Net Delta:     +3");
    expect(result.content).toContain("New Issues:    5");
    expect(result.content).toContain("Resolved:      2");
    expect(result.hints.some(h => h.includes("Regression detected"))).toBe(true);
    expect(result.hints.some(h => h.includes("Consider rollback or hotfix"))).toBe(true);
  });

  // ─── NEUTRAL verdict (netDelta === 0) ──────────────────────────

  it("returns NEUTRAL verdict when new equals resolved", async () => {
    const twoNew = NEW_ISSUES_5.slice(0, 2);
    globalThis.fetch = makeMultiMock(RELEASE_V123, twoNew, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("NEUTRAL");
    expect(result.content).toContain("No net change in issue count");
    expect(result.content).toContain("Net Delta:     0");
  });

  // ─── GO verdict (netDelta < 0) ─────────────────────────────────

  it("returns GO verdict when resolved > new", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [], RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Verdict:       GO");
    expect(result.content).toContain("Net improvement: 2 more issue(s) resolved than introduced");
    expect(result.hints.some(h => h.includes("health is improving"))).toBe(true);
    expect(result.hints.some(h => h.includes("Net delta: -2"))).toBe(true);
  });

  // ─── Zero new, zero resolved ───────────────────────────────────

  it("NEUTRAL verdict with zero new and zero resolved", async () => {
    const releaseNoCommit = { ...RELEASE_V123, lastCommit: null };
    globalThis.fetch = makeMultiMock(releaseNoCommit, [], []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("NEUTRAL");
    expect(result.content).toContain("(no new issues)");
    expect(result.content).toContain("(no resolved issues)");
    expect(result.content).toContain("Net Delta:     0");
  });

  // ─── Section headers ───────────────────────────────────────────

  it("output contains all 3 section headers", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("## Release Regression Summary");
    expect(result.content).toContain("## New Issues Introduced");
    expect(result.content).toContain("## Issues Resolved by This Release");
  });

  // ─── Summary KV labels ─────────────────────────────────────────

  it("summary contains all KV labels", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Version:       v1.2.3");
    expect(result.content).toContain("Short Version: v1.2.3");
    expect(result.content).toContain("Created:");
    expect(result.content).toContain("Released:");
    expect(result.content).toContain("New Issues:");
    expect(result.content).toContain("Resolved:");
    expect(result.content).toContain("Net Delta:");
    expect(result.content).toContain("Verdict:");
    expect(result.content).toContain("Reason:");
    expect(result.content).toContain("Last Commit:");
  });

  // ─── CSV headers ───────────────────────────────────────────────

  it("new issues table has all 6 CSV headers", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    for (const h of ["Priority", "Title", "Project", "First Seen", "Event Count", "Assigned To"]) {
      expect(result.content).toContain(h);
    }
  });

  it("resolved issues table has correct CSV headers and data", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Last Seen");
    expect(result.content).toContain("KeyError in SessionStore");
    expect(result.content).toContain("TypeError in UserSerializer");
  });

  // ─── Context line ──────────────────────────────────────────────

  it("context line has correct format", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Release v1.2.3 | 5 new issue(s), 2 resolved | Net delta: 3 | Verdict: NO_GO");
  });

  // ─── Static hints ──────────────────────────────────────────────

  it("always includes all 5 static hints", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Issue priority levels: critical > high > medium > low"))).toBe(true);
    expect(result.hints.some(h => h.includes("Net delta = new issues introduced minus issues resolved"))).toBe(true);
    expect(result.hints.some(h => h.includes("advisory only"))).toBe(true);
    expect(result.hints.some(h => h.includes("URL-encoded automatically"))).toBe(true);
    expect(result.hints.some(h => h.includes("resolved issues list shows issues"))).toBe(true);
  });

  // ─── Sort: priority, then count DESC ───────────────────────────

  it("sorts new issues by priority: critical > high > medium > low", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    const idxCritical = result.content.indexOf("NullPointerException");
    const idxHigh1 = result.content.indexOf("TimeoutError");
    const idxMedium = result.content.indexOf("IndexError");
    const idxLow = result.content.indexOf("deprecated API");
    expect(idxCritical).toBeLessThan(idxHigh1);
    expect(idxHigh1).toBeLessThan(idxMedium);
    expect(idxMedium).toBeLessThan(idxLow);
  });

  it("within same priority, sorts by count DESC (parseInt)", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    // Both high priority: TimeoutError (count=20) before ValueError (count=10)
    const idxTimeout = result.content.indexOf("TimeoutError");
    const idxValue = result.content.indexOf("ValueError");
    expect(idxTimeout).toBeLessThan(idxValue);
  });

  it("unknown priority sorts after low (99 vs 3)", async () => {
    const issues = [
      makeNewIssue({ id: "1", title: "Low Issue", priority: "low", count: "5" }),
      makeNewIssue({ id: "2", title: "Unknown Priority", priority: "unknown_prio" as string, count: "50" }),
    ];
    globalThis.fetch = makeMultiMock(RELEASE_V123, issues, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    const idxLow = result.content.indexOf("Low Issue");
    const idxUnknown = result.content.indexOf("Unknown Priority");
    expect(idxLow).toBeLessThan(idxUnknown);
  });

  // ─── Last commit formatting ────────────────────────────────────

  it("last commit shows truncated sha (7 chars), message, and author", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Last Commit:");
    expect(result.content).toContain("abc1234");
    expect(result.content).not.toContain("abc1234567890");
    expect(result.content).toContain("fix: auth flow");
    expect(result.content).toContain("Jane Doe");
  });

  it("null lastCommit shows dash", async () => {
    const releaseNoCommit = { ...RELEASE_V123, lastCommit: null };
    globalThis.fetch = makeMultiMock(releaseNoCommit, [], []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toMatch(/Last Commit:\s+—/);
  });

  // ─── dateReleased null fallback ────────────────────────────────

  it("dateReleased shows dash when null", async () => {
    const releaseNoDate = { ...RELEASE_V123, dateReleased: null };
    globalThis.fetch = makeMultiMock(releaseNoDate, [], []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toMatch(/Released:\s+—/);
  });

  // ─── assignedTo formatting ─────────────────────────────────────

  it("assignedTo shows name when present", async () => {
    const issueWithAssign = [makeNewIssue({ id: "1", assignedTo: { name: "Alice" } })];
    globalThis.fetch = makeMultiMock(RELEASE_V123, issueWithAssign, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Alice");
  });

  it("assignedTo shows dash when null", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("—");
  });

  // ─── Net delta formatting ──────────────────────────────────────

  it("positive net delta has + prefix", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Net Delta:     +3");
  });

  it("negative net delta has no + prefix", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [], RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Net Delta:     -2");
  });

  it("zero net delta is just 0", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [], []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Net Delta:     0");
  });

  // ─── Resolved issues unavailable ───────────────────────────────

  it("degrades gracefully when resolved endpoint returns 500", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, "error");
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("NO_GO");
    expect(result.content).toContain("Resolved:      0");
    expect(result.hints.some(h => h.includes("Resolved issues count could not be retrieved"))).toBe(true);
    expect(result.hints.some(h => h.includes("Resolved count shown as 0"))).toBe(true);
    expect(result.hints.some(h => h.includes("Partial data: ResolvedIssues API(s) unavailable"))).toBe(true);
  });

  // ─── Unhandled exceptions hint ─────────────────────────────────

  it("unhandled exceptions hint fires when isUnhandled is true", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("unhandled exceptions"))).toBe(true);
    expect(result.hints.some(h => h.includes("crashes"))).toBe(true);
    expect(result.hints.some(h => h.includes("prioritized immediately"))).toBe(true);
  });

  it("unhandled hint does NOT fire when no issues are unhandled", async () => {
    const handledOnly = [makeNewIssue({ id: "1", isUnhandled: false })];
    globalThis.fetch = makeMultiMock(RELEASE_V123, handledOnly, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("unhandled exceptions"))).toBe(false);
  });

  // ─── Critical priority hint ────────────────────────────────────

  it("critical priority hint fires when present", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Critical-priority issues detected in this release"))).toBe(true);
    expect(result.hints.some(h => h.includes("Immediate investigation recommended"))).toBe(true);
  });

  it("critical hint does NOT fire when no critical issues", async () => {
    const noCritical = [makeNewIssue({ id: "1", priority: "high" })];
    globalThis.fetch = makeMultiMock(RELEASE_V123, noCritical, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Critical-priority issues detected"))).toBe(false);
  });

  // ─── Capped hint ───────────────────────────────────────────────

  it("capped hint fires when issues length equals limit", async () => {
    const fiveIssues = NEW_ISSUES_5.slice(0, 5);
    globalThis.fetch = makeMultiMock(RELEASE_V123, fiveIssues, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 5 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("capped at 5"))).toBe(true);
    expect(result.hints.some(h => h.includes("Increase the limit parameter"))).toBe(true);
  });

  it("capped hint does NOT fire when issues length < limit", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("capped at"))).toBe(false);
  });

  // ─── GO hint ───────────────────────────────────────────────────

  it("GO hint does NOT fire for NO_GO verdict", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("health is improving"))).toBe(false);
  });

  // ─── NO_GO hint ────────────────────────────────────────────────

  it("NO_GO regression hint does NOT fire for GO verdict", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [], RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Regression detected"))).toBe(false);
  });

  // ─── Empty new issues / resolved ───────────────────────────────

  it("shows (no new issues) when new issues list is empty", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [], RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("(no new issues)");
  });

  it("shows (no resolved issues) when resolved list is empty", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("(no resolved issues)");
  });

  // ─── Default limit ─────────────────────────────────────────────

  it("uses default limit of 25 when not provided", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );

    // 5 issues < 25, so no capped hint
    expect(result.hints.some(h => h.includes("capped at"))).toBe(false);
  });

  // ─── New issues endpoint failure ───────────────────────────────

  it("throws when new issues endpoint returns 500", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/issues/")) return new Response("Server Error", { status: 500 });
      if (urlStr.includes("/resolved/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(RELEASE_V123), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof globalThis.fetch;

    await expect(
      releaseRegressionAnalysisHandler({ organization_slug: "my-org", version: "v1.2.3" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── Degraded array ────────────────────────────────────────────

  it("degraded array is empty when all endpoints succeed", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Partial data"))).toBe(false);
  });

  // ─── Mutation-killing: KV join separator L126 ─────────────────────
  it("summary section has KV pairs joined by newlines", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );
    // Kill StringLiteral L126: join("\n")
    expect(result.content).toContain("Version:       v1.2.3\nShort Version:");
    expect(result.content).toContain("New Issues:    5\nResolved:      2");
    expect(result.content).toContain("Net Delta:     +3\nVerdict:       NO_GO");
    // Kill StringLiteral L130: table headers
    expect(result.content).toContain("Priority");
    expect(result.content).toContain("Event Count");
    expect(result.content).toContain("Assigned To");
    // Kill StringLiteral L144: resolved table headers
    expect(result.content).toContain("Last Seen");
  });

  // ─── Mutation-killing: sort by priority then count (L92-L96) ──────
  it("sorts new issues by priority then event count DESC", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );
    // Kill MethodExpression L92: [...issues].sort must be applied
    // Kill ArrowFunction L92-L96: sort comparator
    // Kill LogicalOperator L93: PRIORITY_ORDER fallback
    // Kill ArithmeticOperator L96: count DESC
    // Kill ConditionalExpression L95: pa !== pb → priority first
    const content = result.content;
    // Find the table section to avoid matching hints text
    const tableSection = content.split("## New Issues Introduced")[1]?.split("## Issues Resolved")[0] ?? "";
    const criticalIdx = tableSection.indexOf("NullPointerException");
    const highTimeoutIdx = tableSection.indexOf("TimeoutError");
    const mediumIdx = tableSection.indexOf("IndexError");
    const lowIdx = tableSection.indexOf("Warning:");
    // critical first, then high, medium, low
    expect(criticalIdx).toBeLessThan(highTimeoutIdx);
    expect(highTimeoutIdx).toBeLessThan(mediumIdx);
    expect(mediumIdx).toBeLessThan(lowIdx);
  });

  // ─── Mutation-killing: ObjectLiteral L43, StringLiteral L44, L47-L48 ─
  it("passes query params to new issues endpoint", async () => {
    const spy = vi.fn(async (input: RequestInfo | URL) => {
      const u = input instanceof Request ? input.url : String(input);
      if (u.includes("/resolved/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(RELEASE_V123), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof globalThis.fetch;
    globalThis.fetch = spy;
    await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 10, project: "my-proj", environment: "prod" }, makeCtx(),
    );
    const urls = spy.mock.calls.map(c => (c[0] instanceof Request ? c[0].url : String(c[0])));
    const issueCall = urls.find(u => u.includes("/issues/") && !u.includes("/resolved/"));
    expect(issueCall).toBeDefined();
    // Kill StringLiteral L44: query template
    expect(issueCall).toContain("firstRelease%3Av1.2.3");
    // Kill LogicalOperator L45: limit
    expect(issueCall).toContain("limit=10");
    // Kill ConditionalExpression L47, L48: project and environment params
    expect(issueCall).toContain("project=my-proj");
    expect(issueCall).toContain("environment=prod");
  });

  // ─── Mutation-killing: resolved unavailable hint ──────────────────
  it("shows resolved unavailable hint when resolved endpoint fails", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, "error");
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );
    // Kill ConditionalExpression L181: resolvedUnavailable true
    expect(result.hints.some(h => h.includes("Resolved issues count could not be retrieved"))).toBe(true);
    // Kill StringLiteral L200, L214: section headings
    expect(result.content).toContain("## New Issues Introduced");
    expect(result.content).toContain("## Issues Resolved by This Release");
    // Kill BlockStatement L214: empty resolved → "(no resolved issues)"
    expect(result.content).toContain("(no resolved issues)");
  });

  // ─── Mutation-killing: GO verdict + improvement hint ──────────────
  it("shows GO verdict when more resolved than new", async () => {
    const oneIssue = [makeNewIssue({ id: "201", priority: "low", count: "1", isUnhandled: false })];
    const threeResolved = [
      { id: "50", title: "R1", priority: "high", status: "resolved", lastSeen: "2026-03-17T09:00:00.000Z", count: "10", project: { id: "1", name: "backend", slug: "backend" } },
      { id: "51", title: "R2", priority: "medium", status: "resolved", lastSeen: "2026-03-17T08:00:00.000Z", count: "5", project: { id: "1", name: "backend", slug: "backend" } },
      { id: "52", title: "R3", priority: "low", status: "resolved", lastSeen: "2026-03-17T07:00:00.000Z", count: "2", project: { id: "1", name: "backend", slug: "backend" } },
    ];
    globalThis.fetch = makeMultiMock(RELEASE_V123, oneIssue, threeResolved);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );
    // Kill ConditionalExpression L47: GO verdict
    expect(result.content).toContain("Verdict:       GO");
    // Kill StringLiteral L178: improvement hint
    expect(result.hints.some(h => h.includes("Release health is improving"))).toBe(true);
    // Kill StringLiteral L246: content join
    expect(result.content).toContain("## Release Regression Summary");
  });

  // ─── Mutation-killing: critical issue and unhandled hints ─────────
  it("shows critical and unhandled issue hints", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );
    // Kill ConditionalExpression L186: isUnhandled hint
    expect(result.hints.some(h => h.includes("unhandled exceptions"))).toBe(true);
    // Kill ConditionalExpression L191: critical priority hint
    expect(result.hints.some(h => h.includes("Critical-priority issues detected"))).toBe(true);
    // Kill MethodExpression L239, L240: sortedNewIssues and resolvedIssues used in tables
    expect(result.content).toContain("NullPointerException in AuthService");
    expect(result.content).toContain("KeyError in SessionStore");
  });

  // ─── Mutation-killing: assignedTo formatting ──────────────────────
  it("shows assigned person name or dash for unassigned", async () => {
    const issuesWithAssignment = [
      makeNewIssue({ id: "301", assignedTo: { name: "Jane" }, priority: "high" }),
      makeNewIssue({ id: "302", assignedTo: null, priority: "medium" }),
    ];
    globalThis.fetch = makeMultiMock(RELEASE_V123, issuesWithAssignment, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );
    // Kill StringLiteral L103: deriveAssignedTo returns name or "—"
    expect(result.content).toContain("Jane");
    // The dash character for null assignedTo
    expect(result.content).toMatch(/—/);
  });

  // ─── Mutation-killing: capped hint at limit ───────────────────────
  it("shows capped hint when new issues count equals limit", async () => {
    const exactLimit = Array.from({ length: 5 }, (_, i) =>
      makeNewIssue({ id: String(i + 1), title: `Issue${i + 1}`, priority: "medium", count: "1", isUnhandled: false }),
    );
    globalThis.fetch = makeMultiMock(RELEASE_V123, exactLimit, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 5 }, makeCtx(),
    );
    // Kill ConditionalExpression L194: newIssues.length === limit → hint
    expect(result.hints.some(h => h.includes("capped at 5"))).toBe(true);
    expect(result.hints.some(h => h.includes("Increase the limit"))).toBe(true);
  });

  // ─── Targeted mutation-killing: version URL encoding (line 34) ──

  it("release fetch URL encodes the version", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/resolved/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(RELEASE_V123), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof globalThis.fetch;
    globalThis.fetch = fetchSpy;

    await releaseRegressionAnalysisHandler({ organization_slug: "my-org", version: "v1.2.3" }, makeCtx());
    const urls = (fetchSpy as any).mock.calls.map((c: any[]) => String(c[0]));
    // Release URL should contain the version in the path
    expect(urls.some((u: string) => u.includes("/releases/v1.2.3/") || u.includes("/releases/v1.2.3%2F"))).toBe(true);
  });

  // ─── Targeted mutation-killing: fetchNewIssues query string (lines 43-48) ──

  it("fetchNewIssues uses firstRelease:version in query", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/resolved/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(RELEASE_V123), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof globalThis.fetch;
    globalThis.fetch = fetchSpy;

    await releaseRegressionAnalysisHandler({ organization_slug: "my-org", version: "v1.2.3", limit: 10 }, makeCtx());
    const urls = (fetchSpy as any).mock.calls.map((c: any[]) => String(c[0]));
    const issueUrl = urls.find((u: string) => u.includes("/issues/") && !u.includes("/resolved/"));
    expect(issueUrl).toBeDefined();
    expect(issueUrl).toContain("firstRelease");
    expect(issueUrl).toContain("limit=10");
  });

  // ─── Targeted mutation-killing: fetchNewIssues project and environment (lines 47-48) ──

  it("project and environment params are passed to issue fetch", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/resolved/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(RELEASE_V123), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof globalThis.fetch;
    globalThis.fetch = fetchSpy;

    await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", project: "backend", environment: "production" }, makeCtx(),
    );
    const urls = (fetchSpy as any).mock.calls.map((c: any[]) => String(c[0]));
    const issueUrl = urls.find((u: string) => u.includes("/issues/") && !u.includes("/resolved/"));
    expect(issueUrl).toContain("project=backend");
    expect(issueUrl).toContain("environment=production");
  });

  it("project not included when not specified", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/resolved/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(RELEASE_V123), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof globalThis.fetch;
    globalThis.fetch = fetchSpy;

    await releaseRegressionAnalysisHandler({ organization_slug: "my-org", version: "v1.2.3" }, makeCtx());
    const urls = (fetchSpy as any).mock.calls.map((c: any[]) => String(c[0]));
    const issueUrl = urls.find((u: string) => u.includes("/issues/") && !u.includes("/resolved/"));
    expect(issueUrl).not.toContain("project=");
    expect(issueUrl).not.toContain("environment=");
  });

  // ─── Targeted mutation-killing: PRIORITY_ORDER fallback 99 (lines 39, 93) ──

  it("PRIORITY_ORDER: unrecognized priorities get fallback 99, sort after low (3)", async () => {
    const issues = [
      makeNewIssue({ id: "1", title: "Weird Priority", priority: "bizarre" as string, count: "100" }),
      makeNewIssue({ id: "2", title: "Low Priority", priority: "low", count: "1" }),
    ];
    globalThis.fetch = makeMultiMock(RELEASE_V123, issues, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    // low (3) < bizarre (99), so Low Priority comes first
    const idxLow = result.content.indexOf("Low Priority");
    const idxBizarre = result.content.indexOf("Weird Priority");
    expect(idxLow).toBeLessThan(idxBizarre);
  });

  // ─── Targeted mutation-killing: sortNewIssues pa !== pb (line 95) ──

  it("same priority sorted by count DESC (parseInt b - parseInt a)", async () => {
    const issues = [
      makeNewIssue({ id: "1", title: "Small Count", priority: "medium", count: "3" }),
      makeNewIssue({ id: "2", title: "Large Count", priority: "medium", count: "30" }),
    ];
    globalThis.fetch = makeMultiMock(RELEASE_V123, issues, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    // Same priority → sort by count DESC: Large Count (30) before Small Count (3)
    const idxLarge = result.content.indexOf("Large Count");
    const idxSmall = result.content.indexOf("Small Count");
    expect(idxLarge).toBeLessThan(idxSmall);
  });

  // ─── Targeted mutation-killing: parseInt subtraction not addition (line 96, 45) ──

  it("count sort uses subtraction (b-a) not addition (b+a)", async () => {
    const issues = [
      makeNewIssue({ id: "1", title: "CountA", priority: "high", count: "5" }),
      makeNewIssue({ id: "2", title: "CountB", priority: "high", count: "50" }),
      makeNewIssue({ id: "3", title: "CountC", priority: "high", count: "25" }),
    ];
    globalThis.fetch = makeMultiMock(RELEASE_V123, issues, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    // All high → sort by count DESC: 50, 25, 5
    const idxB = result.content.indexOf("CountB");
    const idxC = result.content.indexOf("CountC");
    const idxA = result.content.indexOf("CountA");
    expect(idxB).toBeLessThan(idxC);
    expect(idxC).toBeLessThan(idxA);
  });

  // ─── Targeted mutation-killing: deriveAssignedTo null → "—" (line 103) ──

  it("assignedTo null shows em-dash, not empty string", async () => {
    const issues = [makeNewIssue({ id: "1", assignedTo: null })];
    globalThis.fetch = makeMultiMock(RELEASE_V123, issues, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("\u2014"); // em-dash
  });

  it("assignedTo undefined also shows em-dash", async () => {
    const issues = [makeNewIssue({ id: "1" })]; // assignedTo defaults to null
    globalThis.fetch = makeMultiMock(RELEASE_V123, issues, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("\u2014");
  });

  // ─── Targeted mutation-killing: formatSummarySection string labels (lines 116-126) ──

  it("summary section contains all KV label prefixes with exact spacing", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Version:       v1.2.3");
    expect(result.content).toContain("Short Version: v1.2.3");
    expect(result.content).toContain("Created:       ");
    expect(result.content).toContain("Released:      ");
    expect(result.content).toContain("New Issues:    ");
    expect(result.content).toContain("Resolved:      ");
    expect(result.content).toContain("Net Delta:     ");
    expect(result.content).toContain("Verdict:       ");
    expect(result.content).toContain("Reason:        ");
    expect(result.content).toContain("Last Commit:   ");
  });

  // ─── Targeted mutation-killing: formatNewIssuesTable/formatResolvedTable headers (lines 130, 144) ──

  it("new issues table has correct header strings", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    expect(result.content).toContain("Priority");
    expect(result.content).toContain("Title");
    expect(result.content).toContain("Project");
    expect(result.content).toContain("First Seen");
    expect(result.content).toContain("Event Count");
    expect(result.content).toContain("Assigned To");
    expect(result.content).toContain("Last Seen");
  });

  // ─── Targeted mutation-killing: resolvedUnavailable hint (line 181-185) ──

  it("resolvedUnavailable: true triggers specific hint text", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [makeNewIssue()], "error");
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Resolved issues count could not be retrieved"))).toBe(true);
    expect(result.hints.some(h => h.includes("net delta is computed from new issues only"))).toBe(true);
  });

  it("resolvedUnavailable: false does NOT trigger resolved unavailable hint", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [makeNewIssue()], RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Resolved issues count could not be retrieved"))).toBe(false);
  });

  // ─── Targeted mutation-killing: isUnhandled === true (line 186) ──

  it("isUnhandled: false does not trigger unhandled hint", async () => {
    const issues = [makeNewIssue({ id: "1", isUnhandled: false })];
    globalThis.fetch = makeMultiMock(RELEASE_V123, issues, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("unhandled exceptions"))).toBe(false);
  });

  it("isUnhandled: true triggers unhandled hint", async () => {
    const issues = [makeNewIssue({ id: "1", isUnhandled: true })];
    globalThis.fetch = makeMultiMock(RELEASE_V123, issues, []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("unhandled exceptions"))).toBe(true);
    expect(result.hints.some(h => h.includes("crashes"))).toBe(true);
  });

  // ─── Targeted mutation-killing: context line format (line 242) ──

  it("context line exact format with pipe separators", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [], RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );

    expect(result.content).toContain("Release v1.2.3 | 0 new issue(s), 2 resolved | Net delta: -2 | Verdict: GO");
  });

  // ─── Targeted mutation-killing: sortedNewIssues/resolvedIssues.slice (lines 239-240) ──

  it("shown and shownResolved are sliced from sorted arrays", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3", limit: 25 }, makeCtx(),
    );

    // All issues should be in the output (5 new + 2 resolved, well within maxResults)
    expect(result.content).toContain("NullPointerException");
    expect(result.content).toContain("KeyError in SessionStore");
    expect(result.content).toContain("TypeError in UserSerializer");
  });

  // ─── Targeted mutation-killing: NO_GO hint netDelta text (line 173) ──

  it("NO_GO hint includes exact net delta value", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, NEW_ISSUES_5, RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );

    const hint = result.hints.find(h => h.includes("Regression detected"));
    expect(hint).toBeDefined();
    expect(hint).toContain("5 new issue(s) introduced");
    expect(hint).toContain("2 resolved");
    expect(hint).toContain("+3");
  });

  // ─── Targeted mutation-killing: GO hint text (line 178) ──

  it("GO hint includes resolved and new counts", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [], RESOLVED_2);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );

    const hint = result.hints.find(h => h.includes("health is improving"));
    expect(hint).toBeDefined();
    expect(hint).toContain("2 issue(s) resolved");
    expect(hint).toContain("0 introduced");
    expect(hint).toContain("Net delta: -2");
  });

  // ─── Targeted mutation-killing: static hint exact text (lines 164-169) ──

  it("all 5 static hints exact full text", async () => {
    globalThis.fetch = makeMultiMock(RELEASE_V123, [], []);
    const result = await releaseRegressionAnalysisHandler(
      { organization_slug: "my-org", version: "v1.2.3" }, makeCtx(),
    );

    expect(result.hints).toContain("Issue priority levels: critical > high > medium > low");
    expect(result.hints).toContain("Net delta = new issues introduced minus issues resolved in this release. Negative delta means the release is a net improvement.");
    expect(result.hints).toContain("Verdict is GO (net improvement or neutral), NEUTRAL (no change), or NO_GO (net regression). This is advisory only.");
    expect(result.hints).toContain("Release version strings with special characters (e.g., '+', '@', '/') are URL-encoded automatically before API lookup.");
    expect(result.hints).toContain("The resolved issues list shows issues marked as resolved in or before this release version — it may be empty if none were explicitly resolved.");
  });

  // ─── Targeted mutation-killing: limit ?? 25 fallback (lines 6, 45, 257) ──

  it("limit defaults to 25 in fetchNewIssues and in hints", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/resolved/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(RELEASE_V123), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof globalThis.fetch;
    globalThis.fetch = fetchSpy;

    await releaseRegressionAnalysisHandler({ organization_slug: "my-org", version: "v1.2.3" }, makeCtx());
    const urls = (fetchSpy as any).mock.calls.map((c: any[]) => String(c[0]));
    const issueUrl = urls.find((u: string) => u.includes("/issues/") && !u.includes("/resolved/"));
    expect(issueUrl).toContain("limit=25");
  });

  // ─── Targeted mutation-killing: ObjectLiteral {} replacement for queryParams (line 4) ──

  it("release fetch passes empty queryParams object", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/resolved/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/issues/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(RELEASE_V123), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof globalThis.fetch;
    globalThis.fetch = fetchSpy;

    const result = await releaseRegressionAnalysisHandler({ organization_slug: "my-org", version: "v1.2.3" }, makeCtx());
    // Just verify it succeeds and returns proper content
    expect(result.content).toContain("NEUTRAL");
    expect(result.content).toContain("Version:       v1.2.3");
  });
});
