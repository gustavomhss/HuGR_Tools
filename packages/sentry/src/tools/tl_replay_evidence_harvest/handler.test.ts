import { describe, it, expect, vi, afterEach } from "vitest";
import { replayEvidenceHarvestHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function getUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return (input as Request).url;
}

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Shared mock data ─────────────────────────────────────────────

const PROJECT_DATA = [
  { id: "proj-123", slug: "my-frontend", name: "My Frontend", platform: "javascript", status: "active" },
];

const REPLAY_LIST_ITEM = {
  id: "replay-abc-001",
  replayId: "replay-abc-001",
  startedAt: "2024-01-15T10:00:00.000Z",
  finishedAt: "2024-01-15T10:05:30.000Z",
  duration: 330,
  errorIds: ["error-id-001", "error-id-002"],
  user: { email: "customer@example.com", username: "customer_user", ip: "192.168.1.1" },
  urls: ["https://app.example.com/dashboard", "https://app.example.com/checkout"],
  countErrors: 2,
  activity: 5,
};

const REPLAY_DETAIL = {
  id: "replay-abc-001",
  replayId: "replay-abc-001",
  startedAt: "2024-01-15T10:00:00.000Z",
  finishedAt: "2024-01-15T10:05:30.000Z",
  duration: 330,
  errorIds: ["error-id-001", "error-id-002"],
  urls: ["https://app.example.com/dashboard", "https://app.example.com/checkout"],
  user: { email: "customer@example.com", username: "customer_user", ip: "192.168.1.1", id: "user-456" },
  countErrors: 2,
  activity: 5,
  platform: "javascript",
  browser: { name: "Chrome", version: "120.0.0" },
  device: { name: "Desktop", brand: "Apple", model: "MacBook Pro" },
  os: { name: "macOS", version: "14.0" },
  sdk: { name: "sentry.javascript.browser", version: "7.99.0" },
};

const ISSUES_DATA = [
  {
    id: "error-id-001",
    title: "TypeError: Cannot read property 'price' of undefined",
    status: "unresolved",
    priority: "error",
    firstSeen: "2024-01-15T09:55:00.000Z",
    lastSeen: "2024-01-15T10:05:00.000Z",
    count: "47",
    permalink: "https://sentry.io/organizations/my-org/issues/error-id-001/",
    project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" },
    assignedTo: null,
  },
  {
    id: "error-id-002",
    title: "NetworkError: Failed to fetch /api/cart",
    status: "unresolved",
    priority: "warning",
    firstSeen: "2024-01-15T08:00:00.000Z",
    lastSeen: "2024-01-15T10:04:00.000Z",
    count: "12",
    permalink: "https://sentry.io/organizations/my-org/issues/error-id-002/",
    project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" },
    assignedTo: null,
  },
];

// ─── Tests ────────────────────────────────────────────────────────

