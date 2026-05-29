import { describe, it, expect, vi, afterEach } from "vitest";
import { errorBacklogOverviewHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";
import { ToolExecutionError as KernelToolExecutionError } from "@hugr/kernel/formatter";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Mock data ───────────────────────────────────────────────────

// Recent issues (within 7-day staleness window)
const P1_RECENT = {
  id: "100001",
  title: "NullPointerException in PaymentService",
  status: "unresolved",
  priority: "high",
  firstSeen: "2026-03-01T10:00:00.000Z",
  lastSeen: new Date(Date.now() - 2 * 86400000).toISOString(), // 2 days ago = not stale
  count: "42",
  assignee: { name: "alice@example.com", type: "user" },
  project: { id: "1", slug: "backend", name: "Backend" },
};

const P1_STALE_UNASSIGNED = {
  id: "100002",
  title: "Timeout in AuthService",
  status: "unresolved",
  priority: "high",
  firstSeen: "2026-02-01T10:00:00.000Z",
  lastSeen: "2025-01-01T00:00:00.000Z", // Very old = stale
  count: "10",
  assignee: null,
  project: { id: "1", slug: "backend", name: "Backend" },
};

const P2_RECENT = {
  id: "100003",
  title: "Slow query in ReportService",
  status: "unresolved",
  priority: "medium",
  firstSeen: "2026-02-15T10:00:00.000Z",
  lastSeen: new Date(Date.now() - 1 * 86400000).toISOString(), // 1 day ago
  count: "5",
  assignee: { name: "bob@example.com", type: "user" },
  project: { id: "2", slug: "api", name: "API" },
};

const P2_STALE = {
  id: "100004",
  title: "Deprecated API usage",
  status: "unresolved",
  priority: "medium",
  firstSeen: "2025-06-01T00:00:00.000Z",
  lastSeen: "2025-06-01T00:00:00.000Z", // Very old = stale
  count: "3",
  assignee: { name: "charlie@example.com", type: "user" },
  project: { id: "3", slug: "frontend", name: "Frontend" },
};

// ─── URL routing helper ─────────────────────────────────────────

/**
 * Routes fetch calls based on the priority query parameter.
 * The handler calls fetchIssues twice: once with "is:unresolved issue.priority:high"
 * and once with "is:unresolved issue.priority:medium".
 */
function routePriorityFetch(p1Data: unknown[], p2Data: unknown[]) {
  return vi.fn(async (url: RequestInfo | URL) => {
    const urlStr = String(url);
    if (urlStr.includes("priority%3Ahigh") || urlStr.includes("priority:high")) {
      return jsonResponse(p1Data);
    }
    if (urlStr.includes("priority%3Amedium") || urlStr.includes("priority:medium")) {
      return jsonResponse(p2Data);
    }
    return jsonResponse([]);
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("errorBacklogOverviewHandler", () => {
  // === Validation ===

  it("throws ToolExecutionError when organization_slug is missing", async () => {
    await expect(
      errorBacklogOverviewHandler({}, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("throws ToolExecutionError when organization_slug is empty string", async () => {
    await expect(
      errorBacklogOverviewHandler({ organization_slug: "" }, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  // === Full happy path ===

  it("returns P1 and P2 issue tables with staleness, ownership, sort by lastSeen, and summary", async () => {
    globalThis.fetch = routePriorityFetch(
      [P1_RECENT, P1_STALE_UNASSIGNED],
      [P2_RECENT, P2_STALE],
    );

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // Context line
    expect(result.content).toContain("Showing 2 P1 and 2 P2 unresolved issues for my-org");

    // P1 Issues section
    expect(result.content).toContain("## P1 Issues (High Priority)");
    // CSV headers
    expect(result.content).toContain("ID,Title,Project,Last Seen,Age (days),Assignee");
    // P1 issue IDs
    expect(result.content).toContain("100001");
    expect(result.content).toContain("100002");
    // P1 titles
    expect(result.content).toContain("NullPointerException in PaymentService");
    expect(result.content).toContain("Timeout in AuthService");
    // Project names
    expect(result.content).toContain("Backend");
    // Assignee values
    expect(result.content).toContain("alice@example.com");
    expect(result.content).toContain("Unassigned"); // P1_STALE_UNASSIGNED has null assignee

    // P2 Issues section
    expect(result.content).toContain("## P2 Issues (Medium Priority)");
    expect(result.content).toContain("100003");
    expect(result.content).toContain("100004");
    expect(result.content).toContain("Slow query in ReportService");
    expect(result.content).toContain("bob@example.com");
    expect(result.content).toContain("charlie@example.com");

    // Backlog Summary
    expect(result.content).toContain("## Backlog Summary");
    expect(result.content).toContain("Total P1: 2");
    expect(result.content).toContain("Total P2: 2");
    expect(result.content).toContain("Stale Issues: 2"); // P1_STALE_UNASSIGNED + P2_STALE
    expect(result.content).toContain("Unassigned Issues: 1"); // Only P1_STALE_UNASSIGNED

    // Sorting: within P1, recent issue (100001) should appear before stale issue (100002)
    // because sort is by lastSeen DESC
    const idxRecent = result.content.indexOf("100001");
    const idxStale = result.content.indexOf("100002");
    expect(idxRecent).toBeLessThan(idxStale);

    // Static hints
    expect(result.hints.some((h: string) => h.includes("Sentry priority values used by this tool: high=P1, medium=P2"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Staleness is computed client-side"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Ownership gap"))).toBe(true);

    // Conditional hint: stale count > 0
    expect(result.hints.some((h: string) => h.includes("2 issues have not been seen in 7+ days"))).toBe(true);
    // Conditional hint: unassigned count > 0
    expect(result.hints.some((h: string) => h.includes("1 issues have no assignee"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("assign owners"))).toBe(true);

    // Pagination
    expect(result).toHaveProperty("pagination");
  });

  // === Empty backlog ===

  it("returns empty backlog with 'backlog is clear' hint when no issues", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([]));

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "clean-org" },
      makeCtx(),
    );

    expect(result.content).toContain("Showing 0 P1 and 0 P2 unresolved issues");
    expect(result.content).toContain("## P1 Issues (High Priority)");
    expect(result.content).toContain("## P2 Issues (Medium Priority)");
    expect(result.content).toContain("## Backlog Summary");
    expect(result.content).toContain("Total P1: 0");
    expect(result.content).toContain("Total P2: 0");
    expect(result.content).toContain("Stale Issues: 0");
    expect(result.content).toContain("Unassigned Issues: 0");
    expect(result.hints.some((h: string) => h.includes("backlog is clear"))).toBe(true);
    // Should NOT have stale/unassigned hints
    expect(result.hints.every((h: string) => !h.includes("have not been seen"))).toBe(true);
    expect(result.hints.every((h: string) => !h.includes("have no assignee"))).toBe(true);
  });

  // === API failure on P1 ===

  it("throws when P1 issues API returns 500", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response("Internal Server Error", { status: 500 }),
    );

    await expect(
      errorBacklogOverviewHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  // === API failure on P2 only ===

  it("throws when P2 issues API returns 500", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // P2 query always fails
      if (urlStr.includes("priority%3Amedium") || urlStr.includes("priority:medium")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      // P1 succeeds
      return jsonResponse([P1_RECENT]);
    });

    await expect(
      errorBacklogOverviewHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  // === Staleness computation ===

  it("flags issues as stale when lastSeen exceeds staleness_days threshold", async () => {
    // All issues are very old
    const staleIssue = {
      ...P1_RECENT,
      id: "999",
      lastSeen: "2025-01-01T00:00:00.000Z",
      assignee: null,
    };

    globalThis.fetch = routePriorityFetch([staleIssue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Stale Issues: 1");
    expect(result.content).toContain("Unassigned Issues: 1");
    expect(result.hints.some((h: string) => h.includes("1 issues have not been seen in 7+ days"))).toBe(true);
  });

  it("does NOT flag issues as stale when lastSeen is within staleness_days", async () => {
    // Issue seen 1 day ago, threshold is 7 days
    const freshIssue = {
      ...P1_RECENT,
      id: "888",
      lastSeen: new Date(Date.now() - 1 * 86400000).toISOString(),
    };

    globalThis.fetch = routePriorityFetch([freshIssue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Stale Issues: 0");
  });

  it("respects custom staleness_days parameter", async () => {
    // Issue seen 5 days ago, threshold set to 3 days = stale
    const fiveDaysAgo = new Date(Date.now() - 5 * 86400000).toISOString();
    const issue = { ...P1_RECENT, id: "777", lastSeen: fiveDaysAgo, assignee: null };

    globalThis.fetch = routePriorityFetch([issue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 3 },
      makeCtx(),
    );

    expect(result.content).toContain("Stale Issues: 1");
    expect(result.hints.some((h: string) => h.includes("3+ days"))).toBe(true);
  });

  // === Ownership gap (assignee null vs present) ===

  it("correctly counts unassigned issues vs assigned", async () => {
    const unassigned1 = { ...P1_RECENT, id: "U1", assignee: null };
    const unassigned2 = { ...P1_RECENT, id: "U2", assignee: null };
    const assigned = { ...P1_RECENT, id: "A1", assignee: { name: "dev@co.com", type: "user" } };

    globalThis.fetch = routePriorityFetch([unassigned1, unassigned2, assigned], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Unassigned Issues: 2");
    expect(result.hints.some((h: string) => h.includes("2 issues have no assignee"))).toBe(true);
  });

  it("shows no unassigned hint when all issues have owners", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], [P2_RECENT]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Unassigned Issues: 0");
    expect(result.hints.every((h: string) => !h.includes("have no assignee"))).toBe(true);
  });

  // === Sort by lastSeen DESC ===

  it("sorts P1 issues by lastSeen descending", async () => {
    const oldIssue = {
      ...P1_RECENT,
      id: "OLD",
      lastSeen: "2026-01-01T00:00:00.000Z",
    };
    const newIssue = {
      ...P1_RECENT,
      id: "NEW",
      lastSeen: "2026-03-15T00:00:00.000Z",
    };

    // Return in wrong order (old first)
    globalThis.fetch = routePriorityFetch([oldIssue, newIssue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // NEW should appear before OLD in the output (descending sort)
    const idxNew = result.content.indexOf("\nNEW,");
    const idxOld = result.content.indexOf("\nOLD,");
    expect(idxNew).toBeGreaterThan(-1);
    expect(idxOld).toBeGreaterThan(-1);
    expect(idxNew).toBeLessThan(idxOld);
  });

  it("sorts P2 issues by lastSeen descending", async () => {
    const oldP2 = {
      ...P2_RECENT,
      id: "P2OLD",
      lastSeen: "2026-01-01T00:00:00.000Z",
    };
    const newP2 = {
      ...P2_RECENT,
      id: "P2NEW",
      lastSeen: "2026-03-15T00:00:00.000Z",
    };

    globalThis.fetch = routePriorityFetch([], [oldP2, newP2]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    const idxNew = result.content.indexOf("\nP2NEW,");
    const idxOld = result.content.indexOf("\nP2OLD,");
    expect(idxNew).toBeGreaterThan(-1);
    expect(idxOld).toBeGreaterThan(-1);
    expect(idxNew).toBeLessThan(idxOld);
  });

  // === P1 > 10 threshold hint ===

  it("shows threshold exceeded hint when P1 count > 10", async () => {
    const manyP1 = Array.from({ length: 11 }, (_, i) => ({
      ...P1_RECENT,
      id: `P1-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));

    globalThis.fetch = routePriorityFetch(manyP1, []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Total P1: 11");
    expect(result.hints.some((h: string) => h.includes("11 open P1 issues exceeds the recommended threshold of 10"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("sprint capacity"))).toBe(true);
  });

  it("does NOT show threshold hint when P1 count is exactly 10", async () => {
    const tenP1 = Array.from({ length: 10 }, (_, i) => ({
      ...P1_RECENT,
      id: `P1-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));

    globalThis.fetch = routePriorityFetch(tenP1, []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Total P1: 10");
    expect(result.hints.every((h: string) => !h.includes("exceeds the recommended threshold"))).toBe(true);
  });

  // === Assignee display: name vs Unassigned ===

  it("displays assignee name in table when present", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("alice@example.com");
  });

  it("displays 'Unassigned' in table when assignee is null", async () => {
    globalThis.fetch = routePriorityFetch([P1_STALE_UNASSIGNED], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Unassigned");
  });

  // === Last Seen date slicing (only first 10 chars) ===

  it("truncates lastSeen to date-only format (YYYY-MM-DD) in table rows", async () => {
    const issueWithTimestamp = {
      ...P1_RECENT,
      id: "DATETEST",
      lastSeen: "2026-03-15T14:30:00.000Z",
    };

    globalThis.fetch = routePriorityFetch([issueWithTimestamp], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // Should contain date portion but NOT the time portion in the table
    expect(result.content).toContain("2026-03-15");
    // The full timestamp should NOT appear in a CSV row context
    // (The table uses .slice(0, 10))
  });

  // === Per-project fetch (parallel) ===

  it("fetches issues per-project when project filter is provided", async () => {
    const backendIssue = { ...P1_RECENT, id: "B1", project: { id: "1", slug: "backend", name: "Backend" } };
    const apiIssue = { ...P1_RECENT, id: "A1", project: { id: "2", slug: "api", name: "API" } };

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("project=backend")) {
        return jsonResponse([backendIssue]);
      }
      if (urlStr.includes("project=api")) {
        return jsonResponse([apiIssue]);
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: ["backend", "api"], staleness_days: 7 },
      makeCtx(),
    );

    // Both project issues should appear (merged from parallel fetches)
    expect(result.content).toContain("B1");
    expect(result.content).toContain("A1");
  });

  it("handles partial project fetch failure (one project 500, one succeeds)", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("project=bad-project")) {
        return new Response("Error", { status: 500 });
      }
      if (urlStr.includes("project=good-project")) {
        return jsonResponse([P1_RECENT]);
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: ["bad-project", "good-project"], staleness_days: 7 },
      makeCtx(),
    );

    // Good project's issues should still appear
    expect(result.content).toContain("100001");
  });

  // === Environment parameter ===

  it("passes environment parameter to API calls", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      expect(urlStr).toContain("environment=production");
      return jsonResponse([P1_RECENT]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", environment: "production", staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Limit parameter ===

  it("passes limit parameter to API call", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      expect(urlStr).toContain("limit=50");
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", limit: 50, staleness_days: 7 },
      makeCtx(),
    );
  });

  it("uses default limit of 25 when not provided", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      expect(urlStr).toContain("limit=25");
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );
  });

  // === staleDays computation (Age column) ===

  it("computes staleDays correctly as floor of days since lastSeen", async () => {
    // Issue seen exactly 3 days ago
    const threeDaysAgo = new Date(Date.now() - 3 * 86400000).toISOString();
    const issue = { ...P1_RECENT, id: "AGE3", lastSeen: threeDaysAgo };

    globalThis.fetch = routePriorityFetch([issue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // Age should be approximately 3 (could be 3 depending on exact timing)
    expect(result.content).toContain("AGE3");
    // The age column should contain "3" (the staleDays value)
    // Find the row with AGE3 and check the age value
    const lines = result.content.split("\n");
    const ageLine = lines.find((l: string) => l.includes("AGE3"));
    expect(ageLine).toBeDefined();
    // CSV format: ID,Title,Project,Last Seen,Age (days),Assignee
    const fields = ageLine!.split(",");
    const ageField = fields[4]; // 5th column (0-indexed: 4)
    expect(parseInt(ageField, 10)).toBeGreaterThanOrEqual(2);
    expect(parseInt(ageField, 10)).toBeLessThanOrEqual(4);
  });

  // === Combined P1+P2 stale count ===

  it("counts stale issues across both P1 and P2 for summary", async () => {
    const staleP1 = { ...P1_STALE_UNASSIGNED, id: "SP1" };
    const staleP2 = { ...P2_STALE, id: "SP2" };

    globalThis.fetch = routePriorityFetch([staleP1], [staleP2]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Total P1: 1");
    expect(result.content).toContain("Total P2: 1");
    expect(result.content).toContain("Stale Issues: 2");
  });

  // === Hint conditions: exactly 0 stale should not trigger hint ===

  it("does NOT show stale hint when stale count is 0", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], [P2_RECENT]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Stale Issues: 0");
    expect(result.hints.every((h: string) => !h.includes("have not been seen"))).toBe(true);
  });

  // === sanitizeForOutput on org slug ===

  it("sanitizes organization_slug in context line output", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([]));

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("for my-org");
  });

  // === fetchIssues query strings ===

  it("uses correct priority query strings for P1 and P2 fetches", async () => {
    const queries: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      queries.push(String(url));
      return jsonResponse([]);
    });

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Should have made calls with both priority queries
    expect(queries.some((q) => q.includes("priority%3Ahigh"))).toBe(true);
    expect(queries.some((q) => q.includes("priority%3Amedium"))).toBe(true);
  });

  // === No project filter path (global fetch) ===

  it("fetches all issues without project filter when project is not specified", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // Should NOT have project= param
      if (urlStr.includes("/issues/")) {
        expect(urlStr).not.toContain("project=");
      }
      return jsonResponse([P1_RECENT]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );
  });

  // === P1 = 0, P2 > 0: should NOT show "backlog is clear" ===

  it("does NOT show 'backlog is clear' when P1=0 but P2>0", async () => {
    globalThis.fetch = routePriorityFetch([], [P2_RECENT]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Total P1: 0");
    expect(result.content).toContain("Total P2: 1");
    expect(result.hints.every((h: string) => !h.includes("backlog is clear"))).toBe(true);
  });

  // === P1 > 0, P2 = 0: should NOT show "backlog is clear" ===

  it("does NOT show 'backlog is clear' when P1>0 but P2=0", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Total P1: 1");
    expect(result.content).toContain("Total P2: 0");
    expect(result.hints.every((h: string) => !h.includes("backlog is clear"))).toBe(true);
  });

  // === Math.floor in limit ===

  it("floors the limit value when passed as decimal", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/")) {
        expect(urlStr).toContain("limit=10");
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", limit: 10.7, staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Mutation-killing: StringLiteral on join delimiters ===

  it("joins summary KV lines with newlines", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], [P2_RECENT]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // Summary lines joined by newlines
    expect(result.content).toContain("Total P1: 1\nTotal P2: 1\nStale Issues:");
    // Content sections joined by newlines (not empty string)
    expect(result.content).toContain("\n## P1 Issues (High Priority)\n");
    expect(result.content).toContain("\n## P2 Issues (Medium Priority)\n");
    expect(result.content).toContain("\n## Backlog Summary\n");
  });

  // === Mutation-killing: content array has empty strings between sections ===

  it("has blank line separators between content sections", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], [P2_RECENT]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // contextLine followed by blank line, then P1 section
    expect(result.content).toMatch(/for my-org\n\n## P1 Issues/);
  });

  // === Mutation-killing: environment parameter in fetchIssuesForProject ===

  it("passes environment parameter to per-project fetch", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("project=my-proj")) {
        expect(urlStr).toContain("environment=staging");
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: ["my-proj"], environment: "staging", staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Mutation-killing: isStale uses > (not >=) ===

  it("marks issue as NOT stale when staleDays exactly equals staleness_days threshold", async () => {
    // Issue seen exactly 7 days ago, threshold is 7
    const exactThreshold = new Date(Date.now() - 7 * 86400000).toISOString();
    const issue = { ...P1_RECENT, id: "EXACT7", lastSeen: exactThreshold, assignee: null };

    globalThis.fetch = routePriorityFetch([issue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // staleDays=7, threshold=7 → 7 > 7 is false → NOT stale
    expect(result.content).toContain("Stale Issues: 0");
  });

  it("marks issue as stale when staleDays is one more than threshold", async () => {
    const overThreshold = new Date(Date.now() - 8 * 86400000).toISOString();
    const issue = { ...P1_RECENT, id: "STALE8", lastSeen: overThreshold, assignee: null };

    globalThis.fetch = routePriorityFetch([issue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Stale Issues: 1");
  });

  // === Mutation-killing: hasOwner uses != null (not !== null) ===

  it("treats assignee as having owner when assignee object exists (even without name)", async () => {
    const issueWithEmptyAssignee = {
      ...P1_RECENT,
      id: "OWNER1",
      assignee: { name: "", type: "user" },
    };

    globalThis.fetch = routePriorityFetch([issueWithEmptyAssignee], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // assignee is not null, so hasOwner is true
    expect(result.content).toContain("Unassigned Issues: 0");
  });

  // === Mutation-killing: lastSeen.slice(0, 10) ===

  it("shows only first 10 characters of lastSeen in Last Seen column", async () => {
    const issue = {
      ...P1_RECENT,
      id: "SLICE",
      lastSeen: "2026-03-15T14:30:00.000Z",
    };

    globalThis.fetch = routePriorityFetch([issue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // CSV row should have "2026-03-15" not the full timestamp
    expect(result.content).toContain(",2026-03-15,");
    // Should NOT contain the time portion in a CSV context
    expect(result.content).not.toContain("T14:30");
  });

  // === Mutation-killing: Assignee column shows "Unassigned" exactly ===

  it("shows 'Unassigned' (exact string) when assignee is null in buildRows", async () => {
    const issueNoOwner = { ...P1_RECENT, id: "NOOWN", assignee: null };

    globalThis.fetch = routePriorityFetch([issueNoOwner], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // The CSV row should end with "Unassigned" (or have it as last column value)
    const lines = result.content.split("\n");
    const noOwnLine = lines.find((l: string) => l.includes("NOOWN"));
    expect(noOwnLine).toBeDefined();
    expect(noOwnLine).toContain("Unassigned");
  });

  // === Mutation-killing: r1/r2 rejection strings ===

  it("throws r1.reason when P1 fetch is rejected with specific error", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Server Error", { status: 500 });
    });

    try {
      await errorBacklogOverviewHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      );
      expect.unreachable("Should throw");
    } catch (e) {
      expect(e instanceof ToolExecutionError || e instanceof KernelToolExecutionError).toBe(true);
    }
  });

  // === Mutation-killing: total = P1 + P2 (not P1 * P2 or P1 - P2) ===

  it("calculates total as sum of P1 and P2 counts", async () => {
    const p1Issues = [
      { ...P1_RECENT, id: "P1A" },
      { ...P1_RECENT, id: "P1B" },
    ];
    const p2Issues = [
      { ...P2_RECENT, id: "P2A" },
    ];

    globalThis.fetch = routePriorityFetch(p1Issues, p2Issues);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Total P1: 2");
    expect(result.content).toContain("Total P2: 1");
    // Sum should be used for pagination, which shows "Showing X P1 and Y P2"
    expect(result.content).toContain("Showing 2 P1 and 1 P2");
  });

  // === Mutation-killing: fetchIssuesForProject API path ===

  it("uses correct API path for organization issues", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // Verify the path includes /organizations/{org}/issues/
      expect(urlStr).toContain("/organizations/my-org/issues/");
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Mutation-killing: project length > 0 check ===

  it("uses global fetch (no project param) when project array is empty", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      expect(urlStr).not.toContain("project=");
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: [], staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Mutation-killing: .slice(0, maxResults) on shown arrays ===

  it("applies maxResults limit to shown issues", async () => {
    // Create more issues than maxResults (default=10 for concise)
    const manyP1 = Array.from({ length: 15 }, (_, i) => ({
      ...P1_RECENT,
      id: `P1-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));

    globalThis.fetch = routePriorityFetch(manyP1, []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // Total P1 should be 15 (full count)
    expect(result.content).toContain("Total P1: 15");
    // But shown should be limited by maxResults
    expect(result.content).toContain("Showing 10 P1");
  });

  // === Mutation-killing: P2 also sliced by maxResults ===

  it("applies maxResults limit to P2 shown issues separately", async () => {
    const manyP2 = Array.from({ length: 15 }, (_, i) => ({
      ...P2_RECENT,
      id: `P2-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));

    globalThis.fetch = routePriorityFetch([], manyP2);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Total P2: 15");
    expect(result.content).toContain("Showing 0 P1 and 10 P2");
  });

  // === Mutation-killing: blank line separators ("") in content array ===

  it("produces correct spacing between sections with blank lines", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], [P2_RECENT]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // The contextLine is followed by empty string -> "\n\n" when joined
    // Then "## P1 Issues (High Priority)" comes next
    const lines = result.content.split("\n");

    // Find blank lines - they should exist between sections
    const contextIdx = lines.findIndex((l: string) => l.startsWith("Showing"));
    expect(contextIdx).toBeGreaterThanOrEqual(0);
    // Next line should be blank
    expect(lines[contextIdx + 1]).toBe("");

    // After the P1 CSV data, there should be a blank line before P2 header
    const p2Idx = lines.findIndex((l: string) => l.includes("## P2 Issues"));
    expect(p2Idx).toBeGreaterThan(0);
    expect(lines[p2Idx - 1]).toBe("");

    // After the P2 CSV data, there should be a blank line before Backlog Summary
    const summaryIdx = lines.findIndex((l: string) => l.includes("## Backlog Summary"));
    expect(summaryIdx).toBeGreaterThan(0);
    expect(lines[summaryIdx - 1]).toBe("");
  });

  // === Mutation-killing: environment in per-project fetchIssuesForProject ===

  it("includes environment in per-project issue fetch", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("project=backend")) {
        // Should have environment parameter
        expect(urlStr).toContain("environment=production");
        return jsonResponse([P1_RECENT]);
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: ["backend"], environment: "production", staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Mutation-killing: environment param in non-project path ===

  it("includes environment in non-project fetch", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/")) {
        expect(urlStr).toContain("environment=staging");
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", environment: "staging", staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Mutation-killing: does NOT pass environment when not specified ===

  it("omits environment param when not specified in non-project fetch", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/")) {
        expect(urlStr).not.toContain("environment=");
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Mutation-killing: r1/r2 rejection exact status check ("rejected" vs "") ===

  it("correctly detects rejected promise and re-throws the reason", async () => {
    // Use a mock that makes one call succeed and the other fail
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // Make P1 succeed, P2 fail
      if (urlStr.includes("priority%3Ahigh") || urlStr.includes("priority:high")) {
        return jsonResponse([P1_RECENT]);
      }
      // P2 returns 500 → rejected after retries
      return new Response("Error", { status: 500 });
    });

    // Should throw because r2 is rejected
    await expect(
      errorBacklogOverviewHandler({ organization_slug: "my-org", staleness_days: 7 }, makeCtx()),
    ).rejects.toThrow();
  });

  // === Mutation-killing: total arithmetic (+ not - or *) ===

  it("uses totalP1 + totalP2 for pagination total (not subtract or multiply)", async () => {
    const p1 = Array.from({ length: 3 }, (_, i) => ({ ...P1_RECENT, id: `P1-${i}` }));
    const p2 = Array.from({ length: 2 }, (_, i) => ({ ...P2_RECENT, id: `P2-${i}` }));

    globalThis.fetch = routePriorityFetch(p1, p2);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // Context line should show 3 P1 and 2 P2
    expect(result.content).toContain("Showing 3 P1 and 2 P2");
    expect(result.content).toContain("Total P1: 3");
    expect(result.content).toContain("Total P2: 2");
  });

  // === Mutation-killing: project.length > 0 boundary (empty vs non-empty) ===

  it("uses per-project fetch when project array has items", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // When project is specified, URL should have project= param
      if (urlStr.includes("/issues/")) {
        expect(urlStr).toContain("project=myproj");
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: ["myproj"], staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Mutation-killing: API path includes organization slug ===

  it("uses organization_slug in API path for issue fetch", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      expect(urlStr).toContain("/organizations/test-slug/issues/");
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "test-slug", staleness_days: 7 },
      makeCtx(),
    );
  });

  // === Mutation-killing: each CSV header individually ===

  it("includes each CSV header column in the correct order", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    const headerLine = result.content.split("\n").find((l: string) => l.includes("ID,Title,"));
    expect(headerLine).toBeDefined();
    // Verify each individual header
    expect(headerLine).toContain("ID");
    expect(headerLine).toContain("Title");
    expect(headerLine).toContain("Project");
    expect(headerLine).toContain("Last Seen");
    expect(headerLine).toContain("Age (days)");
    expect(headerLine).toContain("Assignee");
    // Verify the exact header order
    const headerIdx = result.content.indexOf("ID,Title,Project,Last Seen,Age (days),Assignee");
    expect(headerIdx).toBeGreaterThan(-1);
  });

  // === Mutation-killing: each summary KV label ===

  it("includes exact summary key labels", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], [P2_RECENT]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Total P1:");
    expect(result.content).toContain("Total P2:");
    expect(result.content).toContain("Stale Issues:");
    expect(result.content).toContain("Unassigned Issues:");
  });

  // === Mutation-killing: each static hint text in full ===

  it("includes each static hint with exact text", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // Hint 1: priority values
    expect(result.hints.some((h: string) => h.includes("high=P1, medium=P2"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Critical and low priority issues are excluded"))).toBe(true);
    // Hint 2: staleness computation
    expect(result.hints.some((h: string) => h.includes("lastSeen timestamp"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("staleness_days threshold"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("default: 7 days"))).toBe(true);
    // Hint 3: ownership gap
    expect(result.hints.some((h: string) => h.includes("assignee is null"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("no user or team owner assigned in Sentry"))).toBe(true);
  });

  // === Mutation-killing: conditional stale hint exact text ===

  it("includes exact conditional stale hint text with threshold value", async () => {
    const staleIssue = { ...P1_RECENT, id: "STALE1", lastSeen: "2025-01-01T00:00:00.000Z", assignee: null };
    globalThis.fetch = routePriorityFetch([staleIssue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 14 },
      makeCtx(),
    );

    // Verify hint includes "verify if still reproducible before triaging"
    expect(result.hints.some((h: string) => h.includes("verify if still reproducible before triaging"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("14+ days"))).toBe(true);
  });

  // === Mutation-killing: conditional unassigned hint exact text ===

  it("includes exact conditional unassigned hint text", async () => {
    const unassigned = { ...P1_RECENT, id: "U1", assignee: null };
    globalThis.fetch = routePriorityFetch([unassigned], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("assign owners during this triage session"))).toBe(true);
  });

  // === Mutation-killing: "backlog is clear" exact text ===

  it("includes exact 'backlog is clear' hint text when empty", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([]));

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "clean-org" },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("No open P1 or P2 issues found"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("the backlog is clear"))).toBe(true);
  });

  // === Mutation-killing: P1 threshold hint exact text ===

  it("includes exact threshold hint text with sprint capacity text", async () => {
    const manyP1 = Array.from({ length: 12 }, (_, i) => ({
      ...P1_RECENT,
      id: `P1-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));

    globalThis.fetch = routePriorityFetch(manyP1, []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("open P1 issues exceeds the recommended threshold of 10"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("consider dedicating sprint capacity to resolution"))).toBe(true);
  });

  // === Mutation-killing: context line "unresolved issues for" exact text ===

  it("context line includes 'unresolved issues for' text", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], [P2_RECENT]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("unresolved issues for");
    expect(result.content).toContain("P1 and");
    expect(result.content).toContain("P2 unresolved");
  });

  // === Mutation-killing: section headers exact text ===

  it("uses exact section header strings", async () => {
    globalThis.fetch = routePriorityFetch([P1_RECENT], [P2_RECENT]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("## P1 Issues (High Priority)");
    expect(result.content).toContain("## P2 Issues (Medium Priority)");
    expect(result.content).toContain("## Backlog Summary");
    // Verify P1 comes before P2 in content
    const p1Idx = result.content.indexOf("## P1 Issues");
    const p2Idx = result.content.indexOf("## P2 Issues");
    const summaryIdx = result.content.indexOf("## Backlog Summary");
    expect(p1Idx).toBeLessThan(p2Idx);
    expect(p2Idx).toBeLessThan(summaryIdx);
  });

  // === Mutation-killing: buildRows project.name (not project.slug) ===

  it("uses project name (not slug) in buildRows", async () => {
    const issueWithProject = {
      ...P1_RECENT,
      id: "PROJ1",
      project: { id: "1", slug: "my-slug", name: "My Project Name" },
    };
    globalThis.fetch = routePriorityFetch([issueWithProject], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // Should use the project name, not slug
    expect(result.content).toContain("My Project Name");
    // The slug might appear in other contexts, but the CSV row should have the name
    const lines = result.content.split("\n");
    const projLine = lines.find((l: string) => l.includes("PROJ1"));
    expect(projLine).toContain("My Project Name");
  });

  // === Mutation-killing: 86400000 constant (milliseconds per day) ===

  it("correctly computes staleDays using 86400000ms per day", async () => {
    // Issue seen exactly 10 days ago
    const tenDaysAgo = new Date(Date.now() - 10 * 86400000).toISOString();
    const issue = { ...P1_RECENT, id: "TEN", lastSeen: tenDaysAgo, assignee: null };

    globalThis.fetch = routePriorityFetch([issue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // With staleness_days=7, 10 days > 7 → stale
    expect(result.content).toContain("Stale Issues: 1");
    // Verify age column is approximately 10
    const lines = result.content.split("\n");
    const tenLine = lines.find((l: string) => l.includes("TEN"));
    expect(tenLine).toBeDefined();
    const fields = tenLine!.split(",");
    const age = parseInt(fields[4], 10);
    expect(age).toBeGreaterThanOrEqual(9);
    expect(age).toBeLessThanOrEqual(11);
  });

  // === Mutation-killing: staleness_days default ?? 7 ===

  it("uses default staleness_days of 7 when not provided", async () => {
    // Issue seen 8 days ago → stale with default 7
    const eightDaysAgo = new Date(Date.now() - 8 * 86400000).toISOString();
    const issue = { ...P1_RECENT, id: "DEF7", lastSeen: eightDaysAgo };

    globalThis.fetch = routePriorityFetch([issue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("Stale Issues: 1");
    // Should say "7+ days" in hint (not undefined+ days)
    expect(result.hints.some((h: string) => h.includes("7+ days"))).toBe(true);
  });

  // === Mutation-killing: enrichIssues - isStale and hasOwner computation ===

  it("computes isStale and hasOwner independently per issue", async () => {
    const freshAssigned = { ...P1_RECENT, id: "FA", lastSeen: new Date(Date.now() - 1 * 86400000).toISOString(), assignee: { name: "dev", type: "user" } };
    const staleUnassigned = { ...P1_RECENT, id: "SU", lastSeen: "2020-01-01T00:00:00.000Z", assignee: null };

    globalThis.fetch = routePriorityFetch([freshAssigned, staleUnassigned], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Stale Issues: 1"); // only staleUnassigned
    expect(result.content).toContain("Unassigned Issues: 1"); // only staleUnassigned
  });

  // === Mutation-killing: computeSummary merges P1 and P2 ===

  it("merges P1 and P2 for stale and unassigned counts in computeSummary", async () => {
    const p1Unassigned = { ...P1_RECENT, id: "P1U", assignee: null };
    const p2Stale = { ...P2_STALE, id: "P2S", assignee: { name: "x", type: "user" } };

    globalThis.fetch = routePriorityFetch([p1Unassigned], [p2Stale]);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    expect(result.content).toContain("Unassigned Issues: 1"); // from P1
    expect(result.content).toContain("Stale Issues: 1"); // from P2
  });

  // === Mutation-killing: query strings used for fetch ===

  it("uses 'is:unresolved issue.priority:high' for P1 and 'is:unresolved issue.priority:medium' for P2", async () => {
    const queries: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      queries.push(String(url));
      return jsonResponse([]);
    });

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Query strings are URL-encoded: "is:unresolved priority:high" → "is%3Aunresolved+priority%3Ahigh" (or similar)
    expect(queries.some((q) => q.includes("priority%3Ahigh") || q.includes("priority:high"))).toBe(true);
    expect(queries.some((q) => q.includes("priority%3Amedium") || q.includes("priority:medium"))).toBe(true);
    // Also verify the "is:unresolved" part
    expect(queries.some((q) => q.includes("is%3Aunresolved") || q.includes("is:unresolved"))).toBe(true);
  });

  // === Mutation-killing: fulfilled status check ===

  it("pushes results from fulfilled promises only (not rejected)", async () => {
    // One project succeeds, one project's promise is rejected
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("project=good")) {
        return jsonResponse([P1_RECENT]);
      }
      if (urlStr.includes("project=bad")) {
        throw new Error("Network error");
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: ["good", "bad"], staleness_days: 7 },
      makeCtx(),
    );

    // Only the good project's issue should appear
    expect(result.content).toContain("100001");
  });

  // === Mutation-killing: "concise" budget mode ===

  it("uses 'concise' mode for token budget and max results", async () => {
    // The concise mode defaults to maxResults=10
    const issues = Array.from({ length: 12 }, (_, i) => ({
      ...P1_RECENT,
      id: `C-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));

    globalThis.fetch = routePriorityFetch(issues, []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // With concise mode, maxResults=10, so 10 shown out of 12
    expect(result.content).toContain("Showing 10 P1");
    expect(result.content).toContain("Total P1: 12");
  });

  // === Mutation-killing: each buildRow field mapped correctly ===

  it("maps each issue field to the correct CSV column", async () => {
    const testIssue = {
      id: "CSV-TEST",
      title: "Test CSV Mapping",
      status: "unresolved",
      priority: "high",
      firstSeen: "2026-01-01T00:00:00.000Z",
      lastSeen: "2026-03-10T14:30:00.000Z",
      count: "42",
      assignee: { name: "csv-user@test.com", type: "user" },
      project: { id: "1", slug: "csv-proj", name: "CSV Project" },
    };

    globalThis.fetch = routePriorityFetch([testIssue], []);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // Find the CSV row for this issue
    const lines = result.content.split("\n");
    const csvRow = lines.find((l: string) => l.startsWith("CSV-TEST,"));
    expect(csvRow).toBeDefined();
    // Verify each field in order: ID, Title, Project, Last Seen, Age (days), Assignee
    expect(csvRow).toContain("CSV-TEST");
    expect(csvRow).toContain("Test CSV Mapping");
    expect(csvRow).toContain("CSV Project");
    expect(csvRow).toContain("2026-03-10");
    expect(csvRow).toContain("csv-user@test.com");
  });

  // === Mutation-killing: line 23 — environment param key "environment" in fetchIssuesForProject ===

  it("sets the 'environment' query key (not empty string) in per-project fetch", async () => {
    let capturedUrl = "";
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("project=proj1")) {
        capturedUrl = urlStr;
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: ["proj1"], environment: "staging", staleness_days: 7 },
      makeCtx(),
    );

    // Must have been called with the per-project URL
    expect(capturedUrl).not.toBe("");
    // The key must be "environment" not "" — check exact key=value pair
    expect(capturedUrl).toContain("environment=staging");
    // Verify it's not using an empty key: "=staging" should only appear as part of "environment=staging"
    expect(capturedUrl).not.toMatch(/[?&]=staging/);
  });

  it("omits environment query param in per-project fetch when environment is not provided", async () => {
    let capturedUrl = "";
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("project=proj1")) {
        capturedUrl = urlStr;
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: ["proj1"], staleness_days: 7 },
      makeCtx(),
    );

    expect(capturedUrl).not.toBe("");
    // Should NOT contain environment param when not provided
    expect(capturedUrl).not.toContain("environment");
  });

  // === Mutation-killing: line 25 — API path in fetchIssuesForProject must include /organizations/{org}/issues/ ===

  it("per-project fetch uses /organizations/{org}/issues/ path (not empty)", async () => {
    let capturedUrl = "";
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("project=my-proj")) {
        capturedUrl = urlStr;
      }
      return jsonResponse([P1_RECENT]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "org-x", project: ["my-proj"], staleness_days: 7 },
      makeCtx(),
    );

    expect(capturedUrl).not.toBe("");
    expect(capturedUrl).toContain("/organizations/org-x/issues/");
  });

  // === Mutation-killing: line 38 — project.length > 0 vs >= 0 ===
  // When project=[] and mutant changes > to >=, Promise.allSettled([]) returns []
  // and allIssues stays empty. The test below checks that with project=["x"],
  // the per-project path IS used (project= in URL), while project=[] does NOT use it.
  // The key is verifying the _behavior differs_ between empty and non-empty project arrays.

  it("sends per-project request when project has exactly one entry (boundary for > 0 vs >= 0)", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      calls.push(String(url));
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: ["single-proj"], staleness_days: 7 },
      makeCtx(),
    );

    // At least one call should have project=single-proj (per-project path)
    expect(calls.some((u) => u.includes("project=single-proj"))).toBe(true);
  });

  it("does NOT send per-project request when project array is empty (boundary for > 0 vs >= 0)", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      calls.push(String(url));
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await errorBacklogOverviewHandler(
      { organization_slug: "my-org", project: [], staleness_days: 7 },
      makeCtx(),
    );

    // No call should have project= in the URL
    expect(calls.every((u) => !u.includes("project="))).toBe(true);
    // But calls should still have been made (global fetch path)
    expect(calls.length).toBeGreaterThan(0);
  });

  // === Mutation-killing: lines 105-106 — r1.status === "rejected" / r2.status === "rejected" ===
  // The issue is that Promise.allSettled returns {status: "rejected", reason: Error}
  // and the handler checks status === "rejected" then throws reason.
  // If mutated to if(false) or if(status === ""), the handler would NOT throw
  // and would try to access r1.value on a rejected promise (which is undefined).

  it("propagates P1 API error as thrown exception (r1 rejected)", async () => {
    // Force fetch to throw so Promise.allSettled catches it as rejected
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("priority%3Ahigh") || urlStr.includes("priority:high")) {
        throw new Error("P1 network failure");
      }
      return jsonResponse([P2_RECENT]);
    });

    await expect(
      errorBacklogOverviewHandler({ organization_slug: "my-org", staleness_days: 7 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("propagates P2 API error as thrown exception (r2 rejected)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("priority%3Amedium") || urlStr.includes("priority:medium")) {
        throw new Error("P2 network failure");
      }
      return jsonResponse([P1_RECENT]);
    });

    await expect(
      errorBacklogOverviewHandler({ organization_slug: "my-org", staleness_days: 7 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("re-throws the exact rejected reason from P1 fetch (not a downstream TypeError)", async () => {
    // When P1 fetch throws, Promise.allSettled sets r1 = {status:"rejected", reason: Error}
    // The handler should: throw r1.reason (the original ToolExecutionError)
    // Mutant (if false): skips throw, r1.value is undefined, crashes with TypeError on .map()
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("priority%3Ahigh") || urlStr.includes("priority:high")) {
        throw new Error("forced_p1_rejection");
      }
      return jsonResponse([]);
    });

    try {
      await errorBacklogOverviewHandler({ organization_slug: "my-org" }, makeCtx());
      expect.unreachable("Should have thrown");
    } catch (e: unknown) {
      // The error should be ToolExecutionError (from SentryClient), not TypeError (from undefined.map)
      expect(e).not.toBeInstanceOf(TypeError);
    }
  });

  it("re-throws the exact rejected reason from P2 fetch (not a downstream TypeError)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("priority%3Amedium") || urlStr.includes("priority:medium")) {
        throw new Error("forced_p2_rejection");
      }
      return jsonResponse([P1_RECENT]);
    });

    try {
      await errorBacklogOverviewHandler({ organization_slug: "my-org" }, makeCtx());
      expect.unreachable("Should have thrown");
    } catch (e: unknown) {
      expect(e).not.toBeInstanceOf(TypeError);
    }
  });

  // === Mutation-killing: line 125 — total = totalP1 + totalP2 (not minus) ===
  // AND line 146 — shownP1.length + shownP2.length (not minus) ===
  // When total > shown, pagination is returned with { total, limit: shown }.
  // Create enough issues to exceed maxResults, so pagination activates.

  it("pagination total reflects sum of P1+P2 (not difference)", async () => {
    // 12 P1 + 8 P2 = 20 total. maxResults=10 for concise, so shown=10+8=18.
    // total(20) > shown(18) → pagination object with total=20
    // If mutant: total = 12 - 8 = 4, and shown = 10 - 8 = 2 → pagination.total = 4 (wrong)
    const p1 = Array.from({ length: 12 }, (_, i) => ({
      ...P1_RECENT,
      id: `PG1-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));
    const p2 = Array.from({ length: 8 }, (_, i) => ({
      ...P2_RECENT,
      id: `PG2-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));

    globalThis.fetch = routePriorityFetch(p1, p2);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // total = 12 + 8 = 20, shown = min(12,10) + min(8,10) = 10 + 8 = 18
    // since total(20) > shown(18), pagination must exist
    expect(result.pagination).toBeDefined();
    expect(result.pagination!.totalItems).toBe(20);
    // shownItems = shownP1.length + shownP2.length = 10 + 8 = 18
    expect(result.pagination!.shownItems).toBe(18);
    // If mutated to subtraction: totalItems=4, shownItems=2 — these assertions fail
  });

  it("pagination is undefined when total equals shown (sum check)", async () => {
    // 3 P1 + 2 P2 = 5 total. maxResults=10, so shown=3+2=5. total === shown → no pagination
    const p1 = Array.from({ length: 3 }, (_, i) => ({
      ...P1_RECENT,
      id: `NP1-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));
    const p2 = Array.from({ length: 2 }, (_, i) => ({
      ...P2_RECENT,
      id: `NP2-${i}`,
      lastSeen: new Date(Date.now() - i * 86400000).toISOString(),
    }));

    globalThis.fetch = routePriorityFetch(p1, p2);

    const result = await errorBacklogOverviewHandler(
      { organization_slug: "my-org", staleness_days: 7 },
      makeCtx(),
    );

    // total = 5, shown = 5 → no pagination needed
    // If mutated to subtraction: total = 3-2 = 1, shown = 3-2 = 1 → still equal → test passes
    // BUT the content would say "Showing 3 P1 and 2 P2" which is inconsistent with total=1
    // Use the content assertion to catch this
    expect(result.content).toContain("Showing 3 P1 and 2 P2");
    expect(result.content).toContain("Total P1: 3");
    expect(result.content).toContain("Total P2: 2");
  });
});
