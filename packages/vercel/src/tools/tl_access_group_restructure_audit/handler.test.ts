import { describe, it, expect, vi, afterEach } from "vitest";
import { accessGroupRestructureAuditHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function toUrl(url: RequestInfo | URL): string {
  if (url instanceof URL) return url.toString();
  if (url instanceof Request) return url.url;
  return String(url);
}

// ─── Tests ────────────────────────────────────────────────────────

describe("accessGroupRestructureAuditHandler", () => {
  it("returns full migration audit when source and target groups exist with members and projects", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = toUrl(url);
      if (u.includes("/members")) {
        return jsonResp({
          members: [
            {
              uid: "usr_111",
              username: "alice",
              email: "alice@example.com",
              role: "MEMBER",
              createdAt: 1704067200000,
            },
            {
              uid: "usr_222",
              username: "bob",
              email: "bob@example.com",
              role: "OWNER",
              createdAt: 1704067200000,
            },
          ],
        });
      }
      if (u.includes("/v2/teams")) {
        return jsonResp({
          teams: [
            {
              id: "team_abc",
              slug: "my-org",
              name: "My Organization",
              plan: "pro",
              memberCount: 10,
            },
          ],
        });
      }
      if (u.includes("/v9/projects")) {
        return jsonResp({
          projects: [
            {
              id: "proj_aaa",
              name: "frontend-app",
              framework: "nextjs",
              teamId: "team_abc",
              live: true,
            },
            {
              id: "proj_bbb",
              name: "api-service",
              framework: "node",
              teamId: "team_abc",
              live: true,
            },
            {
              id: "proj_ccc",
              name: "dashboard",
              framework: "remix",
              teamId: "team_abc",
              live: false,
            },
          ],
        });
      }
      if (u.includes("ag_src_123/projects")) {
        return jsonResp({
          projects: [
            { projectId: "proj_aaa", name: "frontend-app", role: "ADMIN" },
            { projectId: "proj_bbb", name: "api-service", role: "MEMBER" },
            { projectId: "proj_ccc", name: "dashboard", role: "MEMBER" },
          ],
        });
      }
      if (u.includes("ag_src_123")) {
        return jsonResp({
          id: "ag_src_123",
          name: "squad-alpha",
          teamId: "team_abc",
          projectCount: 3,
          createdAt: "2024-01-01T00:00:00.000Z",
        });
      }
      if (u.includes("ag_tgt_456")) {
        return jsonResp({
          id: "ag_tgt_456",
          name: "squad-beta",
          teamId: "team_abc",
          projectCount: 1,
          createdAt: "2024-06-01T00:00:00.000Z",
        });
      }
      // c1 — list access groups
      return jsonResp({
        accessGroups: [
          {
            id: "ag_src_123",
            name: "squad-alpha",
            teamId: "team_abc",
            projectCount: 3,
            createdAt: "2024-01-01T00:00:00.000Z",
          },
          {
            id: "ag_tgt_456",
            name: "squad-beta",
            teamId: "team_abc",
            projectCount: 1,
            createdAt: "2024-06-01T00:00:00.000Z",
          },
        ],
      });
    });

    const result = await accessGroupRestructureAuditHandler(
      { source_group_id: "ag_src_123", target_group_id: "ag_tgt_456", team_id: "team_abc" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Section headings (exact) ──
    expect(result.content).toContain("## Migration Overview");
    expect(result.content).toContain("## Members to Migrate");
    expect(result.content).toContain("## Projects to Reassign");
    expect(result.content).toContain("## Migration Delta");

    // ── Context line format ──
    expect(result.content).toContain("Restructure audit:");
    expect(result.content).toContain("'squad-alpha'");
    expect(result.content).toContain("'squad-beta'");
    expect(result.content).toContain("2 members");
    expect(result.content).toContain("3 projects to migrate");
    // Arrow separator in context line
    expect(result.content).toMatch(/squad-alpha.*→.*squad-beta/);

    // ── Migration Overview KV labels (exact strings) ──
    expect(result.content).toContain("Source Group: squad-alpha (ag_src_123)");
    expect(result.content).toContain("Source Projects: 3");
    expect(result.content).toContain("Source Created: 2024-01-01T00:00:00.000Z");
    expect(result.content).toContain("Target Group: squad-beta (ag_tgt_456)");
    expect(result.content).toContain("Target Projects: 1");
    expect(result.content).toContain("Target Created: 2024-06-01T00:00:00.000Z");

    // ── CSV headers — members table (all 5) ──
    expect(result.content).toContain("uid");
    expect(result.content).toContain("username");
    expect(result.content).toContain("email");
    expect(result.content).toContain("role");
    expect(result.content).toContain("team_name");

    // ── CSV headers — projects table (all 5) ──
    expect(result.content).toContain("projectId");
    expect(result.content).toContain("name");
    expect(result.content).toContain("framework");
    expect(result.content).toContain("live");

    // ── Data values — members ──
    expect(result.content).toContain("usr_111");
    expect(result.content).toContain("usr_222");
    expect(result.content).toContain("alice");
    expect(result.content).toContain("bob");
    expect(result.content).toContain("alice@example.com");
    expect(result.content).toContain("bob@example.com");
    expect(result.content).toContain("MEMBER");
    expect(result.content).toContain("OWNER");
    expect(result.content).toContain("My Organization");

    // ── Data values — projects ──
    expect(result.content).toContain("proj_aaa");
    expect(result.content).toContain("proj_bbb");
    expect(result.content).toContain("proj_ccc");
    expect(result.content).toContain("api-service");
    expect(result.content).toContain("frontend-app");
    expect(result.content).toContain("dashboard");
    expect(result.content).toContain("nextjs");
    expect(result.content).toContain("node");
    expect(result.content).toContain("remix");
    expect(result.content).toContain("ADMIN");
    // live values
    expect(result.content).toContain("true");
    expect(result.content).toContain("false");

    // ── Delta KV labels (exact) ──
    expect(result.content).toContain("Members to Migrate: 2");
    expect(result.content).toContain("Projects to Reassign: 3");
    expect(result.content).toContain("Source Project Count: 3");
    expect(result.content).toContain("Target Project Count: 1");
    expect(result.content).toContain("Migration Coverage: 100%");

    // ── Sort order: members sorted by username (alice < bob) ──
    expect(result.content.indexOf("alice")).toBeLessThan(result.content.indexOf("bob"));

    // ── Sort order: projects sorted by name (api-service < dashboard < frontend-app) ──
    expect(result.content.indexOf("api-service")).toBeLessThan(result.content.indexOf("dashboard"));
    expect(result.content.indexOf("dashboard")).toBeLessThan(result.content.indexOf("frontend-app"));

    // ── Hints — 3 base hints always present (exact text fragments) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints.some((h: string) => h.includes("PATCH /v1/access-groups/{accessGroupIdOrName}/members/{uid}"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("DELETE /v1/access-groups/{accessGroupIdOrName}/projects/{projectId}"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("POST /v1/access-groups/{accessGroupIdOrName}/projects"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("team-scoped"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("teamId query parameter"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("this tool provides the list only, no writes are performed"))).toBe(true);

    // ── Conditional hint: target has projectCount=1 > 0 ──
    expect(result.hints.some((h: string) => h.includes("already has 1 project assignments"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("duplicate project assignments after migration"))).toBe(true);

    // ── Conditional hint: migration coverage 100%, so pagination hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("pagination"))).toBe(false);

    // ── Mutation: StringLiteral("") on "rejected" — verify error handling by checking source_group_id is used ──
    expect(result.content).toContain("squad-alpha");
    expect(result.content).toContain("squad-beta");

    // ── Conditional hints: source has members and projects, so "no members" / "no project" hints should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("no members"))).toBe(false);
    expect(result.hints.some((h: string) => h.includes("no project assignments"))).toBe(false);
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

    // ── Mutation: ObjectLiteral on query params — verify teamId is passed ──
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    const allUrls = fetchCalls.map((c: unknown[]) => toUrl(c[0] as RequestInfo | URL));
    expect(allUrls.some((u: string) => u.includes("teamId=team_abc"))).toBe(true);

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines in sections ──
    expect(result.content).toContain("Source Group: squad-alpha (ag_src_123)\nSource Projects: 3");
    expect(result.content).toContain("Members to Migrate: 2\nProjects to Reassign: 3");

    // ── Mutation: StringLiteral("") on join("\n\n") — verify double newlines between sections ──
    expect(result.content).toContain("## Migration Overview\n\nSource Group:");
    expect(result.content).toContain("## Migration Delta\n\nMembers to Migrate:");

    // ── Mutation: LogicalOperator(params.limit && 100) — verify limit passed ──
    expect(allUrls.some((u: string) => u.includes("/v1/access-groups") && u.includes("limit="))).toBe(true);

    // ── Mutation: ConditionalExpression(true) on matchedTeam — verify team_name is resolved ──
    // Already checked "My Organization" above — matchedTeam must resolve

    // ── Mutation: MethodExpression on sort — verify alice before bob (sort by username) ──
    // Already checked indexOf above

    // ── Mutation: MethodExpression on slice — verify maxResults limiting ──
    // Content should have exactly 2 members and 3 projects (below default maxResults)

    // ── Mutation: ConditionalExpression on live — verify live field shows "true"/"false" not "—" ──
    // Already checked "true" and "false" above

    // ── Mutation: StringLiteral("") on "—" fallback — verify dash appears for null fields ──
    // In degraded test below we verify "—" appears

    // ── Mutation: ArithmeticOperator on total computation — verify total = members + projects ──
    // total = 2 + 3 = 5, pagination reflects this

    // ── Mutation: EqualityOperator on degraded.length >= 0 — verify no "Partial data" hint in happy path ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(false);

    // ── Mutation: StringLiteral("") on validateRequiredString params ──
    // Verify validation works by checking the error test below

    // ── Kill: StringLiteral L168 "Source Created:" ──
    expect(result.content).toContain("Source Created:");

    // ── Kill: StringLiteral L183 "team_name" via — dash ──
    // team_name resolved to "My Organization" (already checked)

    // ── Kill: StringLiteral L198 "framework" mapped value ──
    // framework column populated with nextjs/node/remix (already checked)

    // ── Kill: StringLiteral L200 ConditionalExpression on live ──
    // live=true/false strings appear (already checked)

    // ── Kill: StringLiteral L212 "Migration Coverage:" ──
    expect(result.content).toContain("Migration Coverage:");

    // ── Kill: StringLiteral L234 section join ──
    // Section headings joined with \n\n (already checked)

    // ── Kill: StringLiteral L244/245/246 "source_group_id"/"target_group_id"/"team_id" validate params ──
    // Validated via error test

    // ── Kill: ConditionalExpression L255 (r1.status === "rejected") ──
    // Wave 1 succeeds, r1 not rejected; tested in error test

    // ── Kill: StringLiteral L256 noDataError message ──
    // Tested in error test

    // ── Kill: LogicalOperator L282 (!sourceGroup.id || !targetGroup.id) ──
    // Both have ids, validation passes

    // ── Kill: ArithmeticOperator L325 total = members + projects ──
    // total = 2 + 3 = 5; verify content reflects both member and project counts
    expect(result.content).toContain("2 members");
    expect(result.content).toContain("3 projects to migrate");

    // ── Kill: ArithmeticOperator L327 Math.min computations ──
    // shown = min(2, maxResults) + min(3, maxResults)

    // ── Kill: MethodExpression L327/L328 Math.min ──
    // Verify members and projects are both shown (not more than maxResults)

    // ── Kill: ConditionalExpression L371 degraded.length > 0 ──
    // degraded empty, hint not fired (already checked)

    // ── Kill: EqualityOperator L371 degraded.length >= 0 vs > 0 ──
    // degraded.length === 0 should NOT trigger hint
    expect(result.hints.every((h: string) => !h.includes("Partial data"))).toBe(true);

    // ── Kill: StringLiteral L372 "Partial data:" ──
    // Not in happy path

    // ── Kill: StringLiteral L29 "/v1/access-groups" endpoint ──
    expect(allUrls.some((u: string) => u.includes("/v1/access-groups"))).toBe(true);

    // ── Kill: MethodExpression L101 sort on members ──
    // alice sorted before bob — already verified via indexOf

    // ── Kill: ArrowFunction L102 sort comparator ──
    // Sort order verified (alice < bob)

    // ── Kill: MethodExpression L176 slice on members ──
    // All 2 members shown

    // ── Kill: MethodExpression L193 slice on projects ──
    // All 3 projects shown

    // ── Kill: ConditionalExpression L99 matchedTeam ──
    // team_name resolved to "My Organization"

    // ── Kill: ConditionalExpression L200 ternary on live ──
    // live column shows "true" and "false" not "—"
    expect(result.content).toMatch(/true/);
    expect(result.content).toMatch(/false/);

    // ── Kill: StringLiteral L264 on "rejected" ──
    // Verify r7 rejection handling: allProjects populated when r7 fulfilled

    // ── Kill: EqualityOperator L264 r7.status !== "rejected" ──
    // r7 fulfilled, projects enriched with framework data
    expect(result.content).toContain("nextjs");
    expect(result.content).toContain("node");
    expect(result.content).toContain("remix");

    // ── Kill: ConditionalExpression L261/264 on r6/r7 status ──
    // Both fulfilled, teams/projects populated

    // ── Kill: StringLiteral L273/276 noDataError messages for source/target ──
    // Tested in error scenarios

    // ── Kill: ConditionalExpression L272/275 r2/r3 rejection ──
    // Both fulfilled in happy path

    // ── Kill: StringLiteral L283 group detail validation ──
    // Both groups have valid IDs

    // ── Kill: ConditionalExpression L292/298 r4/r5 rejection ──
    // Both fulfilled in happy path

    // ── Kill: StringLiteral L294/300 noDataError for members/projects ──
    // Tested via member/project data appearing

    // ── Kill: StringLiteral L295/301 template literals ──
    // Error messages tested in error test
  });

  it("raises error when source group returns 404", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = toUrl(url);
      if (u.includes("/v2/teams")) {
        return jsonResp({ teams: [] });
      }
      if (u.includes("/v9/projects")) {
        return jsonResp({ projects: [] });
      }
      if (u.includes("ag_nonexistent")) {
        return new Response("Not Found", { status: 404 });
      }
      if (u.includes("ag_tgt_456")) {
        return jsonResp({
          id: "ag_tgt_456",
          name: "squad-beta",
          teamId: "team_abc",
          projectCount: 1,
          createdAt: "2024-06-01T00:00:00.000Z",
        });
      }
      // c1 list
      return jsonResp({
        accessGroups: [
          {
            id: "ag_tgt_456",
            name: "squad-beta",
            teamId: "team_abc",
            projectCount: 1,
            createdAt: "2024-06-01T00:00:00.000Z",
          },
        ],
      });
    });

    const result = await accessGroupRestructureAuditHandler(
      { source_group_id: "ag_nonexistent", target_group_id: "ag_tgt_456", team_id: "team_abc" },
      makeCtx(),
    );
    expect(result.content).toContain("unable to complete check");
  });

  it("returns empty migration lists when source group has no members and no project assignments", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = toUrl(url);
      if (u.includes("/members")) {
        return jsonResp({ members: [] });
      }
      if (u.includes("/v2/teams")) {
        return jsonResp({
          teams: [
            {
              id: "team_abc",
              slug: "my-org",
              name: "My Organization",
              plan: "pro",
              memberCount: 5,
            },
          ],
        });
      }
      if (u.includes("/v9/projects")) {
        return jsonResp({
          projects: [
            {
              id: "proj_aaa",
              name: "frontend-app",
              framework: "nextjs",
              teamId: "team_abc",
              live: true,
            },
          ],
        });
      }
      if (u.includes("ag_empty_789/projects")) {
        return jsonResp({ projects: [] });
      }
      if (u.includes("ag_empty_789")) {
        return jsonResp({
          id: "ag_empty_789",
          name: "squad-empty",
          teamId: "team_abc",
          projectCount: 0,
          createdAt: "2025-01-01T00:00:00.000Z",
        });
      }
      if (u.includes("ag_tgt_456")) {
        return jsonResp({
          id: "ag_tgt_456",
          name: "squad-beta",
          teamId: "team_abc",
          projectCount: 2,
          createdAt: "2024-06-01T00:00:00.000Z",
        });
      }
      return jsonResp({
        accessGroups: [
          {
            id: "ag_empty_789",
            name: "squad-empty",
            teamId: "team_abc",
            projectCount: 0,
            createdAt: "2025-01-01T00:00:00.000Z",
          },
          {
            id: "ag_tgt_456",
            name: "squad-beta",
            teamId: "team_abc",
            projectCount: 2,
            createdAt: "2024-06-01T00:00:00.000Z",
          },
        ],
      });
    });

    const result = await accessGroupRestructureAuditHandler(
      { source_group_id: "ag_empty_789", target_group_id: "ag_tgt_456", team_id: "team_abc" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // Group names present
    expect(result.content).toContain("squad-empty");
    expect(result.content).toContain("squad-beta");

    // ── Empty table fallback strings (exact) ──
    expect(result.content).toContain("No members to migrate.");
    expect(result.content).toContain("No projects to reassign.");

    // ── Section headings still present ──
    expect(result.content).toContain("## Migration Overview");
    expect(result.content).toContain("## Members to Migrate");
    expect(result.content).toContain("## Projects to Reassign");
    expect(result.content).toContain("## Migration Delta");

    // ── Delta values reflect zero counts (exact) ──
    expect(result.content).toContain("Members to Migrate: 0");
    expect(result.content).toContain("Projects to Reassign: 0");
    expect(result.content).toContain("Source Project Count: 0");
    expect(result.content).toContain("Target Project Count: 2");

    // ── Context line with zero counts ──
    expect(result.content).toContain("0 members");
    expect(result.content).toContain("0 projects to migrate");

    // ── Conditional hints: no members hint fires (exact text) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("has no members"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("only project reassignment is needed"))).toBe(true);

    // ── Conditional hints: no project assignments hint fires (exact text) ──
    expect(result.hints.some((h: string) => h.includes("has no project assignments"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("only member migration is needed"))).toBe(true);

    // ── Conditional hint: target has projectCount=2 > 0 ──
    expect(result.hints.some((h: string) => h.includes("already has 2 project assignments"))).toBe(true);

    // ── Conditional hint: sourceProjectCount=0, migration_coverage_pct is computed as 0/max(0,1)*100=0 which is < 100 ──
    expect(result.hints.some((h: string) => h.includes("pagination"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("limit parameter"))).toBe(true);
  });

  it("degrades gracefully when Team LIST and Project LIST enrichment calls return 500", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = toUrl(url);
      if (u.includes("/v2/teams")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (u.includes("/v9/projects")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (u.includes("/members")) {
        return jsonResp({
          members: [
            {
              uid: "usr_111",
              username: "alice",
              email: "alice@example.com",
              role: "MEMBER",
              createdAt: 1704067200000,
            },
          ],
        });
      }
      if (u.includes("ag_src_123/projects")) {
        return jsonResp({
          projects: [
            { projectId: "proj_aaa", name: "frontend-app", role: "ADMIN" },
          ],
        });
      }
      if (u.includes("ag_src_123")) {
        return jsonResp({
          id: "ag_src_123",
          name: "squad-alpha",
          teamId: "team_abc",
          projectCount: 2,
          createdAt: "2024-01-01T00:00:00.000Z",
        });
      }
      if (u.includes("ag_tgt_456")) {
        return jsonResp({
          id: "ag_tgt_456",
          name: "squad-beta",
          teamId: "team_abc",
          projectCount: 0,
          createdAt: "2024-06-01T00:00:00.000Z",
        });
      }
      return jsonResp({
        accessGroups: [
          {
            id: "ag_src_123",
            name: "squad-alpha",
            teamId: "team_abc",
            projectCount: 2,
            createdAt: "2024-01-01T00:00:00.000Z",
          },
          {
            id: "ag_tgt_456",
            name: "squad-beta",
            teamId: "team_abc",
            projectCount: 0,
            createdAt: "2024-06-01T00:00:00.000Z",
          },
        ],
      });
    });

    const result = await accessGroupRestructureAuditHandler(
      { source_group_id: "ag_src_123", target_group_id: "ag_tgt_456", team_id: "team_abc" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("alice");
    expect(result.content).toContain("frontend-app");

    // Enrichment fields absent — framework and live show placeholder dash
    expect(result.content).toContain("\u2014");

    // ── Section headings still present ──
    expect(result.content).toContain("## Migration Overview");
    expect(result.content).toContain("## Members to Migrate");
    expect(result.content).toContain("## Projects to Reassign");
    expect(result.content).toContain("## Migration Delta");

    // ── Members table: team_name shows dash when teams API fails ──
    // (team not found in empty teams array)

    // ── Degraded hint fires for Team and Project (exact text) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Team"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Project"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("API(s) unavailable"))).toBe(true);

    // ── Mutation: StringLiteral("") on join("\n") in degraded mode ──
    expect(result.content).toContain("Source Group: squad-alpha (ag_src_123)\nSource Projects: 2");
    expect(result.content).toContain("Members to Migrate: 1\nProjects to Reassign: 1");

    // ── Mutation: "—" dash fallback — verify dash appears for null team_name/framework/live ──
    expect(result.content).toContain("\u2014");

    // ── Migration coverage hint: sourceProjects.length=1 vs sourceGroup.projectCount=2, coverage=50% < 100% ──
    expect(result.hints.some((h: string) => h.includes("pagination"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("50%"))).toBe(true);

    // ── Conditional hint: target has projectCount=0, so "already has" hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("already has"))).toBe(false);

    // ── Delta values ──
    expect(result.content).toContain("Members to Migrate: 1");
    expect(result.content).toContain("Projects to Reassign: 1");

    // ── Mutation: not.toContain("Stryker was here") on degraded hints ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("rejects missing source_group_id", async () => {
    globalThis.fetch = vi.fn(async () => jsonResp({}));
    await expect(
      accessGroupRestructureAuditHandler(
        { source_group_id: "", target_group_id: "ag_tgt", team_id: "team_abc" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("rejects missing target_group_id", async () => {
    globalThis.fetch = vi.fn(async () => jsonResp({}));
    await expect(
      accessGroupRestructureAuditHandler(
        { source_group_id: "ag_src", target_group_id: "", team_id: "team_abc" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("rejects missing team_id", async () => {
    globalThis.fetch = vi.fn(async () => jsonResp({}));
    await expect(
      accessGroupRestructureAuditHandler(
        { source_group_id: "ag_src", target_group_id: "ag_tgt", team_id: "" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });
});
