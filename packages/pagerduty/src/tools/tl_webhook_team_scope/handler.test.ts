import { describe, it, expect, vi, afterEach } from "vitest";
import { webhookTeamScopeHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockSequentialFetch(c1Data: unknown, c2Data: unknown) {
  let callCount = 0;
  return vi.fn(async (url: string | URL | Request) => {
    callCount++;
    const urlStr = String(url);
    if (urlStr.includes("/webhook_subscriptions")) {
      return new Response(JSON.stringify(c2Data), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    // /teams call
    return new Response(JSON.stringify(c1Data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeSingleFetch(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Test data ────────────────────────────────────────────────────

const platformSreTeam = {
  id: "T123ABC",
  name: "platform-sre",
  description: "Platform SRE team",
};

const c1WithTeam = { teams: [platformSreTeam], total: 1 };
const c1Empty = { teams: [], total: 0 };

const activeSubscription = {
  id: "WH001",
  delivery_method: { url: "https://hooks.example.com/pd" },
  filter: { type: "team_reference", id: "T123ABC" },
  active: true,
  created_at: "2025-01-15T10:00:00Z",
};

const inactiveSubscription = {
  id: "WH002",
  delivery_method: { url: "https://hooks.example.com/pd-old" },
  filter: { type: "team_reference", id: "T123ABC" },
  active: false,
  created_at: "2024-06-01T08:00:00Z",
};

const c2Empty = { webhook_subscriptions: [], total: 0 };
const c2WithActive = { webhook_subscriptions: [activeSubscription], total: 1 };
const c2WithInactive = { webhook_subscriptions: [inactiveSubscription], total: 1 };

// ─── Tests ────────────────────────────────────────────────────────

describe("webhookTeamScopeHandler", () => {
  it("returns CREATE recommendation when no subscriptions exist for team", async () => {
    globalThis.fetch = mockSequentialFetch(c1WithTeam, c2Empty);

    const result = await webhookTeamScopeHandler(
      { team_name: "platform-sre" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("T123ABC");
    expect(result.content).toContain("CREATE");
    expect(result.content).toContain("0 existing subscription(s)");
    expect(result.content).toContain("Provisioning Recommendation");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Safe to create"))).toBe(true);
  });

  it("returns REUSE recommendation when active subscription exists", async () => {
    globalThis.fetch = mockSequentialFetch(c1WithTeam, c2WithActive);

    const result = await webhookTeamScopeHandler(
      { team_name: "platform-sre" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("REUSE");
    expect(result.content).toContain("WH001");
    expect(result.content).toContain("1 existing subscription(s)");
    expect(result.content).toContain("Existing Webhook Subscriptions");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("active webhook subscription"))).toBe(true);
  });

  it("raises noDataError when team name does not match any team", async () => {
    globalThis.fetch = makeSingleFetch(c1Empty);

    await expect(
      webhookTeamScopeHandler({ team_name: "nonexistent-team" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns REVIEW recommendation when all subscriptions are inactive", async () => {
    globalThis.fetch = mockSequentialFetch(c1WithTeam, c2WithInactive);

    const result = await webhookTeamScopeHandler(
      { team_name: "platform-sre" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("REVIEW");
    expect(result.content).toContain("WH002");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("disabled subscription"))).toBe(true);
    expect(result.hints.some((h) => h.includes("reactivate"))).toBe(true);
  });

  it("sets urlConflict flag when planned_delivery_url matches an existing subscription", async () => {
    globalThis.fetch = mockSequentialFetch(c1WithTeam, c2WithActive);

    const result = await webhookTeamScopeHandler(
      {
        team_name: "platform-sre",
        planned_delivery_url: "https://hooks.example.com/pd",
      },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("REUSE");
    expect(result.content).toContain("WH001");
    expect(result.content).toContain("URL Conflict:        true");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("duplicate endpoint"))).toBe(true);
  });

  it("throws on API failure for teams endpoint", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      webhookTeamScopeHandler({ team_name: "platform-sre" }, makeCtx()),
    ).rejects.toThrow();
  });
});
