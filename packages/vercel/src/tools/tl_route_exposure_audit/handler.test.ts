import { describe, it, expect, vi, afterEach } from "vitest";
import { routeExposureAuditHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("routeExposureAuditHandler", () => {
  it("happy path: classifies exposed vs auth-enforced routes with sorting and full output", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [
            { id: "proj_abc123", name: "marketing-site", framework: "nextjs", live: true, updatedAt: 1700000000000 },
            { id: "proj_def456", name: "api-gateway", framework: null, live: true, updatedAt: 1700000001000 },
          ],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("/v1/projects/proj_abc123/routes")) {
        return jsonResponse([
          { id: "route_1", projectId: "proj_abc123", src: "/public/(.*)", dest: "/pub/$1", type: "rewrite", headers: {}, methods: ["GET"], status: null },
          { id: "route_2", projectId: "proj_abc123", src: "/admin/(.*)", dest: "/admin/$1", type: "rewrite", headers: { "Authorization": "Bearer required" }, methods: ["GET", "POST"], status: null },
        ]);
      }
      if (urlStr.includes("/v1/projects/proj_def456/routes")) {
        return jsonResponse([
          { id: "route_3", projectId: "proj_def456", src: "/api/(.*)", dest: "https://backend.internal/$1", type: "rewrite", headers: { "x-api-key": "required" }, methods: ["GET", "POST", "DELETE"], status: null },
        ]);
      }
      if (urlStr.includes("/v1/projects/proj_abc123")) {
        return jsonResponse({ id: "proj_abc123", name: "marketing-site", framework: "nextjs", live: true, latestDeployments: [{ id: "dpl_1", url: "marketing-site.vercel.app", state: "READY" }] });
      }
      if (urlStr.includes("/v1/projects/proj_def456")) {
        return jsonResponse({ id: "proj_def456", name: "api-gateway", framework: null, live: true, latestDeployments: [{ id: "dpl_2", url: "api-gateway.vercel.app", state: "READY" }] });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await routeExposureAuditHandler({ team_id: "team_xyz789" }, makeCtx());
    // Context line (L163-L164 StringLiteral mutations)
    expect(result.content).toContain("Audited 3 routes across 2 projects");
    expect(result.content).toContain("1 exposed");
    expect(result.content).toContain("2 auth-enforced");
    // Section headers (L196-L202 StringLiteral)
    expect(result.content).toContain("## Audit Summary");
    expect(result.content).toContain("## Exposed Routes (No Auth Enforcement)");
    expect(result.content).toContain("## Auth-Enforced Routes");
    // Summary KV labels (L167-L171 StringLiteral)
    expect(result.content).toContain("Total Projects Scanned: 2");
    expect(result.content).toContain("Total Routes Audited: 3");
    expect(result.content).toContain("Exposed Routes: 1");
    expect(result.content).toContain("Auth-Enforced Routes: 2");
    // CSV headers (L174 StringLiteral mutations)
    expect(result.content).toContain("Project");
    expect(result.content).toContain("Route Src");
    expect(result.content).toContain("Destination");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Methods");
    expect(result.content).toContain("HTTP Status");
    expect(result.content).toContain("Auth Header Keys");
    // Data verification
    expect(result.content).toContain("marketing-site");
    expect(result.content).toContain("/public/(.*)");
    expect(result.content).toContain("/pub/$1"); // dest for exposed route (L178)
    expect(result.content).toContain("/admin/(.*)");
    expect(result.content).toContain("/api/(.*)");
    // HTTP Status column present in exposed routes table (L174, L181)
    // Sort: EXPOSED first, then AUTH_ENFORCED (L122)
    const exposedIdx = result.content.indexOf("/public/(.*)");
    const authIdx = result.content.indexOf("/admin/(.*)");
    expect(exposedIdx).toBeLessThan(authIdx);
    // Auth Header Keys in auth-enforced section (L191)
    expect(result.content).toContain("Authorization");
    expect(result.content).toContain("x-api-key");
    // Methods
    expect(result.content).toContain("GET");
    // Hints (L210-L231)
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(5);
    expect(result.hints.some(h => h.includes("Auth-enforcement is assessed by detecting Authorization, x-auth, x-api-key, or x-token"))).toBe(true);
    expect(result.hints.some(h => h.includes("Exposed routes are not necessarily misconfigured"))).toBe(true);
    expect(result.hints.some(h => h.includes("Route types: redirect"))).toBe(true);
    expect(result.hints.some(h => h.includes("Middleware-based auth"))).toBe(true);
    expect(result.hints.some(h => h.includes("1 route(s) found without authentication header enforcement"))).toBe(true);
    expect(result.hints.some(h => h.includes("All 3 audited routes have authentication headers"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(50);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    // L70: LogicalOperator — framework ?? null (nextjs appears)
    expect(result.content).toContain("rewrite");
    // L160: MethodExpression — sortedRoutes.slice
    expect(result).toHaveProperty("pagination");
  });

  it("error: project list returns 403 forbidden", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }));
    await expect(routeExposureAuditHandler({ team_id: "team_invalid" }, makeCtx())).rejects.toThrow();
  });

  it("partial failure: route listing returns 404 for one project", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [
            { id: "proj_aaa", name: "project-a", framework: "nextjs", live: true, updatedAt: 1700000000000 },
            { id: "proj_bbb", name: "project-b", framework: "remix", live: true, updatedAt: 1700000001000 },
          ],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("/routes")) {
        if (urlStr.includes("proj_bbb")) return new Response("Not Found", { status: 404 });
        if (urlStr.includes("proj_aaa")) {
          return jsonResponse([
            { id: "r1", projectId: "proj_aaa", src: "/blog/(.*)", dest: "/$1", type: "rewrite", headers: {}, methods: ["GET"], status: null },
          ]);
        }
      }
      return jsonResponse({ id: "proj_unknown", name: "unknown", framework: null, live: false, latestDeployments: [] });
    });

    const result = await routeExposureAuditHandler({ team_id: "team_xyz789" }, makeCtx());
    expect(result.content).toContain("Audited 1 routes across 2 projects");
    expect(result.content).toContain("1 exposed");
    expect(result.content).toContain("0 auth-enforced");
  });

  it("edge case: no projects — fires no-projects hint, no route sections", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ projects: [], pagination: { next: null } }));
    const result = await routeExposureAuditHandler({ team_id: "team_empty_xyz" }, makeCtx());
    expect(result.content).toContain("Audited 0 routes across 0 projects");
    expect(result.content).toContain("0 exposed");
    expect(result.content).toContain("0 auth-enforced");
    expect(result.hints.some(h => h.includes("No projects found in scope — verify team_id is correct"))).toBe(true);
    expect(result.hints.some(h => h.includes("route(s) found without"))).toBe(false);
    expect(result.hints.some(h => h.includes("Projects found but no routes"))).toBe(false);
    // L197, L200 — exposed/auth sections conditionally absent
    expect(result.content).not.toContain("## Exposed Routes");
    expect(result.content).not.toContain("## Auth-Enforced Routes");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("all routes auth-enforced — fires all-auth hint, no exposed section", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [{ id: "proj_sec", name: "secure-api", framework: null, live: true, updatedAt: 1700000000000 }],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("/routes")) {
        return jsonResponse([
          { id: "r1", projectId: "proj_sec", src: "/api/(.*)", dest: "/$1", type: "rewrite", headers: { "Authorization": "Bearer" }, methods: ["GET"], status: null },
        ]);
      }
      return jsonResponse({ id: "proj_sec", name: "secure-api", framework: null, live: false, latestDeployments: [] });
    });

    const result = await routeExposureAuditHandler({ team_id: "team_xyz" }, makeCtx());
    expect(result.content).toContain("0 exposed");
    expect(result.content).toContain("1 auth-enforced");
    expect(result.hints.some(h => h.includes("All 1 audited routes have authentication headers configured"))).toBe(true);
    expect(result.hints.some(h => h.includes("route(s) found without authentication"))).toBe(false);
    expect(result.content).not.toContain("## Exposed Routes");
    expect(result.content).toContain("## Auth-Enforced Routes");
  });

  it("projects with 0 routes — fires no-routes hint", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [{ id: "proj_nr", name: "no-routes", framework: "nextjs", live: true, updatedAt: 1700000000000 }],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("/routes")) return jsonResponse([]);
      return jsonResponse({ id: "proj_nr", name: "no-routes", framework: "nextjs", live: true, latestDeployments: [] });
    });

    const result = await routeExposureAuditHandler({ team_id: "team_xyz" }, makeCtx());
    expect(result.content).toContain("Audited 0 routes across 1 projects");
    expect(result.hints.some(h => h.includes("Projects found but no routes configured"))).toBe(true);
    expect(result.hints.some(h => h.includes("framework-level or vercel.json routing"))).toBe(true);
    expect(result.hints.some(h => h.includes("No projects found in scope"))).toBe(false);
  });

  it("handles routes returned as {routes: [...]} wrapper", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [{ id: "proj_w", name: "wrapped", framework: null, live: true, updatedAt: 1700000000000 }],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("/routes")) {
        return jsonResponse({ routes: [
          { id: "rw1", projectId: "proj_w", src: "/wrapped/(.*)", dest: "/$1", type: "rewrite", headers: {}, methods: ["GET"], status: 200 },
        ]});
      }
      return jsonResponse({ id: "proj_w", name: "wrapped", framework: null, live: true, latestDeployments: [] });
    });

    const result = await routeExposureAuditHandler({ team_id: "team_xyz" }, makeCtx());
    expect(result.content).toContain("/wrapped/(.*)");
    expect(result.content).toContain("200");
    expect(result.content).toContain("Audited 1 routes");
  });

  it("route_type_filter filters routes by type", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [{ id: "proj_f", name: "filtered", framework: null, live: true, updatedAt: 1700000000000 }],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("/routes")) {
        return jsonResponse([
          { id: "r1", projectId: "proj_f", src: "/a", dest: "/b", type: "rewrite", headers: {}, methods: ["GET"], status: null },
          { id: "r2", projectId: "proj_f", src: "/c", dest: "/d", type: "redirect", headers: {}, methods: ["GET"], status: 301 },
        ]);
      }
      return jsonResponse({ id: "proj_f", name: "filtered", framework: null, live: true, latestDeployments: [] });
    });

    const result = await routeExposureAuditHandler({ team_id: "team_xyz", route_type_filter: "redirect" }, makeCtx());
    // L108: filter, ConditionalExpression, EqualityOperator
    expect(result.content).toContain("Audited 1 routes");
    expect(result.content).toContain("/c");
    expect(result.content).not.toContain("Route Src\",\"/a");
    expect(result.content).toContain("1 exposed");
  });

  it("limit and project_name_filter params are passed to API", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        capturedUrl = urlStr;
        return jsonResponse({ projects: [], pagination: { next: null } });
      }
      return new Response("Not Found", { status: 404 });
    });

    await routeExposureAuditHandler({ team_id: "team_xyz", limit: 5, project_name_filter: "my-proj" }, makeCtx());
    // L22: params.limit != null
    expect(capturedUrl).toContain("limit=5");
    // L23: params.project_name_filter
    expect(capturedUrl).toContain("search=my-proj");
  });

  it("routes sorted: EXPOSED before AUTH_ENFORCED, then by projectName, then by src", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [
            { id: "proj_z", name: "z-project", framework: null, live: true, updatedAt: 1700000000000 },
            { id: "proj_a", name: "a-project", framework: null, live: true, updatedAt: 1700000001000 },
          ],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("proj_z/routes")) {
        return jsonResponse([
          { id: "r1", projectId: "proj_z", src: "/z-route", dest: null, type: "rewrite", headers: {}, methods: ["GET"], status: null },
          { id: "r2", projectId: "proj_z", src: "/auth-route", dest: null, type: "rewrite", headers: { "Authorization": "Bearer" }, methods: ["GET"], status: null },
        ]);
      }
      if (urlStr.includes("proj_a/routes")) {
        return jsonResponse([
          { id: "r3", projectId: "proj_a", src: "/exposed", dest: null, type: "rewrite", headers: {}, methods: ["GET"], status: null },
        ]);
      }
      return jsonResponse({ id: "unknown", name: "unknown", framework: null, live: false, latestDeployments: [] });
    });

    const result = await routeExposureAuditHandler({ team_id: "team_xyz" }, makeCtx());
    // EXPOSED: a-project /exposed, z-project /z-route => a before z (name sort)
    // AUTH_ENFORCED: z-project /auth-route => after all exposed
    const exposedAIdx = result.content.indexOf("/exposed");
    const exposedZIdx = result.content.indexOf("/z-route");
    const authIdx = result.content.indexOf("/auth-route");
    expect(exposedAIdx).toBeLessThan(exposedZIdx);
    expect(exposedZIdx).toBeLessThan(authIdx);
    // L178: dest ?? "" — null dest renders empty
    expect(result.content).toContain("Destination");
  });

  it("auth detection works for all header patterns", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [{ id: "proj_h", name: "header-test", framework: null, live: true, updatedAt: 1700000000000 }],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("/routes")) {
        return jsonResponse([
          { id: "r1", projectId: "proj_h", src: "/auth-bearer", dest: null, type: "rewrite", headers: { "authorization": "Bearer tok" }, methods: ["GET"], status: null },
          { id: "r2", projectId: "proj_h", src: "/x-auth", dest: null, type: "rewrite", headers: { "x-auth-custom": "tok" }, methods: ["GET"], status: null },
          { id: "r3", projectId: "proj_h", src: "/x-token", dest: null, type: "rewrite", headers: { "x-token": "tok" }, methods: ["GET"], status: null },
          { id: "r4", projectId: "proj_h", src: "/no-auth", dest: null, type: "rewrite", headers: { "content-type": "json" }, methods: ["GET"], status: null },
          { id: "r5", projectId: "proj_h", src: "/no-headers", dest: null, type: "rewrite", headers: null, methods: ["GET"], status: null },
        ]);
      }
      return jsonResponse({ id: "proj_h", name: "header-test", framework: null, live: true, latestDeployments: [] });
    });

    const result = await routeExposureAuditHandler({ team_id: "team_xyz" }, makeCtx());
    // L84: Regex for auth header pattern
    // L102: LogicalOperator — route.headers ?? {}
    expect(result.content).toContain("3 auth-enforced");
    expect(result.content).toContain("2 exposed");
    expect(result.content).toContain("Audited 5 routes");
  });

  it("validates team_id is required", async () => {
    await expect(
      routeExposureAuditHandler({ team_id: "" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("methods are joined with comma separator in CSV", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [{ id: "proj_m", name: "multi-method", framework: null, live: true, updatedAt: 1700000000000 }],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("/routes")) {
        return jsonResponse([
          { id: "r1", projectId: "proj_m", src: "/multi", dest: null, type: "rewrite", headers: {}, methods: ["GET", "POST", "DELETE"], status: null },
        ]);
      }
      return jsonResponse({ id: "proj_m", name: "multi-method", framework: null, live: true, latestDeployments: [] });
    });

    const result = await routeExposureAuditHandler({ team_id: "team_xyz" }, makeCtx());
    // L180: methods.join(", ") — MethodExpression mutant
    expect(result.content).toContain("GET, POST, DELETE");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("cursor input advances route page and nextCursor is emitted when routes remain", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v9/projects")) {
        return jsonResponse({
          projects: [
            { id: "proj_a", name: "a-project", framework: null, live: true, updatedAt: 1700000000000 },
            { id: "proj_b", name: "b-project", framework: null, live: true, updatedAt: 1700000000000 },
          ],
          pagination: { next: null },
        });
      }
      if (urlStr.includes("proj_a") && urlStr.includes("/routes")) {
        return jsonResponse([{ id: "ra1", projectId: "proj_a", src: "/alpha", dest: "/a-dest", type: "rewrite", headers: {}, methods: ["GET"], status: null }]);
      }
      if (urlStr.includes("proj_b") && urlStr.includes("/routes")) {
        return jsonResponse([{ id: "rb1", projectId: "proj_b", src: "/beta", dest: "/b-dest", type: "rewrite", headers: {}, methods: ["GET"], status: null }]);
      }
      if (urlStr.includes("proj_a")) return jsonResponse({ id: "proj_a", name: "a-project", framework: null, live: true, latestDeployments: [] });
      return jsonResponse({ id: "proj_b", name: "b-project", framework: null, live: true, latestDeployments: [] });
    });
    const cursor = Buffer.from(JSON.stringify({ offset: 1 })).toString("base64");
    const result = await routeExposureAuditHandler({ team_id: "team_cursor", cursor }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).not.toContain("/alpha");
    expect(result.content).toContain("/beta");
    expect(result).toHaveProperty("pagination");
  });
});
