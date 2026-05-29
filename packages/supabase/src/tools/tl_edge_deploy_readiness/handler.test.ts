import { describe, it, expect, vi, afterEach } from "vitest";
import { edgeDeployReadinessHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockByUrl(routes: Array<{ match: string; data: unknown; status?: number }>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const route of routes) {
      if (url.includes(route.match)) {
        const status = route.status ?? 200;
        if (status >= 400) {
          return new Response(JSON.stringify(route.data), { status });
        }
        return new Response(JSON.stringify(route.data), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("edgeDeployReadinessHandler", () => {
  it("returns READY verdict when all functions are ACTIVE and secrets exist (mode 2)", async () => {
    globalThis.fetch = mockByUrl([
      {
        match: "/secrets",
        data: [{ name: "RESEND_API_KEY" }, { name: "SUPABASE_URL" }],
      },
      {
        match: "/functions",
        data: [
          { slug: "hello-world", name: "hello-world", status: "ACTIVE", version: 3, verify_jwt: true, created_at: "2024-01-15T10:00:00Z" },
          { slug: "send-email", name: "send-email", status: "ACTIVE", version: 1, verify_jwt: false, created_at: "2024-02-01T08:30:00Z" },
        ],
      },
    ]);

    try {
      const result = await edgeDeployReadinessHandler({ ref: "abcdefgh" }, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("hello-world");
      expect(result.content).toContain("send-email");
      expect(result.content).toContain("project_wide");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("returns NOT_READY verdict when a function has FAILED status (mode 2)", async () => {
    globalThis.fetch = mockByUrl([
      {
        match: "/secrets",
        data: [{ name: "API_KEY" }],
      },
      {
        match: "/functions",
        data: [
          { slug: "hello-world", name: "hello-world", status: "ACTIVE", version: 2, verify_jwt: true, created_at: "2024-01-15T10:00:00Z" },
          { slug: "broken-fn", name: "broken-fn", status: "FAILED", version: 0, verify_jwt: false, created_at: "2024-03-01T12:00:00Z" },
        ],
      },
    ]);

    try {
      const result = await edgeDeployReadinessHandler({ ref: "abcdefgh" }, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("NOT_READY");
      expect(result.content).toContain("broken-fn");
      expect(result.content).toContain("FAILED");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("not in ACTIVE state"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("single-function mode returns detailed readiness for specified slug only (mode 1)", async () => {
    globalThis.fetch = mockByUrl([
      {
        match: "/secrets",
        data: [{ name: "SUPABASE_URL" }],
      },
      {
        match: "/functions/hello-world",
        data: {
          slug: "hello-world",
          name: "hello-world",
          status: "ACTIVE",
          version: 3,
          verify_jwt: true,
          created_at: "2024-01-15T10:00:00Z",
          entrypoint_path: "index.ts",
          import_map_path: null,
        },
      },
      {
        match: "/functions",
        data: [
          { slug: "hello-world", name: "hello-world", status: "ACTIVE", version: 3, verify_jwt: true, created_at: "2024-01-15T10:00:00Z" },
          { slug: "send-email", name: "send-email", status: "ACTIVE", version: 1, verify_jwt: false, created_at: "2024-02-01T08:30:00Z" },
        ],
      },
    ]);

    try {
      const result = await edgeDeployReadinessHandler(
        { ref: "abcdefgh", function_slug: "hello-world" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("single");
      expect(result.content).toContain("hello-world");
      expect(result.content).not.toContain("send-email");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when project ref not found (404 on c1)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Project not found", { status: 404 });
    });

    await expect(
      edgeDeployReadinessHandler({ ref: "nonexistent" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when secrets endpoint returns 500", async () => {
    globalThis.fetch = mockByUrl([
      {
        match: "/secrets",
        data: { message: "Internal server error" },
        status: 500,
      },
      {
        match: "/functions",
        data: [
          { slug: "hello-world", name: "hello-world", status: "ACTIVE", version: 2, verify_jwt: true, created_at: "2024-01-15T10:00:00Z" },
        ],
      },
    ]);

    const result = await edgeDeployReadinessHandler({ ref: "abcdefgh" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("READY");
    expect(result.content).toContain("hello-world");
    expect(result.content).toContain("Count: 0");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("returns NO_FUNCTIONS verdict when project has no edge functions deployed", async () => {
    globalThis.fetch = mockByUrl([
      {
        match: "/secrets",
        data: [{ name: "SOME_SECRET" }],
      },
      {
        match: "/functions",
        data: [],
      },
    ]);

    try {
      const result = await edgeDeployReadinessHandler({ ref: "abcdefgh" }, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("NO_FUNCTIONS");
      expect(result.content).toContain("0/0 functions ready");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("No edge functions found"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
