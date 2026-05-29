import { describe, it, expect, vi, afterEach } from "vitest";
import { teamRosterSyncCheckHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function routedFetch(
  routes: Array<{ match: (url: string) => boolean; data: unknown; status?: number }>,
): typeof globalThis.fetch {
  return vi.fn(async (input: Parameters<typeof fetch>[0]) => {
    const url = input instanceof Request ? input.url : String(input);
    for (const route of routes) {
      if (route.match(url)) {
        if ((route.status ?? 200) >= 400) {
          return new Response("Error", { status: route.status ?? 500 });
        }
        return jsonResponse(route.data);
      }
    }
    return new Response("Not Found", { status: 404 });
  }) as unknown as typeof globalThis.fetch;
}

// ─── Mock data ────────────────────────────────────────────────────

const c1HappyPath = {
  members: [
    { user: { id: "U001", name: "Alice", email: "alice@example.com", role: "user" }, role: "manager" },
    { user: { id: "U002", name: "Bob", email: "bob@example.com", role: "user" }, role: "responder" },
    { user: { id: "U003", name: "Carol", email: "carol@example.com", role: "user" }, role: "responder" },
  ],
  response_metadata: { next_cursor: null },
};

const c2HappyPath = {
  schedules: [
    { id: "S001", name: "Primary On-Call", time_zone: "UTC", description: "", team: { id: "T001", name: "Platform Team" } },
  ],
};

const c3HappyPath = {
  schedule: {
    id: "S001",
    name: "Primary On-Call",
    time_zone: "UTC",
    schedule_layers: [
      {
        id: "L001",
        name: "Layer 1",
        start: "2026-01-01T00:00:00Z",
        users: [
          { user: { id: "U001", name: "Alice" } },
          { user: { id: "U999", name: "Dave Departed" } },
        ],
        rendered_coverage_percentage: 100,
      },
      {
        id: "L002",
        name: "Layer 2",
        start: "2026-01-01T00:00:00Z",
        users: [
          { user: { id: "U002", name: "Bob" } },
        ],
        rendered_coverage_percentage: 100,
      },
    ],
  },
};

// ─── Tests ────────────────────────────────────────────────────────

describe("teamRosterSyncCheckHandler", () => {
  it("happy path — drift detected with one ghost entry and one unscheduled member", async () => {
    globalThis.fetch = routedFetch([
      { match: url => url.includes("/teams/"), data: c1HappyPath },
      { match: url => /\/schedules\/\w+/.test(url), data: c3HappyPath },
      { match: url => url.includes("/schedules"), data: c2HappyPath },
    ]);

    const result = await teamRosterSyncCheckHandler({ team_id: "T001" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("DRIFT_DETECTED");
    expect(result.content).toContain("T001");
    expect(result.content).toContain("Dave Departed");
    expect(result.content).toContain("Carol");
    expect(result.content).toContain("Alice");
    expect(result.content).toContain("Bob");
    expect(result.content).toContain("Primary On-Call");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("ghost"))).toBe(true);
    expect(result.hints.some(h => h.includes("not assigned"))).toBe(true);
  });

  it("error — team not found raises immediately", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof globalThis.fetch;

    await expect(
      teamRosterSyncCheckHandler({ team_id: "T_NONEXISTENT" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("partial failure — schedule detail unavailable degrades gracefully", async () => {
    const c1Data = {
      members: [
        { user: { id: "U001", name: "Alice", email: "alice@example.com", role: "user" }, role: "manager" },
        { user: { id: "U002", name: "Bob", email: "bob@example.com", role: "user" }, role: "responder" },
      ],
      response_metadata: { next_cursor: null },
    };
    const c2Data = {
      schedules: [
        { id: "S001", name: "Primary On-Call", time_zone: "UTC", description: "", team: { id: "T001", name: "Platform Team" } },
      ],
    };

    globalThis.fetch = routedFetch([
      { match: url => url.includes("/teams/"), data: c1Data },
      { match: url => /\/schedules\/\w+/.test(url), data: null, status: 500 },
      { match: url => url.includes("/schedules"), data: c2Data },
    ]);

    const result = await teamRosterSyncCheckHandler({ team_id: "T001" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Alice");
    expect(result.content).toContain("Bob");
    expect(result.content).toContain("Ghost Schedule Entries");
    expect(result.content).toContain("(none)");
    expect(result.content).toContain("Primary On-Call");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("edge case — team has members but no associated schedules", async () => {
    const c1Data = {
      members: [
        { user: { id: "U001", name: "Alice", email: "alice@example.com", role: "user" }, role: "manager" },
        { user: { id: "U002", name: "Bob", email: "bob@example.com", role: "user" }, role: "responder" },
      ],
      response_metadata: { next_cursor: null },
    };
    const c2Data = { schedules: [] };

    globalThis.fetch = routedFetch([
      { match: url => url.includes("/teams/"), data: c1Data },
      { match: url => url.includes("/schedules"), data: c2Data },
    ]);

    const result = await teamRosterSyncCheckHandler({ team_id: "T001" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("DRIFT_DETECTED");
    expect(result.content).toContain("Alice");
    expect(result.content).toContain("Bob");
    expect(result.content).toContain("Ghost Schedule Entries");
    expect(result.content).toContain("(none)");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("No schedules found"))).toBe(true);
    expect(result.hints.some(h => h.includes("not assigned"))).toBe(true);
  });
});
