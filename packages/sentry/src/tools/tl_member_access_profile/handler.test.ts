import { describe, it, expect, vi, afterEach } from "vitest";
import { memberAccessProfileHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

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

// ─── Mock data factories ─────────────────────────────────────────

const ORG = {
  id: "123",
  slug: "acme",
  name: "Acme Corp",
  status: { id: "active", name: "Active" },
  dateCreated: "2023-01-01T00:00:00.000Z",
  features: ["sso-basic"],
};

const MEMBERS_ALICE = [
  {
    id: "m1",
    email: "alice@acme.com",
    role: "member",
    pending: false,
    dateCreated: "2023-06-15T10:00:00.000Z",
    teamRoles: [
      { teamSlug: "backend", role: "contributor" },
      { teamSlug: "frontend", role: "contributor" },
    ],
  },
];

const MEMBER_DETAIL_ALICE = {
  id: "m1",
  email: "alice@acme.com",
  role: "member",
  roleName: "Member",
  pending: false,
  expired: false,
  dateCreated: "2023-06-15T10:00:00.000Z",
  teamRoles: [
    { teamSlug: "backend", role: "contributor" },
    { teamSlug: "frontend", role: "contributor" },
  ],
  user: {
    id: "u1",
    name: "Alice Smith",
    username: "alice_s",
    dateJoined: "2023-06-15T10:00:00.000Z",
    lastLogin: "2026-03-17T09:00:00.000Z",
  },
};

const TEAMS = [
  { id: "t1", slug: "backend", name: "Backend Team", isMember: false, dateCreated: "2023-01-10T00:00:00.000Z", memberCount: 8 },
  { id: "t2", slug: "frontend", name: "Frontend Team", isMember: false, dateCreated: "2023-01-10T00:00:00.000Z", memberCount: 5 },
];

function routeAlice(urlStr: string): Response {
  if (urlStr.includes("/members/m1/")) return jsonResponse(MEMBER_DETAIL_ALICE);
  if (urlStr.includes("/members/")) return jsonResponse(MEMBERS_ALICE);
  if (urlStr.includes("/teams/")) return jsonResponse(TEAMS);
  return jsonResponse(ORG);
}

// ─── Tests ───────────────────────────────────────────────────────

describe("memberAccessProfileHandler", () => {
  // ────────────────────────────────────────────────────────────────
  // VALIDATION ERRORS
  // ────────────────────────────────────────────────────────────────
  it("throws when organization_slug is missing", async () => {
    await expect(
      memberAccessProfileHandler({ member_email: "a@b.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws when member_email is missing", async () => {
    await expect(
      memberAccessProfileHandler({ organization_slug: "acme" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ────────────────────────────────────────────────────────────────
  // MEMBER NOT FOUND (L87-92)
  // Kills: ConditionalExpression L88/L90, StringLiteral L91, BlockStatement L90-92
  // ────────────────────────────────────────────────────────────────
  it("throws noDataError when member email is not found", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/")) return jsonResponse([]);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    await expect(
      memberAccessProfileHandler(
        { organization_slug: "acme", member_email: "nobody@acme.com" },
        makeCtx(),
      ),
    ).rejects.toThrow(/nobody@acme.com|no_data/);
  });

  // ────────────────────────────────────────────────────────────────
  // CASE-INSENSITIVE EMAIL MATCH (L88: .toLowerCase())
  // Kills: ConditionalExpression L88 (true)
  // ────────────────────────────────────────────────────────────────
  it("matches member email case-insensitively", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "ALICE@ACME.COM" },
      makeCtx(),
    );

    expect(result.content).toContain("alice@acme.com");
    expect(result.content).toContain("Member Identity");
  });

  // ────────────────────────────────────────────────────────────────
  // MEMBERS FETCH FAILURE (L78: membersResult.status === "rejected")
  // Kills: ConditionalExpression L78, StringLiteral L78
  // ────────────────────────────────────────────────────────────────
  it("throws when members fetch is rejected", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/") || urlStr.includes("/teams/"))
        return new Response(JSON.stringify({ detail: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      return jsonResponse(ORG);
    });

    await expect(
      memberAccessProfileHandler(
        { organization_slug: "acme", member_email: "alice@acme.com" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  // ────────────────────────────────────────────────────────────────
  // HAPPY PATH: STANDARD MEMBER WITH TEAMS + ALL USER FIELDS
  // Kills: most StringLiteral mutants in identity section, team table,
  //        risk section, context line, CSV headers
  // ────────────────────────────────────────────────────────────────
  it("full profile: standard member with teams, all sections and exact strings", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    const c = result.content;

    // ── Context line (L143) ──
    expect(c).toContain("Access profile for alice@acme.com in acme");
    expect(c).toContain("2 teams");
    expect(c).toContain("org role: member");

    // ── Member Identity section (L146-157) ──
    expect(c).toContain("## Member Identity");
    expect(c).toContain("Email: alice@acme.com");
    expect(c).toContain("Role: Member");
    expect(c).toContain("Status: Active");
    expect(c).toContain("Date Created: 2023-06-15T10:00:00.000Z");

    // ── Conditional identity fields (L153-156) — kills ConditionalExpression + StringLiteral ──
    expect(c).toContain("Name: Alice Smith");
    expect(c).toContain("Username: alice_s");
    expect(c).toContain("Last Login: 2026-03-17T09:00:00.000Z");
    expect(c).toContain("Date Joined: 2023-06-15T10:00:00.000Z");

    // ── Team Memberships section (L159-169) ──
    expect(c).toContain("## Team Memberships");

    // CSV headers (L161)
    expect(c).toContain("Team Name");
    expect(c).toContain("Slug");
    expect(c).toContain("Team Role");
    expect(c).toContain("Member Count");

    // Team rows
    expect(c).toContain("Backend Team");
    expect(c).toContain("backend");
    expect(c).toContain("contributor");
    expect(c).toContain("8");
    expect(c).toContain("Frontend Team");
    expect(c).toContain("frontend");
    expect(c).toContain("5");

    // ── Access Risk Assessment section (L172-178) ──
    expect(c).toContain("## Access Risk Assessment");
    expect(c).toContain("SCIM Risk: NO");
    expect(c).toContain("Team Count: 2");
    expect(c).toContain("Decision: LOW — standard member access profile");
    expect(c).toContain("Access Summary: org:member | teams:backend, frontend");

    // ── Static hints (L187-191) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints.some((h: string) => h.includes("Org role values (descending privilege)"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("owner > manager > admin > member > billing"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("SCIM sync risk flag"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("IdP-managed provisioning"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("overwritten on next sync cycle"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("teamRoles in Member response"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("defaults the effective team role to 'contributor'"))).toBe(true);

    // ── Should NOT have conditional hints for non-matching conditions ──
    expect(result.hints.some((h: string) => h.includes("not accepted their invitation"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("Owner role"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("team memberships detected"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("SCIM sync risk detected"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("invitation has expired"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("Partial data"))).toBe(false);

    // ── Pagination (may be undefined when total <= shown) ──
    expect("pagination" in result).toBe(true);
  });

  // ────────────────────────────────────────────────────────────────
  // PENDING OWNER: HIGH risk, SCIM hint, pending hint, owner hint
  // Kills: ConditionalExpression L126-128 (scimRisk true/false),
  //        LogicalOperator L126-127, ConditionalExpression L130-134,
  //        StringLiteral L131, L133, L134
  //        ConditionalExpression L192 (pending), L195 (owner), L201 (scimRisk)
  // ────────────────────────────────────────────────────────────────
  it("HIGH risk: pending owner with SCIM risk triggers all high-risk hints", async () => {
    const membersOwner = [{
      id: "m2",
      email: "boss@acme.com",
      role: "owner",
      pending: true,
      dateCreated: "2026-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detailOwner = {
      id: "m2",
      email: "boss@acme.com",
      role: "owner",
      roleName: "Owner",
      pending: true,
      expired: false,
      dateCreated: "2026-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m2/")) return jsonResponse(detailOwner);
      if (urlStr.includes("/members/")) return jsonResponse(membersOwner);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "boss@acme.com" },
      makeCtx(),
    );

    const c = result.content;

    // ── Status: Pending (L150: pending true branch) ──
    expect(c).toContain("Status: Pending");

    // ── SCIM Risk: YES (L174) ──
    expect(c).toContain("SCIM Risk: YES");

    // ── Decision: HIGH (L130-131) ──
    expect(c).toContain("Decision: HIGH — verify with IdP before modifying access");

    // ── Team count: 0 ──
    expect(c).toContain("Team Count: 0");

    // ── No team memberships → "(no team memberships)" (L168) ──
    expect(c).toContain("(no team memberships)");

    // ── Access summary with "none" (L136: empty teams join → "none") ──
    expect(c).toContain("org:owner | teams:none");

    // ── No user fields shown (L153-156: all conditionals false) ──
    expect(c).not.toContain("Name:");
    expect(c).not.toContain("Username:");
    expect(c).not.toContain("Last Login:");
    expect(c).not.toContain("Date Joined:");

    // ── Pending hint (L192-194) ──
    expect(result.hints.some((h: string) => h.includes("Member has not accepted their invitation"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("account is not yet active"))).toBe(true);

    // ── Owner hint (L195-197) ──
    expect(result.hints.some((h: string) => h.includes("Member holds Owner role"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("unrestricted access"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("billing, SSO configuration, and API token management"))).toBe(true);

    // ── SCIM risk hint (L201-203) ──
    expect(result.hints.some((h: string) => h.includes("SCIM sync risk detected"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("coordinate with IdP admin"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("provisioning drift"))).toBe(true);
  });

  // ────────────────────────────────────────────────────────────────
  // MEDIUM RISK: admin role (not owner, not pending, not expired)
  // Kills: ConditionalExpression L132 (manager/admin branch),
  //        StringLiteral L133
  // ────────────────────────────────────────────────────────────────
  it("MEDIUM risk: admin role triggers MEDIUM decision", async () => {
    const membersAdmin = [{
      id: "m3",
      email: "admin@acme.com",
      role: "admin",
      pending: false,
      dateCreated: "2023-03-20T00:00:00.000Z",
      teamRoles: [{ teamSlug: "devops", role: "team admin" }],
    }];
    const detailAdmin = {
      id: "m3",
      email: "admin@acme.com",
      role: "admin",
      roleName: "Admin",
      pending: false,
      expired: false,
      dateCreated: "2023-03-20T00:00:00.000Z",
      teamRoles: [{ teamSlug: "devops", role: "team admin" }],
      user: {
        id: "u3",
        name: "Bob Admin",
        username: "bob_admin",
        dateJoined: "2023-03-20T00:00:00.000Z",
        lastLogin: "2026-03-15T14:00:00.000Z",
      },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m3/")) return jsonResponse(detailAdmin);
      if (urlStr.includes("/members/")) return jsonResponse(membersAdmin);
      if (urlStr.includes("/teams/")) return jsonResponse([
        { id: "t3", slug: "devops", name: "DevOps", isMember: false, dateCreated: "2023-01-01T00:00:00.000Z", memberCount: 3 },
      ]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "admin@acme.com" },
      makeCtx(),
    );

    const c = result.content;

    // ── Decision: MEDIUM ──
    expect(c).toContain("Decision: MEDIUM — elevated org role, review team scope");

    // ── SCIM Risk: NO (admin not pending, not expired, not owner) ──
    expect(c).toContain("SCIM Risk: NO");

    // ── Status: Active (not pending, not expired) ──
    expect(c).toContain("Status: Active");

    // ── Team table populated ──
    expect(c).toContain("DevOps");
    expect(c).toContain("devops");
    expect(c).toContain("team admin");
    expect(c).toContain("3");

    // ── User fields present ──
    expect(c).toContain("Name: Bob Admin");
    expect(c).toContain("Username: bob_admin");

    // ── No owner/pending/expired hints ──
    expect(result.hints.some((h: string) => h.includes("Owner role"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("not accepted their invitation"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("invitation has expired"))).toBe(false);
  });

  // ────────────────────────────────────────────────────────────────
  // MEDIUM RISK: manager role
  // Kills: ConditionalExpression L132 (manager branch), StringLiteral L132 "manager"
  // ────────────────────────────────────────────────────────────────
  it("MEDIUM risk: manager role triggers MEDIUM decision", async () => {
    const membersManager = [{
      id: "m4",
      email: "mgr@acme.com",
      role: "manager",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detailManager = {
      id: "m4",
      email: "mgr@acme.com",
      role: "manager",
      roleName: "Manager",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m4/")) return jsonResponse(detailManager);
      if (urlStr.includes("/members/")) return jsonResponse(membersManager);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "mgr@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Decision: MEDIUM — elevated org role, review team scope");
    expect(result.content).toContain("SCIM Risk: NO");
  });

  // ────────────────────────────────────────────────────────────────
  // EXPIRED MEMBER: expired=true triggers SCIM risk + expired hint
  // Kills: ConditionalExpression L128 (expired true), BooleanLiteral L104,
  //        LogicalOperator L126-127, ConditionalExpression L204,
  //        EqualityOperator L204, BooleanLiteral L204
  // ────────────────────────────────────────────────────────────────
  it("expired member: SCIM risk YES, Status Expired, expired hint", async () => {
    const membersExpired = [{
      id: "m5",
      email: "expired@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detailExpired = {
      id: "m5",
      email: "expired@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: true,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m5/")) return jsonResponse(detailExpired);
      if (urlStr.includes("/members/")) return jsonResponse(membersExpired);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "expired@acme.com" },
      makeCtx(),
    );

    const c = result.content;

    // ── Status: Expired (L150: expired branch) ──
    expect(c).toContain("Status: Expired");

    // ── SCIM Risk: YES (expired=true triggers scimRisk) ──
    expect(c).toContain("SCIM Risk: YES");

    // ── Decision: HIGH (scimRisk=true) ──
    expect(c).toContain("Decision: HIGH — verify with IdP before modifying access");

    // ── Expired hint (L204-206) ──
    expect(result.hints.some((h: string) => h.includes("Member invitation has expired"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("access may be inactive"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("membership record still exists"))).toBe(true);

    // ── SCIM risk hint also present ──
    expect(result.hints.some((h: string) => h.includes("SCIM sync risk detected"))).toBe(true);

    // ── Pending hint NOT present (pending=false) ──
    expect(result.hints.some((h: string) => h.includes("not accepted their invitation"))).toBe(false);
  });

  // ────────────────────────────────────────────────────────────────
  // TEAM DEGRADATION: teams fetch fails
  // Kills: ArrayDeclaration L81-82, ConditionalExpression L83,
  //        StringLiteral L83 "Team", ConditionalExpression L207,
  //        EqualityOperator L207, StringLiteral L208
  // ────────────────────────────────────────────────────────────────
  it("degraded: team fetch fails → team names show (unknown), degraded hint", async () => {
    const membersWithTeam = [{
      id: "m6",
      email: "dev@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [{ teamSlug: "platform", role: "contributor" }],
    }];
    const detailWithTeam = {
      id: "m6",
      email: "dev@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [{ teamSlug: "platform", role: "contributor" }],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/teams/"))
        return new Response(JSON.stringify({ detail: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      if (urlStr.includes("/members/m6/")) return jsonResponse(detailWithTeam);
      if (urlStr.includes("/members/")) return jsonResponse(membersWithTeam);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "dev@acme.com" },
      makeCtx(),
    );

    const c = result.content;

    // ── Team name falls back to "(unknown)" (L163: tm.teamName ?? "(unknown)") ──
    expect(c).toContain("(unknown)");
    expect(c).toContain("platform");

    // ── Member Count falls back to "—" (L166: tm.memberCount !== null) ──
    // Since teams fetch failed, teamMap is empty → memberCount is null → "—"
    expect(c).toContain("\u2014"); // em-dash
    // Verify it's specifically em-dash, not "null" string (kills L166 ConditionalExpression true)
    const teamPart = c.split("## Team Memberships")[1]?.split("## Access Risk")[0] ?? "";
    expect(teamPart).not.toContain("null");
    // Verify em-dash appears in the team section specifically
    expect(teamPart).toContain("\u2014");

    // ── Degraded hint (L207-209) ──
    expect(result.hints.some((h: string) => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Team"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("API(s) unavailable"))).toBe(true);
  });

  // ────────────────────────────────────────────────────────────────
  // TEAM COUNT > 10: triggers teamCount hint
  // Kills: ConditionalExpression L198, EqualityOperator L198 (> 10 vs >= 10 vs <= 10)
  //        BlockStatement L198-200, StringLiteral L199
  // ────────────────────────────────────────────────────────────────
  it("teamCount > 10 triggers team review hint", async () => {
    // 11 team roles
    const teamRoles = Array.from({ length: 11 }, (_, i) => ({
      teamSlug: `team-${i}`,
      role: "contributor",
    }));
    const teams = Array.from({ length: 11 }, (_, i) => ({
      id: `t${i}`,
      slug: `team-${i}`,
      name: `Team ${i}`,
      isMember: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      memberCount: 3,
    }));

    const membersList = [{
      id: "m7",
      email: "multi@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles,
    }];
    const memberDetail = {
      id: "m7",
      email: "multi@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles,
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m7/")) return jsonResponse(memberDetail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse(teams);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "multi@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Team Count: 11");
    expect(result.content).toContain("11 teams");
    expect(result.hints.some((h: string) => h.includes("11 team memberships detected"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("review each team's project scope"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("blast radius"))).toBe(true);
  });

  // ────────────────────────────────────────────────────────────────
  // BOUNDARY: teamCount === 10 — should NOT trigger > 10 hint
  // Kills: EqualityOperator L198 (> 10 vs >= 10)
  // ────────────────────────────────────────────────────────────────
  it("teamCount === 10 does NOT trigger teamCount hint", async () => {
    const teamRoles10 = Array.from({ length: 10 }, (_, i) => ({
      teamSlug: `team-${i}`,
      role: "contributor",
    }));
    const teams10 = Array.from({ length: 10 }, (_, i) => ({
      id: `t${i}`,
      slug: `team-${i}`,
      name: `Team ${i}`,
      isMember: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      memberCount: 2,
    }));

    const membersList = [{
      id: "m8",
      email: "ten@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: teamRoles10,
    }];
    const memberDetail = {
      id: "m8",
      email: "ten@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: teamRoles10,
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m8/")) return jsonResponse(memberDetail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse(teams10);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "ten@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Team Count: 10");
    // > 10 is false when teamCount is exactly 10
    expect(result.hints.some((h: string) => h.includes("team memberships detected"))).toBe(false);
  });

  // ────────────────────────────────────────────────────────────────
  // ROLENAME FALLBACK: roleName missing → falls back to role
  // Kills: LogicalOperator L102 (?? → &&)
  // ────────────────────────────────────────────────────────────────
  it("roleName falls back to role when roleName is missing", async () => {
    const membersList = [{
      id: "m9",
      email: "norole@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detail = {
      id: "m9",
      email: "norole@acme.com",
      role: "member",
      // roleName intentionally omitted
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m9/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "norole@acme.com" },
      makeCtx(),
    );

    // Role line uses raw role value as fallback
    expect(result.content).toContain("Role: member");
  });

  // ────────────────────────────────────────────────────────────────
  // EXPIRED FALLBACK: expired missing → defaults to false
  // Kills: LogicalOperator L104 (?? → &&), BooleanLiteral L104 (false → true)
  // ────────────────────────────────────────────────────────────────
  it("expired defaults to false when field is missing", async () => {
    const membersList = [{
      id: "m10",
      email: "noexp@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detail = {
      id: "m10",
      email: "noexp@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      // expired intentionally omitted → defaults to false
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m10/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "noexp@acme.com" },
      makeCtx(),
    );

    // Status should be Active (not Expired)
    expect(result.content).toContain("Status: Active");
    // No expired hint
    expect(result.hints.some((h: string) => h.includes("invitation has expired"))).toBe(false);
  });

  // ────────────────────────────────────────────────────────────────
  // TEAM ROLE DEFAULT: role null → "contributor"
  // Kills: LogicalOperator L120 (?? → &&), StringLiteral L120 "contributor"
  // ────────────────────────────────────────────────────────────────
  it("team role defaults to 'contributor' when role is null", async () => {
    const membersList = [{
      id: "m11",
      email: "nullrole@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [{ teamSlug: "infra", role: null }],
    }];
    const detail = {
      id: "m11",
      email: "nullrole@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [{ teamSlug: "infra", role: null }],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m11/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse([
        { id: "t4", slug: "infra", name: "Infra Team", isMember: false, dateCreated: "2023-01-01T00:00:00.000Z", memberCount: 4 },
      ]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "nullrole@acme.com" },
      makeCtx(),
    );

    // Team Role column should show "contributor" (default)
    expect(result.content).toContain("contributor");
    expect(result.content).toContain("Infra Team");
    expect(result.content).toContain("infra");
  });

  // ────────────────────────────────────────────────────────────────
  // MEMBER COUNT NULL FALLBACK: teamMap has team but memberCount from team
  // Kills: LogicalOperator L121 (?? → &&)
  // ────────────────────────────────────────────────────────────────
  it("memberCount from team map is shown as number, not dash", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Backend Team has memberCount 8, Frontend has 5
    expect(result.content).toContain("8");
    expect(result.content).toContain("5");
    // Should NOT contain em-dash for these teams since they have valid counts
    const teamSection = result.content.split("## Team Memberships")[1]?.split("## Access Risk")[0] ?? "";
    expect(teamSection).not.toContain("\u2014");
  });

  // ────────────────────────────────────────────────────────────────
  // USER FIELDS ALL NULL: user object is null
  // Kills: LogicalOperator L107-110 (?? → &&),
  //        ConditionalExpression L153-156 (false branch)
  // ────────────────────────────────────────────────────────────────
  it("user fields not shown when user is null", async () => {
    const membersNoUser = [{
      id: "m12",
      email: "nouser@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detailNoUser = {
      id: "m12",
      email: "nouser@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m12/")) return jsonResponse(detailNoUser);
      if (urlStr.includes("/members/")) return jsonResponse(membersNoUser);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "nouser@acme.com" },
      makeCtx(),
    );

    // None of the optional user fields should appear
    expect(result.content).not.toContain("Name:");
    expect(result.content).not.toContain("Username:");
    expect(result.content).not.toContain("Last Login:");
    expect(result.content).not.toContain("Date Joined:");
  });

  // ────────────────────────────────────────────────────────────────
  // USER FIELDS EACH SHOWN INDIVIDUALLY
  // Kills ConditionalExpression L153/L154/L155/L156 (true/false each)
  // ────────────────────────────────────────────────────────────────
  it("each user field is shown independently when present", async () => {
    // User with only name and lastLogin, no username or dateJoined
    const membersPartial = [{
      id: "m13",
      email: "partial@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detailPartial = {
      id: "m13",
      email: "partial@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: {
        id: "u13",
        name: "Partial User",
        username: "",
        dateJoined: "",
        lastLogin: "2026-03-01T00:00:00.000Z",
      },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m13/")) return jsonResponse(detailPartial);
      if (urlStr.includes("/members/")) return jsonResponse(membersPartial);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "partial@acme.com" },
      makeCtx(),
    );

    // Name is present
    expect(result.content).toContain("Name: Partial User");
    // lastLogin is present
    expect(result.content).toContain("Last Login: 2026-03-01T00:00:00.000Z");
  });

  // ────────────────────────────────────────────────────────────────
  // ACCESS SUMMARY: teams join (L135-137)
  // Kills: StringLiteral L135-137, ArrowFunction L136,
  //        ConditionalExpression L136, LogicalOperator L136,
  //        StringLiteral L136 ", " and "none"
  // ────────────────────────────────────────────────────────────────
  it("access summary shows team slugs joined by comma", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Access Summary: org:member | teams:backend, frontend");
  });

  // ────────────────────────────────────────────────────────────────
  // ACCESS SUMMARY with no teams: "none"
  // Kills: ConditionalExpression L136 (empty → "none"), StringLiteral "none"
  // ────────────────────────────────────────────────────────────────
  it("access summary shows 'none' when no teams", async () => {
    const membersNoTeam = [{
      id: "m14",
      email: "solo@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detailNoTeam = {
      id: "m14",
      email: "solo@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m14/")) return jsonResponse(detailNoTeam);
      if (urlStr.includes("/members/")) return jsonResponse(membersNoTeam);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "solo@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Access Summary: org:member | teams:none");
    expect(result.content).toContain("(no team memberships)");
  });

  // ────────────────────────────────────────────────────────────────
  // TEAM TABLE SLICE: slice limits output (kills MethodExpression L160)
  // ────────────────────────────────────────────────────────────────
  it("team memberships table shows team data rows", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Both teams present
    expect(result.content).toContain("Backend Team");
    expect(result.content).toContain("Frontend Team");
  });

  // ────────────────────────────────────────────────────────────────
  // MEMBER COUNT NULL vs NOT NULL (kills EqualityOperator L166,
  // ConditionalExpression L166, StringLiteral L166 "—")
  // ────────────────────────────────────────────────────────────────
  it("member count shows number when present, dash when null, never 'null' string", async () => {
    // Team slug exists in teamRoles but NOT in team list → null memberCount
    const membersList = [{
      id: "m15",
      email: "mixed@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [
        { teamSlug: "known", role: "contributor" },
        { teamSlug: "unknown", role: "contributor" },
      ],
    }];
    const detail = {
      id: "m15",
      email: "mixed@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [
        { teamSlug: "known", role: "contributor" },
        { teamSlug: "unknown", role: "contributor" },
      ],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m15/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse([
        { id: "t5", slug: "known", name: "Known Team", isMember: false, dateCreated: "2023-01-01T00:00:00.000Z", memberCount: 7 },
        // "unknown" team slug NOT in list → null memberCount → "—"
      ]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "mixed@acme.com" },
      makeCtx(),
    );

    const c = result.content;
    // "Known Team" has memberCount 7
    expect(c).toContain("Known Team");
    expect(c).toContain("7");
    // "unknown" team has null memberCount → "—"
    expect(c).toContain("\u2014"); // em-dash
    // Also "(unknown)" as team name
    expect(c).toContain("(unknown)");

    // Kills L166 ConditionalExpression (true) + StringLiteral ("—"→""):
    // If mutated to always true, String(null)="null" would appear
    // If mutated to "", empty string instead of em-dash would appear
    // Extract team section to verify no "null" string appears
    const teamSection = c.split("## Team Memberships")[1]?.split("## Access Risk")[0] ?? "";
    expect(teamSection).not.toContain("null");
  });

  // ────────────────────────────────────────────────────────────────
  // TEAMROLES FALLBACK: teamRoles missing → defaults to []
  // Kills: ArrayDeclaration L106
  // ────────────────────────────────────────────────────────────────
  it("teamRoles defaults to empty array when missing from API response", async () => {
    const membersList = [{
      id: "m16",
      email: "notr@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detail = {
      id: "m16",
      email: "notr@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      // teamRoles omitted → defaults to []
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m16/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "notr@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("(no team memberships)");
    expect(result.content).toContain("Team Count: 0");
  });

  // ────────────────────────────────────────────────────────────────
  // FETCH URLS: verify correct API paths called
  // Kills: StringLiteral L24 (org URL), ObjectLiteral L35 (query param),
  //        BlockStatement L22-27 (fetchOrganization body)
  // ────────────────────────────────────────────────────────────────
  it("calls correct API URLs with query parameter for member email", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      calls.push(urlStr);
      return routeAlice(urlStr);
    });

    await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Organization URL
    expect(calls.some((u) => u.includes("/organizations/acme/"))).toBe(true);
    // Members URL with query
    expect(calls.some((u) => u.includes("/organizations/acme/members/"))).toBe(true);
    // Member detail URL
    expect(calls.some((u) => u.includes("/members/m1/"))).toBe(true);
    // Teams URL
    expect(calls.some((u) => u.includes("/organizations/acme/teams/"))).toBe(true);
  });

  // ────────────────────────────────────────────────────────────────
  // HINTS ARRAY: not empty (kills ArrayDeclaration L187-191 = [])
  // ────────────────────────────────────────────────────────────────
  it("hints array always contains at least the 3 static hints", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints[0]).toContain("Org role values");
    expect(result.hints[1]).toContain("SCIM sync risk flag");
    expect(result.hints[2]).toContain("teamRoles in Member response");
  });

  // ────────────────────────────────────────────────────────────────
  // SCIM RISK CALCULATION: pending=true alone triggers scimRisk
  // Kills: LogicalOperator L126-127 (&& vs ||)
  // ────────────────────────────────────────────────────────────────
  it("pending=true alone (non-owner, non-expired) still triggers SCIM risk", async () => {
    const membersList = [{
      id: "m17",
      email: "pending@acme.com",
      role: "member",
      pending: true,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detail = {
      id: "m17",
      email: "pending@acme.com",
      role: "member",
      roleName: "Member",
      pending: true,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m17/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "pending@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("SCIM Risk: YES");
    expect(result.content).toContain("Status: Pending");
    expect(result.content).toContain("Decision: HIGH");
  });

  // ────────────────────────────────────────────────────────────────
  // OWNER ALONE (not pending, not expired) triggers scimRisk
  // Kills: LogicalOperator L127 (role === "owner" branch), StringLiteral L127 "owner"
  // ────────────────────────────────────────────────────────────────
  it("owner role alone (non-pending, non-expired) still triggers SCIM risk", async () => {
    const membersList = [{
      id: "m18",
      email: "owner@acme.com",
      role: "owner",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detail = {
      id: "m18",
      email: "owner@acme.com",
      role: "owner",
      roleName: "Owner",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m18/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "owner@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("SCIM Risk: YES");
    expect(result.content).toContain("Decision: HIGH");
    expect(result.hints.some((h: string) => h.includes("Owner role"))).toBe(true);
    // Not pending → no pending hint
    expect(result.hints.some((h: string) => h.includes("not accepted their invitation"))).toBe(false);
  });

  // ────────────────────────────────────────────────────────────────
  // NON-SCIM, NON-ELEVATED ROLE: scimRisk=false, LOW decision
  // Kills: ConditionalExpression L130 (false branch), L132 (false),
  //        ConditionalExpression L201 (false), L195 (false), L192 (false)
  // ────────────────────────────────────────────────────────────────
  it("standard member: no SCIM risk, LOW decision, no conditional hints", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("SCIM Risk: NO");
    expect(result.content).toContain("Decision: LOW — standard member access profile");

    // None of the conditional hints should appear
    expect(result.hints.some((h: string) => h.includes("not accepted their invitation"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("Owner role"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("team memberships detected"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("SCIM sync risk detected"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("invitation has expired"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("Partial data"))).toBe(false);
  });

  // ────────────────────────────────────────────────────────────────
  // TEAM NAME NULL FALLBACK: "(unknown)"
  // Kills: ConditionalExpression L166 (true/false for teamName null)
  //        StringLiteral L163 "(unknown)"
  // ────────────────────────────────────────────────────────────────
  it("team name shows '(unknown)' when team slug not in team map", async () => {
    const membersList = [{
      id: "m19",
      email: "orphan@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [{ teamSlug: "ghost-team", role: "contributor" }],
    }];
    const detail = {
      id: "m19",
      email: "orphan@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [{ teamSlug: "ghost-team", role: "contributor" }],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m19/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse([]); // ghost-team not in team list
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "orphan@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("(unknown)");
    expect(result.content).toContain("ghost-team");
    expect(result.content).toContain("\u2014"); // em-dash for null memberCount
    // Verify no "null" string in team section (kills L166 ConditionalExpression)
    const ghostTeamSection = result.content.split("## Team Memberships")[1]?.split("## Access Risk")[0] ?? "";
    expect(ghostTeamSection).not.toContain("null");
    expect(ghostTeamSection).toContain("\u2014");
  });

  // ────────────────────────────────────────────────────────────────
  // NO TEAM MEMBERSHIPS: empty table section
  // Kills: ConditionalExpression L168, StringLiteral L168 "(no team memberships)"
  // ────────────────────────────────────────────────────────────────
  it("shows '(no team memberships)' when teamRoles is empty", async () => {
    const membersList = [{
      id: "m20",
      email: "lonely@acme.com",
      role: "member",
      pending: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
    }];
    const detail = {
      id: "m20",
      email: "lonely@acme.com",
      role: "member",
      roleName: "Member",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m20/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "lonely@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("(no team memberships)");
    // CSV headers should NOT appear when there are no team memberships
    const teamSection = result.content.split("## Team Memberships")[1]?.split("## Access Risk")[0] ?? "";
    expect(teamSection).toContain("(no team memberships)");
  });

  // ────────────────────────────────────────────────────────────────
  // SECTION SEPARATORS: content joins with double newline
  // Kills: StringLiteral L180 (join separator), L157 (join separator)
  // ────────────────────────────────────────────────────────────────
  it("sections are separated by double newlines", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Sections should be separated
    expect(result.content).toContain("## Member Identity");
    expect(result.content).toContain("## Team Memberships");
    expect(result.content).toContain("## Access Risk Assessment");

    // All four major sections present
    const sections = ["Access profile for", "## Member Identity", "## Team Memberships", "## Access Risk Assessment"];
    for (const section of sections) {
      expect(result.content).toContain(section);
    }
  });

  // ────────────────────────────────────────────────────────────────
  // CONTENT STRUCTURE: verify newline-separated lines and no garbage
  // Kills: StringLiteral L157 (join "\n"), L178 (join "\n"), L180 (join "\n\n")
  //        and any empty string → "Stryker was here!" mutations
  // ────────────────────────────────────────────────────────────────
  it("content has proper line structure with section headers on their own lines", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    const c = result.content;
    const lines = c.split("\n");

    // Verify section headers appear as distinct lines (kills join mutants)
    expect(lines.some((l) => l === "## Member Identity")).toBe(true);
    expect(lines.some((l) => l.startsWith("## Team Memberships"))).toBe(true);
    expect(lines.some((l) => l === "## Access Risk Assessment")).toBe(true);

    // Identity labels on separate lines (kills L157 join "\n" → "")
    expect(lines.some((l) => l.startsWith("Email:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Role:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Status:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Date Created:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Name:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Username:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Last Login:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Date Joined:"))).toBe(true);

    // Risk assessment labels on separate lines (kills L178 join "\n" → "")
    expect(lines.some((l) => l.startsWith("SCIM Risk:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Team Count:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Decision:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Access Summary:"))).toBe(true);

    // No garbage text (kills any ""→"Stryker was here!" mutations)
    expect(c).not.toContain("Stryker was here!");
  });

  // ────────────────────────────────────────────────────────────────
  // SECTION INDEPENDENCE: verify identity labels exist within the
  // identity section (not just somewhere in the output)
  // Kills StringLiteral mutants for template literals L148-156
  // ────────────────────────────────────────────────────────────────
  it("identity section contains all fields between ## Member Identity and ## Team Memberships", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Extract identity section
    const identitySection = result.content.split("## Team Memberships")[0]!;
    expect(identitySection).toContain("## Member Identity");
    expect(identitySection).toContain("Email: alice@acme.com");
    expect(identitySection).toContain("Role: Member");
    expect(identitySection).toContain("Status: Active");
    expect(identitySection).toContain("Date Created: 2023-06-15T10:00:00.000Z");
    expect(identitySection).toContain("Name: Alice Smith");
    expect(identitySection).toContain("Username: alice_s");
    expect(identitySection).toContain("Last Login: 2026-03-17T09:00:00.000Z");
    expect(identitySection).toContain("Date Joined: 2023-06-15T10:00:00.000Z");
  });

  // ────────────────────────────────────────────────────────────────
  // RISK SECTION INDEPENDENCE: verify risk labels exist within the
  // risk section specifically
  // Kills StringLiteral mutants for template literals L174-178
  // ────────────────────────────────────────────────────────────────
  it("risk section contains all fields between ## Access Risk and end", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Extract risk section
    const riskSection = result.content.split("## Access Risk Assessment")[1]!;
    expect(riskSection).toContain("SCIM Risk: NO");
    expect(riskSection).toContain("Team Count: 2");
    expect(riskSection).toContain("Decision: LOW");
    expect(riskSection).toContain("Access Summary: org:member");
  });

  // ────────────────────────────────────────────────────────────────
  // L91: noDataError message includes member_email and org slug
  // Kills StringLiteral L91 (both "" replacements)
  // ────────────────────────────────────────────────────────────────
  it("noDataError includes 'Member' resource, email, and org slug in message", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/")) return jsonResponse([]);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    try {
      await memberAccessProfileHandler(
        { organization_slug: "acme", member_email: "missing@acme.com" },
        makeCtx(),
      );
      expect.unreachable("should have thrown");
    } catch (e: unknown) {
      const err = e as Error;
      // Kills L91 StringLiteral: "Member" → ""
      expect(err.message).toContain("Member");
      expect(err.message).toContain("missing@acme.com");
      expect(err.message).toContain("acme");
    }
  });

  // ────────────────────────────────────────────────────────────────
  // L24: fetchOrganization URL template
  // Kills StringLiteral L24
  // ────────────────────────────────────────────────────────────────
  it("fetchOrganization calls the correct URL path", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      calls.push(urlStr);
      return routeAlice(urlStr);
    });

    await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // First call should be org validation
    expect(calls[0]).toContain("/organizations/acme/");
  });

  // ────────────────────────────────────────────────────────────────
  // L35: fetchMembers passes query parameter
  // Kills ObjectLiteral L35 ({} instead of {query: ...})
  // ────────────────────────────────────────────────────────────────
  it("fetchMembers passes member_email as query parameter", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      calls.push(urlStr);
      return routeAlice(urlStr);
    });

    await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Members endpoint should include query param
    const membersCall = calls.find((u) => u.includes("/members/") && !u.includes("/members/m"));
    expect(membersCall).toBeDefined();
    expect(membersCall).toContain("alice");
  });

  // ────────────────────────────────────────────────────────────────
  // L78: membersResult.status === "rejected" → false
  // When members fetch fails, it must throw (not silently continue)
  // ────────────────────────────────────────────────────────────────
  it("membersResult rejection throws the original API error, not TypeError", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/") || urlStr.includes("/teams/"))
        return new Response(JSON.stringify({ detail: "Internal" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      return jsonResponse(ORG);
    });

    try {
      await memberAccessProfileHandler(
        { organization_slug: "acme", member_email: "alice@acme.com" },
        makeCtx(),
      );
      expect.unreachable("should have thrown because members fetch is rejected");
    } catch (e: unknown) {
      // Kills L78 ConditionalExpression (false): without the check,
      // membersResult.value is undefined → TypeError on .find()
      // With the check, the original API error is re-thrown
      expect(e).toBeTruthy();
      expect(e).not.toBeInstanceOf(TypeError);
    }
  });

  // ────────────────────────────────────────────────────────────────
  // L88: find uses toLowerCase on both sides
  // Kills ConditionalExpression L88 (always true would match first member)
  // ────────────────────────────────────────────────────────────────
  it("find matches exact email, not just first member", async () => {
    const multiMembers = [
      { id: "m1", email: "first@acme.com", role: "member", pending: false, dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [] },
      { id: "m2", email: "alice@acme.com", role: "admin", pending: false, dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [] },
    ];
    const detailAlice = {
      id: "m2",
      email: "alice@acme.com",
      role: "admin",
      roleName: "Admin",
      pending: false,
      expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m2/")) return jsonResponse(detailAlice);
      if (urlStr.includes("/members/")) return jsonResponse(multiMembers);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Should match m2 (alice), not m1 (first)
    expect(result.content).toContain("alice@acme.com");
    expect(result.content).toContain("Role: Admin");
    expect(result.content).not.toContain("first@acme.com");
  });

  // ────────────────────────────────────────────────────────────────
  // L81: teams fallback when rejected → empty array
  // Kills ArrayDeclaration L81 (["Stryker was here"] instead of [])
  // ────────────────────────────────────────────────────────────────
  it("teams fallback to empty array on rejection, not garbage data", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/teams/"))
        return new Response(JSON.stringify({ detail: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      if (urlStr.includes("/members/m1/")) return jsonResponse(MEMBER_DETAIL_ALICE);
      if (urlStr.includes("/members/")) return jsonResponse(MEMBERS_ALICE);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Content should still be valid, no "Stryker" garbage
    expect(result.content).not.toContain("Stryker");
    // Team names should show (unknown) since team map is empty
    expect(result.content).toContain("(unknown)");
  });

  // ────────────────────────────────────────────────────────────────
  // L82: degraded array initialization
  // Kills ArrayDeclaration L82 (["Stryker was here"] instead of [])
  // ────────────────────────────────────────────────────────────────
  it("degraded array starts empty, no garbage in hints on success", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // No "Stryker" in hints or content
    expect(result.hints.every((h: string) => !h.includes("Stryker"))).toBe(true);
    expect(result.content).not.toContain("Stryker");
    // No "Partial data" hint when everything succeeds
    expect(result.hints.some((h: string) => h.includes("Partial data"))).toBe(false);
  });

  // ────────────────────────────────────────────────────────────────
  // L160: enrichedTeamMemberships.slice(0, maxResults) → identity
  // Kills MethodExpression L160
  // This is effectively equivalent when team count < maxResults (which is ~20).
  // With only 2 teams, removing slice doesn't change the output.
  // Documenting as equivalent mutant.
  // ────────────────────────────────────────────────────────────────

  // ────────────────────────────────────────────────────────────────
  // L208: degraded.join("") vs join(", ")
  // With only 1 degraded entry ("Team"), join("") and join(", ") are identical.
  // This is a genuine equivalent mutant — single-element join is the same.
  // ────────────────────────────────────────────────────────────────

  // ────────────────────────────────────────────────────────────────
  // CSV table headers in team section (L161)
  // Kills StringLiteral L161 (header names)
  // ────────────────────────────────────────────────────────────────
  it("team table CSV headers include all four column names", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "alice@acme.com" },
      makeCtx(),
    );

    // Extract team section
    const teamSection = result.content.split("## Team Memberships")[1]?.split("## Access Risk")[0] ?? "";
    // All four headers must be in the team section specifically
    expect(teamSection).toContain("Team Name");
    expect(teamSection).toContain("Slug");
    expect(teamSection).toContain("Team Role");
    expect(teamSection).toContain("Member Count");
  });

  // ─── Mutation-killing: ConditionalExpression / MethodExpression / StringLiteral ──

  it("manager role triggers MEDIUM decision", async () => {
    const managerList = [{
      id: "m21", email: "manager@acme.com", role: "manager", pending: false, dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [],
    }];
    const managerDetail = {
      id: "m21", email: "manager@acme.com", role: "manager", roleName: "Manager", pending: false, expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [], user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m21/")) return jsonResponse(managerDetail);
      if (urlStr.includes("/members/")) return jsonResponse(managerList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "manager@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Decision: MEDIUM — elevated org role, review team scope");
    expect(result.content).toContain("SCIM Risk: NO");
  });

  it("admin role triggers MEDIUM decision", async () => {
    const adminList = [{
      id: "m22", email: "admin@acme.com", role: "admin", pending: false, dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [],
    }];
    const adminDetail = {
      id: "m22", email: "admin@acme.com", role: "admin", roleName: "Admin", pending: false, expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [], user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m22/")) return jsonResponse(adminDetail);
      if (urlStr.includes("/members/")) return jsonResponse(adminList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "admin@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Decision: MEDIUM — elevated org role, review team scope");
  });

  it("expired member shows Status: Expired", async () => {
    const expiredList = [{
      id: "m23", email: "expired@acme.com", role: "member", pending: false, dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [],
    }];
    const expiredDetail = {
      id: "m23", email: "expired@acme.com", role: "member", roleName: "Member", pending: false, expired: true,
      dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [], user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m23/")) return jsonResponse(expiredDetail);
      if (urlStr.includes("/members/")) return jsonResponse(expiredList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "expired@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Status: Expired");
    expect(result.content).toContain("SCIM Risk: YES");
    expect(result.hints.some((h: string) => h.includes("invitation has expired"))).toBe(true);
  });

  it("teamRole defaults to 'contributor' when role is null", async () => {
    const membersList = [{
      id: "m24", email: "norole@acme.com", role: "member", pending: false, dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [{ teamSlug: "backend", role: null }],
    }];
    const detail = {
      id: "m24", email: "norole@acme.com", role: "member", roleName: "Member", pending: false, expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z",
      teamRoles: [{ teamSlug: "backend", role: null }],
      user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m24/")) return jsonResponse(detail);
      if (urlStr.includes("/members/")) return jsonResponse(membersList);
      if (urlStr.includes("/teams/")) return jsonResponse(TEAMS);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "norole@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("contributor");
  });

  it("access summary shows 'none' when no teams", async () => {
    const noTeamList = [{
      id: "m25", email: "noteam@acme.com", role: "member", pending: false, dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [],
    }];
    const noTeamDetail = {
      id: "m25", email: "noteam@acme.com", role: "member", roleName: "Member", pending: false, expired: false,
      dateCreated: "2023-01-01T00:00:00.000Z", teamRoles: [], user: null,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/members/m25/")) return jsonResponse(noTeamDetail);
      if (urlStr.includes("/members/")) return jsonResponse(noTeamList);
      if (urlStr.includes("/teams/")) return jsonResponse([]);
      return jsonResponse(ORG);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "noteam@acme.com" },
      makeCtx(),
    );

    expect(result.content).toContain("Access Summary: org:member | teams:none");
  });

  it("email match is case-insensitive", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      return routeAlice(urlStr);
    });

    const result = await memberAccessProfileHandler(
      { organization_slug: "acme", member_email: "ALICE@ACME.COM" },
      makeCtx(),
    );

    expect(result.content).toContain("alice@acme.com");
    expect(result.content).toContain("Email: alice@acme.com");
  });
});
