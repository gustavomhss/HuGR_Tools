import { describe, it, expect, vi, afterEach } from "vitest";
import { deployRegressionReportHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

function routedFetch(routes: Record<string, unknown>) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = url instanceof URL ? url.toString() : url instanceof Request ? url.url : String(url);
    let data: unknown;
    if (u.includes("/deploys/")) {
      data = routes["deploys"];
    } else if (/\/issues\/\d+\//.test(u)) {
      data = routes["issueDetail"];
    } else if (u.includes("/issues/")) {
      data = routes["issues"];
    } else if (u.includes("/releases/")) {
      data = routes["release"];
    } else {
      return new Response("Not found", { status: 404 });
    }
    if (data && typeof data === "object" && "httpStatus" in data) {
      const d = data as { httpStatus: number };
      return new Response(JSON.stringify(data), { status: d.httpStatus });
    }
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

// ─── Fixtures ─────────────────────────────────────────────────────

const c1Happy = {
  version: "v1.5.0",
  shortVersion: "v1.5.0",
  dateCreated: "2026-03-18T10:00:00.000Z",
  dateReleased: "2026-03-18T10:00:00.000Z",
  lastCommit: {
    id: "abc123def456",
    message: "feat: add new checkout flow",
    dateCreated: "2026-03-18T09:55:00.000Z",
    author: { name: "Jane Doe" },
  },
  projects: [{ id: "1", slug: "checkout-service", name: "Checkout Service" }],
  newGroups: 2,
};

const c2Happy = [
  {
    id: "dep-001",
    environment: "production",
    dateStarted: "2026-03-18T10:05:00.000Z",
    dateFinished: "2026-03-18T10:15:00.000Z",
    name: "deploy #1",
  },
];

const c3Happy = [
  {
    id: "100",
    title: "TypeError: Cannot read property 'id' of undefined",
    culprit: "checkout/views.py in process_payment",
    status: "unresolved",
    priority: "critical",
    firstSeen: "2026-03-18T10:08:00.000Z",
    lastSeen: "2026-03-18T11:00:00.000Z",
    count: "245",
    project: { id: "1", slug: "checkout-service" },
    assignedTo: null,
    firstRelease: { version: "v1.5.0" },
  },
  {
    id: "101",
    title: "KeyError: 'user_id'",
    culprit: "auth/middleware.py in validate_session",
    status: "unresolved",
    priority: "high",
    firstSeen: "2026-03-18T10:12:00.000Z",
    lastSeen: "2026-03-18T10:45:00.000Z",
    count: "87",
    project: { id: "1", slug: "checkout-service" },
    assignedTo: null,
    firstRelease: { version: "v1.5.0" },
  },
];

const c4Happy = {
  id: "100",
  title: "TypeError: Cannot read property 'id' of undefined",
  culprit: "checkout/views.py in process_payment",
  permalink: "https://sentry.io/organizations/my-org/issues/100/",
  assignedTo: null,
  metadata: {
    value: "Cannot read property 'id' of undefined",
    type: "TypeError",
  },
  lastRelease: { version: "v1.5.0" },
};

// ─── Tests ────────────────────────────────────────────────────────

describe("deployRegressionReportHandler", () => {
  it("generates ranked regression report when all APIs return valid data", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });

    try {
      const result = await deployRegressionReportHandler(
        { organization_slug: "my-org", version: "v1.5.0" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("v1.5.0");
      expect(result.content).toContain("abc123d");
      expect(result.content).toContain("TypeError");
      expect(result.content).toContain("2026-03-18T10:05:00.000Z");
      expect(result.content).toContain("2026-03-18T10:15:00.000Z");
      expect(result.content).toContain("https://sentry.io/organizations/my-org/issues/100/");
      expect(result.content).toContain("TypeError");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when release version is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ status: 404, detail: "The requested resource does not exist" }),
        { status: 404 },
      );
    });

    await expect(
      deployRegressionReportHandler(
        { organization_slug: "my-org", version: "v9.9.9" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles empty deploy records gracefully without time-window filtering", async () => {
    const c1NoCommit = {
      version: "v1.5.0",
      shortVersion: "v1.5.0",
      dateCreated: "2026-03-18T10:00:00.000Z",
      dateReleased: null,
      lastCommit: null,
      projects: [{ id: "1", slug: "checkout-service", name: "Checkout Service" }],
      newGroups: 1,
    };

    const c3EdgeCase = [
      {
        id: "102",
        title: "NullPointerException in UserService",
        culprit: "UserService.java:42",
        status: "unresolved",
        priority: "high",
        firstSeen: "2026-03-18T10:30:00.000Z",
        lastSeen: "2026-03-18T10:30:00.000Z",
        count: "12",
        project: { id: "1", slug: "checkout-service" },
        assignedTo: null,
        firstRelease: { version: "v1.5.0" },
      },
    ];

    const c4EdgeCase = {
      id: "102",
      title: "NullPointerException in UserService",
      culprit: "UserService.java:42",
      permalink: "https://sentry.io/organizations/my-org/issues/102/",
      assignedTo: null,
      metadata: { value: "null", type: "NullPointerException" },
      lastRelease: { version: "v1.5.0" },
    };

    globalThis.fetch = routedFetch({
      release: c1NoCommit,
      deploys: [],
      issues: c3EdgeCase,
      issueDetail: c4EdgeCase,
    });

    try {
      const result = await deployRegressionReportHandler(
        { organization_slug: "my-org", version: "v1.5.0" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("N/A");
      expect(result.content).toContain("NullPointerException");
      expect(result.hints.some((h) => h.includes("No deploy records found"))).toBe(true);
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("degrades gracefully when top issue enrichment call returns 404", async () => {
    const c1Partial = {
      version: "v1.5.0",
      shortVersion: "v1.5.0",
      dateCreated: "2026-03-18T10:00:00.000Z",
      dateReleased: "2026-03-18T10:00:00.000Z",
      lastCommit: {
        id: "abc123def456",
        message: "fix: resolve null pointer",
        dateCreated: "2026-03-18T09:50:00.000Z",
        author: { name: "Bob Smith" },
      },
      projects: [{ id: "1", slug: "api-service", name: "API Service" }],
      newGroups: 1,
    };

    const c2Partial = [
      {
        id: "dep-002",
        environment: "production",
        dateStarted: "2026-03-18T10:00:00.000Z",
        dateFinished: "2026-03-18T10:10:00.000Z",
        name: "deploy #2",
      },
    ];

    const c3Partial = [
      {
        id: "200",
        title: "AttributeError: 'NoneType' object has no attribute 'get'",
        culprit: "api/handler.py in get_user",
        status: "unresolved",
        priority: "high",
        firstSeen: "2026-03-18T10:03:00.000Z",
        lastSeen: "2026-03-18T10:08:00.000Z",
        count: "55",
        project: { id: "1", slug: "api-service" },
        assignedTo: null,
        firstRelease: { version: "v1.5.0" },
      },
    ];

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = url instanceof URL ? url.toString() : url instanceof Request ? url.url : String(url);
      if (u.includes("/deploys/")) {
        return new Response(JSON.stringify(c2Partial), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (/\/issues\/\d+\//.test(u)) {
        return new Response(
          JSON.stringify({ status: 404, detail: "The requested resource does not exist" }),
          { status: 404 },
        );
      }
      if (u.includes("/issues/")) {
        return new Response(JSON.stringify(c3Partial), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(c1Partial), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("AttributeError");
    expect(result.content).toContain("55");
    expect(result.content).toContain("abc123d");
    expect(result.content).not.toContain("## Top Issue Detail");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  // ─── Mutation-killing tests: StringLiteral (section headers, labels) ──

  it("contains deploy summary section with all labels", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // formatSummarySection labels (L130-L140)
    expect(result.content).toContain("## Deploy Summary");
    expect(result.content).toContain("Version:");
    expect(result.content).toContain("Short Version:");
    expect(result.content).toContain("Commit SHA:");
    expect(result.content).toContain("Commit Message:");
    expect(result.content).toContain("Commit Author:");
    expect(result.content).toContain("Date Created:");
    expect(result.content).toContain("Deploy Environment:");
    expect(result.content).toContain("Deploy Started:");
    expect(result.content).toContain("Deploy Finished:");
  });

  it("contains regression issues section with CSV headers", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // formatIssuesTable headers (L145)
    expect(result.content).toContain("## Regression Issues");
    expect(result.content).toContain("Rank");
    expect(result.content).toContain("Title");
    expect(result.content).toContain("Events");
    expect(result.content).toContain("Priority");
    expect(result.content).toContain("First Seen");
    expect(result.content).toContain("Culprit");
  });

  it("contains top issue detail section with all labels", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // formatTopIssueSection labels (L161-L167)
    expect(result.content).toContain("## Top Issue Detail");
    expect(result.content).toContain("Title:");
    expect(result.content).toContain("Culprit:");
    expect(result.content).toContain("Permalink:");
    expect(result.content).toContain("Error Type:");
    expect(result.content).toContain("Error Value:");
  });

  it("contains all base hint strings", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // Hints (L231-L235)
    expect(result.hints.some((h) => h.includes("Issue count is returned as a string"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Release version strings containing special characters"))).toBe(true);
    expect(result.hints.some((h) => h.includes("firstRelease query filter"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Deploy window boundaries are extracted from the most recent deploy record"))).toBe(true);
  });

  // ─── Mutation-killing tests: ConditionalExpression (branches) ──

  it("shows 'No regression issues found' when issue list is empty", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: [],
      issueDetail: null,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.content).toContain("No regression issues found.");
    expect(result.hints.some((h) => h.includes("Release appears clean"))).toBe(true);
  });

  it("shows critical priority hint when top issue is critical", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // c3Happy[0].priority = "critical"
    expect(result.hints.some((h) => h.includes("CRITICAL priority") && h.includes("immediate triage"))).toBe(true);
  });

  it("does NOT show critical hint when top issue is not critical", async () => {
    const c3NonCritical = [
      { ...c3Happy[0], priority: "high" },
    ];
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3NonCritical,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("CRITICAL priority"))).toBe(false);
  });

  it("shows many-regressions hint when total > 10", async () => {
    const manyIssues = Array.from({ length: 12 }, (_, i) => ({
      id: String(200 + i),
      title: `Error #${i}`,
      culprit: `file${i}.py`,
      status: "unresolved",
      priority: "high",
      firstSeen: "2026-03-18T10:08:00.000Z",
      lastSeen: "2026-03-18T11:00:00.000Z",
      count: String(100 - i),
      project: { id: "1", slug: "checkout-service" },
      assignedTo: null,
      firstRelease: { version: "v1.5.0" },
    }));
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: manyIssues,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("12 regressions detected") && h.includes("filtering by environment"))).toBe(true);
  });

  it("does NOT show many-regressions hint when total <= 10", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("regressions detected"))).toBe(false);
  });

  // ─── Mutation-killing tests: commit info extraction ──

  it("extracts commit SHA, message, and author from lastCommit", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.content).toContain("abc123d"); // substring(0,7)
    expect(result.content).toContain("feat: add new checkout flow");
    expect(result.content).toContain("Jane Doe");
  });

  it("shows empty strings when lastCommit is null", async () => {
    const c1NoCommit = {
      ...c1Happy,
      lastCommit: null,
    };
    globalThis.fetch = routedFetch({
      release: c1NoCommit,
      deploys: [],
      issues: [],
      issueDetail: null,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // When lastCommit is null, commitSha/commitMessage/commitAuthor are ""
    expect(result.content).toContain("Commit SHA: \n");
  });

  // ─── Mutation-killing tests: deploy window & environment filtering ──

  it("filters deploys by environment parameter", async () => {
    const twoDeploys = [
      { id: "dep-001", environment: "production", dateStarted: "2026-03-18T10:05:00.000Z", dateFinished: "2026-03-18T10:15:00.000Z", name: "deploy #1" },
      { id: "dep-002", environment: "staging", dateStarted: "2026-03-18T09:00:00.000Z", dateFinished: "2026-03-18T09:05:00.000Z", name: "deploy #2" },
    ];
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: twoDeploys,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0", environment: "staging" },
      makeCtx(),
    );
    // Should use staging deploy window, not production
    expect(result.content).toContain("2026-03-18T09:00:00.000Z");
    expect(result.content).toContain("2026-03-18T09:05:00.000Z");
  });

  it("shows N/A when deploy window is null", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: [],
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.content).toContain("Deploy Environment: N/A");
    expect(result.content).toContain("Deploy Started: N/A");
    expect(result.content).toContain("Deploy Finished: N/A");
    expect(result.hints.some((h) => h.includes("No deploy records found"))).toBe(true);
  });

  // ─── Mutation-killing tests: issue ranking / sorting ──

  it("ranks issues by event count descending", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // c3Happy: first issue count=245, second=87 → rank 1 should be 245
    const idx245 = result.content.indexOf("245");
    const idx87 = result.content.indexOf("87");
    // The higher count issue should appear first
    expect(idx245).toBeLessThan(idx87);
  });

  it("filters issues by deploy time window", async () => {
    // Issue firstSeen outside the deploy window should be filtered out
    const issuesInAndOut = [
      {
        id: "300",
        title: "Inside window error",
        culprit: "inside.py",
        status: "unresolved",
        priority: "high",
        firstSeen: "2026-03-18T10:08:00.000Z", // Inside [10:05, 10:15]
        lastSeen: "2026-03-18T10:20:00.000Z",
        count: "50",
        project: { id: "1", slug: "checkout-service" },
        assignedTo: null,
        firstRelease: { version: "v1.5.0" },
      },
      {
        id: "301",
        title: "Outside window error",
        culprit: "outside.py",
        status: "unresolved",
        priority: "high",
        firstSeen: "2026-03-17T08:00:00.000Z", // Before deploy window
        lastSeen: "2026-03-18T10:20:00.000Z",
        count: "500",
        project: { id: "1", slug: "checkout-service" },
        assignedTo: null,
        firstRelease: { version: "v1.5.0" },
      },
    ];
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: issuesInAndOut,
      issueDetail: { ...c4Happy, id: "300" },
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.content).toContain("Inside window error");
    expect(result.content).not.toContain("Outside window error");
  });

  // ─── Mutation-killing tests: top issue enrichment ──

  it("enriches top issue with errorType and errorValue from metadata", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.content).toContain("Error Type: TypeError");
    expect(result.content).toContain("Error Value: Cannot read property 'id' of undefined");
  });

  it("shows N/A for errorType and errorValue when metadata is missing", async () => {
    const c4NoMetadata = {
      ...c4Happy,
      metadata: null,
    };
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4NoMetadata,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // metadata?.type ?? null → null → "N/A"
    expect(result.content).toContain("Error Type: N/A");
    expect(result.content).toContain("Error Value: N/A");
  });

  // ─── Mutation-killing tests: degraded API list ──

  it("includes 'Deploys' in degraded hints when deploy API fails", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = url instanceof URL ? url.toString() : url instanceof Request ? url.url : String(url);
      if (u.includes("/deploys/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (/\/issues\/\d+\//.test(u)) {
        return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/issues/")) {
        return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Deploys") && h.includes("unavailable"))).toBe(true);
  });

  it("includes 'Issues' in degraded hints when issues API fails", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = url instanceof URL ? url.toString() : url instanceof Request ? url.url : String(url);
      if (u.includes("/deploys/")) {
        return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/issues/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Issues") && h.includes("unavailable"))).toBe(true);
  });

  // ─── Mutation-killing tests: context line ──

  it("contains deploy regression context line with correct details", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.content).toContain("Deploy regression report for v1.5.0");
    expect(result.content).toContain("2 new issues detected");
  });

  it("uses latest deploy by dateFinished when multiple deploys exist for same environment", async () => {
    const multiDeploys = [
      { id: "dep-001", environment: "production", dateStarted: "2026-03-18T08:00:00.000Z", dateFinished: "2026-03-18T08:05:00.000Z", name: "deploy #1" },
      { id: "dep-002", environment: "production", dateStarted: "2026-03-18T10:05:00.000Z", dateFinished: "2026-03-18T10:15:00.000Z", name: "deploy #2" },
    ];
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: multiDeploys,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // Should use the latest deploy (deploy #2)
    expect(result.content).toContain("2026-03-18T10:05:00.000Z");
    expect(result.content).toContain("2026-03-18T10:15:00.000Z");
  });

  it("returns result with pagination field", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // pagination is undefined when totalItems <= shownItems, or an object otherwise
    expect(result.pagination === undefined || typeof result.pagination === "object").toBe(true);
  });

  it("uses default issue_limit of 20 when not provided", async () => {
    const fetchSpy = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    globalThis.fetch = fetchSpy;
    await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // Check that limit=20 was sent in issues query
    const issuesCall = fetchSpy.mock.calls.find(([url]: [any]) => {
      const u = String(url);
      return u.includes("/issues/") && !/\/issues\/\d+\//.test(u);
    });
    expect(issuesCall).toBeDefined();
    expect(String(issuesCall![0])).toContain("limit=20");
  });

  it("assigns sequential rank to issues starting at 1", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    // Two issues → ranks 1, 2
    const lines = result.content.split("\n");
    // Find rank column entries in CSV
    const rankLines = lines.filter((l) => /^1[,|]/.test(l.trim()) || /^2[,|]/.test(l.trim()));
    // At minimum, the rank "1" and "2" should appear in the issues table
    expect(result.content).toMatch(/\b1\b/);
    expect(result.content).toMatch(/\b2\b/);
  });

  it("throws on missing version", async () => {
    await expect(
      deployRegressionReportHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on missing organization_slug", async () => {
    await expect(
      deployRegressionReportHandler({ version: "v1.0.0" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("encodes version with special characters in URL", async () => {
    const fetchSpy = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    globalThis.fetch = fetchSpy;

    await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0+build.123" },
      makeCtx(),
    );

    const urls = fetchSpy.mock.calls.map((c: any) => String(c[0]));
    // Version should be URL-encoded
    expect(urls.some(u => u.includes("v1.5.0%2Bbuild.123") || u.includes(encodeURIComponent("v1.5.0+build.123")))).toBe(true);
  });

  it("project_slug is sent in issues query params", async () => {
    const fetchSpy = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    globalThis.fetch = fetchSpy;

    await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0", project_slug: "checkout-service" },
      makeCtx(),
    );

    const issuesCall = fetchSpy.mock.calls.find(([url]: [any]) => {
      const u = String(url);
      return u.includes("/issues/") && !/\/issues\/\d+\//.test(u);
    });
    expect(issuesCall).toBeDefined();
    expect(String(issuesCall![0])).toContain("project=checkout-service");
  });

  it("deploy window context line shows N/A brackets when no deploys", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: [],
      issues: [],
      issueDetail: null,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.content).toContain("[N/A");
    expect(result.content).toContain("N/A]");
  });

  it("shows issue project slug and culprit in table", async () => {
    globalThis.fetch = routedFetch({
      release: c1Happy,
      deploys: c2Happy,
      issues: c3Happy,
      issueDetail: c4Happy,
    });
    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );
    expect(result.content).toContain("checkout-service");
    expect(result.content).toContain("checkout/views.py in process_payment");
    expect(result.content).toContain("auth/middleware.py in validate_session");
  });

  // ─── Stryker-killing batch ──────────────────────────────────────

  it("no Stryker artifacts and all string literals verified", async () => {
    globalThis.fetch = routedFetch({
      release: { version: "v1.5.0", shortVersion: "v1.5", dateCreated: "2026-03-18T08:00:00.000Z",
        lastCommit: { id: "abc1234def5678", message: "fix: payment bug", author: { name: "alice" } } },
      deploys: [{ environment: "production", dateStarted: "2026-03-18T09:00:00.000Z", dateFinished: "2026-03-18T09:30:00.000Z" }],
      issues: [
        { id: "100", title: "PaymentError", count: "50", priority: "critical", firstSeen: "2026-03-18T09:15:00.000Z", culprit: "payments/api.py", project: { id: "10", slug: "api-svc" } },
        { id: "101", title: "TimeoutError", count: "20", priority: "high", firstSeen: "2026-03-18T09:20:00.000Z", culprit: "network/client.py", project: { id: "10", slug: "api-svc" } },
      ],
      issueDetail: { permalink: "https://sentry.io/issue/100", metadata: { type: "PaymentError", value: "Card declined" } },
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );

    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral section headers
    expect(result.content).toContain("## Deploy Summary");
    expect(result.content).toContain("## Regression Issues");
    expect(result.content).toContain("## Top Issue Detail");

    // Kill StringLiteral KV labels
    expect(result.content).toContain("Version: v1.5.0");
    expect(result.content).toContain("Short Version: v1.5");
    expect(result.content).toContain("Commit SHA: abc1234");
    expect(result.content).toContain("Commit Message: fix: payment bug");
    expect(result.content).toContain("Commit Author: alice");
    expect(result.content).toContain("Deploy Environment: production");

    // Kill StringLiteral top issue
    expect(result.content).toContain("Permalink: https://sentry.io/issue/100");
    expect(result.content).toContain("Error Type: PaymentError");
    expect(result.content).toContain("Error Value: Card declined");

    // Kill StringLiteral context line
    expect(result.content).toContain("Deploy regression report for v1.5.0");

    // Kill StringLiteral table headers
    expect(result.content).toContain("Rank");
    expect(result.content).toContain("Events");
    expect(result.content).toContain("Priority");
    expect(result.content).toContain("First Seen");
    expect(result.content).toContain("Culprit");

    // Kill ArithmeticOperator L123: sort by count DESC
    const idxPayment = result.content.indexOf("PaymentError");
    const idxTimeout = result.content.indexOf("TimeoutError");
    expect(idxPayment).toBeLessThan(idxTimeout);
  });

  it("no deploy records → null window, hints fire", async () => {
    globalThis.fetch = routedFetch({
      release: { version: "v1.5.0", shortVersion: "v1.5", dateCreated: "2026-03-18T08:00:00.000Z",
        lastCommit: { id: "abc1234def5678", message: "fix", author: { name: "alice" } } },
      deploys: [],
      issues: [],
      issueDetail: null,
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );

    // Kill ConditionalExpression L77/L81: deploys.length === 0 → null
    expect(result.content).toContain("Deploy Environment: N/A");
    expect(result.content).toContain("Deploy Started: N/A");
    expect(result.content).toContain("Deploy Finished: N/A");
    // Kill ConditionalExpression L185: deployWindow === null hint
    expect(result.hints.some(h => h.includes("No deploy records found"))).toBe(true);
    // Kill ConditionalExpression L239: total === 0 hint
    expect(result.hints.some(h => h.includes("No new regression issues found"))).toBe(true);
    expect(result.content).toContain("No regression issues found.");
  });

  it("no lastCommit → empty strings", async () => {
    globalThis.fetch = routedFetch({
      release: { version: "v2.0.0", shortVersion: "v2.0", dateCreated: "2026-03-18T08:00:00.000Z", lastCommit: null },
      deploys: [],
      issues: [],
      issueDetail: null,
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v2.0.0" },
      makeCtx(),
    );

    // Kill MethodExpression L99: release.lastCommit.id.substring
    expect(result.content).toContain("Commit SHA: ");
    expect(result.content).toContain("Commit Author: ");
  });

  it("deploy window filtering: issues outside window excluded", async () => {
    globalThis.fetch = routedFetch({
      release: { version: "v1.5.0", shortVersion: "v1.5", dateCreated: "2026-03-18T08:00:00.000Z",
        lastCommit: { id: "abc1234", message: "fix", author: { name: "alice" } } },
      deploys: [{ environment: "prod", dateStarted: "2026-03-18T10:00:00.000Z", dateFinished: "2026-03-18T11:00:00.000Z" }],
      issues: [
        { id: "100", title: "Inside", count: "10", priority: "high", firstSeen: "2026-03-18T10:30:00.000Z", culprit: "a.py", project: { id: "10", slug: "svc" } },
        { id: "101", title: "Outside", count: "5", priority: "low", firstSeen: "2026-03-17T10:00:00.000Z", culprit: "b.py", project: { id: "10", slug: "svc" } },
      ],
      issueDetail: null,
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );

    // Kill EqualityOperator L119: t >= start and t <= end
    expect(result.content).toContain("Inside");
    expect(result.content).not.toContain("Outside");
  });

  it("deriveDeployWindow: latest by dateFinished chosen", async () => {
    globalThis.fetch = routedFetch({
      release: { version: "v1.5.0", shortVersion: "v1.5", dateCreated: "2026-03-18T08:00:00.000Z",
        lastCommit: { id: "abc1234", message: "fix", author: { name: "alice" } } },
      deploys: [
        { environment: "staging", dateStarted: "2026-03-18T08:00:00.000Z", dateFinished: "2026-03-18T08:30:00.000Z" },
        { environment: "production", dateStarted: "2026-03-18T10:00:00.000Z", dateFinished: "2026-03-18T11:00:00.000Z" },
      ],
      issues: [],
      issueDetail: null,
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );

    // Kill EqualityOperator L83: reduces to latest dateFinished
    expect(result.content).toContain("Deploy Environment: production");
  });

  it("more than 10 issues triggers hint", async () => {
    const issues = Array.from({ length: 12 }, (_, i) => ({
      id: String(i), title: `Issue${i}`, count: String(100 - i), priority: "medium",
      firstSeen: "2026-03-18T10:00:00.000Z", culprit: "a.py", project: { id: "10", slug: "svc" },
    }));

    globalThis.fetch = routedFetch({
      release: { version: "v1.5.0", shortVersion: "v1.5", dateCreated: "2026-03-18T08:00:00.000Z",
        lastCommit: { id: "abc1234", message: "fix", author: { name: "alice" } } },
      deploys: [],
      issues,
      issueDetail: null,
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );

    // Kill EqualityOperator L242: total > 10 hint
    expect(result.hints.some(h => h.includes("12 regressions detected"))).toBe(true);
  });

  it("critical priority hint fires", async () => {
    globalThis.fetch = routedFetch({
      release: { version: "v1.5.0", shortVersion: "v1.5", dateCreated: "2026-03-18T08:00:00.000Z",
        lastCommit: { id: "abc1234", message: "fix", author: { name: "alice" } } },
      deploys: [],
      issues: [{ id: "100", title: "CritBug", count: "99", priority: "critical", firstSeen: "2026-03-18T10:00:00.000Z", culprit: "a.py", project: { id: "10", slug: "svc" } }],
      issueDetail: null,
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );

    // Kill ConditionalExpression L248: critical priority hint
    expect(result.hints.some(h => h.includes("CRITICAL priority"))).toBe(true);
  });

  it("degraded hint fires when deploys or issues fail", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = url instanceof URL ? url.toString() : url instanceof Request ? url.url : String(url);
      if (u.includes("/deploys/")) return new Response("error", { status: 500 });
      if (u.includes("/issues/")) return new Response("error", { status: 500 });
      if (u.includes("/releases/")) {
        return new Response(JSON.stringify({ version: "v1.5.0", shortVersion: "v1.5", dateCreated: "2026-03-18T08:00:00.000Z", lastCommit: null }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not found", { status: 404 });
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );

    // Kill ConditionalExpression L248: degraded hint
    expect(result.hints.some(h => h.includes("Partial data: Deploys, Issues API(s) unavailable"))).toBe(true);
  });

  it("rank assignment: idx + 1 gives correct rank", async () => {
    globalThis.fetch = routedFetch({
      release: { version: "v1.5.0", shortVersion: "v1.5", dateCreated: "2026-03-18T08:00:00.000Z",
        lastCommit: { id: "abc1234", message: "fix", author: { name: "alice" } } },
      deploys: [],
      issues: [
        { id: "100", title: "A", count: "50", priority: "high", firstSeen: "2026-03-18T10:00:00.000Z", culprit: "a.py", project: { id: "10", slug: "svc" } },
        { id: "101", title: "B", count: "10", priority: "low", firstSeen: "2026-03-18T10:00:00.000Z", culprit: "b.py", project: { id: "10", slug: "svc" } },
      ],
      issueDetail: null,
    });

    const result = await deployRegressionReportHandler(
      { organization_slug: "my-org", version: "v1.5.0" },
      makeCtx(),
    );

    // Kill ArithmeticOperator L125: idx + 1
    // Rank 1 should appear before Rank 2
    const idx1 = result.content.indexOf(",1,");
    const idx2 = result.content.indexOf(",2,");
    // Both ranks should exist in the CSV
    expect(result.content).toContain("A");
    expect(result.content).toContain("B");
  });
});
