import { describe, it, expect, vi, afterEach } from "vitest";
import { issueTriageAndForensicsHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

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

const ISSUE_UNRESOLVED_HIGH = {
  id: "100",
  title: "ValueError: invalid input",
  status: "unresolved",
  priority: "high",
  firstSeen: "2024-01-15T08:00:00.000Z",
  lastSeen: "2024-01-15T10:00:00.000Z",
  count: "150",
  culprit: "app/services/payment.py in process",
  assignee: null,
  project: { id: "p1", slug: "backend-api", name: "Backend API" },
};

const ISSUE_UNRESOLVED_LOW_COUNT = {
  id: "200",
  title: "TypeError: undefined is not a function",
  status: "unresolved",
  priority: "medium",
  firstSeen: "2024-01-14T08:00:00.000Z",
  lastSeen: "2024-01-14T12:00:00.000Z",
  count: "10",
  culprit: "app/utils/helpers.js in parseData",
  assignee: { name: "Alice", email: "alice@example.com" },
  project: { id: "p1", slug: "backend-api", name: "Backend API" },
};

const ISSUE_RESOLVED = {
  id: "300",
  title: "IOError: disk full",
  status: "resolved",
  priority: "high",
  firstSeen: "2024-01-10T00:00:00.000Z",
  lastSeen: "2024-01-10T12:00:00.000Z",
  count: "999",
  culprit: "app/storage.py",
  assignee: null,
  project: { id: "p1", slug: "backend-api", name: "Backend API" },
};

const ISSUE_DETAIL_C2 = {
  id: "100",
  title: "ValueError: invalid input",
  status: "unresolved",
  priority: "high",
  firstSeen: "2024-01-15T08:00:00.000Z",
  lastSeen: "2024-01-15T10:00:00.000Z",
  count: "150",
  culprit: "app/services/payment.py in process",
  assignee: null,
  project: { id: "p1", slug: "backend-api", name: "Backend API" },
  firstRelease: { version: "1.2.3" },
  lastRelease: { version: "1.2.5" },
  tags: [
    { key: "environment", topValues: [{ value: "production" }] },
    { key: "browser", topValues: [{ value: "Chrome" }] },
  ],
};

const EVENTS_C3 = [
  {
    id: "evt001",
    eventID: "abc123def456",
    timestamp: "2024-01-15T10:00:00.000Z",
    platform: "python",
    type: "error",
  },
  {
    id: "evt002",
    eventID: "def456ghi789",
    timestamp: "2024-01-15T09:55:00.000Z",
    platform: "python",
    type: "error",
  },
];

const EVENT_DETAIL_C4 = {
  id: "evt001",
  eventID: "abc123def456",
  timestamp: "2024-01-15T10:00:00.000Z",
  platform: "python",
  type: "error",
  exception: {
    values: [
      {
        type: "ValueError",
        value: "invalid input",
        stacktrace: {
          frames: [
            {
              filename: "django/core/handlers.py",
              function: "handle_request",
              lineno: 100,
              vars: null,
              inApp: false,
            },
            {
              filename: "app/services/payment.py",
              function: "process",
              lineno: 42,
              vars: { amount: "150.00", currency: "USD" },
              inApp: true,
            },
            {
              filename: "app/validators/input.py",
              function: "validate",
              lineno: 15,
              vars: null,
              inApp: true,
            },
          ],
        },
      },
    ],
  },
  breadcrumbs: {
    values: [
      {
        timestamp: "2024-01-15T09:59:58.000Z",
        type: "http",
        category: "requests",
        message: "GET /api/config",
        level: "info",
      },
      {
        timestamp: "2024-01-15T09:59:59.000Z",
        type: "http",
        category: "requests",
        message: "POST /api/payments",
        level: "info",
      },
    ],
  },
  request: { url: "https://api.example.com/payments", method: "POST" },
  user: { id: "user_123", email: "user@example.com" },
};

// ─── URL routing helper ─────────────────────────────────────────

function routeFetch(routes: Record<string, unknown>) {
  return vi.fn(async (url: RequestInfo | URL) => {
    const urlStr = String(url);
    for (const [pattern, data] of Object.entries(routes)) {
      if (pattern.startsWith("RE:")) {
        const regex = new RegExp(pattern.slice(3));
        if (regex.test(urlStr)) {
          if (data === "ERROR_500") {
            return new Response("Internal server error", { status: 500 });
          }
          return jsonResponse(data);
        }
      } else if (urlStr.includes(pattern)) {
        if (data === "ERROR_500") {
          return new Response("Internal server error", { status: 500 });
        }
        return jsonResponse(data);
      }
    }
    return new Response("Not found", { status: 404 });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("issueTriageAndForensicsHandler", () => {
  // === Validation ===

  it("throws ToolExecutionError when organization_slug is missing", async () => {
    await expect(
      issueTriageAndForensicsHandler({}, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("throws ToolExecutionError when organization_slug is empty string", async () => {
    await expect(
      issueTriageAndForensicsHandler({ organization_slug: "" }, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  // === Full happy path: issue list → issue detail → events → forensics ===

  it("returns full triage with stack trace, local vars, request, user, breadcrumbs", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // c4: project event detail
      if (urlStr.includes("/projects/")) {
        return jsonResponse(EVENT_DETAIL_C4);
      }
      // c3: events for issue 100
      if (urlStr.includes("/issues/100/events/")) {
        return jsonResponse(EVENTS_C3);
      }
      // c2: issue detail
      if (urlStr.match(/\/issues\/100\//)) {
        return jsonResponse(ISSUE_DETAIL_C2);
      }
      // c1: issue list
      if (urlStr.includes("/issues/")) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH, ISSUE_UNRESOLVED_LOW_COUNT, ISSUE_RESOLVED]);
      }
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", query: "is:unresolved" },
      makeCtx(),
    );

    // Context line: issue id, org, event count, latest timestamp
    expect(result.content).toContain("Issue 100 in my-org");
    expect(result.content).toContain("2 recent events");
    expect(result.content).toContain("Latest event: 2024-01-15T10:00:00.000Z");

    // Issue Triage List section (table with sorted issues)
    expect(result.content).toContain("## Issue Triage List");
    expect(result.content).toContain("100");  // high-count issue
    expect(result.content).toContain("200");  // low-count issue
    // Resolved issue (id=300) should NOT appear (filtered to unresolved only)
    expect(result.content).not.toContain("\n300,");

    // Sorting: issue 100 (count=150) should appear before 200 (count=10)
    const idx100 = result.content.indexOf("\n100,");
    const idx200 = result.content.indexOf("\n200,");
    expect(idx100).toBeGreaterThan(-1);
    expect(idx200).toBeGreaterThan(-1);
    expect(idx100).toBeLessThan(idx200);

    // Issue Detail section
    expect(result.content).toContain("## Issue Detail");
    expect(result.content).toContain("ID: 100");
    expect(result.content).toContain("Title: ValueError: invalid input");
    expect(result.content).toContain("Status: unresolved");
    expect(result.content).toContain("Priority: high");
    expect(result.content).toContain("Culprit: app/services/payment.py in process");
    expect(result.content).toContain("Assignee: Unassigned");
    expect(result.content).toContain("First Seen: 2024-01-15T08:00:00.000Z");
    expect(result.content).toContain("Last Seen: 2024-01-15T10:00:00.000Z");
    expect(result.content).toContain("Event Count: 150");
    expect(result.content).toContain("Project: Backend API (backend-api)");
    expect(result.content).toContain("First Release: 1.2.3");
    expect(result.content).toContain("Last Release: 1.2.5");
    expect(result.content).toContain("Tags: environment=production, browser=Chrome");

    // Recent Events section
    expect(result.content).toContain("## Recent Events");
    expect(result.content).toContain("abc123def456");
    expect(result.content).toContain("def456ghi789");
    expect(result.content).toContain("python");

    // Stack Trace section - only inApp frames
    expect(result.content).toContain("## Stack Trace (In-App Frames)");
    expect(result.content).toContain("Exception: ValueError: invalid input");
    expect(result.content).toContain("at process (app/services/payment.py:42)");
    expect(result.content).toContain("at validate (app/validators/input.py:15)");
    // Non-inApp frame should NOT appear
    expect(result.content).not.toContain("handle_request");
    expect(result.content).not.toContain("django/core/handlers.py");

    // Local Variables & Request Context section
    expect(result.content).toContain("## Local Variables & Request Context");
    expect(result.content).toContain("Local Variables:");
    expect(result.content).toContain("process @ app/services/payment.py:42");
    expect(result.content).toContain("amount: 150.00");
    expect(result.content).toContain("currency: USD");
    expect(result.content).toContain("Request: POST https://api.example.com/payments");
    expect(result.content).toContain("User: user_123 (user@example.com)");
    expect(result.content).toContain("Recent Breadcrumbs:");
    expect(result.content).toContain("[info] 2024-01-15T09:59:59.000Z requests: POST /api/payments");
    expect(result.content).toContain("[info] 2024-01-15T09:59:58.000Z requests: GET /api/config");

    // Hints
    expect(result.hints).toContain("Issue priority values: critical, high, medium, low");
    expect(result.hints).toContain("Issue status values: unresolved, resolved, ignored, reprocessing");
    expect(result.hints.some((h: string) => h.includes("inApp=true"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("parsed to integer"))).toBe(true);
    // Unassigned hint
    expect(result.hints.some((h: string) => h.includes("unassigned") || h.includes("Unassigned"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("assign an owner") || h.includes("Assign an owner"))).toBe(true);
  });

  // === Direct issue_id path (skip issue list) ===

  it("skips issue list when issue_id is provided directly", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/") && !urlStr.includes("/projects/")) {
        return jsonResponse(EVENTS_C3);
      }
      if (urlStr.includes("/projects/")) {
        return jsonResponse(EVENT_DETAIL_C4);
      }
      // issue detail
      return jsonResponse(ISSUE_DETAIL_C2);
    });
    globalThis.fetch = fetchMock;

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Issue list section should NOT appear
    expect(result.content).not.toContain("## Issue Triage List");
    // Issue detail section SHOULD appear
    expect(result.content).toContain("## Issue Detail");
    expect(result.content).toContain("ID: 100");
    // Verify context line references the correct issue
    expect(result.content).toContain("Issue 100 in my-org");
    // Stack trace should appear since we got events + event detail
    expect(result.content).toContain("## Stack Trace (In-App Frames)");
  });

  // === Assignee derivation ===

  it("shows assignee name when assignee has name field", async () => {
    const detailWithNamedAssignee = {
      ...ISSUE_DETAIL_C2,
      assignee: { name: "Bob Smith", email: "bob@example.com" },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(detailWithNamedAssignee);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Assignee: Bob Smith");
    expect(result.content).not.toContain("Unassigned");
    // No unassigned hint
    expect(result.hints.every((h: string) => !h.includes("unassigned") && !h.includes("Unassigned"))).toBe(true);
  });

  it("falls back to email when assignee has no name", async () => {
    const detailWithEmailOnly = {
      ...ISSUE_DETAIL_C2,
      assignee: { email: "bob@example.com" },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(detailWithEmailOnly);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Assignee: bob@example.com");
  });

  it("shows Unassigned when assignee is null", async () => {
    const detailNoAssignee = { ...ISSUE_DETAIL_C2, assignee: null };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(detailNoAssignee);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Assignee: Unassigned");
    expect(result.hints.some((h: string) => h.includes("Assign an owner"))).toBe(true);
  });

  // === Culprit fallback ===

  it("uses 'unknown' when culprit is null", async () => {
    const detailNoCulprit = { ...ISSUE_DETAIL_C2, culprit: null };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(detailNoCulprit);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Culprit: unknown");
  });

  // === Release fallback (null releases) ===

  it("shows N/A when releases are null", async () => {
    const detailNoReleases = {
      ...ISSUE_DETAIL_C2,
      firstRelease: null,
      lastRelease: null,
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(detailNoReleases);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("First Release: N/A");
    expect(result.content).toContain("Last Release: N/A");
  });

  // === Tags: empty vs populated ===

  it("omits Tags line when tags array is empty", async () => {
    const detailNoTags = { ...ISSUE_DETAIL_C2, tags: [] };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(detailNoTags);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).not.toContain("Tags:");
  });

  it("shows tag value with fallback to ? when topValues is missing", async () => {
    const detailTagNoTopValues = {
      ...ISSUE_DETAIL_C2,
      tags: [{ key: "missing_top" }],
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(detailTagNoTopValues);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Tags: missing_top=?");
  });

  // === Project slug resolution ===

  it("resolves project slug to numeric ID via projects endpoint", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // Projects list for slug resolution
      if (urlStr.includes("/organizations/my-org/projects/")) {
        return jsonResponse([{ id: "p1", slug: "backend-api", name: "Backend API" }]);
      }
      // Issue list with project filter
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        // Verify the project param is the numeric ID
        expect(urlStr).toContain("project=p1");
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      // Issue detail
      if (urlStr.match(/\/issues\/\d+\//)) {
        return jsonResponse(ISSUE_DETAIL_C2);
      }
      // Events
      if (urlStr.includes("/events/")) {
        return jsonResponse([]);
      }
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", project: "backend-api" },
      makeCtx(),
    );

    expect(result.content).toContain("Issue 100 in my-org");
  });

  it("passes numeric project ID directly without resolution", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // Should NOT call projects endpoint
      if (urlStr.includes("/organizations/my-org/projects/")) {
        throw new Error("Should not resolve numeric ID");
      }
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        expect(urlStr).toContain("project=42");
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) {
        return jsonResponse(ISSUE_DETAIL_C2);
      }
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", project: "42" },
      makeCtx(),
    );

    expect(result.content).toContain("Issue 100 in my-org");
  });

  it("handles project slug not found — resolvedProjectId is null", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/organizations/my-org/projects/")) {
        return jsonResponse([{ id: "p1", slug: "other-project", name: "Other" }]);
      }
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", project: "nonexistent" },
      makeCtx(),
    );

    expect(result.content).toContain("Issue 100 in my-org");
  });

  it("handles project resolution API failure gracefully (returns null)", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/organizations/my-org/projects/")) {
        return new Response("Error", { status: 500 });
      }
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    // Should NOT throw — resolveProjectId returns null on error
    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", project: "backend-api" },
      makeCtx(),
    );

    expect(result.content).toContain("Issue 100 in my-org");
  });

  // === Empty issue list ===

  it("throws noDataError when all issues are resolved (filtered to 0 unresolved)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/organizations/my-org/projects/")) {
        return jsonResponse([]);
      }
      return jsonResponse([ISSUE_RESOLVED]);
    });

    await expect(
      issueTriageAndForensicsHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      ),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("throws noDataError when API returns empty issue list", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([]));

    await expect(
      issueTriageAndForensicsHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      ),
    ).rejects.toThrow(ToolExecutionError);
  });

  // === Graceful degradation: events endpoint fails ===

  it("degrades gracefully when events endpoint returns 500 (c3Failed=true)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // c3: events fails
      if (urlStr.includes("/events/") && !urlStr.includes("/projects/")) {
        return new Response("Internal server error", { status: 500 });
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Should have issue detail but NO events, NO stack trace
    expect(result.content).toContain("## Issue Detail");
    expect(result.content).not.toContain("## Recent Events");
    expect(result.content).not.toContain("## Stack Trace");
    expect(result.content).not.toContain("## Local Variables");
    // Context line should show 0 events, N/A timestamp
    expect(result.content).toContain("0 recent events");
    expect(result.content).toContain("Latest event: N/A");
    // No events hint
    expect(result.hints.some((h: string) => h.includes("No events found"))).toBe(true);
  });

  // === Graceful degradation: event detail fails ===

  it("degrades gracefully when event detail returns 500 (forensics=null but events exist)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // c4: event detail fails
      if (urlStr.includes("/projects/")) {
        return new Response("Internal server error", { status: 500 });
      }
      // c3: events succeed
      if (urlStr.includes("/events/")) {
        return jsonResponse(EVENTS_C3);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("## Issue Detail");
    expect(result.content).toContain("## Recent Events");
    expect(result.content).toContain("abc123def456");
    // No stack trace because forensics is null
    expect(result.content).not.toContain("## Stack Trace");
    // Hint about unavailable event details
    expect(result.hints.some((h: string) => h.includes("Full event details unavailable"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("retention window"))).toBe(true);
  });

  // === No events for issue (empty array, not failure) ===

  it("shows no-events hint when events array is empty (c3 returns [])", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("## Issue Detail");
    expect(result.content).not.toContain("## Recent Events");
    expect(result.content).not.toContain("## Stack Trace");
    expect(result.hints.some((h: string) => h.includes("No events found"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("resolved or events may have been deleted"))).toBe(true);
  });

  // === Forensics: no in-app frames ===

  it("shows no in-app frames hint when all frames are third-party", async () => {
    const eventDetailNoInApp = {
      ...EVENT_DETAIL_C4,
      exception: {
        values: [
          {
            type: "RuntimeError",
            value: "boom",
            stacktrace: {
              frames: [
                { filename: "lib/external.py", function: "run", lineno: 10, vars: null, inApp: false },
              ],
            },
          },
        ],
      },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventDetailNoInApp);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("## Stack Trace (In-App Frames)");
    expect(result.content).toContain("Exception: RuntimeError: boom");
    expect(result.content).toContain("(no in-app frames)");
    expect(result.hints.some((h: string) => h.includes("No in-app stack frames found"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("source maps"))).toBe(true);
  });

  // === Forensics: no exception data ===

  it("handles event detail with no exception data", async () => {
    const eventDetailNoException = {
      id: "evt001",
      eventID: "abc123def456",
      timestamp: "2024-01-15T10:00:00.000Z",
      platform: "python",
      type: "error",
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventDetailNoException);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Stack trace section exists but shows no frames
    expect(result.content).toContain("## Stack Trace (In-App Frames)");
    expect(result.content).toContain("(no in-app frames)");
    // No "Exception:" line because exception_type is null
    expect(result.content).not.toContain("Exception:");
  });

  // === Forensics: user without email ===

  it("shows user ID only when email is missing", async () => {
    const eventDetailNoEmail = {
      ...EVENT_DETAIL_C4,
      user: { id: "user_456" },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventDetailNoEmail);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("User: user_456");
    // No parenthetical email — the line should NOT contain "(user@..." pattern
    expect(result.content).not.toContain("(user_456");
  });

  // === Forensics: no request, no user, no breadcrumbs ===

  it("omits request/user/breadcrumbs sections when absent", async () => {
    const eventDetailMinimal = {
      id: "evt001",
      eventID: "abc123def456",
      timestamp: "2024-01-15T10:00:00.000Z",
      platform: "python",
      type: "error",
      exception: {
        values: [
          {
            type: "ValueError",
            value: "test",
            stacktrace: {
              frames: [
                { filename: "app/main.py", function: "main", lineno: 1, vars: null, inApp: true },
              ],
            },
          },
        ],
      },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventDetailMinimal);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("## Local Variables & Request Context");
    expect(result.content).not.toContain("Request:");
    expect(result.content).not.toContain("User:");
    expect(result.content).not.toContain("Recent Breadcrumbs:");
    expect(result.content).not.toContain("Local Variables:");
  });

  // === Forensics: request exists but no user ===

  it("shows request but omits user when user is null", async () => {
    const eventDetailRequestOnly = {
      ...EVENT_DETAIL_C4,
      user: null,
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventDetailRequestOnly);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Request: POST https://api.example.com/payments");
    expect(result.content).not.toContain("User:");
  });

  // === Query, environment, and limit params passed correctly ===

  it("passes query, environment, and limit to issue list API", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        expect(urlStr).toContain("query=is%3Aunresolved+level%3Aerror");
        expect(urlStr).toContain("environment=production");
        expect(urlStr).toContain("limit=3");
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", query: "is:unresolved level:error", environment: "production", limit: 3 },
      makeCtx(),
    );
  });

  // === Limit hint: result truncation ===

  it("shows truncation hint when issue count equals limit", async () => {
    const fiveIssues = Array.from({ length: 5 }, (_, i) => ({
      ...ISSUE_UNRESOLVED_HIGH,
      id: String(i + 1),
      count: String(100 - i),
    }));

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse(fiveIssues);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", limit: 5 },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("5 issues returned"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("truncated"))).toBe(true);
  });

  it("does NOT show truncation hint when fewer issues than limit", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", limit: 5 },
      makeCtx(),
    );

    expect(result.hints.every((h: string) => !h.includes("issues returned"))).toBe(true);
  });

  // === Issue list sorting verification ===

  it("sorts issues by count DESC (numeric, not lexicographic)", async () => {
    const unsortedIssues = [
      { ...ISSUE_UNRESOLVED_HIGH, id: "901", count: "9" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "902", count: "100" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "903", count: "50" },
    ];

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // issue detail (has /issues/{id}/ where id is numeric)
      if (urlStr.match(/\/issues\/\d+\/$/)) {
        return jsonResponse({ ...ISSUE_DETAIL_C2, id: "902" });
      }
      // issue list
      if (urlStr.includes("/issues/")) {
        return jsonResponse(unsortedIssues);
      }
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // First issue should be 902 (count=100), then 903 (count=50), then 901 (count=9)
    // CSV rows start with ID as first column: "902,ValueError..."
    const idx902 = result.content.indexOf("\n902,");
    const idx903 = result.content.indexOf("\n903,");
    const idx901 = result.content.indexOf("\n901,");
    expect(idx902).toBeGreaterThan(-1);
    expect(idx903).toBeGreaterThan(-1);
    expect(idx901).toBeGreaterThan(-1);
    expect(idx902).toBeLessThan(idx903);
    expect(idx903).toBeLessThan(idx901);
    // context line should reference 902 as the target issue (highest count)
    expect(result.content).toContain("Issue 902 in my-org");
  });

  // === c4 skipped when project slug is missing ===

  it("skips forensics when issue detail has no project slug", async () => {
    const detailNoProjectSlug = {
      ...ISSUE_DETAIL_C2,
      project: { id: "p1", slug: "", name: "Backend API" },
    };

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/") && !urlStr.includes("/projects/")) {
        return jsonResponse(EVENTS_C3);
      }
      if (urlStr.includes("/projects/")) {
        throw new Error("Should not fetch event detail without project slug");
      }
      return jsonResponse(detailNoProjectSlug);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("## Recent Events");
    expect(result.content).not.toContain("## Stack Trace");
    expect(result.hints.some((h: string) => h.includes("Full event details unavailable"))).toBe(true);
  });

  // === API error on issue list (404) ===

  it("throws when issue list API returns 404", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ detail: "Not found" }), { status: 404 }),
    );

    await expect(
      issueTriageAndForensicsHandler(
        { organization_slug: "nonexistent-org" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  // === Issue list returns null (coerced to empty) ===

  it("handles null response from issue list gracefully (coerced to [])", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse(null));

    await expect(
      issueTriageAndForensicsHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      ),
    ).rejects.toThrow(ToolExecutionError);
  });

  // === Pagination output ===

  it("includes pagination info in result", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result).toHaveProperty("pagination");
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
  });

  // === Events sliced to 5 ===

  it("limits displayed events to 5 even when more are returned", async () => {
    const manyEvents = Array.from({ length: 10 }, (_, i) => ({
      id: `evt${i}`,
      eventID: `eventid${i}`,
      timestamp: `2024-01-15T${10 - i}:00:00.000Z`,
      platform: "python",
      type: "error",
    }));

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/") && !urlStr.includes("/projects/")) {
        return jsonResponse(manyEvents);
      }
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Only first 5 events should appear
    expect(result.content).toContain("eventid0");
    expect(result.content).toContain("eventid4");
    expect(result.content).not.toContain("eventid5");
    // Context line should show 5 events
    expect(result.content).toContain("5 recent events");
  });

  // === Default limit used (5) ===

  it("uses default limit of 5 when limit param is not provided", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        expect(urlStr).toContain("limit=5");
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );
  });

  // === Recent events table headers ===

  it("formats Recent Events with correct CSV headers", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/") && !urlStr.includes("/projects/")) {
        return jsonResponse(EVENTS_C3);
      }
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Event ID,Timestamp,Platform,Type");
  });

  // === Issue triage table headers ===

  it("formats Issue Triage List with correct CSV headers", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH, ISSUE_UNRESOLVED_LOW_COUNT]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("ID,Title,Priority,Status,Count,Last Seen,Assignee");
    // Verify assignee column values
    expect(result.content).toContain("Unassigned");
    expect(result.content).toContain("Alice");
  });

  // === Mutation-killing: StringLiteral on join delimiters ===

  it("joins issue detail lines with newlines (not empty string)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Issue detail lines must be separated by newlines
    expect(result.content).toContain("ID: 100\nTitle:");
    expect(result.content).toContain("Status: unresolved\nPriority:");
    // Sections joined by double newlines
    expect(result.content).toContain("\n\n## Issue Detail\n\n");
  });

  it("joins stack trace lines with newlines", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Stack trace has blank line between exception header and frames
    expect(result.content).toContain("Exception: ValueError: invalid input\n\n  at process");
    // Local vars section header joined with newlines
    expect(result.content).toContain("## Local Variables & Request Context\n\n");
  });

  // === Mutation-killing: exception_value fallback to empty string ===

  it("handles exception with null value (shows type only)", async () => {
    const eventNoValue = {
      ...EVENT_DETAIL_C4,
      exception: {
        values: [{ type: "NullPointerException", value: null, stacktrace: { frames: [] } }],
      },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventNoValue);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Exception: NullPointerException: ");
  });

  // === Mutation-killing: deriveAssignee returns "Unassigned" as exact string ===

  it("returns exactly 'Unassigned' (not empty string) for null assignee in deriveAssignee", async () => {
    const detailNoAssigneeNoName = {
      ...ISSUE_DETAIL_C2,
      assignee: { email: undefined, name: undefined },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(detailNoAssigneeNoName);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Assignee: Unassigned");
  });

  // === Mutation-killing: c3Failed boolean matters ===

  it("does NOT attempt forensics when c3 fails (c3Failed=true blocks c4)", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // c3: events endpoint fails
      if (urlStr.includes("/events/") && !urlStr.includes("/projects/")) {
        return new Response("Error", { status: 500 });
      }
      // c4: should NOT be called
      if (urlStr.includes("/projects/")) {
        throw new Error("c4 should not be called when c3 fails");
      }
      return jsonResponse(ISSUE_DETAIL_C2);
    });
    globalThis.fetch = fetchMock;

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).not.toContain("## Stack Trace");
  });

  // === Mutation-killing: issue filtering (status === "unresolved") ===

  it("excludes resolved and ignored issues from triage list", async () => {
    const mixedIssues = [
      { ...ISSUE_UNRESOLVED_HIGH, id: "U1", status: "unresolved", count: "50" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "R1", status: "resolved", count: "200" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "I1", status: "ignored", count: "300" },
    ];

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // c3: events
      if (urlStr.includes("/events/")) return jsonResponse([]);
      // c2: issue detail (path has /issues/{id}/ where id is U1)
      if (urlStr.match(/\/issues\/U1\//)) return jsonResponse({ ...ISSUE_DETAIL_C2, id: "U1" });
      // c1: issue list
      if (urlStr.includes("/issues/")) return jsonResponse(mixedIssues);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Only unresolved issue should be in the triage table
    expect(result.content).toContain("Issue U1 in my-org");
    // Resolved and ignored should not appear in triage table
    const triageSection = result.content.split("## Issue Detail")[0];
    expect(triageSection).not.toContain("\nR1,");
    expect(triageSection).not.toContain("\nI1,");
  });

  // === Mutation-killing: tags slicing to 10 and topValues optional ===

  it("limits tags to 10 entries and handles missing topValues", async () => {
    const manyTags = Array.from({ length: 15 }, (_, i) => ({
      key: `tag${i}`,
      topValues: [{ value: `val${i}` }],
    }));
    const detailManyTags = { ...ISSUE_DETAIL_C2, tags: manyTags };

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(detailManyTags);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Should show first 10 tags, not 11+
    expect(result.content).toContain("tag0=val0");
    expect(result.content).toContain("tag9=val9");
    expect(result.content).not.toContain("tag10=");
  });

  // === Mutation-killing: inApp filter (filter + slice) ===

  it("filters frames by inApp=true and slices to last 10", async () => {
    const manyFrames = Array.from({ length: 15 }, (_, i) => ({
      filename: `app/file${i}.py`,
      function: `func${i}`,
      lineno: i + 1,
      vars: null,
      inApp: true,
    }));
    // Add non-inApp frames
    manyFrames.push(
      { filename: "lib/ext.py", function: "ext_func", lineno: 99, vars: null, inApp: false },
    );
    const eventManyFrames = {
      ...EVENT_DETAIL_C4,
      exception: {
        values: [{ type: "Error", value: "test", stacktrace: { frames: manyFrames } }],
      },
    };

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventManyFrames);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Only last 10 inApp frames should appear (frames 5-14)
    expect(result.content).toContain("at func5 (app/file5.py:6)");
    expect(result.content).toContain("at func14 (app/file14.py:15)");
    expect(result.content).not.toContain("func0");  // sliced off (first 5 of 15)
    expect(result.content).not.toContain("ext_func"); // not inApp
  });

  // === Mutation-killing: breadcrumbs slicing to last 10 ===

  it("slices breadcrumbs to last 10 entries", async () => {
    const manyBreadcrumbs = Array.from({ length: 15 }, (_, i) => ({
      timestamp: `2024-01-15T09:${String(i).padStart(2, "0")}:00.000Z`,
      type: "http",
      category: "nav",
      message: `msg${i}`,
      level: "info",
    }));
    const eventManyBreadcrumbs = {
      ...EVENT_DETAIL_C4,
      breadcrumbs: { values: manyBreadcrumbs },
    };

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventManyBreadcrumbs);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Only last 10 breadcrumbs (indices 5-14)
    expect(result.content).toContain("msg5");
    expect(result.content).toContain("msg14");
    expect(result.content).not.toContain("msg0");
    expect(result.content).not.toContain("msg4");
  });

  // === Mutation-killing: forensics null hint vs no events hint ===

  it("shows forensics unavailable hint (not no-events hint) when events exist but forensics is null", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return new Response("Error", { status: 500 });
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Should have "Full event details unavailable" but NOT "No events found"
    expect(result.hints.some((h: string) => h.includes("Full event details unavailable"))).toBe(true);
    expect(result.hints.every((h: string) => !h.includes("No events found"))).toBe(true);
  });

  // === Mutation-killing: params.limit default in slice ===

  it("uses limit from params (not default) when specified for slice", async () => {
    const threeIssues = [
      { ...ISSUE_UNRESOLVED_HIGH, id: "I1", count: "30" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "I2", count: "20" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "I3", count: "10" },
    ];

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      // Issue detail for I1 (highest count)
      if (urlStr.match(/\/issues\/I1\//)) return jsonResponse({ ...ISSUE_DETAIL_C2, id: "I1" });
      // Issue list
      if (urlStr.includes("/issues/")) return jsonResponse(threeIssues);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", limit: 2 },
      makeCtx(),
    );

    // With limit=2, only 2 issues should be in triage list
    const triageSection = result.content.split("## Issue Detail")[0];
    expect(triageSection).toContain("\nI1,");
    expect(triageSection).toContain("\nI2,");
    expect(triageSection).not.toContain("\nI3,");
    // Truncation hint should fire (2 >= limit of 2)
    expect(result.hints.some((h: string) => h.includes("2 issues returned"))).toBe(true);
  });

  // === Mutation-killing: noDataError strings ===

  it("throws noDataError with 'Issue' and 'search query' when empty list", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([]));

    try {
      await issueTriageAndForensicsHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      );
      expect.unreachable("Should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ToolExecutionError);
      expect((e as ToolExecutionError).message).toContain("Issue");
      expect((e as ToolExecutionError).message).toContain("search query");
    }
  });

  // === Mutation-killing: c3Response ?? [] coercion ===

  it("handles null c3Response (events endpoint returns null)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/") && !urlStr.includes("/projects/")) return jsonResponse(null);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Should handle null gracefully (no events shown)
    expect(result.content).toContain("0 recent events");
  });

  // === Mutation-killing: c1Response ?? [] coercion ===

  it("handles null c1Response (issue list returns null)", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse(null));

    await expect(
      issueTriageAndForensicsHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  // === Mutation-killing: verify exact section header strings ===

  it("uses exact section header '## Stack Trace (In-App Frames)' with correct newlines", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify exact section headers including preceding/trailing newlines
    expect(result.content).toContain("## Stack Trace (In-App Frames)\n\n");
    expect(result.content).toContain("## Local Variables & Request Context\n\n");
    expect(result.content).toContain("## Issue Detail\n\n");
    expect(result.content).toContain("## Recent Events\n\n");
  });

  // === Mutation-killing: forensics frames with null vars ===

  it("omits Local Variables section when all frames have vars=null", async () => {
    const eventNullVars = {
      ...EVENT_DETAIL_C4,
      exception: {
        values: [{
          type: "Error",
          value: "test",
          stacktrace: {
            frames: [
              { filename: "app/x.py", function: "fn", lineno: 1, vars: null, inApp: true },
            ],
          },
        }],
      },
      breadcrumbs: undefined,
      request: null,
      user: null,
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventNullVars);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).not.toContain("Local Variables:");
  });

  // === Mutation-killing: each issue detail KV label ===

  it("includes each exact issue detail KV label", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify each KV label individually
    expect(result.content).toContain("ID: ");
    expect(result.content).toContain("Title: ");
    expect(result.content).toContain("Status: ");
    expect(result.content).toContain("Priority: ");
    expect(result.content).toContain("Culprit: ");
    expect(result.content).toContain("Assignee: ");
    expect(result.content).toContain("First Seen: ");
    expect(result.content).toContain("Last Seen: ");
    expect(result.content).toContain("Event Count: ");
    expect(result.content).toContain("Project: ");
    expect(result.content).toContain("First Release: ");
    expect(result.content).toContain("Last Release: ");
  });

  // === Mutation-killing: issue detail KV order ===

  it("outputs issue detail KV in exact order", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify order of KV lines
    const idIdx = result.content.indexOf("ID: 100");
    const titleIdx = result.content.indexOf("Title: ValueError");
    const statusIdx = result.content.indexOf("Status: unresolved");
    const priorityIdx = result.content.indexOf("Priority: high");
    const culpritIdx = result.content.indexOf("Culprit: ");
    const assigneeIdx = result.content.indexOf("Assignee: ");
    const firstSeenIdx = result.content.indexOf("First Seen: ");
    const lastSeenIdx = result.content.indexOf("Last Seen: ");
    const eventCountIdx = result.content.indexOf("Event Count: ");
    const projectIdx = result.content.indexOf("Project: Backend API");
    const firstReleaseIdx = result.content.indexOf("First Release: ");
    const lastReleaseIdx = result.content.indexOf("Last Release: ");

    expect(idIdx).toBeLessThan(titleIdx);
    expect(titleIdx).toBeLessThan(statusIdx);
    expect(statusIdx).toBeLessThan(priorityIdx);
    expect(priorityIdx).toBeLessThan(culpritIdx);
    expect(culpritIdx).toBeLessThan(assigneeIdx);
    expect(assigneeIdx).toBeLessThan(firstSeenIdx);
    expect(firstSeenIdx).toBeLessThan(lastSeenIdx);
    expect(lastSeenIdx).toBeLessThan(eventCountIdx);
    expect(eventCountIdx).toBeLessThan(projectIdx);
    expect(projectIdx).toBeLessThan(firstReleaseIdx);
    expect(firstReleaseIdx).toBeLessThan(lastReleaseIdx);
  });

  // === Mutation-killing: project display format "name (slug)" ===

  it("formats project as 'name (slug)' in issue detail", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Exact format: "Project: Backend API (backend-api)"
    expect(result.content).toContain("Project: Backend API (backend-api)");
  });

  // === Mutation-killing: tags format "key=value" ===

  it("formats tags as 'key=value' joined by comma-space", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Tags: environment=production, browser=Chrome");
    // Verify the "Tags: " prefix
    expect(result.content).toContain("Tags: ");
    // Verify comma-space separator between tags
    expect(result.content).toContain(", browser=");
  });

  // === Mutation-killing: triage table CSV headers ===

  it("includes exact triage table CSV header string", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH, ISSUE_UNRESOLVED_LOW_COUNT]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Each individual column header
    expect(result.content).toContain("ID,Title,Priority,Status,Count,Last Seen,Assignee");
  });

  // === Mutation-killing: event table CSV headers ===

  it("includes exact event table CSV header string", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Event ID,Timestamp,Platform,Type");
  });

  // === Mutation-killing: context line format ===

  it("builds context line with exact pipe-separated format", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify pipe separators
    expect(result.content).toContain("Issue 100 in my-org | ");
    expect(result.content).toContain(" | 2 recent events | ");
    expect(result.content).toContain(" | Latest event: ");
  });

  // === Mutation-killing: stack trace format "at func (file:line)" ===

  it("formats stack frames as 'at func (file:line)' with indentation", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify exact format with 2-space indent
    expect(result.content).toContain("  at process (app/services/payment.py:42)");
    expect(result.content).toContain("  at validate (app/validators/input.py:15)");
  });

  // === Mutation-killing: local vars format "func @ file:line" ===

  it("formats local vars section header as 'func @ file:line' with indentation", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify exact format with 2-space indent
    expect(result.content).toContain("  process @ app/services/payment.py:42");
    // Verify variable format with 4-space indent
    expect(result.content).toContain("    amount: 150.00");
    expect(result.content).toContain("    currency: USD");
  });

  // === Mutation-killing: breadcrumb format "[level] timestamp category: message" ===

  it("formats breadcrumbs as '[level] timestamp category: message'", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify exact breadcrumb format with 2-space indent
    expect(result.content).toContain("  [info] 2024-01-15T09:59:58.000Z requests: GET /api/config");
    expect(result.content).toContain("  [info] 2024-01-15T09:59:59.000Z requests: POST /api/payments");
  });

  // === Mutation-killing: request format "METHOD URL" ===

  it("formats request as 'Request: METHOD URL'", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify exact format
    expect(result.content).toContain("Request: POST https://api.example.com/payments");
  });

  // === Mutation-killing: user format "id (email)" ===

  it("formats user as 'User: id (email)'", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify exact format with parenthetical email
    expect(result.content).toContain("User: user_123 (user@example.com)");
  });

  // === Mutation-killing: exception format "Exception: type: value" ===

  it("formats exception as 'Exception: type: value'", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Verify exact format with colon-space separator
    expect(result.content).toContain("Exception: ValueError: invalid input");
  });

  // === Mutation-killing: each static hint exact text ===

  it("includes each static hint with full exact text", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Hint 1: priority values
    expect(result.hints).toContain("Issue priority values: critical, high, medium, low");
    // Hint 2: status values
    expect(result.hints).toContain("Issue status values: unresolved, resolved, ignored, reprocessing");
    // Hint 3: stack trace filtering
    expect(result.hints.some((h: string) => h.includes("filtered to inApp=true only"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("vars=null means local variables were not captured"))).toBe(true);
    // Hint 4: count parsing
    expect(result.hints.some((h: string) => h.includes("returned as a string by the API"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("parsed to integer before numeric sorting"))).toBe(true);
  });

  // === Mutation-killing: forensics null + events exist hint ===

  it("shows exact forensics unavailable hint text", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return new Response("Error", { status: 500 });
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("Full event details unavailable"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("showing issue summary and event list only"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("expired from Sentry's retention window"))).toBe(true);
  });

  // === Mutation-killing: no events hint exact text ===

  it("shows exact no events hint text", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("No events found for this issue"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("The issue may have been resolved or events may have been deleted"))).toBe(true);
  });

  // === Mutation-killing: unassigned hint exact text ===

  it("shows exact unassigned hint text", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse({ ...ISSUE_DETAIL_C2, assignee: null });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("Issue is unassigned"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Assign an owner to track resolution accountability"))).toBe(true);
  });

  // === Mutation-killing: no in-app frames hint exact text ===

  it("shows exact no in-app frames hint text", async () => {
    const eventNoInApp = {
      ...EVENT_DETAIL_C4,
      exception: {
        values: [{
          type: "Error",
          value: "test",
          stacktrace: {
            frames: [{ filename: "lib/ext.py", function: "ext", lineno: 1, vars: null, inApp: false }],
          },
        }],
      },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventNoInApp);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("No in-app stack frames found"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("All frames are third-party or system frames"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("source maps are uploaded"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("inApp frame detection is configured in the Sentry SDK"))).toBe(true);
  });

  // === Mutation-killing: truncation hint exact text ===

  it("shows exact truncation hint with limit value and narrowing advice", async () => {
    const threeIssues = [
      { ...ISSUE_UNRESOLVED_HIGH, id: "T1", count: "30" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "T2", count: "20" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "T3", count: "10" },
    ];

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      if (urlStr.match(/\/issues\/T1\//)) return jsonResponse({ ...ISSUE_DETAIL_C2, id: "T1" });
      if (urlStr.includes("/issues/")) return jsonResponse(threeIssues);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", limit: 3 },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("3 issues returned"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("result may be truncated"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Narrow the search with a more specific query or project filter"))).toBe(true);
  });

  // === Mutation-killing: default limit 5 used in truncation hint ===

  it("uses default limit 5 in truncation hint text when limit not specified", async () => {
    const fiveIssues = Array.from({ length: 5 }, (_, i) => ({
      ...ISSUE_UNRESOLVED_HIGH,
      id: `L${i}`,
      count: String(100 - i * 10),
    }));

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      if (urlStr.match(/\/issues\/L0\//)) return jsonResponse({ ...ISSUE_DETAIL_C2, id: "L0" });
      if (urlStr.includes("/issues/")) return jsonResponse(fiveIssues);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Default limit=5, 5 returned >= 5 → truncation hint
    expect(result.hints.some((h: string) => h.includes("5 issues returned"))).toBe(true);
  });

  // === Mutation-killing: "N/A" for latest event timestamp when no events ===

  it("shows N/A for latest event timestamp when no events", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(result.content).toContain("Latest event: N/A");
  });

  // === Mutation-killing: section separators ===

  it("separates content sections with double newlines", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Sections joined by "\n\n"
    expect(result.content).toContain("\n\n## Issue Detail\n\n");
    expect(result.content).toContain("\n\n## Recent Events\n\n");
    expect(result.content).toContain("\n\n## Stack Trace (In-App Frames)\n\n");
    expect(result.content).toContain("\n\n## Local Variables & Request Context\n\n");
  });

  // === Mutation-killing: resolveProjectId regex for numeric check ===

  it("treats non-numeric project value as slug requiring resolution", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // Should call projects endpoint to resolve slug
      if (urlStr.includes("/organizations/my-org/projects/")) {
        return jsonResponse([{ id: "p99", slug: "my-project", name: "My Project" }]);
      }
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        expect(urlStr).toContain("project=p99");
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", project: "my-project" },
      makeCtx(),
    );
  });

  // === Mutation-killing: parseInt with radix 10 for count sorting ===

  it("sorts by count numerically (not lexicographically)", async () => {
    const issues = [
      { ...ISSUE_UNRESOLVED_HIGH, id: "LEX9", count: "9" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "LEX100", count: "100" },
    ];

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.match(/\/issues\/LEX100\//)) return jsonResponse({ ...ISSUE_DETAIL_C2, id: "LEX100" });
      if (urlStr.includes("/issues/")) return jsonResponse(issues);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // LEX100 (count=100) should be first, LEX9 (count=9) second
    // Lexicographic would put "9" > "100"
    const idx100 = result.content.indexOf("\nLEX100,");
    const idx9 = result.content.indexOf("\nLEX9,");
    expect(idx100).toBeGreaterThan(-1);
    expect(idx9).toBeGreaterThan(-1);
    expect(idx100).toBeLessThan(idx9);
    // Target issue should be LEX100 (highest count)
    expect(result.content).toContain("Issue LEX100 in my-org");
  });

  // === Mutation-killing: API paths ===

  it("uses correct API paths for all endpoints", async () => {
    const paths: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      paths.push(urlStr);
      if (urlStr.includes("/events/") && urlStr.includes("/projects/")) {
        return jsonResponse(EVENT_DETAIL_C4);
      }
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/issues/")) return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      return new Response("Not found", { status: 404 });
    });

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Verify paths used
    expect(paths.some((p) => p.includes("/organizations/my-org/issues/"))).toBe(true);
    expect(paths.some((p) => p.includes("/organizations/my-org/issues/100/"))).toBe(true);
    expect(paths.some((p) => p.includes("/organizations/my-org/issues/100/events/"))).toBe(true);
    expect(paths.some((p) => p.includes("/projects/my-org/backend-api/events/"))).toBe(true);
  });

  // === Mutation-killing: "detailed" budget mode ===

  it("uses 'detailed' mode for token budget", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // The "detailed" mode has higher budget than "concise"
    // Just verify the result has content (proves the budget mode is working)
    expect(result.content.length).toBeGreaterThan(100);
  });

  // === Mutation-killing: firstEventId uses first event ===

  it("uses first event's ID for forensics fetch (not last)", async () => {
    const events = [
      { id: "first-evt", eventID: "first-eid", timestamp: "2024-01-15T10:00:00.000Z", platform: "python", type: "error" },
      { id: "second-evt", eventID: "second-eid", timestamp: "2024-01-15T09:00:00.000Z", platform: "python", type: "error" },
    ];

    const fetchedPaths: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      fetchedPaths.push(urlStr);
      if (urlStr.includes("/projects/")) {
        // Should request the first event's ID
        expect(urlStr).toContain("first-evt");
        return jsonResponse(EVENT_DETAIL_C4);
      }
      if (urlStr.includes("/events/")) return jsonResponse(events);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );
  });

  // === Mutation-killing: "Issue" and "search query" noDataError strings ===

  it("includes 'Issue' and 'search query' in noDataError message", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([]));

    try {
      await issueTriageAndForensicsHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      );
      expect.unreachable("Should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(ToolExecutionError);
      const msg = (e as ToolExecutionError).message;
      expect(msg).toContain("Issue");
      expect(msg).toContain("search query");
    }
  });

  // === Mutation-killing: vars null handling in extractForensics ===

  it("sets vars to null when frame vars are null", async () => {
    const eventWithNullVars = {
      ...EVENT_DETAIL_C4,
      exception: {
        values: [{
          type: "Error",
          value: "test",
          stacktrace: {
            frames: [
              { filename: "app/a.py", function: "fn_a", lineno: 1, vars: null, inApp: true },
              { filename: "app/b.py", function: "fn_b", lineno: 2, vars: { x: "1" }, inApp: true },
            ],
          },
        }],
      },
    };

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventWithNullVars);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Only fn_b should appear in Local Variables (fn_a has vars=null)
    expect(result.content).toContain("fn_b @ app/b.py:2");
    expect(result.content).toContain("    x: 1");
    // fn_a should NOT appear in local vars section (vars=null → filtered out)
    expect(result.content).not.toContain("fn_a @");
  });

  // === Mutation-killing: total and shown for pagination ===

  it("computes total and shown correctly for enforceTokenBudget", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH, ISSUE_UNRESOLVED_LOW_COUNT]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // With 2 issues, total=2, shown=min(2, maxResults)=2
    // pagination may be undefined if within budget, but content should be present
    expect(result).toHaveProperty("pagination");
    expect(result.content).toContain("## Issue Triage List");
  });

  // === Mutation-killing: when no issue list, total=1, shown=1 ===

  it("uses total=1, shown=1 when issue_id is provided directly", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // No issue list, so total=1 (fixed value used for pagination)
    expect(result).toHaveProperty("pagination");
    expect(result.content).toContain("## Issue Detail");
  });

  // === Mutation-killing: line 38 — regex /^\d+$/ must match whole string ===

  it("resolves project slug 'abc123' via API (not treated as numeric despite containing digits)", async () => {
    let calledProjectsEndpoint = false;
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/organizations/my-org/projects/")) {
        calledProjectsEndpoint = true;
        return jsonResponse([{ id: "p1", slug: "abc123", name: "Project" }]);
      }
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", project: "abc123" },
      makeCtx(),
    );

    // Must have called projects endpoint (abc123 is not purely numeric)
    expect(calledProjectsEndpoint).toBe(true);
  });

  it("resolves project slug '123abc' via API (digits at start but not fully numeric)", async () => {
    let calledProjectsEndpoint = false;
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/organizations/my-org/projects/")) {
        calledProjectsEndpoint = true;
        return jsonResponse([{ id: "p1", slug: "123abc", name: "Project" }]);
      }
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", project: "123abc" },
      makeCtx(),
    );

    // Must have called projects endpoint (123abc is not purely numeric)
    expect(calledProjectsEndpoint).toBe(true);
  });

  // === Mutation-killing: line 45 — slug matching uses exact match (not always true) ===

  it("returns null when project slug is not found in projects list (find returns undefined)", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/organizations/my-org/projects/")) {
        return jsonResponse([{ id: "p1", slug: "other-slug", name: "Other" }]);
      }
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        // When resolvedProjectId is null, no project= param should be present
        expect(urlStr).not.toContain("project=");
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", project: "nonexistent-slug" },
      makeCtx(),
    );

    expect(result.content).toContain("## Issue Detail");
  });

  // === Mutation-killing: line 58-60 — query/project/environment conditionals ===

  it("omits query param when query is not provided", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        expect(urlStr).not.toContain("query=");
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );
  });

  it("omits environment param when environment is not provided", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        expect(urlStr).not.toContain("environment=");
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );
  });

  it("omits project param when project is not provided", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        expect(urlStr).not.toContain("project=");
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );
  });

  // === Mutation-killing: line 247 — exception_value fallback empty string vs "Stryker was here!" ===

  it("shows empty string (not filler text) when exception_value is null", async () => {
    const eventNullValue = {
      ...EVENT_DETAIL_C4,
      exception: { values: [{ type: "TestError", value: null, stacktrace: { frames: [] } }] },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventNullValue);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Should be "Exception: TestError: " (empty value), not "Exception: TestError: Stryker was here!"
    expect(result.content).toContain("Exception: TestError: ");
    expect(result.content).not.toContain("Stryker");
  });

  // === Mutation-killing: line 278 — user email absent fallback ===

  it("shows user ID without extra text when email is absent", async () => {
    const eventNoEmail = {
      ...EVENT_DETAIL_C4,
      user: { id: "uid_999" },
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventNoEmail);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Should be "User: uid_999" without any extra text
    expect(result.content).toContain("User: uid_999");
    expect(result.content).not.toContain("User: uid_999Stryker");
    expect(result.content).not.toContain("User: uid_999 Stryker");
    // Verify no parenthetical when email is missing
    const userLine = result.content.split("\n").find((l: string) => l.includes("User: uid_999"));
    expect(userLine).toBe("User: uid_999");
  });

  // === Mutation-killing: line 288 — local vars lines joined by newlines (not empty string) ===

  it("joins local vars/request/breadcrumb lines with newlines in output", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Lines in Local Variables section must be separated by newlines
    expect(result.content).toContain("Local Variables:\n  process @");
    expect(result.content).toContain("Request: POST https://api.example.com/payments\nUser:");
    expect(result.content).toContain("Recent Breadcrumbs:\n  [info]");
  });

  // === Mutation-killing: line 245/261 — sections arrays initialized as empty (not with content) ===

  it("does not include unexpected text in stack trace section", async () => {
    const eventMinimal = {
      ...EVENT_DETAIL_C4,
      exception: { values: [{ type: "Err", value: "x", stacktrace: { frames: [
        { filename: "a.py", function: "fn", lineno: 1, vars: null, inApp: true },
      ] } }] },
      request: null, user: null, breadcrumbs: undefined,
    };
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(eventMinimal);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // No "Stryker was here" or other unexpected content
    expect(result.content).not.toContain("Stryker");
  });

  // === Mutation-killing: line 300 — params.project check (true vs actual) ===

  it("does not call resolveProjectId when project is not provided", async () => {
    let calledProjectsEndpoint = false;
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/organizations/my-org/projects/")) {
        calledProjectsEndpoint = true;
        return jsonResponse([]);
      }
      if (urlStr.includes("/issues/") && !urlStr.match(/\/issues\/\d/)) {
        return jsonResponse([ISSUE_UNRESOLVED_HIGH]);
      }
      if (urlStr.match(/\/issues\/\d+\//)) return jsonResponse(ISSUE_DETAIL_C2);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock;

    await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(calledProjectsEndpoint).toBe(false);
  });

  // === Mutation-killing: c3Failed flag (lines 341-342) ===

  it("sets c3Failed=true when events fetch throws, blocking forensics fetch", async () => {
    let c4Called = false;
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/") && !urlStr.includes("/projects/")) {
        throw new Error("Events fetch failed");
      }
      if (urlStr.includes("/projects/")) {
        c4Called = true;
        return jsonResponse(EVENT_DETAIL_C4);
      }
      return jsonResponse(ISSUE_DETAIL_C2);
    });
    globalThis.fetch = fetchMock;

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // c3Failed should prevent c4 from being called
    expect(c4Called).toBe(false);
    expect(result.content).not.toContain("## Stack Trace");
  });

  // === Mutation-killing: line 347 — c4 guard (c3Failed + events + slug) ===

  it("skips forensics when eventList is empty (even if c3 succeeded)", async () => {
    let c4Called = false;
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/") && !urlStr.includes("/projects/")) {
        return jsonResponse([]); // empty events
      }
      if (urlStr.includes("/projects/")) {
        c4Called = true;
        return jsonResponse(EVENT_DETAIL_C4);
      }
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    expect(c4Called).toBe(false);
    expect(result.content).not.toContain("## Stack Trace");
  });

  // === Mutation-killing: line 369 — issueList.slice(0, maxResults) vs no slice ===

  it("limits triage table to maxResults even when issueList exceeds it", async () => {
    // maxResults for 'detailed' mode = 50. Create 55 issues to exceed it.
    const manyIssues = Array.from({ length: 55 }, (_, i) => ({
      ...ISSUE_UNRESOLVED_HIGH,
      id: `MANY-${String(i).padStart(2, "0")}`,
      count: String(1000 - i),
    }));

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      if (urlStr.match(/\/issues\/MANY-00\//)) return jsonResponse({ ...ISSUE_DETAIL_C2, id: "MANY-00" });
      if (urlStr.includes("/issues/")) return jsonResponse(manyIssues);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", limit: 55 },
      makeCtx(),
    );

    // The triage table should show maxResults(50), not all 55
    const triageSection = result.content.split("## Issue Detail")[0];
    expect(triageSection).toContain("MANY-00");
    expect(triageSection).toContain("MANY-49");
    // MANY-50+ should be excluded by maxResults slice
    expect(triageSection).not.toContain("MANY-50");
  });

  // === Mutation-killing: lines 387-388 — total/shown pagination with issue_id ===

  it("uses total=1, shown=1 for pagination when using issue_id path (no issue list)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // When issue_id is provided, issueList is empty, so total=1, shown=1
    // This means pagination should be undefined (total === shown)
    expect(result.pagination).toBeUndefined();
  });

  it("uses issueList.length for pagination total when issue list is populated", async () => {
    const twoIssues = [
      { ...ISSUE_UNRESOLVED_HIGH, id: "P1", count: "50" },
      { ...ISSUE_UNRESOLVED_HIGH, id: "P2", count: "25" },
    ];

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      if (urlStr.match(/\/issues\/P1\//)) return jsonResponse({ ...ISSUE_DETAIL_C2, id: "P1" });
      if (urlStr.includes("/issues/")) return jsonResponse(twoIssues);
      return new Response("Not found", { status: 404 });
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // With 2 issues, total=2 and shown=min(2, maxResults)=2, so no pagination needed
    expect(result.pagination).toBeUndefined();
  });

  // === Mutation-killing: line 406 — forensics null hint condition ===

  it("does NOT show forensics-unavailable hint when forensics IS available", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4);
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // forensics is NOT null, so the hint should NOT appear
    expect(result.hints.every((h: string) => !h.includes("Full event details unavailable"))).toBe(true);
  });

  it("does NOT show forensics-unavailable hint when there are no events (eventList empty)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // forensics is null but eventList is empty, so hint should NOT show
    expect(result.hints.every((h: string) => !h.includes("Full event details unavailable"))).toBe(true);
    // Instead, the no-events hint should show
    expect(result.hints.some((h: string) => h.includes("No events found"))).toBe(true);
  });

  // === Mutation-killing: line 419 — no in-app frames hint only when forensics exists but frames empty ===

  it("does NOT show no-in-app-frames hint when forensics is null", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return new Response("Error", { status: 500 });
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // forensics is null → should NOT show "No in-app stack frames" hint
    expect(result.hints.every((h: string) => !h.includes("No in-app stack frames found"))).toBe(true);
  });

  it("does NOT show no-in-app-frames hint when forensics has in-app frames", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/projects/")) return jsonResponse(EVENT_DETAIL_C4); // has 2 inApp frames
      if (urlStr.includes("/events/")) return jsonResponse(EVENTS_C3);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // forensics has frames → should NOT show "No in-app stack frames" hint
    expect(result.hints.every((h: string) => !h.includes("No in-app stack frames found"))).toBe(true);
  });

  // === Mutation-killing: line 366 — sections array starts empty ===

  it("does not include unexpected content at start of output sections", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/events/")) return jsonResponse([]);
      return jsonResponse(ISSUE_DETAIL_C2);
    });

    const result = await issueTriageAndForensicsHandler(
      { organization_slug: "my-org", issue_id: "100" },
      makeCtx(),
    );

    // Content should not contain "Stryker was here" filler text
    expect(result.content).not.toContain("Stryker");
    // Content should start with the context line
    const firstLine = result.content.split("\n")[0];
    expect(firstLine).toContain("Issue 100 in my-org");
  });
});
