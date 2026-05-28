import { describe, it, expect, vi, afterEach } from "vitest";
import { memberTeamReadinessHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}

// ─── Shared fixtures ──────────────────────────────────────────────

const ORG = { id: "123", slug: "my-org", name: "My Organization", status: { id: "active", name: "active" }, features: [], dateCreated: "2023-01-01T00:00:00.000Z" };
const TEAM_BACKEND = { id: "t1", slug: "backend", name: "Backend Team", isMember: false, dateCreated: "2023-01-01T00:00:00.000Z", memberCount: 8 };

function makeMember(overrides: Partial<{ id: string; email: string; role: string; pending: boolean; teamRoles: Array<{ teamSlug?: string; slug?: string; role: string }> }> = {}) {
  return {
    id: "m1", email: "dev@company.com", role: "member", pending: false,
    dateCreated: "2024-01-15T00:00:00.000Z", teamRoles: [],
    ...overrides,
  };
}

function setupFetch(opts: { c1?: unknown; c2: unknown; c3: unknown; c4: unknown }) {
  globalThis.fetch = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes("/teams/") && u.includes("/members/")) {
      if (opts.c4 === "error") return new Response("Internal Server Error", { status: 500 });
      return json(opts.c4);
    }
    if (u.includes("/members/")) return json(opts.c2);
    if (u.includes("/teams/")) return json(opts.c3);
    if (opts.c1 === "error") return new Response("Not Found", { status: 404 });
    return json(opts.c1 ?? ORG);
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("memberTeamReadinessHandler", () => {
  // ─── Validation errors ─────────────────────────────────────────

  it("throws on missing organization_slug", async () => {
    await expect(
      memberTeamReadinessHandler({ team_slug: "backend", member_email: "a@co.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on missing team_slug", async () => {
    await expect(
      memberTeamReadinessHandler({ organization_slug: "my-org", member_email: "a@co.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on missing member_email", async () => {
    await expect(
      memberTeamReadinessHandler({ organization_slug: "my-org", team_slug: "backend" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on null params", async () => {
    await expect(memberTeamReadinessHandler(null, makeCtx())).rejects.toThrow();
  });

  // ─── API failures ──────────────────────────────────────────────

  it("throws when organization is not found", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Organization not found", { status: 404 }));
    await expect(
      memberTeamReadinessHandler({ organization_slug: "nonexistent-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws when members endpoint fails", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/members/") && !u.includes("/teams/")) return new Response("Error", { status: 500 });
      if (u.includes("/teams/")) return json(TEAM_BACKEND);
      return json(ORG);
    });
    await expect(
      memberTeamReadinessHandler({ organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws when team endpoint fails", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/teams/") && u.includes("/members/")) return json([]);
      if (u.includes("/teams/")) return new Response("Error", { status: 500 });
      if (u.includes("/members/")) return json([makeMember()]);
      return json(ORG);
    });
    await expect(
      memberTeamReadinessHandler({ organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws noDataError when member not found in org", async () => {
    setupFetch({ c2: [makeMember({ email: "other@co.com" })], c3: TEAM_BACKEND, c4: [] });
    await expect(
      memberTeamReadinessHandler({ organization_slug: "my-org", team_slug: "backend", member_email: "notfound@co.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── GO verdict: active member not on team ─────────────────────

  it("returns GO verdict for active member not yet on target team", async () => {
    setupFetch({ c2: [makeMember({ email: "newdev@co.com", teamRoles: [] })], c3: TEAM_BACKEND, c4: [{ id: "m2", email: "existing@co.com", role: "member" }] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "newdev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("Verdict: GO");
    expect(result.content).toContain("Ready: true");
    expect(result.content).toContain("Blockers: 0");
    expect(result.content).toContain("newdev@co.com");
    expect(result.content).toContain("Backend Team");
  });

  // ─── NO-GO: pending invitation ─────────────────────────────────

  it("returns NO-GO verdict when member invite is pending", async () => {
    setupFetch({ c2: [makeMember({ email: "newhire@co.com", pending: true })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "newhire@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("Verdict: NO-GO");
    expect(result.content).toContain("Ready: false");
    expect(result.content).toContain("Blockers: 1");
    expect(result.content).toContain("invitation must be accepted before team assignment");
    expect(result.content).toContain("Pending");
    expect(result.content).toContain("true");
  });

  // ─── NO-GO: already on team (via teamMembers c4) ──────────────

  it("returns NO-GO when member is found in teamMembers by id", async () => {
    setupFetch({
      c2: [makeMember({ id: "m1", email: "dev@co.com", teamRoles: [] })],
      c3: TEAM_BACKEND,
      c4: [{ id: "m1", email: "dev@co.com", role: "member" }],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("Verdict: NO-GO");
    expect(result.content).toContain("already assigned to team backend");
  });

  it("returns NO-GO when member is found in teamMembers by email (case-insensitive)", async () => {
    setupFetch({
      c2: [makeMember({ id: "m1", email: "Dev@Co.Com", teamRoles: [] })],
      c3: TEAM_BACKEND,
      c4: [{ id: "m99", email: "dev@co.com", role: "member" }],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "Dev@Co.Com" }, makeCtx(),
    );

    expect(result.content).toContain("NO-GO");
    expect(result.content).toContain("already assigned to team backend");
  });

  // ─── NO-GO: already on team (via teamRoles fallback) ───────────

  it("returns NO-GO via teamRoles fallback when c4 is null", async () => {
    setupFetch({
      c2: [makeMember({ email: "dev@co.com", teamRoles: [{ teamSlug: "backend", role: "contributor" }] })],
      c3: TEAM_BACKEND,
      c4: "error",
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("NO-GO");
    expect(result.content).toContain("already assigned to team backend");
  });

  it("falls back to slug when teamSlug is undefined", async () => {
    setupFetch({
      c2: [makeMember({ email: "dev@co.com", teamRoles: [{ slug: "backend", role: "contributor" } as never] })],
      c3: TEAM_BACKEND,
      c4: "error",
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("NO-GO");
  });

  // ─── Both blockers (pending + already member) ──────────────────

  it("shows both blockers when member is pending AND already on team", async () => {
    setupFetch({
      c2: [makeMember({ email: "dev@co.com", pending: true, teamRoles: [] })],
      c3: TEAM_BACKEND,
      c4: [{ id: "m1", email: "dev@co.com", role: "member" }],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("NO-GO");
    expect(result.content).toContain("Blockers: 2");
    expect(result.content).toContain("invitation must be accepted");
    expect(result.content).toContain("already assigned to team backend");
  });

  // ─── Section headers ───────────────────────────────────────────

  it("output contains all 4 section headers", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("## Readiness Verdict");
    expect(result.content).toContain("## Member Profile");
    expect(result.content).toContain("## Target Team Details");
    expect(result.content).toContain("## Blockers");
  });

  // ─── Verdict KV labels ─────────────────────────────────────────

  it("verdict section contains all 3 KV labels", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("Verdict: GO");
    expect(result.content).toContain("Ready: true");
    expect(result.content).toContain("Blockers: 0");
  });

  // ─── Member profile CSV headers ────────────────────────────────

  it("member profile table has correct CSV headers", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com", role: "admin" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("Email");
    expect(result.content).toContain("Org Role");
    expect(result.content).toContain("Pending");
    expect(result.content).toContain("Current Teams");
    expect(result.content).toContain("admin");
    expect(result.content).toContain("none");
  });

  // ─── Team details KV labels ────────────────────────────────────

  it("team details section has correct KV labels", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("Team: Backend Team");
    expect(result.content).toContain("Slug: backend");
    expect(result.content).toContain("Members: 8");
  });

  // ─── Blockers section ──────────────────────────────────────────

  it("shows 'None' in blockers section when no blockers", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("## Blockers\nNone");
  });

  it("shows bullet-point blockers when present", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com", pending: true })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("- Member invite pending");
  });

  // ─── Context line ──────────────────────────────────────────────

  it("context line has correct format", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("Readiness check: dev@co.com");
    expect(result.content).toContain("team/backend");
    expect(result.content).toContain("org/my-org");
  });

  // ─── Static hints ──────────────────────────────────────────────

  it("always includes all 3 static hints", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Member.pending = true means the invitation email has not been accepted"))).toBe(true);
    expect(result.hints.some(h => h.includes("teamRoles array reflects the member's current team assignments"))).toBe(true);
    expect(result.hints.some(h => h.includes("Team.isMember on the Team GET_ONE response reflects the requesting API token holder's membership"))).toBe(true);
  });

  // ─── Conditional hints ─────────────────────────────────────────

  it("pending hint fires with email and team slug", async () => {
    setupFetch({ c2: [makeMember({ email: "newhire@co.com", pending: true })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "newhire@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("newhire@co.com") && h.includes("not accepted their invitation"))).toBe(true);
    expect(result.hints.some(h => h.includes("re-send the invite"))).toBe(true);
  });

  it("pending hint does NOT fire for active member", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com", pending: false })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("not accepted their invitation"))).toBe(false);
  });

  it("already-member hint fires with email and team slug", async () => {
    setupFetch({
      c2: [makeMember({ email: "dev@co.com", teamRoles: [{ teamSlug: "backend", role: "contributor" }] })],
      c3: TEAM_BACKEND,
      c4: [{ id: "m1", email: "dev@co.com", role: "member" }],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("dev@co.com") && h.includes("already on team backend"))).toBe(true);
    expect(result.hints.some(h => h.includes("no provisioning action is needed"))).toBe(true);
  });

  it("no team assignments hint fires when teamRoles is empty", async () => {
    setupFetch({ c2: [makeMember({ email: "newdev@co.com", teamRoles: [] })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "newdev@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("newdev@co.com") && h.includes("no existing team assignments"))).toBe(true);
    expect(result.hints.some(h => h.includes("first team membership"))).toBe(true);
  });

  it("no team assignments hint does NOT fire when member has teams", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com", teamRoles: [{ teamSlug: "frontend", role: "contributor" }] })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("first team membership"))).toBe(false);
  });

  // ─── Large team hint ───────────────────────────────────────────

  it("large team hint fires when memberCount > 50", async () => {
    const largeTeam = { ...TEAM_BACKEND, memberCount: 55 };
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: largeTeam, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("55 members"))).toBe(true);
    expect(result.hints.some(h => h.includes("confirm this is the intended target team"))).toBe(true);
    expect(result.content).toContain("Members: 55");
  });

  it("large team hint does NOT fire when memberCount <= 50", async () => {
    const normalTeam = { ...TEAM_BACKEND, memberCount: 50 };
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: normalTeam, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("50 members"))).toBe(false);
  });

  // ─── Degraded hint ─────────────────────────────────────────────

  it("degraded hint fires when c4 fails", async () => {
    setupFetch({
      c2: [makeMember({ email: "dev@co.com", teamRoles: [{ teamSlug: "frontend", role: "contributor" }] })],
      c3: TEAM_BACKEND,
      c4: "error",
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Partial data: TeamMembers API(s) unavailable"))).toBe(true);
  });

  it("degraded hint does NOT fire when all endpoints succeed", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Partial data"))).toBe(false);
  });

  // ─── Email case-insensitive search ─────────────────────────────

  it("filterTargetMember matches case-insensitively", async () => {
    setupFetch({ c2: [makeMember({ email: "Dev@Company.COM" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@company.com" }, makeCtx(),
    );

    expect(result.content).toContain("GO");
    expect(result.content).toContain("Dev@Company.COM");
  });

  // ─── Existing team slugs shown in profile ──────────────────────

  it("existing team slugs are shown in member profile as comma-separated", async () => {
    setupFetch({
      c2: [makeMember({ email: "dev@co.com", teamRoles: [{ teamSlug: "frontend", role: "c" }, { teamSlug: "infra", role: "c" }] })],
      c3: TEAM_BACKEND,
      c4: [],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("frontend");
    expect(result.content).toContain("infra");
  });

  // ─── pending defaults to false ─────────────────────────────────

  it("pending defaults to false when undefined", async () => {
    const memberNoPending = { id: "m1", email: "dev@co.com", role: "member", dateCreated: "2024-01-15T00:00:00.000Z", teamRoles: [] };
    setupFetch({ c2: [memberNoPending], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("GO");
    expect(result.content).toContain("false");
  });

  // ─── teamRoles defaults to empty when not array ────────────────

  it("teamRoles defaults to empty array when not an array", async () => {
    const memberBadRoles = { id: "m1", email: "dev@co.com", role: "member", pending: false, dateCreated: "2024-01-15T00:00:00.000Z", teamRoles: "bad" };
    setupFetch({ c2: [memberBadRoles], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );

    expect(result.content).toContain("GO");
    expect(result.content).toContain("none");
  });

  // ─── Mutation-killing: KV join separators ─────────────────────────
  it("joins verdict, member, and team sections with newlines", async () => {
    setupFetch({ c2: [makeMember()], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@company.com" }, makeCtx(),
    );
    // Kill StringLiteral L146, L162: join("\n") for verdict and team sections
    expect(result.content).toContain("Verdict: GO\nReady: true");
    expect(result.content).toContain("Team: Backend Team\nSlug: backend");
    expect(result.content).toContain("Members: 8");
    // Kill StringLiteral L153: "none" for empty teams
    expect(result.content).toContain("none");
    // Kill StringLiteral L165-L166: Blockers section
    expect(result.content).toContain("## Blockers\nNone");
    // Kill StringLiteral L168: join sections
    expect(result.content).toContain("## Readiness Verdict");
    expect(result.content).toContain("## Member Profile");
    expect(result.content).toContain("## Target Team Details");
  });

  // ─── Mutation-killing: context line L224 ──────────────────────────
  it("renders context line with email, team slug, and org slug", async () => {
    setupFetch({ c2: [makeMember()], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@company.com" }, makeCtx(),
    );
    // Kill StringLiteral L204, L224: context line template
    expect(result.content).toContain("Readiness check: dev@company.com");
    expect(result.content).toContain("team/backend");
    expect(result.content).toContain("org/my-org");
  });

  // ─── Mutation-killing: is_already_member via teamMembers ──────────
  it("detects member already in team via team members endpoint", async () => {
    const members = [makeMember()];
    const teamMembers = [{ id: "m1", email: "dev@company.com", role: "member" }];
    setupFetch({ c2: members, c3: TEAM_BACKEND, c4: teamMembers });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@company.com" }, makeCtx(),
    );
    // Kill EqualityOperator L86, MethodExpression L87, BooleanLiteral L73
    expect(result.content).toContain("NO-GO");
    expect(result.content).toContain("already assigned to team backend");
    // Kill ConditionalExpression L88-L91: teamMembers check path
    // Kill ConditionalExpression L34: empty string check
    expect(result.hints.some(h => h.includes("already on team"))).toBe(true);
  });

  // ─── Mutation-killing: ArrayDeclaration L75, teamRoles fallback ───
  it("detects membership via teamRoles when team members endpoint fails", async () => {
    const memberWithRole = makeMember({ teamRoles: [{ teamSlug: "backend", role: "contributor" }] });
    setupFetch({ c2: [memberWithRole], c3: TEAM_BACKEND, c4: "error" });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@company.com" }, makeCtx(),
    );
    // Kill ConditionalExpression L91: teamRoles fallback detects membership
    expect(result.content).toContain("NO-GO");
    // Kill StringLiteral L247: partial data hint
    expect(result.hints.some(h => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some(h => h.includes("TeamMembers"))).toBe(true);
  });

  // ─── Mutation-killing: pending member blocked ─────────────────────
  it("blocks pending member and shows pending hint", async () => {
    setupFetch({
      c2: [makeMember({ pending: true })],
      c3: TEAM_BACKEND,
      c4: [],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@company.com" }, makeCtx(),
    );
    // Kill ConditionalExpression L34: pending guard
    expect(result.content).toContain("NO-GO");
    expect(result.content).toContain("invite pending");
    // Kill StringLiteral L125, L235: pending hint
    expect(result.hints.some(h => h.includes("has not accepted their invitation"))).toBe(true);
    expect(result.hints.some(h => h.includes("re-send the invite"))).toBe(true);
  });

  // ─── Mutation-killing: member with no teams hint ──────────────────
  it("shows first team membership hint when member has no teams", async () => {
    setupFetch({ c2: [makeMember()], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@company.com" }, makeCtx(),
    );
    // Kill ConditionalExpression L237, StringLiteral L241
    expect(result.hints.some(h => h.includes("no existing team assignments"))).toBe(true);
    expect(result.hints.some(h => h.includes("first team membership"))).toBe(true);
  });

  // ─── Mutation-killing: large team hint ────────────────────────────
  it("shows large team hint when target team has more than 50 members", async () => {
    const bigTeam = { ...TEAM_BACKEND, memberCount: 75 };
    setupFetch({ c2: [makeMember()], c3: bigTeam, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@company.com" }, makeCtx(),
    );
    // Kill ConditionalExpression L243, StringLiteral L244
    expect(result.hints.some(h => h.includes("75 members"))).toBe(true);
    expect(result.hints.some(h => h.includes("confirm this is the intended target team"))).toBe(true);
  });

  // ─── Mutation-killing: member not found ───────────────────────────
  it("throws noDataError when member email not found", async () => {
    setupFetch({ c2: [makeMember({ email: "other@co.com" })], c3: TEAM_BACKEND, c4: [] });
    await expect(
      memberTeamReadinessHandler(
        { organization_slug: "my-org", team_slug: "backend", member_email: "missing@co.com" }, makeCtx(),
      ),
    ).rejects.toThrow();
  });

  // ─── Mutation-killing: ConditionalExpression L190-L191 for r2/r3 rejections
  it("handles slug fallback in teamRoles", async () => {
    // teamRoles entry has 'slug' instead of 'teamSlug'
    const memberWithSlug = makeMember({ teamRoles: [{ slug: "backend", role: "c" } as any] });
    setupFetch({ c2: [memberWithSlug], c3: TEAM_BACKEND, c4: "error" });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@company.com" }, makeCtx(),
    );
    // Kill LogicalOperator L91: (tr.teamSlug ?? tr.slug) picks slug when teamSlug undefined
    expect(result.content).toContain("NO-GO");
    expect(result.content).toContain("already assigned");
  });

  // ─── Mutation-killing: query conditional (L34 ConditionalExpression) ──

  it("does NOT send query param when query is null/undefined", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/teams/") && u.includes("/members/")) return json([]);
      if (u.includes("/members/")) return json([makeMember({ email: "dev@co.com" })]);
      if (u.includes("/teams/")) return json(TEAM_BACKEND);
      return json(ORG);
    });
    globalThis.fetch = fetchSpy;
    await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );
    const membersCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const s = String(u);
      return s.includes("/members/") && !s.includes("/teams/");
    });
    expect(membersCall).toBeDefined();
    expect(String(membersCall![0])).not.toContain("query=");
  });

  it("sends query param when provided", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/teams/") && u.includes("/members/")) return json([]);
      if (u.includes("/members/")) return json([makeMember({ email: "dev@co.com" })]);
      if (u.includes("/teams/")) return json(TEAM_BACKEND);
      return json(ORG);
    });
    globalThis.fetch = fetchSpy;
    await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com", query: "dev" }, makeCtx(),
    );
    const membersCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const s = String(u);
      return s.includes("/members/") && !s.includes("/teams/");
    });
    expect(membersCall).toBeDefined();
    expect(String(membersCall![0])).toContain("query=dev");
  });

  // ─── Mutation-killing: pending BooleanLiteral L73 (false → true) ──

  it("pending defaults to false not true when undefined on member record", async () => {
    const memberUndefinedPending = { id: "m1", email: "dev@co.com", role: "member", dateCreated: "2024-01-15T00:00:00.000Z", teamRoles: [] };
    setupFetch({ c2: [memberUndefinedPending], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );
    // If pending defaulted to true (mutant), verdict would be NO-GO
    expect(result.content).toContain("Verdict: GO");
    expect(result.content).toContain("Ready: true");
    expect(result.content).not.toContain("invitation must be accepted");
  });

  // ─── Mutation-killing: ArrayDeclaration L75 ([] → ["Stryker was here"]) ──

  it("teamRoles null defaults to empty array not Stryker placeholder", async () => {
    const memberNullRoles = { id: "m1", email: "dev@co.com", role: "member", pending: false, dateCreated: "2024-01-15T00:00:00.000Z", teamRoles: null };
    setupFetch({ c2: [memberNullRoles], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );
    expect(result.content).toContain("GO");
    expect(result.content).toContain("none");
    expect(result.content).not.toContain("Stryker");
  });

  // ─── Mutation-killing: teamMembers.length > 0 boundary (L86 EqualityOperator) ──

  it("teamMembers empty array falls through to teamRoles check", async () => {
    // teamMembers = [] (length 0) → should NOT enter the .some block → falls to teamRoles
    setupFetch({
      c2: [makeMember({ email: "dev@co.com", teamRoles: [{ teamSlug: "frontend", role: "c" }] })],
      c3: TEAM_BACKEND,
      c4: [],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );
    // teamRoles has "frontend" not "backend" → not a member → GO
    expect(result.content).toContain("Verdict: GO");
  });

  it("teamMembers with one entry is checked via .some", async () => {
    setupFetch({
      c2: [makeMember({ id: "m1", email: "dev@co.com", teamRoles: [] })],
      c3: TEAM_BACKEND,
      c4: [{ id: "m1", email: "dev@co.com", role: "member" }],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );
    expect(result.content).toContain("Verdict: NO-GO");
  });

  // ─── Mutation-killing: .some vs .every (L87 MethodExpression) ──

  it("isAlreadyMember uses .some not .every — matches among non-matching entries", async () => {
    setupFetch({
      c2: [makeMember({ id: "m1", email: "dev@co.com", teamRoles: [] })],
      c3: TEAM_BACKEND,
      c4: [
        { id: "m2", email: "other1@co.com", role: "member" },
        { id: "m3", email: "other2@co.com", role: "member" },
        { id: "m1", email: "dev@co.com", role: "member" },
      ],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );
    // .some finds m1 despite m2,m3 not matching → NO-GO
    expect(result.content).toContain("NO-GO");
  });

  // ─── Mutation-killing: email case-insensitive match (L88 ConditionalExpression) ──

  it("isAlreadyMember matches email case-insensitively in teamMembers", async () => {
    setupFetch({
      c2: [makeMember({ id: "m1", email: "DEV@CO.COM", teamRoles: [] })],
      c3: TEAM_BACKEND,
      c4: [{ id: "m99", email: "dev@co.com", role: "member" }],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "DEV@CO.COM" }, makeCtx(),
    );
    // id m1 !== m99, but email matches case-insensitively
    expect(result.content).toContain("NO-GO");
  });

  // ─── Mutation-killing: existing_team_slugs empty string default (L125) ──

  it("existing_team_slugs defaults to empty string when both teamSlug and slug are undefined", async () => {
    setupFetch({
      c2: [makeMember({ email: "dev@co.com", teamRoles: [{ role: "contributor" } as any] })],
      c3: TEAM_BACKEND,
      c4: [],
    });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );
    // Should not crash; team roles produce empty slugs
    expect(result.content).toBeDefined();
    expect(result.content).toContain("GO");
  });

  // ─── Mutation-killing: noDataError message text (L203-L204 StringLiteral) ──

  it("noDataError includes email and org slug in message", async () => {
    setupFetch({ c2: [makeMember({ email: "other@co.com" })], c3: TEAM_BACKEND, c4: [] });
    try {
      await memberTeamReadinessHandler(
        { organization_slug: "acme-org", team_slug: "backend", member_email: "missing@co.com" }, makeCtx(),
      );
      expect.unreachable("Should have thrown");
    } catch (error: any) {
      const msg = error.message || String(error);
      expect(msg).toContain("missing@co.com");
      expect(msg).toContain("acme-org");
    }
  });

  // ─── Mutation-killing: large team boundary (L237 ConditionalExpression) ──

  it("exactly 50 members does NOT trigger large team hint", async () => {
    const team50 = { ...TEAM_BACKEND, memberCount: 50 };
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: team50, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );
    expect(result.hints.some(h => h.includes("confirm this is the intended target team"))).toBe(false);
  });

  // ─── Mutation-killing: section separator newlines (L168) ──

  it("sections are joined with double newlines", async () => {
    setupFetch({ c2: [makeMember({ email: "dev@co.com" })], c3: TEAM_BACKEND, c4: [] });
    const result = await memberTeamReadinessHandler(
      { organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx(),
    );
    expect(result.content).toContain("\n\n## Readiness Verdict");
    expect(result.content).toContain("\n\n## Member Profile");
    expect(result.content).toContain("\n\n## Target Team Details");
    expect(result.content).toContain("\n\n## Blockers");
  });

  // ─── Mutation-killing: r2/r3 rejection conditionals (L190-L191) ──

  it("throws when members API fails (r2 rejected)", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/members/") && !u.includes("/teams/")) return new Response("Error", { status: 500 });
      if (u.includes("/teams/") && u.includes("/members/")) return json([]);
      if (u.includes("/teams/")) return json(TEAM_BACKEND);
      return json(ORG);
    });
    await expect(
      memberTeamReadinessHandler({ organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws when team API fails (r3 rejected)", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/teams/") && u.includes("/members/")) return json([]);
      if (u.includes("/teams/")) return new Response("Error", { status: 500 });
      if (u.includes("/members/")) return json([makeMember({ email: "dev@co.com" })]);
      return json(ORG);
    });
    await expect(
      memberTeamReadinessHandler({ organization_slug: "my-org", team_slug: "backend", member_email: "dev@co.com" }, makeCtx()),
    ).rejects.toThrow();
  });
});
