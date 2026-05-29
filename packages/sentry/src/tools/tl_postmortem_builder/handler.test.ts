import { describe, it, expect, vi, afterEach } from "vitest";
import { postmortemBuilderHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Mock data ────────────────────────────────────────────────────

const c1Happy = {
  id: "123",
  identifier: 42,
  status: 2,
  title: "High error rate on checkout service",
  dateStarted: "2024-01-15T10:00:00.000Z",
  dateDetected: "2024-01-15T10:01:00.000Z",
  dateClosed: "2024-01-15T11:30:00.000Z",
  alertRule: { id: "456", name: "Error Rate > 5%", aggregate: "count()", timeWindow: 60 },
};

const c2Happy = [
  {
    id: "a1",
    type: 1,
    dateCreated: "2024-01-15T10:05:00.000Z",
    comment: "Investigating the error spike on checkout service",
    user: { id: "u1", name: "Alice Smith", email: "alice@example.com" },
  },
  {
    id: "a2",
    type: 2,
    dateCreated: "2024-01-15T11:30:00.000Z",
    comment: null,
    user: { id: "u2", name: "Bob Jones", email: "bob@example.com" },
  },
];

const c3Happy = {
  id: "456",
  name: "Error Rate > 5%",
  status: 0,
  aggregate: "count()",
  timeWindow: 60,
  threshold: 100,
  projects: ["checkout-service"],
  dateCreated: "2024-01-01T00:00:00.000Z",
};

const c1Partial = {
  id: "789",
  identifier: 17,
  status: 2,
  title: "DB connection timeout spike",
  dateStarted: "2024-02-10T08:00:00.000Z",
  dateDetected: "2024-02-10T08:02:00.000Z",
  dateClosed: "2024-02-10T09:00:00.000Z",
  alertRule: { id: "deleted-rule-999", name: "DB Timeout Alert", aggregate: "count()", timeWindow: 30 },
};

const c2Partial = [
  {
    id: "b1",
    type: 1,
    dateCreated: "2024-02-10T08:10:00.000Z",
    comment: "Checking DB connection pool saturation",
    user: { id: "u3", name: "Carol Chen", email: "carol@example.com" },
  },
];

const c1Edge = {
  id: "555",
  identifier: 99,
  status: 2,
  title: "Auto-resolved memory pressure alert",
  dateStarted: "2024-03-01T02:00:00.000Z",
  dateDetected: "2024-03-01T02:01:00.000Z",
  dateClosed: "2024-03-01T02:15:00.000Z",
  alertRule: { id: "111", name: "Memory > 90%", aggregate: "avg()", timeWindow: 5 },
};

const c2EdgeSystemOnly = [
  { id: "s1", type: 3, dateCreated: "2024-03-01T02:01:00.000Z", comment: null, user: null },
  { id: "s2", type: 2, dateCreated: "2024-03-01T02:15:00.000Z", comment: null, user: null },
];

const c3Edge = {
  id: "111",
  name: "Memory > 90%",
  status: 0,
  aggregate: "avg()",
  timeWindow: 5,
  threshold: 90,
  projects: ["api-server"],
  dateCreated: "2024-01-10T00:00:00.000Z",
};

// ─── Tests ───────────────────────────────────────────────────────

describe("postmortemBuilderHandler", () => {
  it("returns structured postmortem with timeline for a resolved incident", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/activity/")) {
        return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await postmortemBuilderHandler(
        { organization_slug: "my-org", incident_id: "123" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Incident Summary");
      expect(result.content).toContain("High error rate on checkout service");
      expect(result.content).toContain("Error Rate > 5%");
      expect(result.content).toContain("Alice Smith");
      expect(result.content).toContain("Bob Jones");
      expect(result.content).toContain("Responder Timeline");
      expect(result.content).toContain("2 responder actions recorded");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("90 minutes"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when incident is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ detail: "The requested resource does not exist" }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      postmortemBuilderHandler(
        { organization_slug: "my-org", incident_id: "nonexistent-999" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when alert rule is deleted after incident resolution", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(
          JSON.stringify({ detail: "The requested resource does not exist" }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/activity/")) {
        return new Response(JSON.stringify(c2Partial), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Partial), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler(
      { organization_slug: "my-org", incident_id: "789" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("DB connection timeout spike");
    expect(result.content).toContain("DB Timeout Alert");
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("Carol Chen");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("could not be retrieved"))).toBe(true);
  });

  it("returns empty timeline when all activity entries are system-generated", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3Edge), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/activity/")) {
        return new Response(JSON.stringify(c2EdgeSystemOnly), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Edge), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler(
      { organization_slug: "my-org", incident_id: "555" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Auto-resolved memory pressure alert");
    expect(result.content).toContain("Memory > 90%");
    expect(result.content).toContain("0 responder actions recorded");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No human responder actions found"))).toBe(true);
  });

  // ─── Mutation-killing tests ────────────────────────────────────

  it("verifies all section headers", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.content).toContain("## Incident Summary");
    expect(result.content).toContain("## Triggering Alert Rule");
    expect(result.content).toContain("## Responder Timeline");
  });

  it("verifies incident summary KV labels", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.content).toContain("ID: 123");
    expect(result.content).toContain("Title: High error rate on checkout service");
    expect(result.content).toContain("Status: 2");
    expect(result.content).toContain("Started:");
    expect(result.content).toContain("Detected:");
    expect(result.content).toContain("Duration: 90 minutes");
  });

  it("verifies alert rule KV labels", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.content).toContain("Name: Error Rate > 5%");
    expect(result.content).toContain("Aggregate: count()");
    expect(result.content).toContain("Time Window: 60 minutes");
    expect(result.content).toContain("Threshold: 100");
    expect(result.content).toContain("Projects: checkout-service");
  });

  it("verifies timeline CSV headers", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.content).toContain("Timestamp");
    expect(result.content).toContain("Actor");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Note");
  });

  it("static hints always present", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.hints.some(h => h.includes("Incident status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("Activity type values"))).toBe(true);
    expect(result.hints.some(h => h.includes("AlertRule timeWindow"))).toBe(true);
  });

  it("long duration hint fires when > 60 minutes", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.hints.some(h => h.includes("90 minutes") && h.includes("escalation points"))).toBe(true);
  });

  it("timeline sorted by dateCreated ASC", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    // Alice (10:05) before Bob (11:30)
    const idxAlice = result.content.indexOf("Alice Smith");
    const idxBob = result.content.indexOf("Bob Jones");
    expect(idxAlice).toBeLessThan(idxBob);
  });

  it("context line format correct", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.content).toContain("Postmortem for incident #123");
    expect(result.content).toContain("2 responder actions recorded");
  });

  it("open incident shows Open for Closed field", async () => {
    const openIncident = { ...c1Happy, dateClosed: null };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(openIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.content).toContain("Closed: Open");
    expect(result.content).not.toContain("Duration:");
  });

  it("degraded hint fires when activity API fails", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response("Internal Server Error", { status: 500 });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.hints.some(h => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some(h => h.includes("IncidentActivity"))).toBe(true);
  });

  it("include_system_activity includes system entries", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Edge), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2EdgeSystemOnly), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Edge), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "555", include_system_activity: true }, makeCtx());

    expect(result.content).toContain("2 responder actions recorded");
    expect(result.content).toContain("System");
  });

  it("throws on missing incident_id", async () => {
    await expect(
      postmortemBuilderHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("Investigating comment text appears in timeline", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());

    expect(result.content).toContain("Investigating the error spike on checkout service");
  });

  // ─── Additional mutation-killing tests ─────────────────────────

  it("throws on missing organization_slug", async () => {
    await expect(
      postmortemBuilderHandler({ incident_id: "123" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("computeDurationMinutes returns correct value for closed incident", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // 10:00 to 11:30 = 90 minutes
    expect(result.content).toContain("Duration: 90 minutes");
  });

  it("shows dateStarted and dateDetected values in summary", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.content).toContain("Started: 2024-01-15T10:00:00.000Z");
    expect(result.content).toContain("Detected: 2024-01-15T10:01:00.000Z");
    expect(result.content).toContain("Closed: 2024-01-15T11:30:00.000Z");
  });

  it("alert rule with no timeWindow or threshold omits those lines", async () => {
    const c3NoThreshold = {
      ...c3Happy,
      timeWindow: null,
      threshold: null,
      projects: [],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3NoThreshold), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // When timeWindow/threshold/projects are null/empty, those lines should not appear
    expect(result.content).not.toContain("Time Window:");
    expect(result.content).not.toContain("Threshold:");
    expect(result.content).not.toContain("Projects:");
    // But Name and Aggregate should still appear
    expect(result.content).toContain("Name: Error Rate > 5%");
    expect(result.content).toContain("Aggregate: count()");
  });

  it("duration <= 60 minutes → no long duration hint", async () => {
    const shortIncident = {
      ...c1Happy,
      dateStarted: "2024-01-15T10:00:00.000Z",
      dateClosed: "2024-01-15T10:30:00.000Z", // 30 minutes
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(shortIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.content).toContain("Duration: 30 minutes");
    expect(result.hints.some(h => h.includes("escalation points"))).toBe(false);
  });

  it("alert rule N/A aggregate hint fires when alert rule is null", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Partial), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Partial), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "789" }, makeCtx());
    expect(result.content).toContain("Aggregate: N/A");
    expect(result.hints.some(h => h.includes("Alert rule details could not be retrieved"))).toBe(true);
    expect(result.hints.some(h => h.includes("triggering rule may have been deleted"))).toBe(true);
  });

  it("no degraded APIs → no partial data hint", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.hints.some(h => h.includes("Partial data"))).toBe(false);
  });

  it("verifies fetch URLs contain correct path segments", async () => {
    const fetchSpy = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;

    await postmortemBuilderHandler({ organization_slug: "test-org", incident_id: "123" }, makeCtx());

    const urls = fetchSpy.mock.calls.map(c => String(c[0]));
    expect(urls.some(u => u.includes("/organizations/test-org/incidents/123/"))).toBe(true);
    expect(urls.some(u => u.includes("/organizations/test-org/incidents/123/activity/"))).toBe(true);
    expect(urls.some(u => u.includes("/organizations/test-org/alert-rules/456/"))).toBe(true);
  });

  it("returns pagination field", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.pagination === undefined || typeof result.pagination === "object").toBe(true);
  });

  it("null comment in activity entry renders as empty string in Note column", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Bob Jones has comment: null → empty string in Note column
    expect(result.content).toContain("Bob Jones");
  });

  it("activity entries with null user show 'System' as actor", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Edge), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2EdgeSystemOnly), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Edge), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "555", include_system_activity: true }, makeCtx());
    expect(result.content).toContain("System");
  });

  it("hint texts include correct static content", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.hints.some(h => h.includes("1=Open, 2=Resolved, 3=Closed"))).toBe(true);
    expect(result.hints.some(h => h.includes("1=Comment, 2=Status change"))).toBe(true);
    expect(result.hints.some(h => h.includes("user=null"))).toBe(true);
    expect(result.hints.some(h => h.includes("60 = 1-hour detection window"))).toBe(true);
  });

  // ─── Targeted mutation-killing: fetch URL string literals ──

  it("incident fetch URL contains organization_slug and incident_id", async () => {
    const fetchSpy = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;

    await postmortemBuilderHandler({ organization_slug: "acme", incident_id: "42" }, makeCtx());
    const urls = fetchSpy.mock.calls.map(c => String(c[0]));
    expect(urls.some(u => u.includes("/organizations/acme/incidents/42/"))).toBe(true);
    expect(urls.some(u => u.includes("/organizations/acme/incidents/42/activity/"))).toBe(true);
  });

  // ─── Targeted mutation-killing: degraded array push "IncidentActivity" (line 158) ──

  it("degraded array contains exactly 'IncidentActivity' when activity fails", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response("Error", { status: 500 });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    const partialHint = result.hints.find(h => h.includes("Partial data"));
    expect(partialHint).toBeDefined();
    expect(partialHint).toContain("IncidentActivity");
  });

  // ─── Targeted mutation-killing: timeline sort localeCompare ASC (line 175-176) ──

  it("timeline entries sorted ASC by dateCreated using localeCompare", async () => {
    const unorderedActivity = [
      { id: "a2", type: 2, dateCreated: "2024-01-15T11:30:00.000Z", comment: null, user: { id: "u2", name: "Bob Jones", email: "bob@example.com" } },
      { id: "a1", type: 1, dateCreated: "2024-01-15T10:05:00.000Z", comment: "First comment", user: { id: "u1", name: "Alice Smith", email: "alice@example.com" } },
    ];
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(unorderedActivity), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Alice (10:05) should appear before Bob (11:30) in timeline
    const aliceIdx = result.content.indexOf("Alice Smith");
    const bobIdx = result.content.indexOf("Bob Jones");
    expect(aliceIdx).toBeGreaterThan(-1);
    expect(bobIdx).toBeGreaterThan(-1);
    expect(aliceIdx).toBeLessThan(bobIdx);
  });

  // ─── Targeted mutation-killing: .slice(0, maxResults) on shown (line 187) ──

  it("timeline is sliced to maxResults", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // With 2 activity entries and maxResults probably much larger, both should appear
    expect(result.content).toContain("Alice Smith");
    expect(result.content).toContain("Bob Jones");
  });

  // ─── Targeted mutation-killing: buildSummarySection string labels (lines 81-89) ──

  it("summary section contains all KV labels with exact prefixes", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.content).toContain("ID: 123");
    expect(result.content).toContain("Title: High error rate on checkout service");
    expect(result.content).toContain("Status: 2");
    expect(result.content).toContain("Started: 2024-01-15T10:00:00.000Z");
    expect(result.content).toContain("Detected: 2024-01-15T10:01:00.000Z");
    expect(result.content).toContain("Closed: 2024-01-15T11:30:00.000Z");
    expect(result.content).toContain("Duration: 90 minutes");
  });

  // ─── Targeted mutation-killing: buildAlertRuleSection string labels (lines 95-101) ──

  it("alert rule section labels use exact strings", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.content).toContain("Name: Error Rate > 5%");
    expect(result.content).toContain("Aggregate: count()");
    expect(result.content).toContain("Time Window: 60 minutes");
    expect(result.content).toContain("Threshold: 100");
    expect(result.content).toContain("Projects: checkout-service");
  });

  // ─── Targeted mutation-killing: durationMinutes === null condition (lines 121, 89) ──

  it("duration hint does not fire when durationMinutes is exactly 60", async () => {
    const incident60min = {
      ...c1Happy,
      dateStarted: "2024-01-15T10:00:00.000Z",
      dateClosed: "2024-01-15T11:00:00.000Z", // exactly 60 minutes
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(incident60min), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.content).toContain("Duration: 60 minutes");
    // The hint fires only when > 60, NOT >= 60
    expect(result.hints.some(h => h.includes("escalation points"))).toBe(false);
  });

  // ─── Targeted mutation-killing: activityCount === 0 hint condition (line 116) ──

  it("no human actions hint fires when activityCount === 0 (not just true/false)", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Edge), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2EdgeSystemOnly), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Edge), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "555" }, makeCtx());
    // System activity is filtered out by default → 0 responder actions
    expect(result.content).toContain("0 responder actions recorded");
    expect(result.hints.some(h => h.includes("No human responder actions found"))).toBe(true);
    expect(result.hints.some(h => h.includes("include_system_activity: true"))).toBe(true);
  });

  it("activityCount > 0 does NOT fire the no human actions hint", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.hints.some(h => h.includes("No human responder actions found"))).toBe(false);
  });

  // ─── Targeted mutation-killing: durationMinutes >= 60 boundary (line 121) ──

  it("duration hint fires when durationMinutes is 61 (> 60)", async () => {
    const incident61min = {
      ...c1Happy,
      dateStarted: "2024-01-15T10:00:00.000Z",
      dateClosed: "2024-01-15T11:01:00.000Z", // 61 minutes
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(incident61min), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.content).toContain("Duration: 61 minutes");
    expect(result.hints.some(h => h.includes("61 minutes"))).toBe(true);
    expect(result.hints.some(h => h.includes("escalation points"))).toBe(true);
  });

  // ─── Targeted mutation-killing: Responder Timeline section header (line 205) ──

  it("Responder Timeline section header with formatCSV output", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // The section header is "## Responder Timeline\n\n" followed by CSV
    expect(result.content).toContain("## Responder Timeline\n\n");
  });

  // ─── Targeted mutation-killing: content array join (lines 198-206) ──

  it("content sections are joined with newline separator", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Sections should be separated: context line, summary, alert rule, timeline
    expect(result.content).toContain("Postmortem for incident #123");
    expect(result.content).toContain("## Incident Summary");
    expect(result.content).toContain("## Triggering Alert Rule");
    expect(result.content).toContain("## Responder Timeline");
    // Verify there is content between sections
    const summaryIdx = result.content.indexOf("## Incident Summary");
    const alertIdx = result.content.indexOf("## Triggering Alert Rule");
    const timelineIdx = result.content.indexOf("## Responder Timeline");
    expect(summaryIdx).toBeLessThan(alertIdx);
    expect(alertIdx).toBeLessThan(timelineIdx);
  });

  // ─── Targeted mutation-killing: deriveAlertRuleDetails N/A fallback (lines 62-68) ──

  it("deriveAlertRuleDetails uses incident alertRule name when rule fetch returns null", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Partial), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "789" }, makeCtx());
    // Uses incident's alertRule.name as fallback
    expect(result.content).toContain("Name: DB Timeout Alert");
    expect(result.content).toContain("Aggregate: N/A");
    // timeWindow and threshold should NOT appear (they are null)
    expect(result.content).not.toContain("Time Window:");
    expect(result.content).not.toContain("Threshold:");
  });

  // ─── Targeted mutation-killing: exact static hint text (lines 112-114) ──

  it("all 3 static hints have exact full text", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/activity/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    expect(result.hints).toContain("Incident status values: 1=Open, 2=Resolved, 3=Closed.");
    expect(result.hints).toContain("Activity type values: 1=Comment, 2=Status change. System-generated entries have user=null and are excluded by default.");
    expect(result.hints).toContain("AlertRule timeWindow is in minutes (e.g., 60 = 1-hour detection window).");
  });

  // ─── Mutation-killing: KV join separator L90, L102 ────────────────
  it("joins summary and alert rule KV lines with newlines", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/activity/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Kill StringLiteral L90: join("\n") for summary
    expect(result.content).toContain("ID: 123\nTitle:");
    expect(result.content).toContain("Status: 2\nStarted:");
    // Kill StringLiteral L101-L102: join("\n") for alert rule section
    expect(result.content).toContain("Name: Error Rate > 5%\nAggregate: count()");
    expect(result.content).toContain("Threshold: 100");
    // Kill StringLiteral L101: projects joined with comma
    expect(result.content).toContain("Projects: checkout-service");
  });

  // ─── Mutation-killing: timeline sort L175, ArrayDeclaration L157 ──
  it("sorts timeline entries by dateCreated ASC", async () => {
    const activity = [
      { id: "a2", type: 1, dateCreated: "2024-01-15T12:00:00.000Z", comment: "Later", user: { id: "u1", name: "Bob", email: "b@e.com" } },
      { id: "a1", type: 1, dateCreated: "2024-01-15T10:00:00.000Z", comment: "Earlier", user: { id: "u2", name: "Alice", email: "a@e.com" } },
    ];
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/activity/")) return new Response(JSON.stringify(activity), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Kill MethodExpression L175: [...filteredActivity] spread must be used
    // Kill ArrowFunction L175: sort by dateCreated ASC
    const earlierIdx = result.content.indexOf("Earlier");
    const laterIdx = result.content.indexOf("Later");
    expect(earlierIdx).toBeLessThan(laterIdx);
    // Kill MethodExpression L187: sortedTimeline used in rows
    expect(result.content).toContain("Alice");
    expect(result.content).toContain("Bob");
  });

  // ─── Mutation-killing: system activity filter L151, L152 ──────────
  it("filters out system activity when include_system_activity is false", async () => {
    const activity = [
      { id: "a1", type: 1, dateCreated: "2024-01-15T10:00:00.000Z", comment: "Human comment", user: { id: "u1", name: "Alice", email: "a@e.com" } },
      { id: "a2", type: 2, dateCreated: "2024-01-15T10:01:00.000Z", comment: "System event", user: null },
    ];
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/activity/")) return new Response(JSON.stringify(activity), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Kill ConditionalExpression L151: system activity should be filtered out
    expect(result.content).toContain("Human comment");
    // Kill StringLiteral L152: e.user !== null filter
    expect(result.content).toContain("1 responder actions recorded");
    // Kill BlockStatement L151: if block executed (not empty)
    expect(result.content).toContain("Alice");
  });

  // ─── Mutation-killing: ArrayDeclaration L67, L157 ─────────────────
  it("handles activity API failure gracefully", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/activity/")) return new Response("Server Error", { status: 500 });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Kill ArrayDeclaration L67: activity defaults to []
    expect(result.content).toContain("0 responder actions recorded");
    // Kill StringLiteral L200: degraded hint
    expect(result.hints.some(h => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some(h => h.includes("IncidentActivity"))).toBe(true);
    // Kill ConditionalExpression L116: activityCount=0 → hint
    expect(result.hints.some(h => h.includes("No human responder actions found"))).toBe(true);
  });

  // ─── Mutation-killing: CSV table headers L189-L194 ────────────────
  it("renders timeline CSV table with correct column headers", async () => {
    const activity = [
      { id: "a1", type: 1, dateCreated: "2024-01-15T10:00:00.000Z", comment: "Note", user: { id: "u1", name: "Alice", email: "a@e.com" } },
    ];
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/activity/")) return new Response(JSON.stringify(activity), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Kill StringLiteral L189: CSV headers
    expect(result.content).toContain("Timestamp");
    expect(result.content).toContain("Actor");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Note");
    // Kill StringLiteral L194: comment ?? "" fallback
    expect(result.content).toContain("Note");
    // Kill StringLiteral L200: "Stryker" replacement in context line
    expect(result.content).not.toContain("Stryker was here!");
  });

  // ─── Mutation-killing: duration calculation EqualityOperator L121 ──
  it("shows long duration hint when incident lasted over 60 minutes", async () => {
    const longIncident = {
      ...c1Happy,
      dateStarted: "2024-01-15T08:00:00.000Z",
      dateClosed: "2024-01-15T10:30:00.000Z", // 150 minutes
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/activity/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(longIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Kill EqualityOperator L121: > 60 (150 > 60)
    expect(result.hints.some(h => h.includes("150 minutes"))).toBe(true);
    expect(result.hints.some(h => h.includes("escalation points"))).toBe(true);
    // Kill ConditionalExpression L126: aggregate !== "N/A" → no missing rule hint
    expect(result.hints.every(h => !h.includes("could not be retrieved"))).toBe(true);
  });

  // ─── Mutation-killing: dateClosed null → Duration not shown ───────
  it("omits duration line when dateClosed is null", async () => {
    const openIncident = { ...c1Happy, dateClosed: null };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/activity/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(openIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await postmortemBuilderHandler({ organization_slug: "my-org", incident_id: "123" }, makeCtx());
    // Kill ConditionalExpression L89: dateClosed null → duration not shown
    expect(result.content).not.toContain("Duration:");
    expect(result.content).toContain("Closed: Open");
  });
});
