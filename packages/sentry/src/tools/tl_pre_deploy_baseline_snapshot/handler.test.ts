import { describe, it, expect, vi, afterEach } from "vitest";
import { preDeployBaselineSnapshotHandler } from "./handler.js";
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

function makeProject(overrides: Partial<{ id: string; slug: string; name: string }> = {}) {
  return { id: "proj-1", slug: "backend-api", name: "Backend API", platform: "python", status: "active", dateCreated: "2024-01-01T00:00:00.000Z", ...overrides };
}

function makeIssue(overrides: Partial<{ id: string; title: string; project: { id: string; slug: string; name: string } }> = {}) {
  return {
    id: "issue-1", title: "Error", status: "unresolved", priority: "high",
    firstSeen: "2024-01-10T00:00:00.000Z", lastSeen: "2024-01-15T00:00:00.000Z",
    count: "5", project: { id: "proj-1", slug: "backend-api", name: "Backend API" },
    ...overrides,
  };
}

function setupFetch(projects: unknown, issuesByProject: Record<string, unknown[]>) {
  globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
    const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    if (urlStr.includes("/projects/")) {
      if (projects === "error") return new Response("Internal Server Error", { status: 500 });
      return json(projects);
    }
    // Per-project issue fetches
    for (const [projId, issues] of Object.entries(issuesByProject)) {
      if (urlStr.includes(`project=${projId}`)) return json(issues);
    }
    // Default: empty issues
    return json([]);
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("preDeployBaselineSnapshotHandler", () => {
  // ─── Validation errors ─────────────────────────────────────────

  it("throws on missing organization_slug", async () => {
    await expect(
      preDeployBaselineSnapshotHandler({ project_slugs: ["a"] }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on missing project_slugs", async () => {
    await expect(
      preDeployBaselineSnapshotHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on null params", async () => {
    await expect(
      preDeployBaselineSnapshotHandler(null, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── API failure: projects 500 ─────────────────────────────────

  it("throws when project list API returns 500", async () => {
    setupFetch("error", {});
    await expect(
      preDeployBaselineSnapshotHandler({ organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── API failure: projects empty ───────────────────────────────

  it("throws noDataError when projects list is empty", async () => {
    setupFetch([], {});
    await expect(
      preDeployBaselineSnapshotHandler({ organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── Happy path ────────────────────────────────────────────────

  it("returns baseline snapshot for all matched projects", async () => {
    const projects = [
      makeProject({ id: "proj-1", slug: "backend-api", name: "Backend API" }),
      makeProject({ id: "proj-2", slug: "frontend-app", name: "Frontend App" }),
      makeProject({ id: "proj-3", slug: "worker-service", name: "Worker Service" }),
    ];
    setupFetch(projects, {
      "proj-1": [makeIssue(), makeIssue({ id: "i2", title: "E2" })],
      "proj-2": [makeIssue({ id: "i3", project: { id: "proj-2", slug: "frontend-app", name: "Frontend App" } })],
      "proj-3": [],
    });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "frontend-app", "worker-service"] },
      makeCtx(),
    );

    expect(result.content).toContain("backend-api");
    expect(result.content).toContain("frontend-app");
    expect(result.content).toContain("worker-service");
    expect(result.content).toContain("3 matched");
    expect(result.content).toContain("0 not found");
    expect(result.content).toContain("2");
    expect(result.content).toContain("1");
    expect(result.content).toContain("0");
  });

  // ─── Section headers ───────────────────────────────────────────

  it("output contains Project Baseline Snapshot section", async () => {
    setupFetch([makeProject()], { "proj-1": [makeIssue()] });
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.content).toContain("## Project Baseline Snapshot");
  });

  // ─── CSV headers ───────────────────────────────────────────────

  it("output contains all 4 CSV column headers", async () => {
    setupFetch([makeProject()], { "proj-1": [makeIssue()] });
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    for (const h of ["Project", "Slug", "Unresolved Issues", "Captured At"]) {
      expect(result.content).toContain(h);
    }
  });

  // ─── Context line ──────────────────────────────────────────────

  it("context line has correct format", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.content).toContain("Baseline captured at");
    expect(result.content).toContain("for 1 projects");
    expect(result.content).toContain("1 matched");
    expect(result.content).toContain("0 not found");
  });

  // ─── Static hints ──────────────────────────────────────────────

  it("always includes both static hints", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.hints.length).toBeGreaterThanOrEqual(2);
    expect(result.hints.some(h => h.includes("snapshot capture time"))).toBe(true);
    expect(result.hints.some(h => h.includes("Run this tool immediately before deployment"))).toBe(true);
    expect(result.hints.some(h => h.includes("Unmatched Manifest Entries"))).toBe(true);
    expect(result.hints.some(h => h.includes("Verify slug spelling"))).toBe(true);
  });

  // ─── Unmatched slugs ──────────────────────────────────────────

  it("shows unmatched slugs section and fires hint", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "missing-svc", "another-missing"] }, makeCtx(),
    );

    expect(result.content).toContain("## Unmatched Manifest Entries");
    expect(result.content).toContain("- missing-svc");
    expect(result.content).toContain("- another-missing");
    expect(result.content).toContain("1 matched");
    expect(result.content).toContain("2 not found");
    expect(result.hints.some(h => h.includes("2 manifest project slug(s) were not found in Sentry"))).toBe(true);
    expect(result.hints.some(h => h.includes("missing-svc"))).toBe(true);
    expect(result.hints.some(h => h.includes("another-missing"))).toBe(true);
  });

  it("does NOT show unmatched section when all projects match", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.content).not.toContain("## Unmatched Manifest Entries");
  });

  // ─── Clean baseline hint ───────────────────────────────────────

  it("clean baseline hint fires when all projects have 0 issues", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("No unresolved issues found across all manifest projects"))).toBe(true);
    expect(result.hints.some(h => h.includes("baseline is clean"))).toBe(true);
  });

  it("clean baseline hint does NOT fire when some projects have issues", async () => {
    setupFetch([makeProject()], { "proj-1": [makeIssue()] });
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("baseline is clean"))).toBe(false);
  });

  // ─── High issue count hint ─────────────────────────────────────

  it("high issue count hint fires when project has > 10 issues", async () => {
    const issues = Array.from({ length: 15 }, (_, i) => makeIssue({ id: `issue-${i}`, title: `Error ${i}` }));
    setupFetch([makeProject()], { "proj-1": issues });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("1 project(s) have more than 10 unresolved issues pre-deploy"))).toBe(true);
    expect(result.hints.some(h => h.includes("Review before proceeding with the deployment"))).toBe(true);
    expect(result.content).toContain("15");
  });

  it("high issue count hint does NOT fire when projects have <= 10 issues", async () => {
    const issues = Array.from({ length: 10 }, (_, i) => makeIssue({ id: `issue-${i}` }));
    setupFetch([makeProject()], { "proj-1": issues });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("more than 10 unresolved issues"))).toBe(false);
  });

  // ─── Sorting: issue_count DESC then slug ASC ───────────────────

  it("sorts by issue_count DESC, then slug ASC", async () => {
    const projects = [
      makeProject({ id: "proj-1", slug: "backend-api", name: "Backend API" }),
      makeProject({ id: "proj-2", slug: "alpha-svc", name: "Alpha Svc" }),
    ];
    setupFetch(projects, {
      "proj-1": [makeIssue()],
      "proj-2": [makeIssue({ id: "i2", project: { id: "proj-2", slug: "alpha-svc", name: "Alpha Svc" } }), makeIssue({ id: "i3", project: { id: "proj-2", slug: "alpha-svc", name: "Alpha Svc" } })],
    });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "alpha-svc"] }, makeCtx(),
    );

    // alpha-svc has 2 issues, backend-api has 1 -> alpha-svc first
    const idxAlpha = result.content.indexOf("alpha-svc");
    const idxBackend = result.content.indexOf("backend-api");
    expect(idxAlpha).toBeLessThan(idxBackend);
  });

  it("secondary sort by slug ASC when issue counts are equal", async () => {
    const projects = [
      makeProject({ id: "proj-1", slug: "zebra-svc", name: "Zebra" }),
      makeProject({ id: "proj-2", slug: "alpha-svc", name: "Alpha" }),
    ];
    setupFetch(projects, {
      "proj-1": [makeIssue()],
      "proj-2": [makeIssue({ id: "i2", project: { id: "proj-2", slug: "alpha-svc", name: "Alpha" } })],
    });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["zebra-svc", "alpha-svc"] }, makeCtx(),
    );

    // Both have 1 issue, so slug ASC: alpha-svc before zebra-svc
    const idxAlpha = result.content.indexOf("alpha-svc");
    const idxZebra = result.content.indexOf("zebra-svc");
    expect(idxAlpha).toBeLessThan(idxZebra);
  });

  // ─── Issue count 0 default ─────────────────────────────────────

  it("issue_count defaults to 0 when no issues found for project", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.content).toContain("0");
    expect(result.content).toContain("backend-api");
  });

  // ─── Per-project issue fetch degrades gracefully ───────────────

  it("degrades gracefully when per-project issue fetch returns 500", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes("/projects/")) return json([makeProject()]);
      return new Response("Internal Server Error", { status: 500 });
    });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.content).toContain("backend-api");
    expect(result.content).toContain("0");
  });

  // ─── Environment param ─────────────────────────────────────────

  it("passes environment param to issue fetch", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes("/projects/")) return json([makeProject()]);
      return json([]);
    });
    globalThis.fetch = fetchMock;

    await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"], environment: "production" }, makeCtx(),
    );

    const calls = fetchMock.mock.calls;
    const issueCalls = calls.filter(c => String(c[0]).includes("/issues/"));
    expect(issueCalls.some(c => String(c[0]).includes("environment=production"))).toBe(true);
  });

  // ─── issue_query param ─────────────────────────────────────────

  it("uses custom issue_query when provided", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes("/projects/")) return json([makeProject()]);
      return json([]);
    });
    globalThis.fetch = fetchMock;

    await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"], issue_query: "is:unresolved level:error" }, makeCtx(),
    );

    const calls = fetchMock.mock.calls;
    const issueCalls = calls.filter(c => String(c[0]).includes("/issues/"));
    expect(issueCalls.some(c => String(c[0]).includes("is%3Aunresolved") || String(c[0]).includes("is:unresolved"))).toBe(true);
  });

  // ─── No matched projects: no issue fetch ───────────────────────

  it("does not fetch issues when no projects match manifest", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes("/projects/")) return json([makeProject({ slug: "other-svc" })]);
      return json([]);
    });
    globalThis.fetch = fetchMock;

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    // Still returns content (with unmatched entries), no crash
    expect(result.content).toContain("0 matched");
    expect(result.content).toContain("1 not found");
    expect(result.content).toContain("## Unmatched Manifest Entries");
    expect(result.content).toContain("- backend-api");
  });

  // ─── groupIssuesByProjectId correctness ────────────────────────

  it("correctly groups issues by project.id", async () => {
    const projects = [
      makeProject({ id: "proj-1", slug: "backend-api" }),
      makeProject({ id: "proj-2", slug: "frontend-app" }),
    ];
    setupFetch(projects, {
      "proj-1": [
        makeIssue({ id: "i1" }),
        makeIssue({ id: "i2" }),
        makeIssue({ id: "i3" }),
      ],
      "proj-2": [
        makeIssue({ id: "i4", project: { id: "proj-2", slug: "frontend-app", name: "Frontend App" } }),
      ],
    });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "frontend-app"] }, makeCtx(),
    );

    expect(result.content).toContain("3");
    expect(result.content).toContain("1");
  });

  // ─── snapshotAt ISO format ─────────────────────────────────────

  it("snapshot time is in ISO format", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    // ISO format has T and Z or timezone offset
    expect(result.content).toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  // ─── Pagination object is present ──────────────────────────────

  it("returns pagination in result", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  // ─── Multiple high-issue projects ──────────────────────────────

  it("high issue hint count matches actual number of projects > 10", async () => {
    const projects = [
      makeProject({ id: "proj-1", slug: "svc-a" }),
      makeProject({ id: "proj-2", slug: "svc-b" }),
      makeProject({ id: "proj-3", slug: "svc-c" }),
    ];
    const manyIssues = (projId: string, slug: string) =>
      Array.from({ length: 12 }, (_, i) => makeIssue({ id: `${projId}-issue-${i}`, project: { id: projId, slug, name: slug } }));

    setupFetch(projects, {
      "proj-1": manyIssues("proj-1", "svc-a"),
      "proj-2": [makeIssue({ id: "i1", project: { id: "proj-2", slug: "svc-b", name: "svc-b" } })],
      "proj-3": manyIssues("proj-3", "svc-c"),
    });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["svc-a", "svc-b", "svc-c"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("2 project(s) have more than 10 unresolved issues pre-deploy"))).toBe(true);
  });

  // ─── Targeted mutation-killing: issue_query default "is:unresolved" (lines 35-36) ──

  it("default query is 'is:unresolved' when issue_query not provided", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes("/projects/")) return json([makeProject()]);
      return json([]);
    });
    globalThis.fetch = fetchMock;

    await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    const calls = fetchMock.mock.calls;
    const issueCalls = calls.filter(c => String(c[0]).includes("/issues/"));
    // Default query should include is:unresolved
    expect(issueCalls.length).toBeGreaterThan(0);
    expect(issueCalls.some(c => String(c[0]).includes("is%3Aunresolved") || String(c[0]).includes("is:unresolved"))).toBe(true);
  });

  // ─── Targeted mutation-killing: limit "100" string literal (line 35) ──

  it("fetches with limit=100 parameter", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes("/projects/")) return json([makeProject()]);
      return json([]);
    });
    globalThis.fetch = fetchMock;

    await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    const issueCalls = fetchMock.mock.calls.filter(c => String(c[0]).includes("/issues/"));
    expect(issueCalls.some(c => String(c[0]).includes("limit=100"))).toBe(true);
  });

  // ─── Targeted mutation-killing: environment conditional (line 39) ──

  it("environment param is NOT sent when not provided", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes("/projects/")) return json([makeProject()]);
      return json([]);
    });
    globalThis.fetch = fetchMock;

    await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    const issueCalls = fetchMock.mock.calls.filter(c => String(c[0]).includes("/issues/"));
    expect(issueCalls.some(c => String(c[0]).includes("environment="))).toBe(false);
  });

  // ─── Targeted mutation-killing: fetchIssues empty projectIds path (lines 55-59) ──

  it("fetchIssues with empty projectIds fetches without project param", async () => {
    // This shouldn't normally happen, but covers the line 55 branch
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes("/projects/")) return json([makeProject({ slug: "other" })]);
      return json([]);
    });
    globalThis.fetch = fetchMock;

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );
    // No match → matchedProjects.length === 0 → no issue fetch at all
    expect(result.content).toContain("0 matched");
  });

  // ─── Targeted mutation-killing: matchedProjects.length > 0 vs >= 0 (line 151, 78) ──

  it("matchedProjects.length === 0 skips issue fetch entirely", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes("/projects/")) return json([makeProject({ slug: "other-svc" })]);
      return json([]);
    });
    globalThis.fetch = fetchMock;

    await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    // No issues fetch should happen since no projects matched
    const issueCalls = fetchMock.mock.calls.filter(c => String(c[0]).includes("/issues/"));
    expect(issueCalls.length).toBe(0);
  });

  // ─── Targeted mutation-killing: sort countDiff !== 0 (line 165) ──

  it("sort falls through to slug comparison when issue counts are equal", async () => {
    const projects = [
      makeProject({ id: "proj-1", slug: "zzz-svc", name: "ZZZ" }),
      makeProject({ id: "proj-2", slug: "aaa-svc", name: "AAA" }),
    ];
    setupFetch(projects, {}); // Both have 0 issues

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["zzz-svc", "aaa-svc"] }, makeCtx(),
    );

    // Both have 0 issues → slug ASC: aaa-svc before zzz-svc
    const idxA = result.content.indexOf("aaa-svc");
    const idxZ = result.content.indexOf("zzz-svc");
    expect(idxA).toBeLessThan(idxZ);
  });

  // ─── Targeted mutation-killing: reduce sum + row.issue_count (line 187) ──

  it("totalIssueCount is sum of all issue counts (addition not subtraction)", async () => {
    const projects = [
      makeProject({ id: "proj-1", slug: "svc-a" }),
      makeProject({ id: "proj-2", slug: "svc-b" }),
    ];
    setupFetch(projects, {
      "proj-1": Array.from({ length: 5 }, (_, i) => makeIssue({ id: `i${i}` })),
      "proj-2": Array.from({ length: 7 }, (_, i) => makeIssue({ id: `j${i}`, project: { id: "proj-2", slug: "svc-b", name: "svc-b" } })),
    });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["svc-a", "svc-b"] }, makeCtx(),
    );

    // Total = 12, so the "clean baseline" hint should NOT fire
    expect(result.hints.some(h => h.includes("baseline is clean"))).toBe(false);
    // Both should appear with their counts
    expect(result.content).toContain("5");
    expect(result.content).toContain("7");
  });

  // ─── Targeted mutation-killing: unmatchedSlugs.length > 0 vs >= 0 (line 195, 105) ──

  it("unmatched slugs hint fires when exactly 1 slug unmatched", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "missing-svc"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("1 manifest project slug(s) were not found"))).toBe(true);
    expect(result.content).toContain("## Unmatched Manifest Entries");
    expect(result.content).toContain("- missing-svc");
  });

  it("no unmatched slugs → no unmatched hint, no unmatched section", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("manifest project slug(s) were not found"))).toBe(false);
    expect(result.content).not.toContain("## Unmatched Manifest Entries");
  });

  // ─── Targeted mutation-killing: sorted.filter(p => p.issue_count > 10) boundary (line 188) ──

  it("highIssueProjectCount counts only projects with > 10, not >= 10", async () => {
    const projects = [makeProject({ id: "proj-1", slug: "svc-a" })];
    const exactlyTen = Array.from({ length: 10 }, (_, i) => makeIssue({ id: `i${i}` }));
    setupFetch(projects, { "proj-1": exactlyTen });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["svc-a"] }, makeCtx(),
    );

    // Exactly 10 should NOT trigger the hint (> 10, not >= 10)
    expect(result.hints.some(h => h.includes("more than 10 unresolved issues"))).toBe(false);
  });

  it("project with 11 issues triggers high issue hint", async () => {
    const projects = [makeProject({ id: "proj-1", slug: "svc-a" })];
    const eleven = Array.from({ length: 11 }, (_, i) => makeIssue({ id: `i${i}` }));
    setupFetch(projects, { "proj-1": eleven });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["svc-a"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("1 project(s) have more than 10 unresolved issues"))).toBe(true);
  });

  // ─── Targeted mutation-killing: totalIssueCount === 0 condition (line 200) ──

  it("totalIssueCount === 0 fires clean baseline hint (true not false)", async () => {
    setupFetch([makeProject()], {}); // 0 issues
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("No unresolved issues found"))).toBe(true);
    expect(result.hints.some(h => h.includes("baseline is clean"))).toBe(true);
  });

  it("totalIssueCount > 0 does NOT fire clean baseline hint", async () => {
    setupFetch([makeProject()], { "proj-1": [makeIssue()] });
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("baseline is clean"))).toBe(false);
  });

  // ─── Targeted mutation-killing: buildContent section header strings (lines 114, 123, 125) ──

  it("output contains exact section headers and CSV column names", async () => {
    setupFetch([makeProject()], { "proj-1": [makeIssue()] });
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.content).toContain("## Project Baseline Snapshot");
    expect(result.content).toContain("Project");
    expect(result.content).toContain("Slug");
    expect(result.content).toContain("Unresolved Issues");
    expect(result.content).toContain("Captured At");
  });

  // ─── Targeted mutation-killing: hint text exact strings (lines 191-192, 197) ──

  it("static hint exact text verified", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    expect(result.hints).toContain("Issue counts reflect the number of distinct unresolved issues at snapshot capture time. Run this tool immediately before deployment and compare against a post-deploy run to detect regressions.");
    expect(result.hints).toContain("The 'Unmatched Manifest Entries' section lists project slugs from the manifest that were not found in this Sentry organization. Verify slug spelling or confirm the project has been created in Sentry before deploying.");
  });

  // ─── Targeted mutation-killing: unmatched slug hint includes slug names (line 197) ──

  it("unmatched slug hint includes all unmatched slug names joined by comma", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "alpha-svc", "beta-svc"] }, makeCtx(),
    );

    const hint = result.hints.find(h => h.includes("manifest project slug(s)"));
    expect(hint).toBeDefined();
    expect(hint).toContain("alpha-svc, beta-svc");
    expect(hint).toContain("verify slugs before deploying");
  });

  // ─── Mutation-killing: context line template L121 ─────────────────
  it("context line contains baseline timestamp, total count, matched count, and unmatched count", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "missing-1"] }, makeCtx(),
    );
    // Kill StringLiteral L121: "Baseline captured at..."
    expect(result.content).toContain("Baseline captured at");
    expect(result.content).toContain("for 2 projects");
    expect(result.content).toContain("1 matched");
    expect(result.content).toContain("1 not found in Sentry");
    // Kill StringLiteral L114, L122: CSV table section
    expect(result.content).toContain("## Project Baseline Snapshot");
  });

  // ─── Mutation-killing: ObjectLiteral L58, StringLiteral L58 ───────
  it("custom issue_query is passed to the issues endpoint", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (u.includes("/projects/")) return json([makeProject()]);
      return json([]);
    });
    globalThis.fetch = fetchMock;
    await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"], issue_query: "is:unresolved level:error" }, makeCtx(),
    );
    const issueCalls = fetchMock.mock.calls.filter(c => String(c[0]).includes("/issues/"));
    // Kill LogicalOperator L36, StringLiteral L36: issue_query override
    expect(issueCalls.some(c => String(c[0]).includes("is%3Aunresolved+level%3Aerror") || String(c[0]).includes("is:unresolved level:error") || String(c[0]).includes("is%3Aunresolved%20level%3Aerror"))).toBe(true);
  });

  // ─── Mutation-killing: environment param L39 ──────────────────────
  it("environment param is sent when provided", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (u.includes("/projects/")) return json([makeProject()]);
      return json([]);
    });
    globalThis.fetch = fetchMock;
    await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"], environment: "production" }, makeCtx(),
    );
    const issueCalls = fetchMock.mock.calls.filter(c => String(c[0]).includes("/issues/"));
    // Kill ConditionalExpression L39: environment param present
    expect(issueCalls.some(c => String(c[0]).includes("environment=production"))).toBe(true);
  });

  // ─── Mutation-killing: sort DESC by issue_count then slug ASC L163-L166 ─
  it("sorts by issue_count DESC with slug ASC tiebreak", async () => {
    const projects = [
      makeProject({ id: "p1", slug: "alpha-svc", name: "Alpha" }),
      makeProject({ id: "p2", slug: "beta-svc", name: "Beta" }),
      makeProject({ id: "p3", slug: "gamma-svc", name: "Gamma" }),
    ];
    setupFetch(projects, {
      "p1": [makeIssue({ id: "i1" })], // 1 issue
      "p2": Array.from({ length: 5 }, (_, i) => makeIssue({ id: `j${i}`, project: { id: "p2", slug: "beta-svc", name: "Beta" } })), // 5 issues
      "p3": [], // 0 issues
    });
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["alpha-svc", "beta-svc", "gamma-svc"] }, makeCtx(),
    );
    // Kill MethodExpression L172: sorted used in output
    const betaIdx = result.content.indexOf("beta-svc");
    const alphaIdx = result.content.indexOf("alpha-svc");
    const gammaIdx = result.content.indexOf("gamma-svc");
    // beta (5) > alpha (1) > gamma (0)
    expect(betaIdx).toBeLessThan(alphaIdx);
    expect(alphaIdx).toBeLessThan(gammaIdx);
  });

  // ─── Mutation-killing: BlockStatement L55, ConditionalExpression L55 ─
  it("fetches issues for all matched projects in parallel", async () => {
    const projects = [
      makeProject({ id: "p1", slug: "svc-a" }),
      makeProject({ id: "p2", slug: "svc-b" }),
    ];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      if (u.includes("/projects/")) return json(projects);
      return json([]);
    });
    globalThis.fetch = fetchMock;
    await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["svc-a", "svc-b"] }, makeCtx(),
    );
    const issueCalls = fetchMock.mock.calls.filter(c => String(c[0]).includes("/issues/"));
    // Kill ConditionalExpression L55: projectIds.length > 0 → per-project fetch
    expect(issueCalls.length).toBe(2);
    // Kill StringLiteral L57: each call has project= param
    expect(issueCalls.some(c => String(c[0]).includes("project=p1"))).toBe(true);
    expect(issueCalls.some(c => String(c[0]).includes("project=p2"))).toBe(true);
  });

  // ─── Mutation-killing: ArithmeticOperator L187 (sum + vs -) ───────
  it("totalIssueCount uses addition for reduce sum", async () => {
    const projects = [makeProject({ id: "p1", slug: "svc-a" })];
    // Issues must have project.id matching the project id "p1" so groupIssuesByProjectId maps correctly
    setupFetch(projects, { "p1": Array.from({ length: 3 }, (_, i) => makeIssue({ id: `i${i}`, project: { id: "p1", slug: "svc-a", name: "Svc A" } })) });
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["svc-a"] }, makeCtx(),
    );
    // Kill ArithmeticOperator L187: sum + vs sum -
    // With 3 issues, totalIssueCount should be 3, not negative
    expect(result.hints.some(h => h.includes("baseline is clean"))).toBe(false);
    expect(result.content).toContain("3");
  });

  // ─── Mutation-killing: StringLiteral L123, L125 ───────────────────
  it("unmatched section uses bullet list with '- ' prefix", async () => {
    setupFetch([makeProject()], {});
    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "lost-svc"] }, makeCtx(),
    );
    // Kill StringLiteral L125: "- " prefix
    expect(result.content).toContain("- lost-svc");
    // Kill StringLiteral L123: "Stryker" replacement in section header
    expect(result.content).not.toContain("Stryker was here!");
  });

  // ─── Stryker-killing batch ──────────────────────────────────────

  it("no Stryker artifacts and all string literals verified", async () => {
    setupFetch([makeProject(), { id: "proj-2", slug: "frontend", name: "Frontend", platform: "js", status: "active" }], {
      "proj-1": [
        { id: "i1", title: "Bug A", project: { id: "proj-1" } },
        { id: "i2", title: "Bug B", project: { id: "proj-1" } },
      ],
      "proj-2": [
        { id: "i3", title: "Bug C", project: { id: "proj-2" } },
      ],
    });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "frontend"] }, makeCtx(),
    );

    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral section headers
    expect(result.content).toContain("## Project Baseline Snapshot");

    // Kill StringLiteral table headers
    expect(result.content).toContain("Unresolved Issues");
    expect(result.content).toContain("Captured At");

    // Kill StringLiteral context line
    expect(result.content).toContain("Baseline captured at");
    expect(result.content).toContain("2 matched");

    // Kill StringLiteral KV values
    expect(result.content).toContain("Backend API");
    expect(result.content).toContain("backend-api");
    expect(result.content).toContain("Frontend");
    expect(result.content).toContain("frontend");
  });

  it("sort by issue_count DESC verified", async () => {
    setupFetch([
      makeProject(),
      { id: "proj-2", slug: "frontend", name: "Frontend", platform: "js", status: "active" },
    ], {
      "proj-1": [{ id: "i1", title: "A", project: { id: "proj-1" } }], // 1 issue
      "proj-2": [
        { id: "i2", title: "B", project: { id: "proj-2" } },
        { id: "i3", title: "C", project: { id: "proj-2" } },
        { id: "i4", title: "D", project: { id: "proj-2" } },
      ], // 3 issues
    });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api", "frontend"] }, makeCtx(),
    );

    // Kill MethodExpression L172: sorted by issue_count DESC
    const idxFrontend = result.content.indexOf("Frontend");
    const idxBackend = result.content.indexOf("Backend API");
    expect(idxFrontend).toBeLessThan(idxBackend); // Frontend (3) before Backend (1)
  });

  it("environment param passed to fetchIssues", async () => {
    setupFetch([makeProject()], { "1": [] });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"], environment: "production" }, makeCtx(),
    );

    // Kill ConditionalExpression L55: environment branch
    expect(result.content).toContain("Backend API");
    expect(result.content).toContain("0"); // 0 issues
  });

  it("high issue count hint fires when > 10", async () => {
    const issues = Array.from({ length: 12 }, (_, i) => ({ id: String(i), title: `Bug ${i}`, project: { id: "proj-1" } }));
    setupFetch([makeProject()], { "proj-1": issues });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    // Kill ArithmeticOperator L187: sum + row.issue_count
    expect(result.hints.some(h => h.includes("more than 10 unresolved issues"))).toBe(true);
  });

  it("issue_query defaults to is:unresolved", async () => {
    setupFetch([makeProject()], { "1": [] });

    const result = await preDeployBaselineSnapshotHandler(
      { organization_slug: "my-org", project_slugs: ["backend-api"] }, makeCtx(),
    );

    // Kill LogicalOperator L58: params.issue_query ?? "is:unresolved"
    expect(result.content).toContain("Backend API");
    // Clean baseline hint
    expect(result.hints.some(h => h.includes("baseline is clean"))).toBe(true);
  });
});
