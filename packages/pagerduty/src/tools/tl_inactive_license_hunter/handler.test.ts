import { describe, it, expect, vi, afterEach } from "vitest";
import { inactiveLicenseHunterHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Shared fixtures ─────────────────────────────────────────────

const recentSessionDate = new Date(Date.now() - 5 * 86400000).toISOString();

const c1ThreeUsers = {
  license_allocations: [
    {
      license: { id: "LIC1", name: "Full User", valid_roles: ["admin", "user"], current_value: 3, allocations_used: 3 },
      user: { id: "U1", name: "Alice Smith", email: "alice@example.com", type: "user_reference" },
    },
    {
      license: { id: "LIC1", name: "Full User", valid_roles: ["admin", "user"], current_value: 3, allocations_used: 3 },
      user: { id: "U2", name: "Bob Jones", email: "bob@example.com", type: "user_reference" },
    },
    {
      license: { id: "LIC1", name: "Full User", valid_roles: ["admin", "user"], current_value: 3, allocations_used: 3 },
      user: { id: "U3", name: "Carol Lee", email: "carol@example.com", type: "user_reference" },
    },
  ],
};

const c2ThreeUsers = {
  users: [
    { id: "U1", name: "Alice Smith", email: "alice@example.com", role: "user", created_at: "2023-01-01T00:00:00Z", time_zone: "UTC" },
    { id: "U2", name: "Bob Jones", email: "bob@example.com", role: "user", created_at: "2023-02-01T00:00:00Z", time_zone: "UTC" },
    { id: "U3", name: "Carol Lee", email: "carol@example.com", role: "user", created_at: "2023-03-01T00:00:00Z", time_zone: "UTC" },
  ],
  more: false,
  total: 3,
  offset: 0,
  limit: 100,
};

const c4WithConflict = {
  oncalls: [
    {
      user: { id: "U2", name: "Bob Jones", summary: "Bob Jones" },
      schedule: { id: "SCH1", name: "Primary On-Call", summary: "Primary On-Call" },
      escalation_policy: { id: "EP1", name: "Platform EP" },
      start: "2026-03-20T00:00:00Z",
      end: "2026-03-27T00:00:00Z",
    },
  ],
};

// ─── Tests ───────────────────────────────────────────────────────

describe("inactiveLicenseHunterHandler", () => {
  it("returns inactive holders split into safe and conflict groups", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/license_allocations")) return jsonResponse(c1ThreeUsers);
      if (u.includes("/users/U1/sessions")) return jsonResponse({ user_sessions: [] });
      if (u.includes("/users/U2/sessions")) return jsonResponse({ user_sessions: [] });
      if (u.includes("/users/U3/sessions")) {
        return jsonResponse({
          user_sessions: [{ id: "S1", type: "browser", summary: "Browser session", created_at: recentSessionDate }],
        });
      }
      if (u.includes("/oncalls")) return jsonResponse(c4WithConflict);
      if (u.includes("/users")) return jsonResponse(c2ThreeUsers);
      return new Response("Not Found", { status: 404 });
    });

    const result = await inactiveLicenseHunterHandler(
      { inactivity_threshold_days: 90, schedule_lookahead_days: 30 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Alice Smith");
    expect(result.content).toContain("Bob Jones");
    expect(result.content).toContain("Primary On-Call");
    expect(result.content).not.toContain("Carol Lee");
    expect(result.content).toContain("Safe to Deallocate");
    expect(result.content).toContain("Schedule Conflict Flagged");
    expect(Array.isArray(result.hints)).toBe(true);
    const hasConflictHint = result.hints.some((h) => h.includes("on-call rotation"));
    expect(hasConflictHint).toBe(true);
    const hasSafeHint = result.hints.some((h) => h.includes("safely reclaimed"));
    expect(hasSafeHint).toBe(true);
  });

  it("raises error when license_allocations endpoint returns 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      inactiveLicenseHunterHandler(
        { inactivity_threshold_days: 90, schedule_lookahead_days: 30 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("throws ToolExecutionError on license_allocations failure", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/license_allocations")) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      inactiveLicenseHunterHandler(
        { inactivity_threshold_days: 90, schedule_lookahead_days: 30 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns empty inactive list when all license holders have recent sessions", async () => {
    const c1TwoUsers = {
      license_allocations: [
        {
          license: { id: "LIC1", name: "Full User", valid_roles: ["user"], current_value: 2, allocations_used: 2 },
          user: { id: "U1", name: "Alice Smith", email: "alice@example.com", type: "user_reference" },
        },
        {
          license: { id: "LIC1", name: "Full User", valid_roles: ["user"], current_value: 2, allocations_used: 2 },
          user: { id: "U2", name: "Bob Jones", email: "bob@example.com", type: "user_reference" },
        },
      ],
    };
    const c2TwoUsers = {
      users: [
        { id: "U1", name: "Alice Smith", email: "alice@example.com", role: "user", created_at: "2024-01-01T00:00:00Z", time_zone: "UTC" },
        { id: "U2", name: "Bob Jones", email: "bob@example.com", role: "user", created_at: "2024-02-01T00:00:00Z", time_zone: "UTC" },
      ],
      more: false,
      total: 2,
      offset: 0,
      limit: 100,
    };
    const u1Session = new Date(Date.now() - 3 * 86400000).toISOString();
    const u2Session = new Date(Date.now() - 2 * 86400000).toISOString();

    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/license_allocations")) return jsonResponse(c1TwoUsers);
      if (u.includes("/users/U1/sessions")) {
        return jsonResponse({ user_sessions: [{ id: "S1", type: "browser", summary: "Browser session", created_at: u1Session }] });
      }
      if (u.includes("/users/U2/sessions")) {
        return jsonResponse({ user_sessions: [{ id: "S2", type: "browser", summary: "Browser session", created_at: u2Session }] });
      }
      if (u.includes("/oncalls")) return jsonResponse({ oncalls: [] });
      if (u.includes("/users")) return jsonResponse(c2TwoUsers);
      return new Response("Not Found", { status: 404 });
    });

    const result = await inactiveLicenseHunterHandler(
      { inactivity_threshold_days: 90, schedule_lookahead_days: 30 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Found 0 inactive");
    expect(Array.isArray(result.hints)).toBe(true);
    const hasNoInactiveHint = result.hints.some((h) => h.includes("No inactive license holders"));
    expect(hasNoInactiveHint).toBe(true);
  });

  it("degrades gracefully when session calls fail for some users", async () => {
    const c1TwoUsers = {
      license_allocations: [
        {
          license: { id: "LIC1", name: "Full User", valid_roles: ["user"], current_value: 2, allocations_used: 2 },
          user: { id: "U1", name: "Alice Smith", email: "alice@example.com", type: "user_reference" },
        },
        {
          license: { id: "LIC1", name: "Full User", valid_roles: ["user"], current_value: 2, allocations_used: 2 },
          user: { id: "U2", name: "Bob Jones", email: "bob@example.com", type: "user_reference" },
        },
      ],
    };
    const c2TwoUsers = {
      users: [
        { id: "U1", name: "Alice Smith", email: "alice@example.com", role: "user", created_at: "2024-01-01T00:00:00Z", time_zone: "UTC" },
        { id: "U2", name: "Bob Jones", email: "bob@example.com", role: "user", created_at: "2024-02-01T00:00:00Z", time_zone: "UTC" },
      ],
      more: false,
      total: 2,
      offset: 0,
      limit: 100,
    };

    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/license_allocations")) return jsonResponse(c1TwoUsers);
      if (u.includes("/users/U2/sessions")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (u.includes("/users/U1/sessions")) return jsonResponse({ user_sessions: [] });
      if (u.includes("/oncalls")) return jsonResponse({ oncalls: [] });
      if (u.includes("/users")) return jsonResponse(c2TwoUsers);
      return new Response("Not Found", { status: 404 });
    });

    const result = await inactiveLicenseHunterHandler(
      { inactivity_threshold_days: 90, schedule_lookahead_days: 30 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Alice Smith");
    expect(result.content).toContain("Bob Jones");
    expect(result.content).toContain("Found 2 inactive");
    expect(Array.isArray(result.hints)).toBe(true);
  });
});
