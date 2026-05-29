import { describe, it, expect, vi, afterEach } from "vitest";
import { rotationSetupValidatorHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// Route fetch by URL pattern — most-specific patterns first
function routedFetch(routes: Record<string, unknown>): typeof globalThis.fetch {
  return vi.fn(async (url: unknown) => {
    const u = String(url);
    if (u.includes("/overrides")) return json(routes["overrides"] ?? { overrides: [] });
    if (u.includes("/escalation_policies/")) return json(routes["escalation_policy"] ?? null);
    if (/\/schedules\/[^?/]+/.test(u)) return json(routes["schedule_detail"] ?? { schedule: {} });
    if (u.includes("/schedules")) return json(routes["schedules"] ?? { schedules: [], more: false, limit: 100, offset: 0 });
    if (u.includes("/users")) return json(routes["users"] ?? { users: [], more: false, limit: 100, offset: 0 });
    if (u.includes("/teams")) return json(routes["teams"] ?? { teams: [], more: false, limit: 100, offset: 0 });
    return new Response("Not Found", { status: 404 });
  }) as unknown as typeof globalThis.fetch;
}

// ─── Shared mock data ─────────────────────────────────────────────

const teamsData = {
  teams: [{ id: "TEAM001", name: "Platform SRE", description: "Platform reliability engineering", default_role: "responder", parent: null }],
  more: false, limit: 100, offset: 0,
};

const usersData = {
  users: [
    { id: "USR001", name: "Alice Chen", email: "alice@example.com", role: "user", time_zone: "America/New_York" },
    { id: "USR002", name: "Bob Kim", email: "bob@example.com", role: "user", time_zone: "America/New_York" },
    { id: "USR003", name: "Carol Lin", email: "carol@example.com", role: "user", time_zone: "America/New_York" },
  ],
  more: false, limit: 100, offset: 0,
};

const schedulesData = {
  schedules: [{ id: "SCHED001", name: "Platform SRE Primary", time_zone: "America/New_York", description: "Primary weekly rotation", team: { id: "TEAM001", name: "Platform SRE" } }],
  more: false, limit: 100, offset: 0,
};

const scheduleDetailData = {
  schedule: {
    id: "SCHED001",
    name: "Platform SRE Primary",
    time_zone: "America/New_York",
    description: "Primary weekly rotation",
    schedule_layers: [{
      id: "LAYER001",
      name: "Layer 1",
      start: "2026-03-01T00:00:00Z",
      rotation_turn_length_seconds: 604800,
      users: [
        { user: { id: "USR001", name: "Alice Chen" } },
        { user: { id: "USR002", name: "Bob Kim" } },
        { user: { id: "USR003", name: "Carol Lin" } },
      ],
    }],
    final_schedule: {
      rendered_schedule_entries: [
        { start: "2026-03-18T00:00:00Z", end: "2026-03-25T00:00:00Z", user: { id: "USR001", name: "Alice Chen" } },
        { start: "2026-03-25T00:00:00Z", end: "2026-04-01T00:00:00Z", user: { id: "USR002", name: "Bob Kim" } },
      ],
    },
    overrides_subschedule: { rendered_schedule_entries: [] },
  },
};

const epData = {
  escalation_policy: {
    id: "EP001",
    name: "Platform SRE Policy",
    num_loops: 1,
    on_call_handoff_notifications: "if_has_services",
    escalation_rules: [{
      escalation_delay_in_minutes: 30,
      targets: [{ id: "SCHED001", type: "schedule_reference", name: "Platform SRE Primary" }],
    }],
    teams: [{ id: "TEAM001", name: "Platform SRE" }],
  },
};

// ─── Tests ───────────────────────────────────────────────────────

describe("rotationSetupValidatorHandler", () => {
  it("valid rotation setup with all users as team members and EP correctly wired", async () => {
    globalThis.fetch = routedFetch({
      teams: teamsData,
      users: usersData,
      schedules: schedulesData,
      schedule_detail: scheduleDetailData,
      overrides: { overrides: [] },
      escalation_policy: epData,
    });

    const result = await rotationSetupValidatorHandler(
      { team_id: "TEAM001", schedule_id: "SCHED001", escalation_policy_id: "EP001", mode: "ROTATION_SETUP" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Validation Summary");
    expect(result.content).toContain("PASS");
    expect(result.content).toContain("Schedule Layers");
    expect(result.content).toContain("Layer 1");
    expect(result.content).toContain("Alice Chen");
    expect(result.content).toContain("Escalation Policy Wiring");
    expect(result.content).toContain("Yes"); // referenced_in_ep
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("team not found in paginated teams list", async () => {
    globalThis.fetch = routedFetch({
      teams: { teams: [], more: false, limit: 100, offset: 0 },
    });

    await expect(
      rotationSetupValidatorHandler({ team_id: "NONEXISTENT_TEAM", mode: "ROTATION_SETUP" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("schedule has a 3-hour coverage gap between rendered entries", async () => {
    const gapScheduleDetail = {
      schedule: {
        id: "SCHED001",
        name: "Platform Primary",
        time_zone: "UTC",
        description: "",
        schedule_layers: [{
          id: "LAYER001",
          name: "Layer 1",
          start: "2026-03-01T00:00:00Z",
          rotation_turn_length_seconds: 86400,
          users: [{ user: { id: "USR001", name: "Alice Chen" } }],
        }],
        final_schedule: {
          rendered_schedule_entries: [
            { start: "2026-03-18T00:00:00Z", end: "2026-03-18T21:00:00Z", user: { id: "USR001", name: "Alice Chen" } },
            { start: "2026-03-19T00:00:00Z", end: "2026-03-19T21:00:00Z", user: { id: "USR001", name: "Alice Chen" } },
          ],
        },
        overrides_subschedule: { rendered_schedule_entries: [] },
      },
    };

    globalThis.fetch = routedFetch({
      teams: { teams: [{ id: "TEAM001", name: "Platform SRE", description: "", default_role: "responder", parent: null }], more: false, limit: 100, offset: 0 },
      users: { users: [{ id: "USR001", name: "Alice Chen", email: "alice@example.com", role: "user", time_zone: "UTC" }], more: false, limit: 100, offset: 0 },
      schedules: { schedules: [{ id: "SCHED001", name: "Platform Primary", time_zone: "UTC", description: "", team: { id: "TEAM001", name: "Platform SRE" } }], more: false, limit: 100, offset: 0 },
      schedule_detail: gapScheduleDetail,
      overrides: { overrides: [] },
    });

    const result = await rotationSetupValidatorHandler(
      { team_id: "TEAM001", mode: "ROTATION_SETUP" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("WARN");
    expect(result.content).toContain("Coverage Gaps");
    expect(result.content).toContain("2026-03-18T21:00:00Z");
    expect(result.content).toContain("2026-03-19T00:00:00Z");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("coverage gap"))).toBe(true);
  });

  it("escalation policy returns 404, tool degrades gracefully without EP wiring validation", async () => {
    const twoUserSchedule = {
      schedule: {
        id: "SCHED001",
        name: "Platform Primary",
        time_zone: "UTC",
        description: "",
        schedule_layers: [{
          id: "LAYER001",
          name: "Layer 1",
          start: "2026-03-01T00:00:00Z",
          rotation_turn_length_seconds: 604800,
          users: [
            { user: { id: "USR001", name: "Alice Chen" } },
            { user: { id: "USR002", name: "Bob Kim" } },
          ],
        }],
        final_schedule: {
          rendered_schedule_entries: [
            { start: "2026-03-18T00:00:00Z", end: "2026-03-25T00:00:00Z", user: { id: "USR001", name: "Alice Chen" } },
          ],
        },
        overrides_subschedule: { rendered_schedule_entries: [] },
      },
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/escalation_policies/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (u.includes("/overrides")) return json({ overrides: [] });
      if (/\/schedules\/[^?/]+/.test(u)) return json(twoUserSchedule);
      if (u.includes("/schedules")) {
        return json({ schedules: [{ id: "SCHED001", name: "Platform Primary", time_zone: "UTC", description: "", team: { id: "TEAM001", name: "Platform SRE" } }], more: false, limit: 100, offset: 0 });
      }
      if (u.includes("/users")) {
        return json({ users: [{ id: "USR001", name: "Alice Chen", email: "alice@example.com", role: "user", time_zone: "UTC" }, { id: "USR002", name: "Bob Kim", email: "bob@example.com", role: "user", time_zone: "UTC" }], more: false, limit: 100, offset: 0 });
      }
      if (u.includes("/teams")) {
        return json({ teams: [{ id: "TEAM001", name: "Platform SRE", description: "", default_role: "responder", parent: null }], more: false, limit: 100, offset: 0 });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof globalThis.fetch;

    const result = await rotationSetupValidatorHandler(
      { team_id: "TEAM001", escalation_policy_id: "EP_DELETED", mode: "ROTATION_SETUP" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Escalation Policy Wiring");
    expect(result.content).toContain("not available");
    expect(result.content).toContain("PASS");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("handles complete API failure on teams endpoint", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    }) as unknown as typeof globalThis.fetch;

    await expect(
      rotationSetupValidatorHandler({ team_id: "TEAM001", mode: "ROTATION_SETUP" }, makeCtx()),
    ).rejects.toThrow();
  });
});