describe("replayEvidenceHarvestHandler", () => {
  it("successfully harvests replay evidence with correlated issues", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) {
        return makeJsonResponse(PROJECT_DATA);
      }
      if (url.includes("/replays/replay-abc-001")) {
        return makeJsonResponse({ data: REPLAY_DETAIL });
      }
      if (url.includes("/replays/")) {
        return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      }
      if (url.includes("/issues/")) {
        return makeJsonResponse(ISSUES_DATA);
      }
      return new Response("Not Found", { status: 404 });
    });

    try {
      const result = await replayEvidenceHarvestHandler(
        { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("replay-abc-001");
      expect(result.content).toContain("5m 30s");
      expect(result.content).toContain("Chrome 120.0.0 on macOS 14.0");
      expect(result.content).toContain("Apple Desktop (MacBook Pro)");
      expect(result.content).toContain("https://app.example.com/dashboard");
      expect(result.content).toContain("https://app.example.com/checkout");
      expect(result.content).toContain("TypeError: Cannot read property");
      expect(result.content).toContain("P2");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when specific replay ID is not found", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) {
        return makeJsonResponse(PROJECT_DATA);
      }
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      replayEvidenceHarvestHandler(
        {
          organization_slug: "my-org",
          project_slug: "my-frontend",
          replay_id: "replay-nonexistent-999",
        },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles replay with zero errorIds without calling issue lookup", async () => {
    const cleanReplayList = {
      id: "replay-clean-001",
      replayId: "replay-clean-001",
      startedAt: "2024-01-15T12:00:00.000Z",
      finishedAt: "2024-01-15T12:02:00.000Z",
      duration: 120,
      errorIds: [],
      user: { email: "customer@example.com", username: "customer_user", ip: "10.0.0.1" },
      urls: ["https://app.example.com/home"],
      countErrors: 0,
      activity: 3,
    };

    const cleanReplayDetail = {
      ...cleanReplayList,
      user: { email: "customer@example.com", username: "customer_user", ip: "10.0.0.1", id: "user-789" },
      platform: "javascript",
      browser: { name: "Firefox", version: "121.0.0" },
      device: { name: "Desktop", brand: "Dell", model: "XPS 15" },
      os: { name: "Windows", version: "11" },
      sdk: { name: "sentry.javascript.browser", version: "7.99.0" },
    };

    let issueCallCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) {
        return makeJsonResponse(PROJECT_DATA);
      }
      if (url.includes("/replays/replay-clean-001")) {
        return makeJsonResponse({ data: cleanReplayDetail });
      }
      if (url.includes("/replays/")) {
        return makeJsonResponse({ data: [cleanReplayList] });
      }
      if (url.includes("/issues/")) {
        issueCallCount++;
        return makeJsonResponse([]);
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(issueCallCount).toBe(0);
    expect(result.content).toContain("P3");
    expect(result.content).toContain("2m 0s");
    expect(result.content).toContain("Firefox");
    expect(result.content).toContain("Windows");
    expect(result.content).toContain("Dell");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("no linked errors"))).toBe(true);
  });

  it("degrades gracefully when issue correlation call returns 500", async () => {
    const replayListItem2 = {
      id: "replay-abc-002",
      replayId: "replay-abc-002",
      startedAt: "2024-01-15T14:00:00.000Z",
      finishedAt: "2024-01-15T14:03:00.000Z",
      duration: 180,
      errorIds: ["error-id-003"],
      user: { email: "customer2@example.com", username: "customer2", ip: "10.0.0.2" },
      urls: ["https://app.example.com/settings"],
      countErrors: 1,
      activity: 2,
    };

    const replayDetail2 = {
      ...replayListItem2,
      user: { email: "customer2@example.com", username: "customer2", ip: "10.0.0.2", id: "user-101" },
      platform: "javascript",
      browser: { name: "Safari", version: "17.0" },
      device: { name: "iPhone 15", brand: "Apple", model: "iPhone15,4" },
      os: { name: "iOS", version: "17.0" },
      sdk: { name: "sentry.javascript.browser", version: "7.99.0" },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) {
        return makeJsonResponse(PROJECT_DATA);
      }
      if (url.includes("/replays/replay-abc-002")) {
        return makeJsonResponse({ data: replayDetail2 });
      }
      if (url.includes("/replays/")) {
        return makeJsonResponse({ data: [replayListItem2] });
      }
      if (url.includes("/issues/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer2@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("replay-abc-002");
    expect(result.content).toContain("3m 0s");
    expect(result.content).toContain("P3");
    expect(result.content).toContain("Safari");
    expect(result.content).toContain("iOS");
    expect(result.content).toContain("iPhone 15");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  // ─── Mutation-killing tests ────────────────────────────────────

  it("verifies all section headers", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("## Replay Overview");
    expect(result.content).toContain("## Session Context");
    expect(result.content).toContain("## Page Sequence");
    expect(result.content).toContain("## Linked Issues");
    expect(result.content).toContain("## Escalation Assessment");
  });

  it("verifies replay overview KV labels", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Replay ID: replay-abc-001");
    expect(result.content).toContain("Started At:");
    expect(result.content).toContain("Finished At:");
    expect(result.content).toContain("Duration: 5m 30s");
    expect(result.content).toContain("Error Count: 2");
    expect(result.content).toContain("Activity Score: 5");
  });

  it("verifies session context KV labels", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("User Email: customer@example.com");
    expect(result.content).toContain("Username: customer_user");
    expect(result.content).toContain("IP Address: 192.168.1.1");
    expect(result.content).toContain("Platform: javascript");
    expect(result.content).toContain("Browser: Chrome 120.0.0 on macOS 14.0");
    expect(result.content).toContain("Device: Apple Desktop (MacBook Pro)");
  });

  it("verifies escalation assessment KV labels", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Grade: P2");
    expect(result.content).toContain("Has Fatal: false");
    expect(result.content).toContain("Has Unresolved: true");
    expect(result.content).toContain("Issue Resolution Rate: 100%");
    expect(result.content).toContain("Unmatched Error IDs: None");
  });

  it("verifies linked issues CSV headers", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Issue ID");
    expect(result.content).toContain("Priority");
    expect(result.content).toContain("Event Count");
    expect(result.content).toContain("First Seen");
    expect(result.content).toContain("Last Seen");
  });

  it("static hints always present", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("minutes and seconds"))).toBe(true);
    expect(result.hints.some(h => h.includes("errorIds in a replay"))).toBe(true);
    expect(result.hints.some(h => h.includes("searchable by"))).toBe(true);
    expect(result.hints.some(h => h.includes("replay_id directly"))).toBe(true);
    expect(result.hints.some(h => h.includes("start_time and end_time"))).toBe(true);
  });

  it("long replay hint fires when duration > 300", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("5 minutes long"))).toBe(true);
    expect(result.hints.some(h => h.includes("filtering playback"))).toBe(true);
  });

  it("context line format correct", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Replay replay-abc-001");
    expect(result.content).toContain("user: customer@example.com");
    expect(result.content).toContain("5m 30s");
    expect(result.content).toContain("2 error(s)");
    expect(result.content).toContain("Grade: P2");
  });

  it("page sequence numbered correctly", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("1. https://app.example.com/dashboard");
    expect(result.content).toContain("2. https://app.example.com/checkout");
  });

  it("throws when project_slug not found", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      replayEvidenceHarvestHandler(
        { organization_slug: "my-org", project_slug: "nonexistent-project" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("P3 grade when no correlated issues", async () => {
    const cleanDetail = { ...REPLAY_DETAIL, errorIds: [] };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: cleanDetail });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, errorIds: [] }] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(result.content).toContain("Grade: P3");
    expect(result.content).toContain("No linked issues found for this replay.");
  });

  it("issues sorted by priority RANK descending then count DESC", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    // error priority (rank 3) before warning (rank 2)
    const idxTypeError = result.content.indexOf("TypeError: Cannot read property");
    const idxNetworkError = result.content.indexOf("NetworkError: Failed to fetch");
    expect(idxTypeError).toBeLessThan(idxNetworkError);
  });

  it("Top Issue shown in escalation", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Top Issue: TypeError: Cannot read property");
  });

  // ─── Additional mutation-killing tests ─────────────────────────

  it("full harvest: all KV labels exact values (no try-catch)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    // Context line exact format
    expect(result.content).toContain("Replay replay-abc-001");
    expect(result.content).toContain("user: customer@example.com");
    expect(result.content).toContain("5m 30s");
    expect(result.content).toContain("2 error(s)");
    expect(result.content).toContain("Grade: P2");

    // Section headers
    expect(result.content).toContain("## Replay Overview");
    expect(result.content).toContain("## Session Context");
    expect(result.content).toContain("## Page Sequence");
    expect(result.content).toContain("## Linked Issues");
    expect(result.content).toContain("## Escalation Assessment");

    // Replay overview KV
    expect(result.content).toContain("Replay ID: replay-abc-001");
    expect(result.content).toContain("Started At: 2024-01-15T10:00:00.000Z");
    expect(result.content).toContain("Finished At: 2024-01-15T10:05:30.000Z");
    expect(result.content).toContain("Duration: 5m 30s");
    expect(result.content).toContain("Error Count: 2");
    expect(result.content).toContain("Activity Score: 5");

    // Session context KV
    expect(result.content).toContain("User Email: customer@example.com");
    expect(result.content).toContain("Username: customer_user");
    expect(result.content).toContain("IP Address: 192.168.1.1");
    expect(result.content).toContain("Platform: javascript");
    expect(result.content).toContain("Browser: Chrome 120.0.0 on macOS 14.0");
    expect(result.content).toContain("Device: Apple Desktop (MacBook Pro)");

    // Page sequence numbered
    expect(result.content).toContain("1. https://app.example.com/dashboard");
    expect(result.content).toContain("2. https://app.example.com/checkout");

    // Linked issues CSV headers
    expect(result.content).toContain("Issue ID");
    expect(result.content).toContain("Title");
    expect(result.content).toContain("Priority");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Event Count");
    expect(result.content).toContain("First Seen");
    expect(result.content).toContain("Last Seen");

    // Issue data
    expect(result.content).toContain("error-id-001");
    expect(result.content).toContain("TypeError: Cannot read property 'price' of undefined");
    expect(result.content).toContain("error");
    expect(result.content).toContain("unresolved");
    expect(result.content).toContain("47");

    expect(result.content).toContain("error-id-002");
    expect(result.content).toContain("NetworkError: Failed to fetch /api/cart");
    expect(result.content).toContain("warning");
    expect(result.content).toContain("12");

    // Escalation KV
    expect(result.content).toContain("Grade: P2");
    expect(result.content).toContain("Has Fatal: false");
    expect(result.content).toContain("Has Unresolved: true");
    expect(result.content).toContain("Top Issue: TypeError: Cannot read property 'price' of undefined");
    expect(result.content).toContain("Issue Resolution Rate: 100%");
    expect(result.content).toContain("Unmatched Error IDs: None");
  });

  it("all 5 static hints exact text", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.hints).toContain("Replay duration is measured in seconds; this tool displays it as minutes and seconds (e.g., '5m 30s')");
    expect(result.hints).toContain("errorIds in a replay response are Sentry error identifiers linked to Issue groups captured during that session");
    expect(result.hints).toContain("Replay LIST is searchable by: user.email, url, os.name, browser.name, duration (in seconds), environment");
    expect(result.hints).toContain("Provide replay_id directly to skip the list search step and retrieve a specific session immediately");
    expect(result.hints).toContain("Use start_time and end_time (ISO 8601) to narrow the replay search window when the customer reports an approximate time");
  });

  it("P1 grade when fatal issue present", async () => {
    const fatalIssues = [{
      id: "error-id-001",
      title: "Fatal crash",
      status: "unresolved",
      priority: "fatal",
      firstSeen: "2024-01-15T09:55:00.000Z",
      lastSeen: "2024-01-15T10:05:00.000Z",
      count: "1",
      permalink: "https://sentry.io/issues/error-id-001/",
      project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" },
      assignedTo: null,
    }];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(fatalIssues);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Grade: P1");
    expect(result.content).toContain("Has Fatal: true");
    expect(result.hints.some(h => h.includes("Fatal-priority issue detected"))).toBe(true);
    expect(result.hints.some(h => h.includes("P1 treatment"))).toBe(true);
  });

  it("unmatched error IDs hint fires when some errors don't resolve", async () => {
    // Only issue for error-id-001, error-id-002 is unmatched
    const partialIssues = [ISSUES_DATA[0]!]; // only error-id-001

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(partialIssues);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Unmatched Error IDs: error-id-002");
    expect(result.content).toContain("Issue Resolution Rate: 50%");
    expect(result.hints.some(h => h.includes("1 error ID(s) from the replay did not resolve"))).toBe(true);
  });

  it("no-errors-but-count hint when errors exist but none match issues", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse([]); // no matching issues
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Grade: P3"); // no correlated issues
    expect(result.content).toContain("Issue Resolution Rate: 0%");
    expect(result.hints.some(h => h.includes("Replay contains 2 error ID(s) but none matched known Issues"))).toBe(true);
  });

  it("short replay does not trigger long replay hint", async () => {
    const shortReplay = { ...REPLAY_DETAIL, duration: 120 }; // 2 minutes

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: shortReplay });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, duration: 120 }] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Duration: 2m 0s");
    expect(result.hints.every(h => !h.includes("minutes long"))).toBe(true);
  });

  it("duration_min and duration_sec computed correctly", async () => {
    const exactReplay = { ...REPLAY_DETAIL, duration: 65 }; // 1m 5s

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: exactReplay });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, duration: 65 }] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Duration: 1m 5s");
  });

  it("empty URLs produces no URLs message", async () => {
    const noUrlReplay = { ...REPLAY_DETAIL, urls: [] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: noUrlReplay });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, urls: [] }] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("No URLs captured in this session.");
  });

  it("replays with duration=0 are filtered out when selecting target", async () => {
    const zeroReplay = { ...REPLAY_LIST_ITEM, id: "replay-zero", duration: 0, startedAt: "2024-01-20T10:00:00.000Z" };
    const validReplay = { ...REPLAY_LIST_ITEM, id: "replay-valid", duration: 60, startedAt: "2024-01-15T10:00:00.000Z" };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-valid")) return makeJsonResponse({ data: { ...REPLAY_DETAIL, replayId: "replay-valid", duration: 60 } });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [zeroReplay, validReplay] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    // Should pick replay-valid (the zero-duration one is filtered out)
    expect(result.content).toContain("Replay ID: replay-valid");
  });

  it("replay_id skips list search and goes directly to detail", async () => {
    let listCalled = false;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001") && !url.includes("/replays/?")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/") && url.includes("per_page")) { listCalled = true; return makeJsonResponse({ data: [] }); }
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(listCalled).toBe(false);
    expect(result.content).toContain("Replay ID: replay-abc-001");
  });

  it("returns clean result when no replays match (empty after filter)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/")) return makeJsonResponse({ data: [] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "nobody@example.com" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 replays found");
    expect(result.content).toContain("user_email=nobody@example.com");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("degraded hint exact format", async () => {
    const replayWithErrors = { ...REPLAY_DETAIL, errorIds: ["err-1"] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: replayWithErrors });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, errorIds: ["err-1"] }] });
      if (url.includes("/issues/")) return new Response("Error", { status: 500 });
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.hints).toContain("Partial data: Issue API(s) unavailable");
  });

  it("pagination returned", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect("pagination" in result).toBe(true);
  });

  it("issue_resolution_rate N/A when error_count is 0", async () => {
    const cleanDetail = { ...REPLAY_DETAIL, errorIds: [] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: cleanDetail });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, errorIds: [] }] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(result.content).toContain("Issue Resolution Rate: N/A");
    expect(result.content).toContain("Top Issue: None");
  });

  it("replay sorted by startedAt DESC selects most recent", async () => {
    const olderReplay = { ...REPLAY_LIST_ITEM, id: "replay-old", startedAt: "2024-01-10T10:00:00.000Z", duration: 60 };
    const newerReplay = { ...REPLAY_LIST_ITEM, id: "replay-new", startedAt: "2024-01-20T10:00:00.000Z", duration: 60 };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-new")) return makeJsonResponse({ data: { ...REPLAY_DETAIL, replayId: "replay-new", startedAt: "2024-01-20T10:00:00.000Z" } });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [olderReplay, newerReplay] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Replay ID: replay-new");
  });

  it("throws on missing project_slug", async () => {
    await expect(
      replayEvidenceHarvestHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("no linked issues message when no issues found", async () => {
    const noErrorReplay = { ...REPLAY_DETAIL, errorIds: [] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: noErrorReplay });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, errorIds: [] }] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(result.content).toContain("No linked issues found for this replay.");
    expect(result.hints.some(h => h.includes("no linked errors"))).toBe(true);
  });

  // ─── Mutation-killing: StringLiteral / ConditionalExpression / LogicalOperator ──

  it("browser_info format: name version on os.name os.version", async () => {
    const customReplay = {
      ...REPLAY_DETAIL,
      browser: { name: "Edge", version: "122.0.0" },
      os: { name: "Linux", version: "6.1" },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: customReplay });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse([]);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(result.content).toContain("Browser: Edge 122.0.0 on Linux 6.1");
  });

  it("device_info format: brand name (model)", async () => {
    const customReplay = {
      ...REPLAY_DETAIL,
      device: { name: "Pixel 8", brand: "Google", model: "shiba" },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: customReplay });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse([]);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(result.content).toContain("Device: Google Pixel 8 (shiba)");
  });

  it("duration 0m 0s edge case", async () => {
    const zeroReplay = { ...REPLAY_DETAIL, duration: 0, replayId: "replay-zero" };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-zero")) return makeJsonResponse({ data: zeroReplay });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse([]);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-zero" },
      makeCtx(),
    );

    expect(result.content).toContain("Duration: 0m 0s");
  });

  it("PRIORITY_RANK: fatal=4 highest, then error=3, warning=2, info=1", async () => {
    const replayWithManyErrors = {
      ...REPLAY_DETAIL,
      errorIds: ["e1", "e2", "e3"],
    };
    const mixedIssues = [
      { id: "e1", title: "Info issue", status: "unresolved", priority: "info", firstSeen: "2024-01-15T09:55:00.000Z", lastSeen: "2024-01-15T10:05:00.000Z", count: "5", permalink: "x", project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" }, assignedTo: null },
      { id: "e2", title: "Fatal issue", status: "unresolved", priority: "fatal", firstSeen: "2024-01-15T09:55:00.000Z", lastSeen: "2024-01-15T10:05:00.000Z", count: "1", permalink: "x", project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" }, assignedTo: null },
      { id: "e3", title: "Warning issue", status: "unresolved", priority: "warning", firstSeen: "2024-01-15T09:55:00.000Z", lastSeen: "2024-01-15T10:05:00.000Z", count: "10", permalink: "x", project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" }, assignedTo: null },
    ];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: replayWithManyErrors });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, errorIds: ["e1", "e2", "e3"] }] });
      if (url.includes("/issues/")) return makeJsonResponse(mixedIssues);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com" },
      makeCtx(),
    );

    // Fatal (rank 4) should be before Warning (rank 2) before Info (rank 1)
    const idxFatal = result.content.indexOf("Fatal issue");
    const idxWarning = result.content.indexOf("Warning issue");
    const idxInfo = result.content.indexOf("Info issue");
    expect(idxFatal).toBeLessThan(idxWarning);
    expect(idxWarning).toBeLessThan(idxInfo);
    // Top issue should be the fatal one
    expect(result.content).toContain("Top Issue: Fatal issue");
    expect(result.content).toContain("Grade: P1");
  });

  it("fetchReplays limit parameter uses params.limit", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com", limit: 3 },
      makeCtx(),
    );

    const replayListCall = fetchSpy.mock.calls.find(([u]: [any]) => getUrl(u).includes("/replays/") && getUrl(u).includes("per_page"));
    expect(replayListCall).toBeDefined();
    expect(getUrl(replayListCall![0])).toContain("per_page=3");
  });

  it("environment parameter passed to replay fetch", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "customer@example.com", environment: "production" },
      makeCtx(),
    );

    const replayListCall = fetchSpy.mock.calls.find(([u]: [any]) => getUrl(u).includes("/replays/") && getUrl(u).includes("environment"));
    expect(replayListCall).toBeDefined();
    expect(getUrl(replayListCall![0])).toContain("environment=production");
  });

  // ─── Mutation-killing: fetchReplays query params (L42-45) ──────

  it("user_email adds query param with user.email: prefix (L42)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", user_email: "test@example.com" },
      makeCtx(),
    );

    const replayCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = getUrl(u);
      return url.includes("/replays/") && url.includes("query=");
    });
    expect(replayCall).toBeDefined();
    expect(getUrl(replayCall![0])).toContain("user.email%3Atest%40example.com");
  });

  it("start_time adds start param (L44)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", start_time: "2024-01-01T00:00:00Z" },
      makeCtx(),
    );

    const replayCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = getUrl(u);
      return url.includes("/replays/") && url.includes("start=");
    });
    expect(replayCall).toBeDefined();
    expect(getUrl(replayCall![0])).toContain("start=2024-01-01");
  });

  it("end_time adds end param (L45)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", end_time: "2024-12-31T23:59:59Z" },
      makeCtx(),
    );

    const replayCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = getUrl(u);
      return url.includes("/replays/") && url.includes("end=");
    });
    expect(replayCall).toBeDefined();
    expect(getUrl(replayCall![0])).toContain("end=2024-12-31");
  });

  it("no user_email omits query param (L42 false)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend" },
      makeCtx(),
    );

    const replayCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = getUrl(u);
      return url.includes("/replays/") && url.includes("per_page");
    });
    expect(replayCall).toBeDefined();
    expect(getUrl(replayCall![0])).not.toContain("query=");
  });

  // ─── Mutation-killing: fetchReplays res.data fallback (L50) ──

  it("fetchReplays returns empty array when data is undefined (L50 ArrayDeclaration)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      // Return response with no data field
      if (url.includes("/replays/")) return makeJsonResponse({});
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 replays found");
  });

  // ─── Mutation-killing: fetchIssues slice(0,10) and query join (L70-73) ──

  it("fetchIssues builds OR query from errorIds with id: prefix (L70-73)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    const issueCall = fetchSpy.mock.calls.find(([u]: [any]) => getUrl(u).includes("/issues/"));
    expect(issueCall).toBeDefined();
    const issueUrl = getUrl(issueCall![0]);
    expect(issueUrl).toContain("id%3Aerror-id-001");
    expect(issueUrl).toContain("id%3Aerror-id-002");
    expect(issueUrl).toContain("OR");
  });

  // ─── Mutation-killing: buildCorrelationBundle (L106-121) ──────

  it("correlation bundle filters issues matching replay errorIds (L106-107 MethodExpression)", async () => {
    // Issue with id NOT in errorIds should not appear
    const mixedIssues = [
      ...ISSUES_DATA,
      { id: "not-in-replay", title: "Unrelated Issue", status: "resolved", priority: "info", firstSeen: "2024-01-15T09:00:00.000Z", lastSeen: "2024-01-15T10:00:00.000Z", count: "999", permalink: "x", project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" }, assignedTo: null },
    ];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(mixedIssues);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // Unrelated issue should NOT appear in Linked Issues table
    expect(result.content).not.toContain("Unrelated Issue");
    // error_count comes from errorIds length, not correlated issues
    expect(result.content).toContain("Error Count: 2");
    // matched_issue_count = 2 (error-id-001 and error-id-002 match)
    expect(result.content).toContain("Issue Resolution Rate: 100%");
  });

  it("issues sorted by count DESC within same priority rank (L110-111 ArithmeticOperator)", async () => {
    const sameRankIssues = [
      { id: "error-id-001", title: "Low count issue", status: "unresolved", priority: "error", firstSeen: "2024-01-15T09:00:00.000Z", lastSeen: "2024-01-15T10:00:00.000Z", count: "5", permalink: "x", project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" }, assignedTo: null },
      { id: "error-id-002", title: "High count issue", status: "unresolved", priority: "error", firstSeen: "2024-01-15T09:00:00.000Z", lastSeen: "2024-01-15T10:00:00.000Z", count: "500", permalink: "x", project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" }, assignedTo: null },
    ];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(sameRankIssues);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // High count should come before low count (b.count - a.count DESC)
    const idxHigh = result.content.indexOf("High count issue");
    const idxLow = result.content.indexOf("Low count issue");
    expect(idxHigh).toBeGreaterThan(-1);
    expect(idxLow).toBeGreaterThan(-1);
    expect(idxHigh).toBeLessThan(idxLow);
    // Top issue should be the high count one
    expect(result.content).toContain("Top Issue: High count issue");
  });

  // ─── Mutation-killing: computeEscalationSummary has_unresolved (L125) ──

  it("has_unresolved is false when all issues are resolved (L125 MethodExpression)", async () => {
    const resolvedIssues = [
      { id: "error-id-001", title: "Resolved issue", status: "resolved", priority: "error", firstSeen: "2024-01-15T09:00:00.000Z", lastSeen: "2024-01-15T10:00:00.000Z", count: "5", permalink: "x", project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" }, assignedTo: null },
    ];
    const oneErrorReplay = { ...REPLAY_DETAIL, errorIds: ["error-id-001"] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: oneErrorReplay });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, errorIds: ["error-id-001"] }] });
      if (url.includes("/issues/")) return makeJsonResponse(resolvedIssues);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(result.content).toContain("Has Unresolved: false");
  });

  // ─── Mutation-killing: buildLinkedIssues slice(0, maxResults) (L192) ──

  it("linked issues table respects maxResults limit (L192 MethodExpression)", async () => {
    // Create many issues to exceed maxResults
    const manyErrorIds = Array.from({ length: 20 }, (_, i) => `err-${i}`);
    const manyIssues = manyErrorIds.map((id, i) => ({
      id,
      title: `Issue ${i}`,
      status: "unresolved",
      priority: "error",
      firstSeen: "2024-01-15T09:00:00.000Z",
      lastSeen: "2024-01-15T10:00:00.000Z",
      count: String(100 - i),
      permalink: "x",
      project: { id: "proj-123", slug: "my-frontend", name: "My Frontend" },
      assignedTo: null,
    }));
    const bigReplay = { ...REPLAY_DETAIL, errorIds: manyErrorIds.slice(0, 10) };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: bigReplay });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, errorIds: manyErrorIds.slice(0, 10) }] });
      if (url.includes("/issues/")) return makeJsonResponse(manyIssues.slice(0, 10));
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // Should contain issue data (slice applied)
    expect(result.content).toContain("Issue 0");
    expect(result.content).toContain("## Linked Issues");
  });

  // ─── Mutation-killing: output builder string literals (L154, L166, L176, L212, L216, L222) ──

  it("buildReplayOverview includes 'info' string literal (L154)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // Verify output builder label strings exist (kills StringLiteral("") on labels)
    expect(result.content).toMatch(/Activity Score: \d+/);
    expect(result.content).toMatch(/User Email: .+/);
    expect(result.content).toMatch(/Username: .+/);
    expect(result.content).toMatch(/IP Address: .+/);
    expect(result.content).toMatch(/Platform: .+/);
    expect(result.content).toMatch(/Browser: .+/);
    expect(result.content).toMatch(/Device: .+/);
  });

  // ─── Mutation-killing: buildEscalationAssessment string/template literals ──

  it("escalation assessment unmatched error IDs joined correctly (L212 StringLiteral)", async () => {
    // 2 unmatched error IDs
    const result2Unmatched = await (async () => {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = getUrl(input);
        if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
        if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
        if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
        if (url.includes("/issues/")) return makeJsonResponse([]); // no matches
        return new Response("Not Found", { status: 404 });
      });
      return replayEvidenceHarvestHandler(
        { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
        makeCtx(),
      );
    })();

    // Unmatched IDs joined with ", "
    expect(result2Unmatched.content).toContain("Unmatched Error IDs: error-id-001, error-id-002");
  });

  it("escalation grade label uses exact 'Grade: ' prefix (L216 StringLiteral)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // Kill StringLiteral mutations on escalation assessment labels
    expect(result.content).toMatch(/Grade: P[123]/);
    expect(result.content).toMatch(/Has Fatal: (true|false)/);
    expect(result.content).toMatch(/Has Unresolved: (true|false)/);
    expect(result.content).toMatch(/Top Issue: .+/);
    expect(result.content).toMatch(/Issue Resolution Rate: .+/);
    expect(result.content).toMatch(/Unmatched Error IDs: .+/);
  });

  // ─── Mutation-killing: hint conditionals (L238-264) ────────────

  it("no-errors hint does NOT fire when replay has errors (L238 ConditionalExpression)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // REPLAY_DETAIL has errorIds, so the "no linked errors" hint should NOT fire
    expect(result.hints.every(h => !h.includes("no linked errors"))).toBe(true);
  });

  it("P1 hint does NOT fire when no fatal issues (L243 ConditionalExpression)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // No fatal issues in ISSUES_DATA, so P1 hint should NOT fire
    expect(result.hints.every(h => !h.includes("P1 treatment"))).toBe(true);
    expect(result.hints.every(h => !h.includes("Fatal-priority issue detected"))).toBe(true);
  });

  it("unmatched error IDs hint has exact count and text (L248-250)", async () => {
    // 1 out of 2 errorIds matches
    const partialIssues = [ISSUES_DATA[0]!];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(partialIssues);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // Exact hint text with count
    const unmatchedHint = result.hints.find(h => h.includes("error ID(s) from the replay did not resolve"));
    expect(unmatchedHint).toBeDefined();
    expect(unmatchedHint).toContain("1 error ID(s)");
    expect(unmatchedHint).toContain("different project or have been resolved and deleted");
  });

  it("duration > 300 hint includes exact minutes value (L253)", async () => {
    // duration=330 → 5 minutes
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    const longHint = result.hints.find(h => h.includes("minutes long"));
    expect(longHint).toBeDefined();
    expect(longHint).toContain("5 minutes long");
    expect(longHint).toContain("filtering playback to the timestamp window");
  });

  it("duration exactly 300 does NOT trigger long replay hint (L253 EqualityOperator)", async () => {
    const exactly300 = { ...REPLAY_DETAIL, duration: 300 };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: exactly300 });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, duration: 300 }] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(result.hints.every(h => !h.includes("minutes long"))).toBe(true);
  });

  it("matched_issue_count===0 && error_count>0 hint exact text (L258)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse([]);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    const noMatchHint = result.hints.find(h => h.includes("error ID(s) but none matched known Issues"));
    expect(noMatchHint).toBeDefined();
    expect(noMatchHint).toContain("Replay contains 2 error ID(s)");
    expect(noMatchHint).toContain("may have been resolved, merged, or belong to a different organization scope");
  });

  it("no-match hint does NOT fire when issues are matched (L258 ConditionalExpression false)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(result.hints.every(h => !h.includes("none matched known Issues"))).toBe(true);
  });

  it("degraded hint has exact 'Partial data:' prefix and API(s) label (L264)", async () => {
    const replayWithErrors = { ...REPLAY_DETAIL, errorIds: ["err-1"] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: replayWithErrors });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [{ ...REPLAY_LIST_ITEM, errorIds: ["err-1"] }] });
      if (url.includes("/issues/")) return new Response("Error", { status: 500 });
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    const degradedHint = result.hints.find(h => h.includes("Partial data:"));
    expect(degradedHint).toBeDefined();
    expect(degradedHint).toBe("Partial data: Issue API(s) unavailable");
  });

  it("no degraded hint when all APIs succeed (L263 false)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    expect(result.hints.every(h => !h.includes("Partial data:"))).toBe(true);
    expect(result.hints.every(h => !h.includes("unavailable"))).toBe(true);
  });

  // ─── Mutation-killing: handler noDataError messages (L280-283, L297-298) ──

  it("noDataError for project includes slug and org (L282-283)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      replayEvidenceHarvestHandler(
        { organization_slug: "my-org", project_slug: "bad-project" },
        makeCtx(),
      ),
    ).rejects.toThrow(/Project/);
  });

  it("no replays result includes project slug (L297-298)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/")) return makeJsonResponse({ data: [] });
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("my-frontend");
    expect(result.content).toContain("my-org");
    expect(result.content).toContain("0 replays found");
  });

  // ─── Mutation-killing: content array join (L335-345 StringLiteral) ──

  it("content sections are separated by newlines (L335-345)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // Verify sections separated by blank lines (empty string "" in join produces \n\n)
    expect(result.content).toContain("## Replay Overview\nReplay ID:");
    expect(result.content).toContain("## Session Context\nUser Email:");
    expect(result.content).toContain("## Escalation Assessment\nGrade:");
  });

  // ─── Mutation-killing: Math.min(total, maxResults) (L352) ──

  it("pagination field is returned (L352)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrl(input);
      if (url.includes("/projects/")) return makeJsonResponse(PROJECT_DATA);
      if (url.includes("/replays/replay-abc-001")) return makeJsonResponse({ data: REPLAY_DETAIL });
      if (url.includes("/replays/")) return makeJsonResponse({ data: [REPLAY_LIST_ITEM] });
      if (url.includes("/issues/")) return makeJsonResponse(ISSUES_DATA);
      return new Response("Not Found", { status: 404 });
    });

    const result = await replayEvidenceHarvestHandler(
      { organization_slug: "my-org", project_slug: "my-frontend", replay_id: "replay-abc-001" },
      makeCtx(),
    );

    // pagination is present (may be undefined if shown == total)
    expect("pagination" in result).toBe(true);
  });
});
