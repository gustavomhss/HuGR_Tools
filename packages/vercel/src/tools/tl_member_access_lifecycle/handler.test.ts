import { describe, it, expect, vi, afterEach } from "vitest";
import { memberAccessLifecycleHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("memberAccessLifecycleHandler", () => {
  it("onboard success — member present in team and all access groups", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_abc123", email: "alice@acme.com", username: "alice", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_001/members")) {
        return jsonResponse({ members: [{ uid: "user_abc123", email: "alice@acme.com", username: "alice", role: "MEMBER" }] });
      }
      if (u.includes("/access-groups/ag_002/members")) {
        return jsonResponse({ members: [{ uid: "user_abc123", email: "alice@acme.com", username: "alice", role: "MEMBER" }] });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_001", name: "frontend-team", teamId: "team_xyz", projectCount: 3, createdAt: "2024-01-01T00:00:00Z" },
            { id: "ag_002", name: "platform-team", teamId: "team_xyz", projectCount: 5, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
        { team_id: "team_xyz", member_uid: "user_abc123", mode: "onboard" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      // Context line
      expect(result.content).toContain("Member access lifecycle check for user_abc123 in team team_xyz | Mode: onboard");
      // Section headers
      expect(result.content).toContain("## Team Membership");
      expect(result.content).toContain("## Access Group Assignments");
      expect(result.content).toContain("## Verification Result");
      expect(result.content).toContain("## Action Items");
      // Team membership KV
      expect(result.content).toContain("Member UID: user_abc123");
      expect(result.content).toContain("Status: PRESENT");
      expect(result.content).toContain("Role: MEMBER");
      expect(result.content).toContain("Joined via: invite");
      // CSV headers
      expect(result.content).toContain("Group Name");
      expect(result.content).toContain("Member Status");
      expect(result.content).toContain("Group ID");
      // Verification result KV
      expect(result.content).toContain("Mode: onboard");
      expect(result.content).toContain("Verdict: PASS");
      // Data
      expect(result.content).toContain("PRESENT");
      expect(result.content).toContain("frontend-team");
      expect(result.content).toContain("platform-team");
      // Action items should be none when pass
      expect(result.content).toContain("(none)");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.length).toBeGreaterThanOrEqual(4);
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("Role");
    expect(result.content).toContain("Member UID:");
    expect(result.content).toContain("Status:");
    expect(result.content).toContain("Role:");
    expect(result.content).toContain("Joined via:");
      expect(result.hints.some((h) => h.includes("Team membership and access group membership are independent"))).toBe(true);
      expect(result.hints.some((h) => h.includes("Onboard mode PASS requires"))).toBe(true);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Team Membership")).toBeLessThan(result.content.indexOf("## Access Group Assignments"));
    expect(result.content.indexOf("## Access Group Assignments")).toBeLessThan(result.content.indexOf("## Verification Result"));
    expect(result.content.indexOf("## Verification Result")).toBeLessThan(result.content.indexOf("## Action Items"));
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation: StringLiteral — verify content not empty ──
    expect(result.content.length).toBeGreaterThan(50);
    // ── Mutation: ConditionalExpression — verify hint structure ──
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    // ── Mutation: ObjectLiteral — verify pagination structure ──
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
  });

  it("offboard success — member absent from team and all access groups", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({ members: [], pagination: { count: 0, next: null } });
      }
      if (u.includes("/access-groups/ag_001/members")) {
        return jsonResponse({ members: [] });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_001", name: "frontend-team", teamId: "team_xyz", projectCount: 3, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
        { team_id: "team_xyz", member_uid: "user_abc123", mode: "offboard" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Mode: offboard");
      expect(result.content).toContain("Verdict: PASS");
      expect(result.content).toContain("Status: ABSENT");
      expect(result.content).toContain("## Team Membership");
      expect(result.content).toContain("## Verification Result");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.length).toBe(4);
      expect(result.hints.some((h) => h.includes("Offboard mode PASS requires"))).toBe(true);

  });

  it("team not found — c1 returns 404", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: "Team not found", statusCode: 404 }), { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_nonexistent", member_uid: "user_abc123", mode: "onboard" },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("partial failure — c3 returns 500 for one access group", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_abc123", email: "alice@acme.com", username: "alice", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_001/members")) {
        return jsonResponse({ members: [{ uid: "user_abc123", email: "alice@acme.com", username: "alice", role: "MEMBER" }] });
      }
      if (u.includes("/access-groups/ag_002/members")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_001", name: "frontend-team", teamId: "team_xyz", projectCount: 3, createdAt: "2024-01-01T00:00:00Z" },
            { id: "ag_002", name: "platform-team", teamId: "team_xyz", projectCount: 5, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_xyz", member_uid: "user_abc123", mode: "onboard" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PARTIAL");
    expect(result.content).toContain("platform-team");
    expect(result.content).toContain("UNKNOWN");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("offboard failure — member present in team with groups still containing them", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_offboard", email: "bob@acme.com", username: "bob", role: "OWNER", joinedFrom: { origin: "link" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_001/members")) {
        return jsonResponse({ members: [{ uid: "user_offboard", email: "bob@acme.com", username: "bob", role: "ADMIN" }] });
      }
      if (u.includes("/access-groups/ag_002/members")) {
        return jsonResponse({ members: [] });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_001", name: "infra-team", teamId: "team_xyz", projectCount: 2, createdAt: "2024-01-01T00:00:00Z" },
            { id: "ag_002", name: "billing-team", teamId: "team_xyz", projectCount: 1, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_xyz", member_uid: "user_offboard", mode: "offboard" },
      makeCtx(),
    );

    // Offboard FAIL — member still present + in group
    expect(result.content).toContain("Mode: offboard");
    expect(result.content).toContain("Verdict: FAIL");
    expect(result.content).toContain("Status: PRESENT");
    expect(result.content).toContain("Role: OWNER");
    expect(result.content).toContain("Joined via: link");
    // Action items for offboard
    expect(result.content).toContain("REMOVE_FROM_TEAM");
    expect(result.content).toContain("REMOVE_FROM_GROUP: infra-team");
    // Should NOT have billing-team removal (member absent from it)
    expect(result.content).not.toContain("REMOVE_FROM_GROUP: billing-team");
    // Group membership map
    expect(result.content).toContain("infra-team");
    expect(result.content).toContain("billing-team");
    expect(result.content).toContain("PRESENT");
    expect(result.content).toContain("ABSENT");
    expect(result.content).toContain("ADMIN");
    // CSV fields
    expect(result.content).toContain("Group Name");
    expect(result.content).toContain("Member Status");
    expect(result.content).toContain("Role");
    expect(result.content).toContain("Group ID");
    expect(result.content).toContain("ag_001");
    expect(result.content).toContain("ag_002");
    // Hints
    expect(result.hints.some(h => h.includes("still active in the team"))).toBe(true);
    expect(result.hints.some(h => h.includes("team membership must be revoked"))).toBe(true);
    expect(result.hints.some(h => h.includes("access group(s) still contain the member"))).toBe(true);
    expect(result.hints.some(h => h.includes("infra-team"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("email-based member lookup (case insensitive)", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_email", email: "Alice@Acme.COM", username: "alice", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_001/members")) {
        return jsonResponse({ members: [{ uid: "user_email", email: "Alice@Acme.COM", username: "alice", role: "MEMBER" }] });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_001", name: "dev-team", teamId: "team_xyz", projectCount: 1, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_xyz", member_uid: "alice@acme.com", mode: "onboard" },
      makeCtx(),
    );

    // Should find by email case-insensitively
    expect(result.content).toContain("Status: PRESENT");
    expect(result.content).toContain("Verdict: PASS");
    expect(result.content).toContain("Role: MEMBER");
    expect(result.content).toContain("dev-team");
    expect(result.content).toContain("(none)");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("access_group_names filter narrows groups checked", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_abc", email: "alice@acme.com", username: "alice", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_001/members")) {
        return jsonResponse({ members: [{ uid: "user_abc", email: "alice@acme.com", username: "alice", role: "MEMBER" }] });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_001", name: "frontend-team", teamId: "team_xyz", projectCount: 3, createdAt: "2024-01-01T00:00:00Z" },
            { id: "ag_002", name: "backend-team", teamId: "team_xyz", projectCount: 5, createdAt: "2024-01-01T00:00:00Z" },
            { id: "ag_003", name: "ops-team", teamId: "team_xyz", projectCount: 2, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_xyz", member_uid: "user_abc", mode: "onboard", access_group_names: ["frontend-team"] },
      makeCtx(),
    );

    // Only frontend-team should be checked
    expect(result.content).toContain("Groups checked: 1");
    expect(result.content).toContain("frontend-team");
    expect(result.content).toContain("Verdict: PASS");
    // backend-team and ops-team should NOT appear in group assignments table
    expect(result.content).not.toContain("backend-team");
    expect(result.content).not.toContain("ops-team");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("no access groups → no groups to check message", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_solo", email: "solo@acme.com", username: "solo", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({ accessGroups: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_xyz", member_uid: "user_solo", mode: "onboard" },
      makeCtx(),
    );

    expect(result.content).toContain("(no access groups to check)");
    expect(result.content).toContain("Status: PRESENT");
    expect(result.content).toContain("Groups checked: 0");
    expect(result.content).toContain("Verdict: PASS");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("default mode is onboard when not specified", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_default", email: "def@acme.com", username: "def", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({ accessGroups: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_xyz", member_uid: "user_default" },
      makeCtx(),
    );

    // Default mode is onboard
    expect(result.content).toContain("Mode: onboard");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("throws when specified access_group_names don't match any groups", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [],
          pagination: { count: 0, next: null },
        });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_001", name: "existing-team", teamId: "team_xyz", projectCount: 3, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_xyz", member_uid: "user_abc", mode: "onboard", access_group_names: ["nonexistent-team"] },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("onboard with unknown membership status in some groups → PARTIAL verdict", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_abc", email: "alice@acme.com", username: "alice", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_ok/members")) {
        return jsonResponse({ members: [{ uid: "user_abc", email: "alice@acme.com", username: "alice", role: "MEMBER" }] });
      }
      if (u.includes("/access-groups/ag_fail/members")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_ok", name: "ok-team", teamId: "team_xyz", projectCount: 1, createdAt: "2024-01-01T00:00:00Z" },
            { id: "ag_fail", name: "fail-team", teamId: "team_xyz", projectCount: 1, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_xyz", member_uid: "user_abc", mode: "onboard" },
      makeCtx(),
    );

    expect(result.content).toContain("Verdict: PARTIAL");
    expect(result.content).toContain("UNKNOWN");
    expect(result.content).toContain("ok-team");
    expect(result.content).toContain("fail-team");
    // Action items should have UNKNOWN status
    expect(result.content).toContain("[UNKNOWN]");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("pagination — team members API with multiple pages", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/") && u.includes("until=")) {
        return jsonResponse({
          members: [{ uid: "user_page2", email: "page2@acme.com", username: "page2", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_page1", email: "page1@acme.com", username: "page1", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: 12345 },
        });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({ accessGroups: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "team_xyz", member_uid: "user_page2" },
      makeCtx(),
    );

    // Should find member from page 2
    expect(result.content).toContain("Status: PRESENT");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("kills StringLiteral mutations on all KV labels and section headers", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_str", email: "str@acme.com", username: "str", role: "ADMIN", joinedFrom: { origin: "link" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_str/members")) {
        return jsonResponse({ members: [{ uid: "user_str", email: "str@acme.com", username: "str", role: "ADMIN" }] });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({ accessGroups: [{ id: "ag_str", name: "str-team", teamId: "t", projectCount: 1, createdAt: "2024-01-01T00:00:00Z" }] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "t", member_uid: "user_str", mode: "onboard" }, makeCtx(),
    );

    // L150: context line format
    expect(result.content).toContain("Member access lifecycle check for user_str in team t | Mode: onboard");
    // L156: "Role: " label
    expect(result.content).toContain("Role: ADMIN");
    // L159: CSV headers
    expect(result.content).toContain("Group Name");
    expect(result.content).toContain("Member Status");
    expect(result.content).toContain("Group ID");
    // L162: member status values
    expect(result.content).toContain("PRESENT");
    // L163: role with ?? "-" fallback — ADMIN should appear
    expect(result.content).toContain("ADMIN");
    // L167: "Mode: " in verification section
    expect(result.content).toContain("Mode: onboard");
    // L168: "Verdict: " label
    expect(result.content).toContain("Verdict: PASS");
    // L169: "Groups Checked:" label
    expect(result.content).toContain("Groups Checked: 1");
    // L173: action items format "- ACTION: groupName [STATUS]"
    expect(result.content).toContain("(none)");
    // L192: hint content
    expect(result.content).toContain("## Team Membership");
    expect(result.content).toContain("## Access Group Assignments");
    expect(result.content).toContain("## Verification Result");
    expect(result.content).toContain("## Action Items");
    // L153: "Member UID:" label
    expect(result.content).toContain("Member UID: user_str");
    // L154: "Status:" label
    expect(result.content).toContain("Status: PRESENT");
    // L156: "Joined via:" label
    expect(result.content).toContain("Joined via: link");
    // Hint text
    expect(result.hints.some(h => h.includes("Team membership and access group membership are independent"))).toBe(true);
    expect(result.hints.some(h => h.includes("Access group role values"))).toBe(true);
    expect(result.hints.some(h => h.includes("Onboard mode PASS requires"))).toBe(true);
    expect(result.hints.some(h => h.includes("Offboard mode PASS requires"))).toBe(true);
    // Group data
    expect(result.content).toContain("str-team");
    expect(result.content).toContain("ag_str");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("kills ConditionalExpression/EqualityOperator mutations on offboard logic", async () => {
    // Member present in team, in 1 of 2 groups → offboard FAIL
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_off", email: "off@acme.com", username: "off", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_in/members")) {
        return jsonResponse({ members: [{ uid: "user_off", email: "off@acme.com", username: "off", role: "MEMBER" }] });
      }
      if (u.includes("/access-groups/ag_out/members")) {
        return jsonResponse({ members: [] });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_in", name: "in-group", teamId: "t", projectCount: 1, createdAt: "2024-01-01T00:00:00Z" },
            { id: "ag_out", name: "out-group", teamId: "t", projectCount: 1, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "t", member_uid: "user_off", mode: "offboard" }, makeCtx(),
    );

    // L124: offboard verdict logic — member PRESENT + in group → FAIL
    expect(result.content).toContain("Verdict: FAIL");
    expect(result.content).toContain("Mode: offboard");
    // L131: action items for offboard — REMOVE_FROM_TEAM
    expect(result.content).toContain("REMOVE_FROM_TEAM");
    // L133: REMOVE_FROM_GROUP for groups where isMember=true
    expect(result.content).toContain("REMOVE_FROM_GROUP: in-group");
    // Should NOT remove from out-group (member absent)
    expect(result.content).not.toContain("REMOVE_FROM_GROUP: out-group");
    // L162: group table shows PRESENT and ABSENT for different groups
    const inIdx = result.content.indexOf("in-group");
    const outIdx = result.content.indexOf("out-group");
    expect(inIdx).toBeGreaterThan(-1);
    expect(outIdx).toBeGreaterThan(-1);
    // L199: offboard hint about still active
    expect(result.hints.some(h => h.includes("still active in the team"))).toBe(true);
    // L205: offboard hint about groups still containing member
    expect(result.hints.some(h => h.includes("access group(s) still contain the member"))).toBe(true);
    expect(result.hints.some(h => h.includes("in-group"))).toBe(true);
    // L208: onboard missing groups hint should NOT fire
    expect(result.hints.some(h => h.includes("are missing the member — assignment may be incomplete"))).toBe(false);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("kills LogicalOperator/MethodExpression mutations on group filtering and role fallback", async () => {
    // Groups with filter — computeRelevantGroups with filterNames
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_filt", email: "filt@acme.com", username: "filt", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_match/members")) {
        return jsonResponse({ members: [{ uid: "user_filt", email: "filt@acme.com", username: "filt", role: null }] });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_match", name: "Match-Group", teamId: "t", projectCount: 1, createdAt: "2024-01-01T00:00:00Z" },
            { id: "ag_skip", name: "Skip-Group", teamId: "t", projectCount: 1, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
      { team_id: "t", member_uid: "user_filt", mode: "onboard", access_group_names: ["match-group"] }, makeCtx(),
    );

    // L70-72: filter by name case-insensitive — only Match-Group should show
    expect(result.content).toContain("Match-Group");
    expect(result.content).not.toContain("Skip-Group");
    expect(result.content).toContain("Groups checked: 1");
    // L93: role fallback ?? null → display as "-"
    expect(result.content).toContain("-");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("kills EqualityOperator mutation on member lookup (=== vs !==)", async () => {
    // Both uid and email match — ensure member is found
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [
            { uid: "user_exact", email: "exact@acme.com", username: "exact", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 },
            { uid: "user_other", email: "other@acme.com", username: "other", role: "ADMIN", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 },
          ],
          pagination: { count: 2, next: null },
        });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({ accessGroups: [] });
      }
      return new Response("Not Found", { status: 404 });
    });

    // Lookup by uid
    const result1 = await memberAccessLifecycleHandler(
      { team_id: "t", member_uid: "user_exact" }, makeCtx(),
    );
    expect(result1.content).toContain("Status: PRESENT");
    expect(result1.content).toContain("Role: MEMBER");
    expect(result1.content).not.toContain("ADMIN");

    // Lookup miss
    const result2 = await memberAccessLifecycleHandler(
      { team_id: "t", member_uid: "user_nonexistent" }, makeCtx(),
    );
    expect(result2.content).toContain("Status: ABSENT");
  });

  it("edge case — member in team but absent from all access groups during onboard", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/teams/")) {
        return jsonResponse({
          members: [{ uid: "user_abc123", email: "alice@acme.com", username: "alice", role: "MEMBER", joinedFrom: { origin: "invite" }, createdAt: 1700000000000 }],
          pagination: { count: 1, next: null },
        });
      }
      if (u.includes("/access-groups/ag_001/members")) {
        return jsonResponse({ members: [] });
      }
      if (u.includes("/access-groups/ag_002/members")) {
        return jsonResponse({ members: [] });
      }
      if (u.includes("/access-groups")) {
        return jsonResponse({
          accessGroups: [
            { id: "ag_001", name: "frontend-team", teamId: "team_xyz", projectCount: 3, createdAt: "2024-01-01T00:00:00Z" },
            { id: "ag_002", name: "platform-team", teamId: "team_xyz", projectCount: 5, createdAt: "2024-01-01T00:00:00Z" },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await memberAccessLifecycleHandler(
        { team_id: "team_xyz", member_uid: "user_abc123", mode: "onboard" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("FAIL");
      expect(result.content).toContain("PRESENT");
      expect(result.content).toContain("ADD_TO_GROUP: frontend-team");
      expect(result.content).toContain("ADD_TO_GROUP: platform-team");
      expect(Array.isArray(result.hints)).toBe(true);
      const hasGroupHint = result.hints.some(h => h.includes("frontend-team") || h.includes("platform-team"));
      expect(hasGroupHint).toBe(true);

  });
});
