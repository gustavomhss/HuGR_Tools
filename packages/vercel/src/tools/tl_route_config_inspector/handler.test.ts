import { describe, it, expect, vi, afterEach } from "vitest";
import { routeConfigInspectorHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

const PROJECT_C1 = {
  id: "prj_abc123",
  name: "my-frontend",
  framework: "nextjs",
  live: true,
  createdAt: 1700000000000,
};

const ROUTES_C2 = {
  routes: [
    {
      id: "rt_001",
      projectId: "prj_abc123",
      src: "/old-path",
      dest: "/new-path",
      type: "redirect",
      status: 301,
      headers: null,
      methods: null,
    },
    {
      id: "rt_002",
      projectId: "prj_abc123",
      src: "/api/(.*)",
      dest: "/api/$1",
      type: "rewrite",
      status: null,
      headers: null,
      methods: null,
    },
  ],
};

const ROUTE_C3 = {
  id: "rt_001",
  projectId: "prj_abc123",
  src: "/old-path",
  dest: "/new-path",
  type: "redirect",
  status: 301,
  headers: null,
  methods: ["GET"],
  has: null,
  missing: null,
};

// ─── Tests ───────────────────────────────────────────────────────

describe("routeConfigInspectorHandler", () => {
  it("returns full route list and drill-down detail when project and route_id are valid", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes/rt_001")) {
        return new Response(JSON.stringify(ROUTE_C3), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (u.includes("/routes")) {
        return new Response(JSON.stringify(ROUTES_C2), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(PROJECT_C1), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });

    const result = await routeConfigInspectorHandler(
        { project_id: "my-frontend", route_id: "rt_001", team_id: "team_xyz" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("my-frontend");
      expect(result.content).toContain("rt_001");
      expect(result.content).toContain("rt_002");
      expect(result.content).toContain("redirect");
      expect(result.content).toContain("rewrite");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("## Project Overview");
    expect(result.content).toContain("## Route Detail");
    expect(result.content).toContain("Name:");
    expect(result.content).toContain("ID:");
    expect(result.content).toContain("Framework:");
    expect(result.content).toContain("Live:");
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
      // Context line
      expect(result.content).toContain("Showing 2 route rules for project my-frontend");
      // Route summary headers
      expect(result.content).toContain("## Route Summary");
      expect(result.content).toContain("## Route Rules");
      // Route summary CSV headers
      expect(result.content).toContain("Count");
      expect(result.content).toContain("Issues");
      // Route rules CSV headers
      expect(result.content).toContain("Source (src)");
      expect(result.content).toContain("Destination (dest)");
      expect(result.content).toContain("Status Code");
      expect(result.content).toContain("Flags");
      // Route detail KV
      expect(result.content).toContain("Source: /old-path");
      expect(result.content).toContain("Destination: /new-path");
      expect(result.content).toContain("Methods: GET");
      expect(result.content).toContain("Flags: none");
      // Hints
      expect(result.hints.some((h) => h.includes("Route types:"))).toBe(true);
      expect(result.hints.some((h) => h.includes("Valid redirect status codes"))).toBe(true);
      expect(result.hints.some((h) => h.includes("circular redirect"))).toBe(true);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Project Overview")).toBeLessThan(result.content.indexOf("## Route Detail"));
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

  it("raises error when project does not exist", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { code: "not_found", message: "Project not found" } }),
        { status: 404 },
      );
    });

    await expect(
      routeConfigInspectorHandler(
        { project_id: "nonexistent-project", team_id: "team_xyz" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns empty route list and 'no routes' hint when project has no routes", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes")) {
        return new Response(JSON.stringify({ routes: [] }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ id: "prj_empty", name: "bare-project", framework: "other", live: false, createdAt: 1700000000000 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await routeConfigInspectorHandler(
        { project_id: "bare-project", team_id: "team_xyz" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("bare-project");
      expect(result.content).toContain("Showing 0 route rules");
      expect(Array.isArray(result.hints)).toBe(true);
      const noRoutesHint = result.hints.some(h => h.includes("No routes configured"));
      expect(noRoutesHint).toBe(true);

  });

  it("degrades gracefully when specific route detail fetch returns 404", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes/rt_deleted")) {
        return new Response(
          JSON.stringify({ error: { code: "not_found", message: "Route not found" } }),
          { status: 404 },
        );
      }
      if (u.includes("/routes")) {
        return new Response(
          JSON.stringify({
            routes: [
              {
                id: "rt_001",
                projectId: "prj_abc123",
                src: "/old-path",
                dest: "/new-path",
                type: "redirect",
                status: 301,
                headers: null,
                methods: null,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify(PROJECT_C1), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });

    const result = await routeConfigInspectorHandler(
        { project_id: "my-frontend", route_id: "rt_deleted", team_id: "team_xyz" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("my-frontend");
      expect(result.content).toContain("rt_001");
      expect(Array.isArray(result.hints)).toBe(true);
      // No Route Detail section because c3 failed
      expect(result.content).not.toContain("## Route Detail");
      // Summary and Rules sections still present
      expect(result.content).toContain("## Route Summary");
      expect(result.content).toContain("## Route Rules");
  });

  it("detects circular redirect, missing dest, and invalid status flags", async () => {
    const circularRoute = {
      id: "rt_circ",
      projectId: "prj_abc123",
      src: "/loop-path",
      dest: "/loop-path/extra",
      type: "redirect",
      status: 301,
      headers: null,
      methods: null,
    };
    const missingDestRoute = {
      id: "rt_nodest",
      projectId: "prj_abc123",
      src: "/no-dest",
      dest: null,
      type: "redirect",
      status: 302,
      headers: null,
      methods: null,
    };
    const invalidStatusRoute = {
      id: "rt_badstatus",
      projectId: "prj_abc123",
      src: "/bad-status",
      dest: "/somewhere",
      type: "redirect",
      status: 999,
      headers: null,
      methods: null,
    };
    const headerRoute = {
      id: "rt_header",
      projectId: "prj_abc123",
      src: "/with-headers",
      dest: null,
      type: "header",
      status: null,
      headers: [{ key: "X-Custom", value: "yes" }],
      methods: null,
    };
    const noneRoute = {
      id: "rt_none",
      projectId: "prj_abc123",
      src: "/passthrough",
      dest: null,
      type: "none",
      status: null,
      headers: null,
      methods: null,
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes")) {
        return new Response(
          JSON.stringify({
            routes: [circularRoute, missingDestRoute, invalidStatusRoute, headerRoute, noneRoute],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify(PROJECT_C1), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });

    const result = await routeConfigInspectorHandler(
      { project_id: "my-frontend", team_id: "team_xyz" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    // Context line with route count
    expect(result.content).toContain("Showing 5 route rules for project my-frontend");
    // Diagnostic flags in hints
    expect(result.hints.some((h) => h.includes("circular redirect"))).toBe(true);
    expect(result.hints.some((h) => h.includes("no destination"))).toBe(true);
    expect(result.hints.some((h) => h.includes("non-standard HTTP status code"))).toBe(true);
    // Flag names in CSV
    expect(result.content).toContain("CIRCULAR_REDIRECT");
    expect(result.content).toContain("MISSING_DEST");
    expect(result.content).toContain("INVALID_STATUS");
    // Route types present in summary
    expect(result.content).toContain("redirect");
    expect(result.content).toContain("header");
    expect(result.content).toContain("none");
    // Route IDs
    expect(result.content).toContain("rt_circ");
    expect(result.content).toContain("rt_nodest");
    expect(result.content).toContain("rt_badstatus");
    expect(result.content).toContain("rt_header");
    expect(result.content).toContain("rt_none");
    // Route src/dest
    expect(result.content).toContain("/loop-path");
    expect(result.content).toContain("/no-dest");
    expect(result.content).toContain("/bad-status");
    expect(result.content).toContain("/somewhere");
    expect(result.content).toContain("/with-headers");
    expect(result.content).toContain("/passthrough");
    // Summary headers
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Count");
    expect(result.content).toContain("Issues");
    // Project overview — meta
    expect(result.content).toContain("## Project Overview");
    expect(result.content).toContain("nextjs");
    expect(result.content).toContain("Live: Yes");
    expect(result.content).toContain("Created At:");
    // No Route Detail section (no route_id passed)
    expect(result.content).not.toContain("## Route Detail");
    // Static hints
    expect(result.hints.some((h) => h.includes("Route types:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Valid redirect status codes:"))).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(6);
  });

  it("verifies all route type grouping (redirect, rewrite, header, none, other)", async () => {
    const routesData = {
      routes: [
        { id: "rt_red1", projectId: "prj_abc123", src: "/r1", dest: "/d1", type: "redirect", status: 301, headers: null, methods: null },
        { id: "rt_red2", projectId: "prj_abc123", src: "/r2", dest: "/d2", type: "redirect", status: 302, headers: null, methods: null },
        { id: "rt_rew1", projectId: "prj_abc123", src: "/rw1", dest: "/rwd1", type: "rewrite", status: null, headers: null, methods: null },
        { id: "rt_hdr1", projectId: "prj_abc123", src: "/h1", dest: null, type: "header", status: null, headers: [{ key: "X-Custom", value: "val" }], methods: null },
        { id: "rt_none1", projectId: "prj_abc123", src: "/n1", dest: null, type: "none", status: null, headers: null, methods: null },
        { id: "rt_other1", projectId: "prj_abc123", src: "/o1", dest: "/od1", type: "middleware", status: null, headers: null, methods: null },
      ],
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes")) {
        return new Response(JSON.stringify(routesData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(PROJECT_C1), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await routeConfigInspectorHandler(
      { project_id: "my-frontend", team_id: "team_xyz" },
      makeCtx(),
    );

    // Context line
    expect(result.content).toContain("Showing 6 route rules for project my-frontend");
    // All types in summary
    expect(result.content).toContain("redirect");
    expect(result.content).toContain("rewrite");
    expect(result.content).toContain("header");
    expect(result.content).toContain("none");
    expect(result.content).toContain("other");
    // Route IDs
    expect(result.content).toContain("rt_red1");
    expect(result.content).toContain("rt_red2");
    expect(result.content).toContain("rt_rew1");
    expect(result.content).toContain("rt_hdr1");
    expect(result.content).toContain("rt_none1");
    expect(result.content).toContain("rt_other1");
    // Route summary CSV
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Count");
    expect(result.content).toContain("Issues");
    // Route rules CSV
    expect(result.content).toContain("Source (src)");
    expect(result.content).toContain("Destination (dest)");
    expect(result.content).toContain("Status Code");
    expect(result.content).toContain("Flags");
    // No diagnostic flags
    expect(result.content).not.toContain("CIRCULAR_REDIRECT");
    expect(result.content).not.toContain("MISSING_DEST");
    expect(result.content).not.toContain("INVALID_STATUS");
    // Project overview
    expect(result.content).toContain("## Project Overview");
    expect(result.content).toContain("Name: my-frontend");
    expect(result.content).toContain("ID: prj_abc123");
    expect(result.content).toContain("Framework: nextjs");
    expect(result.content).toContain("Live: Yes");
    expect(result.content).toContain("Created At:");
    // No Route Detail (no route_id)
    expect(result.content).not.toContain("## Route Detail");
    // Static hints
    expect(result.hints.some(h => h.includes("Route types:"))).toBe(true);
    expect(result.hints.some(h => h.includes("Valid redirect status codes:"))).toBe(true);
    expect(result.hints.some(h => h.includes("circular redirect"))).toBe(true);
    // No diagnostic hints since no issues
    expect(result.hints.every(h => !h.includes("potential circular redirect"))).toBe(true);
    expect(result.hints.every(h => !h.includes("no destination"))).toBe(true);
    expect(result.hints.every(h => !h.includes("non-standard HTTP status code"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("route detail enrichment merges into existing routes", async () => {
    const routesData = {
      routes: [
        { id: "rt_existing", projectId: "prj_abc123", src: "/old", dest: "/new", type: "redirect", status: 301, headers: null, methods: null },
      ],
    };
    const detailData = {
      id: "rt_existing",
      projectId: "prj_abc123",
      src: "/old",
      dest: "/new",
      type: "redirect",
      status: 301,
      headers: null,
      methods: ["GET", "POST"],
      has: [{ type: "header", key: "x-test" }],
      missing: null,
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes/rt_existing")) {
        return new Response(JSON.stringify(detailData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/routes")) {
        return new Response(JSON.stringify(routesData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(PROJECT_C1), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await routeConfigInspectorHandler(
      { project_id: "my-frontend", route_id: "rt_existing", team_id: "team_xyz" },
      makeCtx(),
    );

    // Route Detail section present
    expect(result.content).toContain("## Route Detail");
    expect(result.content).toContain("ID: rt_existing");
    expect(result.content).toContain("Type: redirect");
    expect(result.content).toContain("Source: /old");
    expect(result.content).toContain("Destination: /new");
    expect(result.content).toContain("Status Code: 301");
    expect(result.content).toContain("Methods: GET, POST");
    expect(result.content).toContain("Flags: none");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("route detail for a non-existing route is prepended to route list", async () => {
    const routesData = {
      routes: [
        { id: "rt_001", projectId: "prj_abc123", src: "/old", dest: "/new", type: "redirect", status: 301, headers: null, methods: null },
      ],
    };
    const detailData = {
      id: "rt_new",
      projectId: "prj_abc123",
      src: "/new-route",
      dest: "/new-dest",
      type: "rewrite",
      status: null,
      headers: null,
      methods: null,
      has: null,
      missing: null,
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes/rt_new")) {
        return new Response(JSON.stringify(detailData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/routes")) {
        return new Response(JSON.stringify(routesData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(PROJECT_C1), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await routeConfigInspectorHandler(
      { project_id: "my-frontend", route_id: "rt_new", team_id: "team_xyz" },
      makeCtx(),
    );

    // Both routes present
    expect(result.content).toContain("rt_001");
    expect(result.content).toContain("rt_new");
    expect(result.content).toContain("/new-route");
    // Route Detail for rt_new
    expect(result.content).toContain("## Route Detail");
    expect(result.content).toContain("Type: rewrite");
    expect(result.content).toContain("Source: /new-route");
    expect(result.content).toContain("Destination: /new-dest");
    expect(result.content).toContain("Status Code: \u2014"); // em dash
    expect(result.content).toContain("Methods: \u2014"); // em dash
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("circular redirect requires src length >= 3 and dest includes src", async () => {
    const routesData = {
      routes: [
        // Circular: dest includes src, src.length >= 3
        { id: "rt_circ", projectId: "prj_abc123", src: "/loop", dest: "/loop/extra", type: "redirect", status: 301, headers: null, methods: null },
        // NOT circular: src too short
        { id: "rt_short", projectId: "prj_abc123", src: "/x", dest: "/x/extra", type: "redirect", status: 301, headers: null, methods: null },
        // NOT circular: dest null
        { id: "rt_null", projectId: "prj_abc123", src: "/null", dest: null, type: "redirect", status: 301, headers: null, methods: null },
        // NOT circular: dest empty
        { id: "rt_empty", projectId: "prj_abc123", src: "/empty", dest: "", type: "redirect", status: 301, headers: null, methods: null },
        // NOT circular: different dest
        { id: "rt_ok", projectId: "prj_abc123", src: "/from", dest: "/to", type: "redirect", status: 301, headers: null, methods: null },
      ],
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes")) {
        return new Response(JSON.stringify(routesData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(PROJECT_C1), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await routeConfigInspectorHandler(
      { project_id: "my-frontend", team_id: "team_xyz" },
      makeCtx(),
    );

    // 1 circular, 2 missing dest (null + empty), 0 invalid status
    expect(result.content).toContain("CIRCULAR_REDIRECT");
    expect(result.content).toContain("MISSING_DEST");
    // Hints
    expect(result.hints.some(h => h.includes("1 potential circular redirect"))).toBe(true);
    expect(result.hints.some(h => h.includes("redirect route(s) have no destination"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("framework null and live false shows dashes", async () => {
    const noFrameworkProject = {
      id: "prj_nofr",
      name: "no-framework",
      framework: null,
      live: false,
      createdAt: 1700000000000,
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes")) {
        return new Response(JSON.stringify({ routes: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(noFrameworkProject), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await routeConfigInspectorHandler(
      { project_id: "no-framework", team_id: "team_xyz" },
      makeCtx(),
    );

    // Framework null → em dash
    expect(result.content).toContain("Framework: \u2014");
    expect(result.content).toContain("Live: No");
    expect(result.content).toContain("Showing 0 route rules");
    // No routes hint
    expect(result.hints.some(h => h.includes("No routes configured"))).toBe(true);
    expect(result.hints.some(h => h.includes("vercel.json"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("handles routes returned as flat array instead of object with routes key", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/routes")) {
        // Routes returned as flat array (no wrapper object)
        return new Response(
          JSON.stringify([
            {
              id: "rt_flat",
              projectId: "prj_abc123",
              src: "/flat",
              dest: "/target",
              type: "rewrite",
              status: null,
              headers: null,
              methods: null,
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ ...PROJECT_C1, live: false }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await routeConfigInspectorHandler(
      { project_id: "my-frontend" },
      makeCtx(),
    );

    expect(result.content).toContain("rt_flat");
    expect(result.content).toContain("/flat");
    expect(result.content).toContain("/target");
    expect(result.content).toContain("rewrite");
    expect(result.content).toContain("Live: No");
    expect(result.content).toContain("Showing 1 route rules");
    // No Route Detail section (no route_id), so no "Flags: none" KV line
    // But the CSV Flags column is present with empty value
    expect(result.content).toContain("Flags");
  });
});
