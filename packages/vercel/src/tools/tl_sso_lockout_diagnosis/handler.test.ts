import { describe, it, expect, vi, afterEach } from "vitest";
import { ssoLockoutDiagnosisHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

const baseTeam = {
  id: "team_abc123",
  slug: "my-team",
  name: "My Team",
  plan: "enterprise",
  saml: { enforced: true, connection: { type: "saml", status: "active", issuer: "https://idp.example.com" } },
  updatedAt: 1700000000000,
};

function mockMultipleEndpoints(c1: unknown, c2: unknown, c3: unknown | { _failWith: number }): void {
  globalThis.fetch = vi.fn(async (input: unknown) => {
    const urlStr = String(input);
    if (urlStr.includes("/v2/teams/")) return new Response(JSON.stringify(c1), { status: 200, headers: { "Content-Type": "application/json" } });
    if (urlStr.includes("/members")) return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
    if (urlStr.includes("/invites")) {
      const fail = c3 as { _failWith?: number };
      if (fail?._failWith !== undefined) return new Response(JSON.stringify({ error: "Error" }), { status: fail._failWith });
      return new Response(JSON.stringify(c3), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("Not Found", { status: 404 });
  }) as unknown as typeof globalThis.fetch;
}

describe("ssoLockoutDiagnosisHandler", () => {
  it("MEMBERSHIP_GAP — user not a member, no invite", async () => {
    mockMultipleEndpoints(
      baseTeam,
      { members: [{ uid: "user_other1", email: "other@example.com", role: "MEMBER", confirmed: true, joinedAt: 1699000000000 }], pagination: { count: 1, next: null } },
      { invitations: [] },
    );

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    expect(typeof result.content).toBe("string");
    // Verdict (L71 ConditionalExpression)
    expect(result.content).toContain("MEMBERSHIP_GAP");
    expect(result.content).toContain("NOT_MEMBER");
    // Section headers (L100-L142 StringLiteral)
    expect(result.content).toContain("## Lockout Diagnosis");
    expect(result.content).toContain("## Team SSO Configuration");
    expect(result.content).toContain("## Membership Status");
    expect(result.content).toContain("## Pending Invitation");
    // Context line (L97 StringLiteral)
    expect(result.content).toContain("SSO lockout diagnosis for locked@example.com on team My Team");
    expect(result.content).toContain("root cause: MEMBERSHIP_GAP");
    // Lockout diagnosis KV (L101-L105 StringLiteral)
    expect(result.content).toContain("Root Cause: MEMBERSHIP_GAP");
    expect(result.content).toContain("Membership Status: NOT_MEMBER");
    expect(result.content).toContain("SAML Enforced: true");
    // Team SSO KV (L109-L117 StringLiteral)
    expect(result.content).toContain("Team: My Team (my-team)");
    expect(result.content).toContain("Plan: enterprise");
    expect(result.content).toContain("Connection Status: active");
    expect(result.content).toContain("Connection Type: saml");
    expect(result.content).toContain("Issuer: https://idp.example.com");
    expect(result.content).toContain("Last Updated:");
    // No membership (L129 StringLiteral)
    expect(result.content).toContain("No active membership found for locked@example.com");
    expect(result.content).toContain("No pending invitation found for locked@example.com");
    // Hints (L146-L183)
    expect(result.hints.length).toBeGreaterThanOrEqual(5);
    expect(result.hints.some(h => h.includes("not a member"))).toBe(true);
    expect(result.hints.some(h => h.includes("Add them to the team"))).toBe(true);
    expect(result.hints.some(h => h.includes("Vercel SSO enforcement requires"))).toBe(true);
    expect(result.hints.some(h => h.includes("SAML connection status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("Pending invitations do not grant"))).toBe(true);
    expect(result.hints.some(h => h.includes("If SSO is not enforced"))).toBe(true);
    // Should NOT have IDP or SAML_MISCONFIG hints
    expect(result.hints.some(h => h.includes("IdP administrator"))).toBe(false);
    expect(result.hints.some(h => h.includes("SAML configuration in team security"))).toBe(false);
    // Mutation kills
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(50);
    for (const hint of result.hints) { expect(typeof hint).toBe("string"); expect(hint.length).toBeGreaterThan(10); }
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    expect(result).toHaveProperty("pagination");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("IDP_ESCALATION_REQUIRED — confirmed member, SAML active", async () => {
    mockMultipleEndpoints(
      baseTeam,
      { members: [{ uid: "user_locked1", email: "locked@example.com", role: "MEMBER", confirmed: true, joinedAt: 1699000000000 }], pagination: { count: 1, next: null } },
      { invitations: [] },
    );

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    // L75: samlEnforced && conn !== null && conn.status === "active" => IDP_ESCALATION_REQUIRED
    expect(result.content).toContain("IDP_ESCALATION_REQUIRED");
    expect(result.content).toContain("MEMBER");
    expect(result.content).toContain("locked@example.com");
    // Member section (L119-L128 StringLiteral)
    expect(result.content).toContain("UID: user_locked1");
    expect(result.content).toContain("Email: locked@example.com");
    expect(result.content).toContain("Role: MEMBER");
    expect(result.content).toContain("Confirmed: true");
    expect(result.content).toContain("Joined At:");
    // L169-L172: IDP_ESCALATION hint
    expect(result.hints.some(h => h.includes("IdP administrator"))).toBe(true);
    expect(result.hints.some(h => h.includes("attribute mappings"))).toBe(true);
    // Should NOT have membership gap hint
    expect(result.hints.some(h => h.includes("not a member"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("SAML_MISCONFIGURATION — member but SAML inactive", async () => {
    const teamWithInactiveSaml = {
      ...baseTeam,
      saml: { enforced: true, connection: { type: "saml", status: "inactive", issuer: "https://idp.example.com" } },
    };
    mockMultipleEndpoints(
      teamWithInactiveSaml,
      { members: [{ uid: "user_locked1", email: "locked@example.com", role: "MEMBER", confirmed: true, joinedAt: 1699000000000 }], pagination: { count: 1, next: null } },
      { invitations: [] },
    );

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    // L73: samlEnforced && (conn === null || conn.status !== "active") => SAML_MISCONFIGURATION
    expect(result.content).toContain("SAML_MISCONFIGURATION");
    expect(result.content).toContain("inactive");
    // L163-L167: SAML misconfig hint
    expect(result.hints.some(h => h.includes("SAML configuration"))).toBe(true);
    expect(result.hints.some(h => h.includes("ACS URL"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("SSO_NOT_ENFORCED — member but SSO not enforced", async () => {
    const teamNoSSO = {
      ...baseTeam,
      saml: { enforced: false, connection: null },
    };
    mockMultipleEndpoints(
      teamNoSSO,
      { members: [{ uid: "user_locked1", email: "locked@example.com", role: "MEMBER", confirmed: true, joinedAt: 1699000000000 }], pagination: { count: 1, next: null } },
      { invitations: [] },
    );

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    // L77: else => SSO_NOT_ENFORCED
    expect(result.content).toContain("SSO_NOT_ENFORCED");
    expect(result.content).toContain("SAML Enforced: false");
    // L173-L176: SSO_NOT_ENFORCED hint
    expect(result.hints.some(h => h.includes("SSO is not enforced"))).toBe(true);
    expect(result.hints.some(h => h.includes("password reset flow"))).toBe(true);
    // Connection N/A (L113-L115 OptionalChaining, StringLiteral)
    expect(result.content).toContain("Connection Status: N/A");
    expect(result.content).toContain("Connection Type: N/A");
    expect(result.content).toContain("Issuer: N/A");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("team not found raises error", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: "Not Found" }), { status: 404 })) as unknown as typeof globalThis.fetch;
    await expect(
      ssoLockoutDiagnosisHandler({ team_id: "team_nonexistent", user_email: "locked@example.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when invite list returns 403", async () => {
    mockMultipleEndpoints(
      baseTeam,
      { members: [{ uid: "user_locked1", email: "locked@example.com", role: "MEMBER", confirmed: true, joinedAt: 1699000000000 }], pagination: { count: 1, next: null } },
      { _failWith: 403 },
    );

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    expect(result.content).toContain("IDP_ESCALATION_REQUIRED");
    expect(result.content).toContain("Lockout Diagnosis");
    // L178-L179: degraded hint
    expect(result.hints.some(h => h.includes("unavailable"))).toBe(true);
    expect(result.hints.some(h => h.includes("Invitations"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("INVITED membership_status when user has pending invitation", async () => {
    mockMultipleEndpoints(
      baseTeam,
      { members: [], pagination: { count: 0, next: null } },
      { invitations: [{ uid: "invite_123", email: "locked@example.com", role: "MEMBER", createdAt: 1699500000000 }] },
    );

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    // L66: invite !== null => "INVITED"
    expect(result.content).toContain("MEMBERSHIP_GAP");
    expect(result.content).toContain("INVITED");
    // Invite section (L132-L139 StringLiteral)
    expect(result.content).toContain("## Pending Invitation");
    expect(result.content).toContain("UID: invite_123");
    expect(result.content).toContain("Email: locked@example.com");
    expect(result.content).toContain("Role: MEMBER");
    expect(result.content).toContain("Created At:");
    // L158-L161: INVITED hint
    expect(result.hints.some(h => h.includes("pending invitation"))).toBe(true);
    expect(result.hints.some(h => h.includes("accept the invitation"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("case-insensitive email matching for members and invites", async () => {
    mockMultipleEndpoints(
      baseTeam,
      { members: [{ uid: "user_upper", email: "LOCKED@EXAMPLE.COM", role: "MEMBER", confirmed: true, joinedAt: 1699000000000 }], pagination: { count: 1, next: null } },
      { invitations: [] },
    );

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    // L53: email.toLowerCase() matching
    expect(result.content).toContain("IDP_ESCALATION_REQUIRED");
    expect(result.content).toContain("MEMBER");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("handles team with no saml property", async () => {
    const teamNoSaml = { ...baseTeam, saml: undefined };
    mockMultipleEndpoints(
      teamNoSaml,
      { members: [{ uid: "user_x", email: "locked@example.com", role: "MEMBER", confirmed: true, joinedAt: 1699000000000 }], pagination: { count: 1, next: null } },
      { invitations: [] },
    );

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    // L215: team.saml ?? { enforced: false, connection: null }
    expect(result.content).toContain("SSO_NOT_ENFORCED");
    expect(result.content).toContain("SAML Enforced: false");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("handles members API returning flat array instead of {members: [...]}", async () => {
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const urlStr = String(input);
      if (urlStr.includes("/v2/teams/")) return new Response(JSON.stringify(baseTeam), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/members")) {
        // Flat array response (L35 ConditionalExpression)
        return new Response(JSON.stringify([
          { uid: "user_flat", email: "locked@example.com", role: "MEMBER", confirmed: true, joinedAt: 1699000000000 },
        ]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/invites")) return new Response(JSON.stringify({ invitations: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof globalThis.fetch;

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    expect(result.content).toContain("IDP_ESCALATION_REQUIRED");
    expect(result.content).toContain("UID: user_flat");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("handles invites API returning {invites: [...]} instead of {invitations: [...]}", async () => {
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const urlStr = String(input);
      if (urlStr.includes("/v2/teams/")) return new Response(JSON.stringify(baseTeam), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/members")) return new Response(JSON.stringify({ members: [], pagination: { count: 0, next: null } }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/invites")) {
        // {invites: [...]} wrapper (L44 ConditionalExpression)
        return new Response(JSON.stringify({ invites: [{ uid: "inv_alt", email: "locked@example.com", role: "MEMBER", createdAt: 1699500000000 }] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof globalThis.fetch;

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    expect(result.content).toContain("INVITED");
    expect(result.content).toContain("UID: inv_alt");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("formatDate formats timestamps correctly", async () => {
    mockMultipleEndpoints(
      { ...baseTeam, updatedAt: 1700000000000 },
      { members: [{ uid: "u1", email: "locked@example.com", role: "MEMBER", confirmed: true, joinedAt: 1699000000000, createdAt: 1698000000000 }], pagination: { count: 1, next: null } },
      { invitations: [] },
    );

    const result = await ssoLockoutDiagnosisHandler({ team_id: "team_abc123", user_email: "locked@example.com" }, makeCtx());
    // L84-L85: formatDate (StringLiteral, LogicalOperator)
    // L127: joinedAt ?? createdAt (LogicalOperator)
    expect(result.content).toContain("Last Updated:");
    expect(result.content).toContain("Joined At:");
    // Date should be ISO format like 2023-11-03
    expect(result.content).toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("cursor input is accepted and pagination is emitted correctly", async () => {
    mockMultipleEndpoints(
      baseTeam,
      { members: [{ uid: "u1", email: "locked@example.com", role: "MEMBER", confirmed: true, joinedAt: 1699000000000, createdAt: 1698000000000 }], pagination: { count: 1, next: null } },
      { invitations: [] },
    );
    const cursor = Buffer.from(JSON.stringify({ offset: 0 })).toString("base64");
    const result = await ssoLockoutDiagnosisHandler(
      { team_id: "team_abc123", user_email: "locked@example.com", cursor },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("SSO lockout diagnosis");
    expect(result.content).toContain("locked@example.com");
    expect(result).toHaveProperty("pagination");
  });
});
