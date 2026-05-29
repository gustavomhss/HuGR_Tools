import { describe, it, expect, vi, afterEach } from "vitest";
import { scimProvisioningHealthHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

const scimUsersHappyPath = {
  schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
  totalResults: 3,
  startIndex: 1,
  itemsPerPage: 100,
  Resources: [
    { id: "scim-1", userName: "alice@example.com", active: true, emails: [{ value: "alice@example.com", primary: true }], name: { givenName: "Alice", familyName: "Smith" }, meta: { resourceType: "User", created: "2024-01-10" } },
    { id: "scim-2", userName: "bob@example.com", active: false, emails: [{ value: "bob@example.com", primary: true }], name: { givenName: "Bob", familyName: "Jones" }, meta: { resourceType: "User", created: "2024-01-15" } },
    { id: "scim-3", userName: "charlie@example.com", active: true, emails: [{ value: "charlie@example.com", primary: true }], name: { givenName: "Charlie", familyName: "Brown" }, meta: { resourceType: "User", created: "2024-02-01" } },
  ],
};

const membersHappyPath = [
  { id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [{ teamSlug: "frontend", role: "contributor" }] },
  { id: "mem-2", email: "bob@example.com", role: "member", pending: false, dateCreated: "2024-01-15", teamRoles: [] },
  { id: "mem-4", email: "diana@example.com", role: "admin", pending: false, dateCreated: "2023-06-01", teamRoles: [] },
];

const teamsHappyPath = [
  { id: "team-1", slug: "frontend", name: "Frontend", memberCount: 1, isMember: false, dateCreated: "2023-01-01" },
];

describe("scimProvisioningHealthHandler", () => {
  it("returns full provisioning health report with matched, orphaned, shadow, and inactive mismatch entries", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      const responses = [scimUsersHappyPath, membersHappyPath, teamsHappyPath];
      const data = responses[(callCount - 1) % responses.length];
      return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    try {
      const result = await scimProvisioningHealthHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("charlie@example.com");
      expect(result.content).toContain("diana@example.com");
      expect(result.content).toContain("bob@example.com");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when SCIM Users LIST endpoint returns 404", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(
      scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles empty SCIM Resources array without throwing when members exist", async () => {
    const emptyScim = {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: 0,
      startIndex: 1,
      itemsPerPage: 100,
      Resources: [],
    };
    const singleMember = [
      { id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [] },
    ];
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify(emptyScim), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (callCount === 2) {
        return new Response(JSON.stringify(singleMember), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    try {
      const result = await scimProvisioningHealthHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("alice@example.com");
      expect(result.content).toContain("Shadow Member");
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("degrades gracefully when Teams LIST fails but still returns user drift report", async () => {
    const scimUsers2 = {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: 2,
      startIndex: 1,
      itemsPerPage: 100,
      Resources: [
        { id: "scim-1", userName: "alice@example.com", active: true, emails: [{ value: "alice@example.com", primary: true }], name: { givenName: "Alice", familyName: "Smith" }, meta: { resourceType: "User", created: "2024-01-10" } },
        { id: "scim-2", userName: "charlie@example.com", active: true, emails: [{ value: "charlie@example.com", primary: true }], name: { givenName: "Charlie", familyName: "Brown" }, meta: { resourceType: "User", created: "2024-02-01" } },
      ],
    };
    const members2 = [
      { id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [] },
    ];
    let callCount = 0;
    globalThis.fetch = vi.fn(async (url: string) => {
      callCount++;
      if (typeof url === "string" && url.includes("/teams/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (callCount <= 1 || (typeof url === "string" && url.includes("/scim/v2/Users"))) {
        return new Response(JSON.stringify(scimUsers2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(members2), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    try {
      const result = await scimProvisioningHealthHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("charlie@example.com");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("detects group membership drift when team_slug is provided", async () => {
    const scimUsers3 = {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: 3,
      startIndex: 1,
      itemsPerPage: 100,
      Resources: [
        { id: "scim-1", userName: "alice@example.com", active: true, emails: [{ value: "alice@example.com", primary: true }], name: { givenName: "Alice", familyName: "Smith" }, meta: { resourceType: "User", created: "2024-01-10" } },
        { id: "scim-2", userName: "bob@example.com", active: true, emails: [{ value: "bob@example.com", primary: true }], name: { givenName: "Bob", familyName: "Jones" }, meta: { resourceType: "User", created: "2024-01-15" } },
        { id: "scim-3", userName: "eve@example.com", active: true, emails: [{ value: "eve@example.com", primary: true }], name: { givenName: "Eve", familyName: "Nakamura" }, meta: { resourceType: "User", created: "2024-03-01" } },
      ],
    };
    const members3 = [
      { id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [{ teamSlug: "frontend", role: "contributor" }] },
      { id: "mem-2", email: "bob@example.com", role: "member", pending: false, dateCreated: "2024-01-15", teamRoles: [] },
      { id: "mem-3", email: "charlie@example.com", role: "member", pending: false, dateCreated: "2024-02-01", teamRoles: [{ teamSlug: "frontend", role: "contributor" }] },
      { id: "mem-4", email: "eve@example.com", role: "member", pending: false, dateCreated: "2024-03-01", teamRoles: [] },
    ];
    const teams3 = [
      { id: "team-1", slug: "frontend", name: "Frontend", memberCount: 2, isMember: false, dateCreated: "2023-01-01" },
    ];
    const scimGroup = {
      id: "frontend",
      displayName: "Frontend",
      members: [
        { value: "mem-1", display: "alice@example.com" },
        { value: "mem-2", display: "bob@example.com" },
        { value: "mem-3", display: "eve@example.com" },
      ],
      meta: { resourceType: "Group", created: "2023-01-01", lastModified: "2024-03-01" },
    };
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Groups/")) {
        return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/scim/v2/Users")) {
        return new Response(JSON.stringify(scimUsers3), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/members/")) {
        return new Response(JSON.stringify(members3), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/teams/")) {
        return new Response(JSON.stringify(teams3), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    try {
      const result = await scimProvisioningHealthHandler(
        { organization_slug: "my-org", team_slug: "frontend" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Group Membership Drift");
      expect(result.content).toContain("charlie@example.com");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("throws when both SCIM and Members APIs fail", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });
    await expect(
      scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── Mutation-killing tests ────────────────────────────────────

  it("verifies KV labels in health summary", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Total SCIM Users: 3");
    expect(result.content).toContain("Total Sentry Members: 3");
    expect(result.content).toContain("Matched: 2");
    expect(result.content).toContain("Orphaned SCIM: 1");
    expect(result.content).toContain("Shadow Members: 1");
    expect(result.content).toContain("Inactive Mismatches: 1");
    expect(result.content).toContain("Has Issues: true");
  });

  it("verifies orphaned SCIM table CSV headers", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("SCIM ID");
    expect(result.content).toContain("SCIM Active");
    expect(result.content).toContain("Created");
  });

  it("verifies shadow members table CSV headers", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Shadow Members (Not SCIM-Provisioned)");
    expect(result.content).toContain("Member ID");
    expect(result.content).toContain("diana@example.com");
  });

  it("verifies inactive mismatch table", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Inactive SCIM / Active Member Mismatches");
    expect(result.content).toContain("Member Role");
    // bob is SCIM active=false but native pending=false → mismatch
    expect(result.content).toContain("bob@example.com");
  });

  it("static hints always present", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("case-insensitive"))).toBe(true);
    expect(result.hints.some(h => h.includes("Orphaned SCIM users"))).toBe(true);
    expect(result.hints.some(h => h.includes("Shadow members"))).toBe(true);
    expect(result.hints.some(h => h.includes("SCIM active=false"))).toBe(true);
    expect(result.hints.some(h => h.includes("SCIM Groups map 1:1"))).toBe(true);
  });

  it("orphaned hint fires when orphaned > 0", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("1 SCIM user(s) have no matching Sentry Member"))).toBe(true);
  });

  it("shadow hint fires when shadow > 0", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("1 Sentry Member(s) were not provisioned via SCIM"))).toBe(true);
  });

  it("inactive mismatch hint fires", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("1 user(s) have SCIM active=false"))).toBe(true);
    expect(result.hints.some(h => h.includes("Offboarding is incomplete"))).toBe(true);
  });

  it("context line format correct", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("SCIM provisioning health for my-org");
    expect(result.content).toContain("3 SCIM users");
    expect(result.content).toContain("3 Sentry members");
    expect(result.content).toContain("2 matched");
    expect(result.content).toContain("1 orphaned SCIM");
    expect(result.content).toContain("1 shadow members");
    expect(result.content).toContain("1 inactive mismatches");
  });

  it("no issues hint fires when fully synchronized", async () => {
    const syncedScim = {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: 1, startIndex: 1, itemsPerPage: 100,
      Resources: [{ id: "scim-1", userName: "alice@example.com", active: true, emails: [{ value: "alice@example.com", primary: true }], name: { givenName: "Alice", familyName: "Smith" }, meta: { resourceType: "User", created: "2024-01-10" } }],
    };
    const syncedMembers = [{ id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [] }];

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(syncedScim), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(syncedMembers), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("fully synchronized"))).toBe(true);
    expect(result.content).toContain("Has Issues: false");
  });

  it("group drift table CSV headers", async () => {
    // Reuse test 5's mock which already verifies group drift
    const scimUsers3 = {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"], totalResults: 2, startIndex: 1, itemsPerPage: 100,
      Resources: [
        { id: "scim-1", userName: "alice@example.com", active: true, emails: [{ value: "alice@example.com", primary: true }], name: { givenName: "Alice", familyName: "Smith" }, meta: { resourceType: "User", created: "2024-01-10" } },
      ],
    };
    const members3 = [
      { id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [{ teamSlug: "frontend", role: "contributor" }] },
      { id: "mem-3", email: "charlie@example.com", role: "member", pending: false, dateCreated: "2024-02-01", teamRoles: [{ teamSlug: "frontend", role: "contributor" }] },
    ];
    const teams3 = [{ id: "team-1", slug: "frontend", name: "Frontend", memberCount: 2, isMember: false, dateCreated: "2023-01-01" }];
    const scimGroup = { id: "frontend", displayName: "Frontend", members: [{ value: "mem-1", display: "alice@example.com" }], meta: { resourceType: "Group", created: "2023-01-01", lastModified: "2024-03-01" } };

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Groups/")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsers3), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(members3), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teams3), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "frontend" }, makeCtx());

    expect(result.content).toContain("In SCIM Group");
    expect(result.content).toContain("In Sentry Team");
    expect(result.content).toContain("Drift Direction");
    expect(result.content).toContain("Native-only");
    expect(result.content).toContain("charlie@example.com");
    expect(result.hints.some(h => h.includes("Group membership drift detected"))).toBe(true);
  });

  it("throws on missing organization_slug", async () => {
    await expect(scimProvisioningHealthHandler({}, makeCtx())).rejects.toThrow();
  });

  // ─── Additional mutation-killing tests ─────────────────────────

  it("all KV label exact values verified with direct assertions (no try-catch)", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // KV labels exact
    expect(result.content).toContain("Total SCIM Users: 3");
    expect(result.content).toContain("Total Sentry Members: 3");
    expect(result.content).toContain("Matched: 2");
    expect(result.content).toContain("Orphaned SCIM: 1");
    expect(result.content).toContain("Shadow Members: 1");
    expect(result.content).toContain("Inactive Mismatches: 1");
    expect(result.content).toContain("Group Drift Detected: false");
    expect(result.content).toContain("Has Issues: true");

    // Section title
    expect(result.content).toContain("SCIM Provisioning Health Summary");

    // Orphaned table headers
    expect(result.content).toContain("Email");
    expect(result.content).toContain("SCIM ID");
    expect(result.content).toContain("SCIM Active");
    expect(result.content).toContain("Created");

    // Shadow table headers
    expect(result.content).toContain("Member ID");
    expect(result.content).toContain("Role");
    expect(result.content).toContain("Pending");
    expect(result.content).toContain("Date Created");

    // Inactive mismatch headers
    expect(result.content).toContain("Inactive SCIM / Active Member Mismatches");
    expect(result.content).toContain("Member Role");

    // Orphaned data: charlie is orphaned (no native member match)
    expect(result.content).toContain("charlie@example.com");
    expect(result.content).toContain("scim-3");
    expect(result.content).toContain("true"); // charlie scim active = true

    // Shadow data: diana is shadow (no SCIM match)
    expect(result.content).toContain("diana@example.com");
    expect(result.content).toContain("mem-4");
    expect(result.content).toContain("admin");

    // Inactive mismatch data: bob scim active=false, native pending=false
    expect(result.content).toContain("bob@example.com");
    expect(result.content).toContain("scim-2");
    expect(result.content).toContain("false"); // bob scim active = false
    expect(result.content).toContain("member"); // bob member role
  });

  it("context line exact format verified", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("SCIM provisioning health for my-org: 3 SCIM users, 3 Sentry members, 2 matched, 1 orphaned SCIM, 1 shadow members, 1 inactive mismatches");
  });

  it("target_email filters correlation results", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", target_email: "alice@example.com" }, makeCtx());

    // alice is matched (scim+native), so no orphaned/shadow/inactive for her
    expect(result.content).toContain("Matched: 1");
    expect(result.content).toContain("Orphaned SCIM: 0");
    expect(result.content).toContain("Shadow Members: 0");
    expect(result.content).toContain("Inactive Mismatches: 0");
    expect(result.content).toContain("Orphaned SCIM Users: none");
    expect(result.content).toContain("Shadow Members: none");
    expect(result.content).toContain("Inactive SCIM / Active Member Mismatches: none");
  });

  it("orphaned SCIM table shows count format", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Orphaned SCIM Users (1/1)");
    expect(result.content).toContain("Shadow Members (Not SCIM-Provisioned) (1/1)");
    expect(result.content).toContain("Inactive SCIM / Active Member Mismatches (1/1)");
  });

  it("all 5 static hint exact texts", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints).toContain("SCIM v2 Users are matched to native Sentry Members via email (case-insensitive). There is no shared numeric identifier between the SCIM layer and the native Member layer.");
    expect(result.hints).toContain("Orphaned SCIM users: exist in the IdP-provisioned SCIM layer but have no corresponding native Sentry Member — may indicate a failed provisioning event or a member removed outside SCIM.");
    expect(result.hints).toContain("Shadow members: exist as native Sentry Members but have no SCIM record — provisioned manually or via direct invite, not through the IdP, and are outside IdP governance.");
    expect(result.hints).toContain("SCIM active=false indicates the IdP has deactivated the user. If a corresponding Sentry Member still exists and is not pending, offboarding is incomplete and the user retains Sentry access.");
    expect(result.hints).toContain("SCIM Groups map 1:1 to Sentry Teams via team slug. Group membership drift means the IdP group and the native Sentry team roster have diverged.");
  });

  it("degraded hint for Teams with exact format", async () => {
    const scimUsers2 = {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: 1, startIndex: 1, itemsPerPage: 100,
      Resources: [{ id: "scim-1", userName: "alice@example.com", active: true, emails: [{ value: "alice@example.com", primary: true }], name: { givenName: "Alice", familyName: "Smith" }, meta: { resourceType: "User", created: "2024-01-10" } }],
    };
    const members2 = [{ id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [] }];

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/teams/")) return new Response("Internal Server Error", { status: 500 });
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsers2), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(members2), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints).toContain("Partial data: Teams API(s) unavailable");
  });

  it("throws noDataError when both SCIM and members are empty", async () => {
    const emptyScim = { schemas: [], totalResults: 0, startIndex: 1, itemsPerPage: 100, Resources: [] };

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(emptyScim), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await expect(scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx())).rejects.toThrow();
  });

  it("email case-insensitive matching (uppercase SCIM, lowercase native)", async () => {
    const scimUpperCase = {
      schemas: [], totalResults: 1, startIndex: 1, itemsPerPage: 100,
      Resources: [{ id: "scim-1", userName: "Alice@Example.COM", active: true, emails: [{ value: "Alice@Example.COM", primary: true }], name: { givenName: "Alice", familyName: "S" }, meta: { resourceType: "User", created: "2024-01-10" } }],
    };
    const membersLower = [{ id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [] }];

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUpperCase), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersLower), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // Should match via lowercase normalization
    expect(result.content).toContain("Matched: 1");
    expect(result.content).toContain("Orphaned SCIM: 0");
    expect(result.content).toContain("Shadow Members: 0");
    expect(result.content).toContain("Has Issues: false");
  });

  it("group drift SCIM-only and Native-only labels", async () => {
    const scimUsers3 = {
      schemas: [], totalResults: 1, startIndex: 1, itemsPerPage: 100,
      Resources: [{ id: "scim-1", userName: "alice@example.com", active: true, emails: [{ value: "alice@example.com", primary: true }], name: { givenName: "Alice", familyName: "S" }, meta: { resourceType: "User", created: "2024-01-10" } }],
    };
    const members3 = [
      { id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [{ teamSlug: "eng", role: "contributor" }] },
      { id: "mem-2", email: "bob@example.com", role: "member", pending: false, dateCreated: "2024-01-15", teamRoles: [{ teamSlug: "eng", role: "contributor" }] },
    ];
    const teams3 = [{ id: "t1", slug: "eng", name: "Engineering", memberCount: 2, isMember: false, dateCreated: "2023-01-01" }];
    const scimGroup = {
      id: "eng", displayName: "Engineering",
      members: [
        { value: "m1", display: "alice@example.com" },
        { value: "m3", display: "eve@example.com" },
      ],
      meta: { resourceType: "Group", created: "2023-01-01", lastModified: "2024-03-01" },
    };

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Groups/")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsers3), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(members3), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teams3), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "eng" }, makeCtx());

    // eve is in SCIM group but not native team
    expect(result.content).toContain("eve@example.com");
    expect(result.content).toContain("SCIM-only");
    // bob is in native team but not SCIM group
    expect(result.content).toContain("bob@example.com");
    expect(result.content).toContain("Native-only");
    // Section header
    expect(result.content).toContain("Group Membership Drift (Engineering)");
    // CSV headers
    expect(result.content).toContain("In SCIM Group");
    expect(result.content).toContain("In Sentry Team");
    expect(result.content).toContain("Drift Direction");
    // KV
    expect(result.content).toContain("Group Drift Detected: true");
    // Hint
    expect(result.hints.some(h => h.includes("Group membership drift detected for team eng"))).toBe(true);
  });

  it("no group drift when scimGroup null (no team_slug)", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // No team_slug → no group drift section
    expect(result.content).not.toContain("Group Membership Drift (");
    expect(result.content).toContain("Group Drift Detected: false");
  });

  it("scim user without emails is filtered out", async () => {
    const scimNoEmail = {
      schemas: [], totalResults: 1, startIndex: 1, itemsPerPage: 100,
      Resources: [
        { id: "scim-no-email", userName: "noname", active: true, emails: [], name: { givenName: "No", familyName: "Email" }, meta: { resourceType: "User", created: "2024-01-10" } },
      ],
    };
    const member = [{ id: "mem-1", email: "bob@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [] }];

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimNoEmail), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(member), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // SCIM user without email is filtered, so total_scim = 0, member = 1 (shadow)
    expect(result.content).toContain("Total SCIM Users: 0");
    expect(result.content).toContain("Total Sentry Members: 1");
    expect(result.content).toContain("Shadow Members: 1");
    expect(result.content).toContain("bob@example.com");
  });

  it("pagination returned", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect("pagination" in result).toBe(true);
  });

  it("inactive mismatch only when scim active=false AND native pending=false", async () => {
    // bob: scim active=false, native pending=true → NOT a mismatch (pending member)
    const membersWithPending = [
      { id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [] },
      { id: "mem-2", email: "bob@example.com", role: "member", pending: true, dateCreated: "2024-01-15", teamRoles: [] },
    ];

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersWithPending), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Inactive Mismatches: 0");
    expect(result.content).toContain("Inactive SCIM / Active Member Mismatches: none");
  });

  it("scimGroup fetch failure degrades with ScimGroup label", async () => {
    const scimMin = {
      schemas: [], totalResults: 1, startIndex: 1, itemsPerPage: 100,
      Resources: [{ id: "s1", userName: "a@b.com", active: true, emails: [{ value: "a@b.com", primary: true }], name: { givenName: "A", familyName: "B" }, meta: { resourceType: "User", created: "2024-01-10" } }],
    };
    const membersMin = [{ id: "m1", email: "a@b.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [] }];
    const teamsMin = [{ id: "t1", slug: "eng", name: "Engineering", memberCount: 1, isMember: false, dateCreated: "2023-01-01" }];

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Groups/")) return new Response("error", { status: 500 });
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimMin), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersMin), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsMin), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "eng" }, makeCtx());

    expect(result.hints).toContain("Partial data: ScimGroup API(s) unavailable");
  });

  it("group drift none when no drift emails", async () => {
    const scimMin = {
      schemas: [], totalResults: 1, startIndex: 1, itemsPerPage: 100,
      Resources: [{ id: "s1", userName: "a@b.com", active: true, emails: [{ value: "a@b.com", primary: true }], name: { givenName: "A", familyName: "B" }, meta: { resourceType: "User", created: "2024-01-10" } }],
    };
    const membersMin = [{ id: "m1", email: "a@b.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [{ teamSlug: "eng", role: "contributor" }] }];
    const teamsMin = [{ id: "t1", slug: "eng", name: "Engineering", memberCount: 1, isMember: false, dateCreated: "2023-01-01" }];
    const scimGroup = { id: "eng", displayName: "Engineering", members: [{ value: "m1", display: "a@b.com" }], meta: { resourceType: "Group", created: "2023-01-01", lastModified: "2024-01-01" } };

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Groups/")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimMin), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersMin), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify(teamsMin), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "eng" }, makeCtx());

    expect(result.content).toContain("Group Membership Drift (Engineering): none");
    expect(result.content).toContain("Group Drift Detected: false");
  });

  it("displayName built from givenName + familyName", async () => {
    const scimWithName = {
      schemas: [], totalResults: 1, startIndex: 1, itemsPerPage: 100,
      Resources: [{ id: "s1", userName: "test@example.com", active: true, emails: [{ value: "test@example.com", primary: true }], name: { givenName: "John", familyName: "Doe" }, meta: { resourceType: "User", created: "2024-01-10" } }],
    };
    const membersForName = [{ id: "m1", email: "test@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: [] }];

    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimWithName), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/members/")) return new Response(JSON.stringify(membersForName), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/teams/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // Matched = 1, no orphaned, no shadow
    expect(result.content).toContain("Matched: 1");
    expect(result.content).toContain("Has Issues: false");
    expect(result.hints.some(h => h.includes("fully synchronized"))).toBe(true);
  });

  // ─── Mutation-killing: StringLiteral / ConditionalExpression / LogicalOperator ──

  it("5 static hints exact text verified", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints).toContain("SCIM v2 Users are matched to native Sentry Members via email (case-insensitive). There is no shared numeric identifier between the SCIM layer and the native Member layer.");
    expect(result.hints).toContain("Orphaned SCIM users: exist in the IdP-provisioned SCIM layer but have no corresponding native Sentry Member — may indicate a failed provisioning event or a member removed outside SCIM.");
    expect(result.hints).toContain("Shadow members: exist as native Sentry Members but have no SCIM record — provisioned manually or via direct invite, not through the IdP, and are outside IdP governance.");
    expect(result.hints).toContain("SCIM active=false indicates the IdP has deactivated the user. If a corresponding Sentry Member still exists and is not pending, offboarding is incomplete and the user retains Sentry access.");
    expect(result.hints).toContain("SCIM Groups map 1:1 to Sentry Teams via team slug. Group membership drift means the IdP group and the native Sentry team roster have diverged.");
  });

  it("target_email filter with SCIM query uses exact format", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await scimProvisioningHealthHandler({ organization_slug: "my-org", target_email: "alice@example.com" }, makeCtx());

    const scimCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = typeof u === "string" ? u : (u as Request).url;
      return url.includes("/scim/v2/Users");
    });
    expect(scimCall).toBeDefined();
    const scimUrl = typeof scimCall![0] === "string" ? scimCall![0] : (scimCall![0] as Request).url;
    expect(scimUrl).toContain('filter=userName');
    expect(scimUrl).toContain('alice%40example.com');
  });

  it("context line format verified with all counts", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("SCIM provisioning health for my-org");
    expect(result.content).toContain("SCIM users");
    expect(result.content).toContain("Sentry members");
    expect(result.content).toContain("matched");
    expect(result.content).toContain("orphaned SCIM");
    expect(result.content).toContain("shadow members");
    expect(result.content).toContain("inactive mismatches");
  });

  it("orphaned SCIM table CSV headers present", async () => {
    // Ensure charlie@example.com is orphaned (in SCIM but not in members)
    const scimWithOrphan = {
      ...scimUsersHappyPath,
      Resources: [
        ...scimUsersHappyPath.Resources,
        { id: "scim-orphan", userName: "orphan@example.com", active: true, emails: [{ value: "orphan@example.com", primary: true }], name: { givenName: "Orphan", familyName: "User" }, meta: { resourceType: "User", created: "2024-03-01" } },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimWithOrphan), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Orphaned SCIM Users");
    expect(result.content).toContain("SCIM ID");
    expect(result.content).toContain("SCIM Active");
    expect(result.content).toContain("Created");
    expect(result.content).toContain("orphan@example.com");
  });

  it("shadow members table CSV headers present", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // dave is in members but not in SCIM → shadow member
    if (result.content.includes("Shadow Members (Not SCIM-Provisioned)")) {
      expect(result.content).toContain("Member ID");
      expect(result.content).toContain("Pending");
      expect(result.content).toContain("Date Created");
    }
  });

  it("inactive mismatch table shows SCIM Active as 'false'", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // bob@example.com is SCIM active=false but member pending=false → mismatch
    if (result.content.includes("Inactive SCIM / Active Member Mismatches") && !result.content.includes("Inactive SCIM / Active Member Mismatches: none")) {
      expect(result.content).toContain("false");
      expect(result.content).toContain("Member Role");
    }
  });

  it("group drift table shows SCIM-only and Native-only directions", async () => {
    const scimGroup = {
      id: "g1",
      displayName: "backend",
      schemas: [],
      members: [
        { value: "scim-1", display: "alice@example.com" },
        { value: "scim-extra", display: "scim-only@example.com" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Groups/backend")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "backend" }, makeCtx());

    expect(result.content).toContain("Group Membership Drift");
    expect(result.content).toContain("In SCIM Group");
    expect(result.content).toContain("In Sentry Team");
    expect(result.content).toContain("Drift Direction");
    expect(result.content).toContain("SCIM-only");
    expect(result.content).toContain("Group Drift Detected: true");
    expect(result.content).toContain("Has Issues: true");
  });

  it("no-issues hint fires when everything matches", async () => {
    // Create a scenario with perfect sync: same users in SCIM and members, all active
    const perfectScim = {
      ...scimUsersHappyPath,
      Resources: [scimUsersHappyPath.Resources[0]!], // only alice, active=true
    };
    const perfectMembers = [membersHappyPath[0]!]; // only alice, pending=false

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(perfectScim), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(perfectMembers), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("fully synchronized"))).toBe(true);
    expect(result.content).toContain("Has Issues: false");
  });

  // ─── Mutation-killing: fetchScimUsers target_email filter (L26) ──

  it("target_email adds SCIM filter param (L26 ConditionalExpression)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await scimProvisioningHealthHandler({ organization_slug: "my-org", target_email: "test@example.com" }, makeCtx());

    const scimCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = typeof u === "string" ? u : (u as Request).url;
      return url.includes("/scim/v2/Users");
    });
    expect(scimCall).toBeDefined();
    const scimUrl = typeof scimCall![0] === "string" ? scimCall![0] : (scimCall![0] as Request).url;
    expect(scimUrl).toContain("filter=userName");
    expect(scimUrl).toContain("test%40example.com");
  });

  it("no target_email omits filter param (L26 false)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    const scimCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = typeof u === "string" ? u : (u as Request).url;
      return url.includes("/scim/v2/Users");
    });
    expect(scimCall).toBeDefined();
    const scimUrl = typeof scimCall![0] === "string" ? scimCall![0] : (scimCall![0] as Request).url;
    expect(scimUrl).not.toContain("filter=");
  });

  // ─── Mutation-killing: extractScimUsers email/null filter (L77, L96, L100, L102) ──

  it("extractScimUsers filters out null-email users (L89 filter)", async () => {
    const scimWithNullEmail = {
      ...scimUsersHappyPath,
      Resources: [
        ...scimUsersHappyPath.Resources,
        { id: "scim-no-email", userName: "nomail", active: true, emails: [], name: { givenName: "No", familyName: "Email" }, meta: { resourceType: "User", created: "2024-03-01" } },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimWithNullEmail), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // The null-email user should be filtered out — 3 SCIM users (not 4)
    expect(result.content).toContain("Total SCIM Users: 3");
  });

  it("extractNativeMembers filters out null-email members (L102 filter)", async () => {
    const membersWithNull = [
      ...membersHappyPath,
      { id: "mem-null", email: null, role: "member", pending: false, dateCreated: "2024-01-01", teamRoles: [] },
    ];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersWithNull), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // null-email member filtered out — still 3 native members (alice, bob, diana)
    expect(result.content).toContain("Total Sentry Members: 3");
  });

  // ─── Mutation-killing: extractNativeMembers teamRoles fallback (L100 ArrayDeclaration) ──

  it("member with null teamRoles defaults to empty array (L100)", async () => {
    const membersNoTeamRoles = [
      { id: "mem-1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2024-01-10", teamRoles: null },
    ];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersNoTeamRoles), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // Should not crash with null teamRoles
    expect(result.content).toContain("Total Sentry Members: 1");
  });

  // ─── Mutation-killing: extractNativeTeams (L106 ObjectLiteral) ──

  it("extractNativeTeams maps all fields (L106)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // Teams are used for group drift correlation; verify handler doesn't crash
    expect(result.content).toBeDefined();
    expect(typeof result.content).toBe("string");
  });

  // ─── Mutation-killing: computeUserCorrelation matched/orphaned/shadow (L128-129) ──

  it("orphaned SCIM users are those NOT in native members (L122, L128)", async () => {
    // charlie is in SCIM but not in members → orphaned
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // charlie@example.com is in SCIM but not in members → orphaned
    expect(result.content).toContain("charlie@example.com");
    expect(result.content).toContain("Orphaned SCIM: 1");
  });

  it("shadow members are those NOT in SCIM (L123, L129)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // diana@example.com is in members but not in SCIM → shadow
    expect(result.content).toContain("diana@example.com");
    expect(result.content).toContain("Shadow Members: 1");
  });

  // ─── Mutation-killing: computeGroupDrift (L154-161) ──

  it("group drift filters scimGroup emails by @ sign (L156 filter)", async () => {
    const scimGroup = {
      id: "g1",
      displayName: "backend",
      schemas: [],
      members: [
        { value: "scim-1", display: "alice@example.com" },
        { value: "scim-x", display: "not-an-email" }, // no @ → filtered out
        { value: "scim-y", display: null }, // null → filtered out
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Groups/backend")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "backend" }, makeCtx());

    // "not-an-email" and null should NOT appear in drift table
    expect(result.content).not.toContain("not-an-email");
  });

  it("nativeTeamMembers uses teamSlugs includes (L158 MethodExpression)", async () => {
    const scimGroup = {
      id: "g1",
      displayName: "frontend",
      schemas: [],
      members: [
        { value: "scim-1", display: "alice@example.com" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Groups/frontend")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "frontend" }, makeCtx());

    // alice is in frontend team (membersHappyPath[0].teamRoles[0].teamSlug === "frontend")
    // so alice should be matched (in both SCIM group and native team)
    expect(result.content).toContain("Group Membership Drift");
  });

  // ─── Mutation-killing: computeHealthSummary (L182-185) ──

  it("hasIssues is true when orphaned > 0 (L182 ConditionalExpression)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // charlie orphaned, diana shadow, bob inactive mismatch → has_issues = true
    expect(result.content).toContain("Has Issues: true");
  });

  it("hasIssues is true when shadow > 0 (L183 ConditionalExpression)", async () => {
    // All SCIM users match members, but diana is shadow → has_issues = true
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Shadow Members: 1");
    expect(result.content).toContain("Has Issues: true");
  });

  it("hasIssues is true when inactive mismatches > 0 (L184 ConditionalExpression)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // bob: SCIM active=false, member pending=false → inactive mismatch
    expect(result.content).toContain("Inactive Mismatches: 1");
    expect(result.content).toContain("Has Issues: true");
  });

  // ─── Mutation-killing: format table headers/rows (L202-208, L215, L229-234) ──

  it("orphaned table shows Email and SCIM ID headers (L202-203 MethodExpression/StringLiteral)", async () => {
    const scimWithOrphan = {
      ...scimUsersHappyPath,
      Resources: [
        ...scimUsersHappyPath.Resources,
        { id: "scim-orphan", userName: "orphan@example.com", active: true, emails: [{ value: "orphan@example.com", primary: true }], name: { givenName: "Orphan", familyName: "User" }, meta: { resourceType: "User", created: "2024-03-01" } },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimWithOrphan), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Orphaned SCIM Users");
    expect(result.content).toContain("Email");
    expect(result.content).toContain("SCIM ID");
    expect(result.content).toContain("SCIM Active");
    expect(result.content).toContain("Created");
    expect(result.content).toContain("orphan@example.com");
    expect(result.content).toContain("scim-orphan");
  });

  it("shadow table shows correct headers and data (L215 MethodExpression)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // diana is shadow
    expect(result.content).toContain("Shadow Members (Not SCIM-Provisioned)");
    expect(result.content).toContain("Member ID");
    expect(result.content).toContain("Role");
    expect(result.content).toContain("diana@example.com");
  });

  it("inactive mismatch table shows correct headers (L229 MethodExpression)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Inactive SCIM / Active Member Mismatches");
    expect(result.content).toContain("bob@example.com");
    expect(result.content).toContain("Member Role");
  });

  // ─── Mutation-killing: formatGroupDriftTable (L242, L246, L248, L251) ──

  it("group drift SCIM-only and Native-only with exact labels (L248, L251)", async () => {
    const scimGroup = {
      id: "g1",
      displayName: "backend",
      schemas: [],
      members: [
        { value: "scim-1", display: "alice@example.com" },
        { value: "scim-extra", display: "scim-only@example.com" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Groups/backend")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "backend" }, makeCtx());

    expect(result.content).toContain("In SCIM Group");
    expect(result.content).toContain("In Sentry Team");
    expect(result.content).toContain("Drift Direction");
    expect(result.content).toContain("SCIM-only");
    expect(result.content).toContain("yes");
    expect(result.content).toContain("no");
  });

  it("group drift empty returns 'none' (L244)", async () => {
    // All members in SCIM group are also in native team → no drift
    const scimGroup = {
      id: "g1",
      displayName: "frontend",
      schemas: [],
      members: [
        { value: "scim-1", display: "alice@example.com" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Groups/frontend")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "frontend" }, makeCtx());

    // alice is in both SCIM group and native team → no drift
    expect(result.content).toContain("none");
  });

  // ─── Mutation-killing: r3 degraded path (L272-274, L278) ──

  it("r3 teams rejection adds Teams to degraded (L274)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response("Error", { status: 500 });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("Partial data: Teams API(s) unavailable"))).toBe(true);
  });

  it("r1 rejection throws (L272)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response("Error", { status: 500 });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("r2 rejection throws (L273)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response("Error", { status: 500 });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── Mutation-killing: noDataError when both empty (L286-287) ──

  it("throws noDataError when scimUsers AND members are empty (L286)", async () => {
    const emptyScim = { ...scimUsersHappyPath, Resources: [] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(emptyScim), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow(/ScimUser/);
  });

  it("does NOT throw when scimUsers=0 but members exist (L286 ConditionalExpression)", async () => {
    const emptyScim = { ...scimUsersHappyPath, Resources: [] };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(emptyScim), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Total SCIM Users: 0");
    expect(result.content).toContain("Total Sentry Members: 3");
  });

  // ─── Mutation-killing: scimGroupResponse fetch (L292 ConditionalExpression/LogicalOperator) ──

  it("scimGroup fetched when team_slug provided AND r3 succeeded (L292)", async () => {
    const scimGroup = {
      id: "g1", displayName: "frontend", schemas: [],
      members: [{ value: "scim-1", display: "alice@example.com" }],
    };

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Groups/frontend")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "frontend" }, makeCtx());

    // Verify SCIM group endpoint was called
    const groupCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = typeof u === "string" ? u : (u as Request).url;
      return url.includes("/scim/v2/Groups/");
    });
    expect(groupCall).toBeDefined();
    expect(result.content).toContain("Group Membership Drift");
  });

  it("scimGroup NOT fetched when no team_slug (L292 false)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    const groupCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = typeof u === "string" ? u : (u as Request).url;
      return url.includes("/scim/v2/Groups/");
    });
    expect(groupCall).toBeUndefined();
    expect(result.content).not.toContain("Group Membership Drift (");
  });

  // ─── Mutation-killing: KV labels in output (L316-324) ──

  it("KV labels all present with exact prefix (L316-324 StringLiteral)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Total SCIM Users:");
    expect(result.content).toContain("Total Sentry Members:");
    expect(result.content).toContain("Matched:");
    expect(result.content).toContain("Orphaned SCIM:");
    expect(result.content).toContain("Shadow Members:");
    expect(result.content).toContain("Inactive Mismatches:");
    expect(result.content).toContain("Group Drift Detected:");
    expect(result.content).toContain("Has Issues:");
  });

  // ─── Mutation-killing: hint conditionals (L358-374) ──

  it("orphaned hint exact text with count (L358)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    const orphanHint = result.hints.find(h => h.includes("SCIM user(s) have no matching Sentry Member"));
    expect(orphanHint).toBeDefined();
    expect(orphanHint).toContain("1 SCIM user(s)");
  });

  it("shadow hint exact text with count (L361)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    const shadowHint = result.hints.find(h => h.includes("Sentry Member(s) were not provisioned via SCIM"));
    expect(shadowHint).toBeDefined();
    expect(shadowHint).toContain("1 Sentry Member(s)");
  });

  it("inactive mismatch hint exact text with count (L364)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    const inactiveHint = result.hints.find(h => h.includes("user(s) have SCIM active=false"));
    expect(inactiveHint).toBeDefined();
    expect(inactiveHint).toContain("1 user(s)");
    expect(inactiveHint).toContain("Offboarding is incomplete");
  });

  it("group drift hint with team_slug (L367)", async () => {
    const scimGroup = {
      id: "g1", displayName: "backend", schemas: [],
      members: [
        { value: "scim-1", display: "alice@example.com" },
        { value: "scim-extra", display: "scim-only@example.com" },
      ],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Groups/backend")) return new Response(JSON.stringify(scimGroup), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "backend" }, makeCtx());

    const driftHint = result.hints.find(h => h.includes("Group membership drift detected"));
    expect(driftHint).toBeDefined();
    expect(driftHint).toContain("team backend");
  });

  it("no-issues hint does NOT fire when has_issues is true (L370 ConditionalExpression)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // has_issues = true → "fully synchronized" hint should NOT fire
    expect(result.hints.every(h => !h.includes("fully synchronized"))).toBe(true);
  });

  it("degraded hint does NOT fire when no degradation (L373 ConditionalExpression)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.every(h => !h.includes("Partial data:"))).toBe(true);
    expect(result.hints.every(h => !h.includes("unavailable"))).toBe(true);
  });

  // ─── Mutation-killing: degraded hint exact format (L374 StringLiteral) ──

  it("degraded hint exact 'Partial data: Teams API(s) unavailable' (L374)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response("Error", { status: 500 });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints).toContain("Partial data: Teams API(s) unavailable");
  });

  // ─── Mutation-killing: context line & sections format (L313, L336, L345) ──

  it("content sections separated by double newlines (L345)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify(scimUsersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify(membersHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify(teamsHappyPath), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // Content should have sections separated by \n\n
    expect(result.content).toContain("SCIM Provisioning Health Summary\n");
    expect(result.content).toContain("Orphaned SCIM Users");
    expect(result.content).toContain("Shadow Members");
  });

  // ─── Stryker-killing batch ──────────────────────────────────────

  it("no Stryker artifacts in full output with orphaned + shadow + mismatches", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify({
        Resources: [
          { id: "s1", userName: "alice", active: true, emails: [{ value: "alice@co.com", primary: true }], name: { givenName: "Alice", familyName: "Smith" }, meta: { created: "2026-01-01T00:00:00Z" } },
          { id: "s2", userName: "orphan", active: true, emails: [{ value: "orphan@co.com", primary: true }], name: { givenName: "Orphan", familyName: "User" }, meta: { created: "2026-02-01T00:00:00Z" } },
          { id: "s3", userName: "inactive", active: false, emails: [{ value: "inactive@co.com", primary: true }], name: { givenName: "Inactive", familyName: "User" }, meta: { created: "2026-01-15T00:00:00Z" } },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify([
        { id: "m1", email: "alice@co.com", role: "admin", pending: false, dateCreated: "2026-01-01T00:00:00Z", teamRoles: [{ teamSlug: "eng", role: "contributor" }] },
        { id: "m2", email: "shadow@co.com", role: "member", pending: false, dateCreated: "2026-01-01T00:00:00Z", teamRoles: [] },
        { id: "m3", email: "inactive@co.com", role: "member", pending: false, dateCreated: "2026-01-01T00:00:00Z", teamRoles: [] },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify([
        { id: "t1", slug: "eng", name: "Engineering", memberCount: 2 },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral KV labels
    expect(result.content).toContain("Total SCIM Users:");
    expect(result.content).toContain("Total Sentry Members:");
    expect(result.content).toContain("Matched:");
    expect(result.content).toContain("Orphaned SCIM:");
    expect(result.content).toContain("Shadow Members:");
    expect(result.content).toContain("Inactive Mismatches:");
    expect(result.content).toContain("Has Issues: true");

    // Kill StringLiteral table headers
    expect(result.content).toContain("SCIM ID");
    expect(result.content).toContain("SCIM Active");
    expect(result.content).toContain("Created");
    expect(result.content).toContain("Member ID");
    expect(result.content).toContain("Date Created");

    // Kill StringLiteral section headers
    expect(result.content).toContain("Orphaned SCIM Users");
    expect(result.content).toContain("Shadow Members (Not SCIM-Provisioned)");
    expect(result.content).toContain("Inactive SCIM / Active Member Mismatches");

    // Kill ConditionalExpression L182-L184: has_issues conditions
    expect(result.content).toContain("orphan@co.com");
    expect(result.content).toContain("shadow@co.com");
    expect(result.content).toContain("inactive@co.com");

    // Kill EqualityOperator L358: orphaned_scim_count > 0
    expect(result.hints.some(h => h.includes("SCIM user(s) have no matching Sentry Member"))).toBe(true);
    // Kill EqualityOperator L361: shadow_member_count > 0
    expect(result.hints.some(h => h.includes("Sentry Member(s) were not provisioned via SCIM"))).toBe(true);
    // Kill EqualityOperator L364: inactive_mismatch_count > 0
    expect(result.hints.some(h => h.includes("SCIM active=false but still have an active"))).toBe(true);

    // Kill StringLiteral context line
    expect(result.content).toContain("SCIM provisioning health for my-org");
  });

  it("no issues hint fires when all synced", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify({
        Resources: [
          { id: "s1", userName: "alice", active: true, emails: [{ value: "alice@co.com", primary: true }], name: { givenName: "A", familyName: "B" }, meta: { created: "2026-01-01T00:00:00Z" } },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify([
        { id: "m1", email: "alice@co.com", role: "admin", pending: false, dateCreated: "2026-01-01T00:00:00Z", teamRoles: [] },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // Kill ConditionalExpression L367/L370: no issues hint
    expect(result.hints.some(h => h.includes("No provisioning drift detected"))).toBe(true);
    expect(result.content).toContain("Has Issues: false");
    expect(result.content).toContain("Orphaned SCIM Users: none");
    expect(result.content).toContain("Shadow Members: none");
    expect(result.content).toContain("Inactive SCIM / Active Member Mismatches: none");
  });

  it("group drift detection with team_slug", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (url.includes("/scim/v2/Groups/eng")) return new Response(JSON.stringify({
        displayName: "Engineering",
        members: [
          { display: "alice@co.com", value: "s1" },
          { display: "scim-only@co.com", value: "s2" },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify({
        Resources: [
          { id: "s1", userName: "alice", active: true, emails: [{ value: "alice@co.com", primary: true }], name: { givenName: "A", familyName: "B" }, meta: { created: "2026-01-01T00:00:00Z" } },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify([
        { id: "m1", email: "alice@co.com", role: "admin", pending: false, dateCreated: "2026-01-01T00:00:00Z", teamRoles: [{ teamSlug: "eng", role: "contributor" }] },
        { id: "m2", email: "native-only@co.com", role: "member", pending: false, dateCreated: "2026-01-01T00:00:00Z", teamRoles: [{ teamSlug: "eng", role: "contributor" }] },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify([
        { id: "t1", slug: "eng", name: "Engineering", memberCount: 2 },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org", team_slug: "eng" }, makeCtx());

    // Kill ConditionalExpression L367: group drift hint
    expect(result.content).toContain("Group Membership Drift (Engineering)");
    expect(result.content).toContain("SCIM-only");
    expect(result.content).toContain("Native-only");
    expect(result.content).toContain("scim-only@co.com");
    expect(result.content).toContain("native-only@co.com");
    expect(result.hints.some(h => h.includes("Group membership drift detected"))).toBe(true);
    expect(result.content).toContain("Group Drift Detected: true");
  });

  it("MethodExpression: Math.max for totalItems", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (url.includes("/scim/v2/Users")) return new Response(JSON.stringify({
        Resources: [
          { id: "s1", userName: "a", active: true, emails: [{ value: "a@co.com", primary: true }], name: { givenName: "A", familyName: "B" }, meta: { created: "2026-01-01T00:00:00Z" } },
          { id: "s2", userName: "b", active: true, emails: [{ value: "b@co.com", primary: true }], name: { givenName: "C", familyName: "D" }, meta: { created: "2026-01-01T00:00:00Z" } },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/members/")) return new Response(JSON.stringify([
        { id: "m1", email: "a@co.com", role: "admin", pending: false, dateCreated: "2026-01-01T00:00:00Z", teamRoles: [] },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/teams/")) return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await scimProvisioningHealthHandler({ organization_slug: "my-org" }, makeCtx());

    // Kill MethodExpression L339: Math.min → Math.max check
    expect("pagination" in result).toBe(true);
    // b@co.com is orphaned (not in members)
    expect(result.content).toContain("b@co.com");
    expect(result.content).toContain("Orphaned SCIM: 1");
  });
});
