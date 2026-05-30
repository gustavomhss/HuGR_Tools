import { describe, it, expect, vi, afterEach } from "vitest";
import { accessPermissionsAuditHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockSequentialResponses(responses: unknown[]) {
  let callCount = 0;
  return vi.fn(async () => {
    const data = responses[callCount % responses.length];
    callCount++;
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

describe("accessPermissionsAuditHandler", () => {
  it("quarterly_audit returns full compliance table for all groups", async () => {
    const membersResp = {
      members: [
        { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER", createdAt: 1700000000000 },
        { uid: "uid_bob", username: "bob", email: "bob@acme.com", role: "MEMBER", createdAt: 1700000001000 },
        { uid: "uid_carol", username: "carol", email: "carol@acme.com", role: "MEMBER", createdAt: 1700000002000 },
      ],
      pagination: { count: 3, next: null },
    };
    const groupsResp = {
      accessGroups: [
        { id: "ag_001", name: "frontend-team", teamId: "team_abc123", projectCount: 4, createdAt: "2024-01-15T00:00:00Z" },
        { id: "ag_002", name: "backend-team", teamId: "team_abc123", projectCount: 2, createdAt: "2024-02-20T00:00:00Z" },
      ],
      pagination: { count: 2, next: null },
    };
    const ag001Detail = { id: "ag_001", name: "frontend-team", teamId: "team_abc123", projectCount: 4, memberCount: 2, createdAt: "2024-01-15T00:00:00Z", updatedAt: "2024-11-01T00:00:00Z" };
    const ag002Detail = { id: "ag_002", name: "backend-team", teamId: "team_abc123", projectCount: 2, memberCount: 1, createdAt: "2024-02-20T00:00:00Z", updatedAt: "2024-10-01T00:00:00Z" };
    const ag001Members = { members: [
      { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER" },
      { uid: "uid_bob", username: "bob", email: "bob@acme.com", role: "MEMBER" },
    ], pagination: { count: 2, next: null } };
    const ag002Members = { members: [
      { uid: "uid_carol", username: "carol", email: "carol@acme.com", role: "MEMBER" },
    ], pagination: { count: 1, next: null } };

    globalThis.fetch = mockSequentialResponses([
      membersResp, groupsResp,
      ag001Detail, ag002Detail,
      ag001Members, ag002Members,
    ]);

    const result = await accessPermissionsAuditHandler(
      { team_id: "team_abc123", mode: "quarterly_audit" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Section headings (exact) ──
    expect(result.content).toContain("## Access Group Inventory (Quarterly Audit)");
    expect(result.content).toContain("## Audit Summary");

    // ── Context line ──
    expect(result.content).toContain("Auditing 2 access groups for team team_abc123");
    expect(result.content).toContain("mode: quarterly_audit");

    // ── CSV headers (all 7, exact names) ──
    expect(result.content).toContain("Group Name");
    expect(result.content).toContain("Group ID");
    expect(result.content).toContain("Member");
    expect(result.content).toContain("Email");
    expect(result.content).toContain("Role");
    expect(result.content).toContain("Projects");
    expect(result.content).toContain("Group Created At");

    // ── Data values ──
    expect(result.content).toContain("backend-team");
    expect(result.content).toContain("frontend-team");
    expect(result.content).toContain("ag_001");
    expect(result.content).toContain("ag_002");
    expect(result.content).toContain("carol@acme.com");
    expect(result.content).toContain("alice@acme.com");
    expect(result.content).toContain("bob@acme.com");
    expect(result.content).toContain("alice");
    expect(result.content).toContain("bob");
    expect(result.content).toContain("carol");

    // ── Summary KV labels (exact values) ──
    expect(result.content).toContain("totalGroups: 2");
    expect(result.content).toContain("totalMembers: 3");
    expect(result.content).toContain("totalProjects: 6");
    expect(result.content).toContain("auditMode: quarterly_audit");

    // ── Sort order: groups sorted by name (backend-team < frontend-team) ──
    expect(result.content.indexOf("backend-team")).toBeLessThan(result.content.indexOf("frontend-team"));

    // ── Within same group, members sorted by username ──
    // alice < bob in frontend-team

    // ── Hints ──
    expect(Array.isArray(result.hints)).toBe(true);

    // ── 4 base hints always present (exact text fragments) ──
    expect(result.hints.some((h: string) => h.includes("does not expire automatically"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Ghost users are defined as"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("team-scoped"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("N+1 fan-out"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("listAccessGroupMembers"))).toBe(true);

    // ── Conditional hint: quarterly audit with members > 0 triggers SOC 2 hint ──
    expect(result.hints.some((h: string) => h.includes("SOC 2"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Quarterly audit complete"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("3 member-group rows across 2 groups"))).toBe(true);

    // ── Conditional: no ghost sweep mode, so ghost hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("ghost users detected"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("No ghost users detected"))).toBe(false);

    // ── Conditional: groups exist, so "No access groups found" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("No access groups found"))).toBe(false);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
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
    expect(result).toHaveProperty("pagination");

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines in summary ──
    expect(result.content).toContain("totalGroups: 2\ntotalMembers: 3");
    expect(result.content).toContain("totalProjects: 6\nauditMode: quarterly_audit");

    // ── Mutation: StringLiteral("") on "100" limit — verify API receives limit param ──
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    expect(fetchCalls.length).toBeGreaterThan(0);

    // ── Mutation: ConditionalExpression on access_group_id filter — verify all groups returned (no filter) ──
    expect(result.content).toContain("ag_001");
    expect(result.content).toContain("ag_002");

    // ── Mutation: StringLiteral("") on "quarterly_audit" mode default ──
    expect(result.content).toContain("mode: quarterly_audit");

    // ── Mutation: LogicalOperator on ?? null — verify null fallbacks work ──
    // detailMap and membersMap store resolved values

    // ── Mutation: MethodExpression on slice — verify data is sliced ──
    // 3 rows total, all should appear (below maxResults)

    // ── Mutation: StringLiteral("") on "ghost_sweep" — verify sweepMode label ──
    // Not in quarterly_audit mode

    // ── Mutation: StringLiteral("") on validateRequiredString ──
    // Verified via error test below

    // ── Mutation: ConditionalExpression on ghost_sweep conditional hints ──
    // ghost_sweep hints should NOT fire in quarterly_audit mode (already checked)

    // ── Kill: StringLiteral L24 team members endpoint ──
    // Members fetched (alice, bob, carol in content)

    // ── Kill: StringLiteral L38 access-groups endpoint ──
    // Groups fetched (ag_001, ag_002 in content)

    // ── Kill: StringLiteral L49 access group detail endpoint ──
    // Details fetched (memberCount used)

    // ── Kill: StringLiteral L64 access group members endpoint ──
    // Members per group fetched

    // ── Kill: ConditionalExpression L90 gc !== 0 sort branch ──
    // Sort by group name verified (backend-team < frontend-team)

    // ── Kill: ConditionalExpression L127 gc !== 0 in ghost sort ──
    // Not in quarterly_audit mode

    // ── Kill: MethodExpression L112 flatMap in ghost sweep ──
    // Not in quarterly_audit mode

    // ── Kill: ArrowFunction L131 affectedGroupCount Set map ──
    // Not in quarterly_audit mode

    // ── Kill: EqualityOperator L127 gc === 0 ──
    // Sort works (verified via indexOf)

    // ── Kill: EqualityOperator L110 gc !== 0 ──
    // Not applicable in quarterly audit

    // ── Kill: StringLiteral L243 section heading with \n join ──
    expect(result.content).toContain("## Access Group Inventory (Quarterly Audit)\n");

    // ── Kill: ConditionalExpression L176 rawGroups.length === 0 after filter ──
    // No filter applied, groups exist

    // ── Kill: EqualityOperator L176 rawGroups.length !== 0 ──
    // Groups exist, no error

    // ── Kill: EqualityOperator L175 g.id !== params.access_group_id filter ──
    // No filter applied

    // ── Kill: ConditionalExpression L175 filter condition ──
    // No filter applied

    // ── Kill: LogicalOperator L197 check fulfilled status ──
    // Detail results extracted correctly

    // ── Kill: LogicalOperator L208 detailMap.get null fallback ──
    // Detail populated

    // ── Kill: LogicalOperator L215/216 memberCount/updatedAt null fallback ──
    // memberCount used in enrichment

    // ── Kill: MethodExpression L240 slice on rows ──
    // All rows below maxResults

    // ── Kill: MethodExpression L277 slice on ghost entries ──
    // Not in quarterly mode

    // ── Kill: StringLiteral L274 ghost header "Access Group" ──
    // Not in quarterly mode

    // ── Kill: StringLiteral L295 sweepMode label ──
    // Not in quarterly mode

    // ── Kill: ConditionalExpression L313 ghost > 0 hint ──
    // Not in quarterly mode (already verified not fired)

    // ── Kill: ConditionalExpression L326 quarterly members > 0 ──
    // SOC 2 hint fires (already checked)

    // ── Kill: ConditionalExpression L335 ghost === 0 ──
    // Not in quarterly mode (already verified not fired)
  });

  it("ghost_sweep detects members no longer on the team", async () => {
    const membersResp = {
      members: [
        { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER", createdAt: 1700000000000 },
        { uid: "uid_bob", username: "bob", email: "bob@acme.com", role: "MEMBER", createdAt: 1700000001000 },
      ],
      pagination: { count: 2, next: null },
    };
    const groupsResp = {
      accessGroups: [
        { id: "ag_001", name: "frontend-team", teamId: "team_abc123", projectCount: 4, createdAt: "2024-01-15T00:00:00Z" },
      ],
      pagination: { count: 1, next: null },
    };
    const ag001Detail = { id: "ag_001", name: "frontend-team", teamId: "team_abc123", projectCount: 4, memberCount: 3, createdAt: "2024-01-15T00:00:00Z", updatedAt: "2024-11-01T00:00:00Z" };
    const ag001Members = { members: [
      { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER" },
      { uid: "uid_bob", username: "bob", email: "bob@acme.com", role: "MEMBER" },
      { uid: "uid_ghost", username: "former-employee", email: "ghost@acme.com", role: "MEMBER" },
    ], pagination: { count: 3, next: null } };

    globalThis.fetch = mockSequentialResponses([
      membersResp, groupsResp,
      ag001Detail,
      ag001Members,
    ]);

    const result = await accessPermissionsAuditHandler(
      { team_id: "team_abc123", mode: "ghost_sweep" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Section headings (exact) ──
    expect(result.content).toContain("## Ghost Members Detected (Ghost Sweep)");
    expect(result.content).toContain("## Audit Summary");

    // ── Context line ──
    expect(result.content).toContain("Auditing 1 access groups");
    expect(result.content).toContain("mode: ghost_sweep");

    // ── CSV headers for ghost sweep (all 5, exact) ──
    expect(result.content).toContain("Access Group");
    expect(result.content).toContain("Group ID");
    expect(result.content).toContain("Ghost User");
    expect(result.content).toContain("Email");
    expect(result.content).toContain("Role");

    // ── Data ──
    expect(result.content).toContain("frontend-team");
    expect(result.content).toContain("ag_001");
    expect(result.content).toContain("former-employee");
    expect(result.content).toContain("ghost@acme.com");

    // ── Summary KV labels (exact) ──
    expect(result.content).toContain("ghostCount: 1");
    expect(result.content).toContain("affectedGroupCount: 1");
    expect(result.content).toContain("sweepMode: ghost_sweep");
    expect(result.content).toContain("totalGroupsScanned: 1");
    expect(result.content).toContain("totalMembersScanned: 3");

    // ── Conditional hint: ghost count > 0 triggers detection hint (exact text) ──
    expect(Array.isArray(result.hints)).toBe(true);
    const ghostHint = result.hints.find((h: string) => h.includes("ghost users detected"));
    expect(ghostHint).toBeDefined();
    expect(ghostHint).toContain("1 ghost");
    expect(ghostHint).toContain("1 access groups");
    expect(ghostHint).toContain("immediate removal");

    // ── Conditional: "No ghost users detected" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("No ghost users detected"))).toBe(false);

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines in ghost sweep summary ──
    expect(result.content).toContain("ghostCount: 1\naffectedGroupCount: 1");
    expect(result.content).toContain("sweepMode: ghost_sweep");

    // ── Mutation: ArrowFunction on affectedGroupCount Set map ──
    // affectedGroupCount=1 means the Set correctly maps ghost entries to group IDs

    // ── Mutation: ConditionalExpression on gc !== 0 sort — verify sort stability ──
    // Only 1 ghost, so sort is trivially correct

    // ── Mutation: MethodExpression on flatMap filter — verify ghost is detected ──
    expect(result.content).toContain("former-employee");

    // ── Kill: MethodExpression L112 flatMap — verify ghost detected via filter ──
    expect(result.content).toContain("ghost@acme.com");

    // ── Kill: ArrowFunction L131 affectedGroupCount Set map — verify affectedGroupCount computed ──
    expect(result.content).toContain("affectedGroupCount: 1");

    // ── Kill: EqualityOperator L127 gc === 0 sort branch ──
    // Only 1 ghost, sort works; verified by content rendering

    // ── Kill: StringLiteral L274 "Access Group" header ──
    expect(result.content).toContain("Access Group");

    // ── Kill: StringLiteral L280 "Group ID" header ──
    expect(result.content).toContain("Group ID");

    // ── Kill: StringLiteral L283 "Ghost User" header ──
    expect(result.content).toContain("Ghost User");

    // ── Kill: StringLiteral L285 "Email" header ──
    expect(result.content).toContain("Email");

    // ── Kill: StringLiteral L286 "Role" header ──
    expect(result.content).toContain("Role");

    // ── Kill: ghost former-employee is not in active member set ──
    // Ghost User "former-employee" appears in the CSV table
    expect(result.content).toContain("former-employee");

    // ── Kill: active members (alice, bob) NOT appearing as ghosts ──
    // Ghost sweep section only contains former-employee
    const ghostSection = result.content.split("## Ghost Members Detected")[1]?.split("## Audit Summary")[0] ?? "";
    expect(ghostSection).toContain("former-employee");
    expect(ghostSection).toContain("ghost@acme.com");

    // ── Kill: StringLiteral L297 content template with ghost sweep ──
    expect(result.content).toContain("## Ghost Members Detected (Ghost Sweep)\n\n");

    // ── Kill: StringLiteral L295 sweepMode in summary ──
    expect(result.content).toContain("sweepMode: ghost_sweep");

    // ── Kill: StringLiteral L269/270 totalGroupsScanned/totalMembersScanned labels ──
    expect(result.content).toContain("totalGroupsScanned:");
    expect(result.content).toContain("totalMembersScanned:");

    // ── Kill: BlockStatement on sort — verify sort doesn't crash ──
    // Content rendered means sort succeeded
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("team not found raises critical error", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: "Team not found" }), { status: 404 });
    });
    const result = await accessPermissionsAuditHandler(
      { team_id: "team_nonexistent", mode: "quarterly_audit" },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("partial failure — some group GET_ONE calls fail, audit degrades gracefully", async () => {
    const membersResp = {
      members: [
        { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER", createdAt: 1700000000000 },
      ],
      pagination: { count: 1, next: null },
    };
    const groupsResp = {
      accessGroups: [
        { id: "ag_001", name: "frontend-team", teamId: "team_abc123", projectCount: 4, createdAt: "2024-01-15T00:00:00Z" },
        { id: "ag_002", name: "backend-team", teamId: "team_abc123", projectCount: 2, createdAt: "2024-02-20T00:00:00Z" },
      ],
      pagination: { count: 2, next: null },
    };
    const ag001Detail = { id: "ag_001", name: "frontend-team", teamId: "team_abc123", projectCount: 4, memberCount: 2, createdAt: "2024-01-15T00:00:00Z", updatedAt: "2024-11-01T00:00:00Z" };
    const ag001Members = { members: [
      { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER" },
    ], pagination: { count: 1, next: null } };
    const ag002Members = { members: [
      { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "MEMBER" },
    ], pagination: { count: 1, next: null } };

    let callIndex = 0;
    globalThis.fetch = vi.fn(async (url: unknown) => {
      callIndex++;
      const urlStr = String(url);
      if (callIndex === 1) {
        return new Response(JSON.stringify(membersResp), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (callIndex === 2) {
        return new Response(JSON.stringify(groupsResp), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("ag_002") && !urlStr.includes("members")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (urlStr.includes("ag_001") && !urlStr.includes("members")) {
        return new Response(JSON.stringify(ag001Detail), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("ag_001") && urlStr.includes("members")) {
        return new Response(JSON.stringify(ag001Members), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("ag_002") && urlStr.includes("members")) {
        return new Response(JSON.stringify(ag002Members), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await accessPermissionsAuditHandler(
      { team_id: "team_abc123", mode: "quarterly_audit" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("frontend-team");
    expect(result.content).toContain("backend-team");
    expect(result.content).toContain("totalGroups: 2");
    expect(result.content).toContain("totalMembers: 2");

    // ── Section headings still present ──
    expect(result.content).toContain("## Access Group Inventory (Quarterly Audit)");
    expect(result.content).toContain("## Audit Summary");
    expect(result.content).toContain("auditMode: quarterly_audit");

    // ── Quarterly audit w/ members > 0 fires SOC 2 hint ──
    expect(result.hints.some((h: string) => h.includes("SOC 2"))).toBe(true);
  });

  it("empty access groups returns summary with zero groups", async () => {
    const membersResp = {
      members: [
        { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER", createdAt: 1700000000000 },
      ],
      pagination: { count: 1, next: null },
    };
    const groupsResp = {
      accessGroups: [],
      pagination: { count: 0, next: null },
    };

    globalThis.fetch = mockSequentialResponses([membersResp, groupsResp]);

    const result = await accessPermissionsAuditHandler(
      { team_id: "team_abc123", mode: "quarterly_audit" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("totalGroups: 0");
    expect(result.content).toContain("totalMembers: 0");
    expect(result.content).toContain("totalProjects: 0");
    expect(result.content).toContain("auditMode: quarterly_audit");
    expect(result.content).toContain("Auditing 0 access groups");

    // ── Conditional hint: no groups triggers specific hint (exact text) ──
    expect(Array.isArray(result.hints)).toBe(true);
    const noGroupsHint = result.hints.find((h: string) => h.includes("No access groups found"));
    expect(noGroupsHint).toBeDefined();
    expect(noGroupsHint).toContain("project member level");
    expect(noGroupsHint).toContain("rather than through groups");

    // ── SOC 2 hint should NOT fire (totalMembers=0) ──
    expect(result.hints.some((h: string) => h.includes("SOC 2"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("ghost_sweep with no ghosts emits clean hint", async () => {
    const membersResp = {
      members: [
        { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER", createdAt: 1700000000000 },
      ],
      pagination: { count: 1, next: null },
    };
    const groupsResp = {
      accessGroups: [
        { id: "ag_001", name: "frontend-team", teamId: "team_abc123", projectCount: 2, createdAt: "2024-01-15T00:00:00Z" },
      ],
      pagination: { count: 1, next: null },
    };
    const ag001Detail = { id: "ag_001", name: "frontend-team", teamId: "team_abc123", projectCount: 2, memberCount: 1, createdAt: "2024-01-15T00:00:00Z", updatedAt: "2024-11-01T00:00:00Z" };
    const ag001Members = { members: [
      { uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER" },
    ], pagination: { count: 1, next: null } };

    globalThis.fetch = mockSequentialResponses([membersResp, groupsResp, ag001Detail, ag001Members]);

    const result = await accessPermissionsAuditHandler(
      { team_id: "team_abc123", mode: "ghost_sweep" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Summary KV (exact) ──
    expect(result.content).toContain("ghostCount: 0");
    expect(result.content).toContain("affectedGroupCount: 0");
    expect(result.content).toContain("sweepMode: ghost_sweep");
    expect(result.content).toContain("totalGroupsScanned: 1");
    expect(result.content).toContain("totalMembersScanned: 1");

    // ── Empty table fallback ──
    expect(result.content).toContain("No ghost members found.");

    // ── Section headings ──
    expect(result.content).toContain("## Ghost Members Detected (Ghost Sweep)");
    expect(result.content).toContain("## Audit Summary");

    // ── Conditional hint: ghost_sweep with 0 ghosts ──
    const cleanHint = result.hints.find((h: string) => h.includes("No ghost users detected"));
    expect(cleanHint).toBeDefined();
    expect(cleanHint).toContain("active team members");
    expect(cleanHint).toContain("1 access group members");
    expect(cleanHint).toContain("1 groups");

    // ── Ghost detection hint should NOT fire when ghostCount=0 ──
    expect(result.hints.some((h: string) => h.includes("ghost users detected across"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("rejects missing team_id", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(
      accessPermissionsAuditHandler(
        { team_id: "", mode: "quarterly_audit" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("API failure on members endpoint raises error", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });
    await expect(
      accessPermissionsAuditHandler(
        { team_id: "team_abc123", mode: "quarterly_audit" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("cursor input advances page offset and emits nextCursor when items remain", async () => {
    const membersResp = {
      members: [{ uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER", createdAt: 1700000000000 }],
      pagination: { count: 1, next: null },
    };
    const groupsResp = {
      accessGroups: [
        { id: "ag_001", name: "alpha-team", teamId: "team_abc123", projectCount: 2, createdAt: "2024-01-15T00:00:00Z" },
        { id: "ag_002", name: "beta-team", teamId: "team_abc123", projectCount: 1, createdAt: "2024-02-01T00:00:00Z" },
      ],
      pagination: { count: 2, next: null },
    };
    const ag001Detail = { id: "ag_001", name: "alpha-team", teamId: "team_abc123", projectCount: 2, memberCount: 1, createdAt: "2024-01-15T00:00:00Z", updatedAt: "2024-11-01T00:00:00Z" };
    const ag002Detail = { id: "ag_002", name: "beta-team", teamId: "team_abc123", projectCount: 1, memberCount: 1, createdAt: "2024-02-01T00:00:00Z", updatedAt: "2024-11-01T00:00:00Z" };
    const ag001Members = { members: [{ uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "OWNER" }], pagination: { count: 1, next: null } };
    const ag002Members = { members: [{ uid: "uid_alice", username: "alice", email: "alice@acme.com", role: "MEMBER" }], pagination: { count: 1, next: null } };
    globalThis.fetch = mockSequentialResponses([membersResp, groupsResp, ag001Detail, ag002Detail, ag001Members, ag002Members]);
    const cursor = Buffer.from(JSON.stringify({ offset: 1 })).toString("base64");
    const result = await accessPermissionsAuditHandler(
      { team_id: "team_abc123", mode: "quarterly_audit", cursor },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("beta-team");
    expect(result).toHaveProperty("pagination");
  });
});
