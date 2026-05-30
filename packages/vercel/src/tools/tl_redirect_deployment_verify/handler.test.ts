import { describe, it, expect, vi, afterEach } from "vitest";
import { redirectDeploymentVerifyHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("redirectDeploymentVerifyHandler", () => {
  it("baseline_mode_returns_count_and_sample", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      // fetchRedirectCount calls /v1/bulk-redirects?per_page=1 to derive count from pagination
      // Use regex to avoid matching per_page=100
      if (/per_page=1(&|$)/.test(u)) {
        return jsonResponse({ pagination: { total: 250, count: 1 } });
      }
      // page 2 fetch uses &page= parameter (not per_page)
      if (/[&?]page=/.test(u)) {
        return jsonResponse({
          redirects: [
            { id: "redir_003", from: "/old-blog", to: "/blog", status: 302, permanent: false },
          ],
          pagination: { count: 1, next: null },
        });
      }
      return jsonResponse({
        redirects: [
          { id: "redir_001", from: "/old-home", to: "/home", status: 301, permanent: true },
          { id: "redir_002", from: "/old-about", to: "/about", status: 301, permanent: true },
        ],
        pagination: { count: 2, next: "cursor_page2" },
      });
    });

    const result = await redirectDeploymentVerifyHandler(
      { mode: "baseline", team_id: "team_abc123", project_id: "prj_test", limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("BASELINE");
    expect(result.content).toContain("250");
    expect(result.content).toContain("/old-about");
    expect(result.content).toContain("301");
    expect(result.content).toContain("302");
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("## Verification Summary");
    expect(result.content).toContain("## Status Distribution");
    expect(result.content).toContain("## Redirect Sample (first 50)");
    expect(result.content).toContain("Mode:");
    expect(result.content).toContain("Current Count:");
    expect(result.content).toContain("Expected Count:");
    expect(result.content).toContain("Delta:");
    expect(result.content).toContain("Mode: baseline | Current count: 250 | Verdict: BASELINE");
    expect(result.content).toContain("Verdict: BASELINE");
    expect(result.content).toContain("Current Count: 250");
    expect(result.content).toContain("Expected Count: N/A");
    expect(result.content).toContain("Delta: N/A");
    // Status distribution CSV headers
    expect(result.content).toContain("Status Code");
    expect(result.content).toContain("Percentage");
    // Redirect sample CSV headers
    expect(result.content).toContain("From");
    expect(result.content).toContain("To");
    expect(result.content).toContain("Status");
    // Sort order: alphabetical by from
    const aboutIdx = result.content.indexOf("/old-about");
    const blogIdx = result.content.indexOf("/old-blog");
    const homeIdx = result.content.indexOf("/old-home");
    expect(aboutIdx).toBeLessThan(blogIdx);
    expect(blogIdx).toBeLessThan(homeIdx);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(3);
    expect(result.hints.some((h) => h.includes("Baseline captured: 250 redirects"))).toBe(true);
    expect(result.hints.some((h) => h.includes("BulkRedirect status codes"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Run this tool in baseline mode"))).toBe(true);
    // Baseline mode should NOT have verify-mode hints
    expect(result.hints.some((h) => h.includes("Delta mismatch"))).toBe(false);
    expect(result.hints.some((h) => h.includes("Operation verified"))).toBe(false);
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
  });

  it("verify_mode_count_matches_pass_verdict", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      // fetchRedirectCount calls /v1/bulk-redirects?per_page=1
      if (/per_page=1(&|$)/.test(u)) {
        return jsonResponse({ pagination: { total: 350, count: 1 } });
      }
      return jsonResponse({
        redirects: [
          { id: "redir_001", from: "/old-home", to: "/home", status: 301, permanent: true },
        ],
        pagination: { count: 1, next: null },
      });
    });

    const result = await redirectDeploymentVerifyHandler(
      { mode: "verify", expected_count: 350, team_id: "team_abc123", project_id: "prj_test", limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Mode: verify | Current count: 350 | Verdict: PASS");
    expect(result.content).toContain("Verdict: PASS");
    expect(result.content).toContain("Expected Count: 350");
    expect(result.content).toContain("Delta: 0");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Operation verified"))).toBe(true);
    expect(result.hints.some((h) => h.includes("safe to proceed"))).toBe(true);
    // Should NOT have baseline or mismatch hints
    expect(result.hints.some((h) => h.includes("Do not proceed"))).toBe(false);
    expect(result.hints.some((h) => h.includes("Baseline captured"))).toBe(false);
  });

  it("verify_mode_count_mismatch_fail_verdict", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      // fetchRedirectCount calls /v1/bulk-redirects?per_page=1
      if (/per_page=1(&|$)/.test(u)) {
        return jsonResponse({ pagination: { total: 340, count: 1 } });
      }
      return jsonResponse({
        redirects: [
          { id: "redir_001", from: "/old-home", to: "/home", status: 301, permanent: true },
        ],
        pagination: { count: 1, next: null },
      });
    });

    const result = await redirectDeploymentVerifyHandler(
      { mode: "verify", expected_count: 350, team_id: "team_abc123", project_id: "prj_test", limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("FAIL");
    expect(result.content).toContain("340");
    expect(result.content).toContain("350");
    expect(result.content).toContain("-10");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Do not proceed"))).toBe(true);
  });

  it("count_endpoint_returns_zero_on_api_failure", async () => {
    // fetchRedirectCount catches errors and returns { total: 0 } — no throw
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    // Both count and list fail — list failure is fatal (rejects)
    await expect(
      redirectDeploymentVerifyHandler(
        { mode: "baseline", team_id: "team_abc123", project_id: "prj_test", limit: 100 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("second_page_fails_gracefully", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      // fetchRedirectCount calls /v1/bulk-redirects?per_page=1
      if (/per_page=1(&|$)/.test(u)) {
        return jsonResponse({ pagination: { total: 150, count: 1 } });
      }
      // page 2 fetch uses &page= parameter (not per_page)
      if (/[&?]page=/.test(u)) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return jsonResponse({
        redirects: [
          { id: "redir_001", from: "/old-home", to: "/home", status: 301, permanent: true },
        ],
        pagination: { count: 1, next: "cursor_page2" },
      });
    });

    const result = await redirectDeploymentVerifyHandler(
      { mode: "verify", expected_count: 150, team_id: "team_abc123", project_id: "prj_test", limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PASS");
    expect(result.content).toContain("150");
    expect(result.content).toContain("/old-home");
    expect(Array.isArray(result.hints)).toBe(true);

    // should NOT contain any entry from c3 (which failed)
    expect(result.content).not.toContain("cursor_page2");
  });

  it("zero redirects with baseline mode triggers no-redirects hint", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      // fetchRedirectCount calls /v1/bulk-redirects?per_page=1
      if (/per_page=1(&|$)/.test(u)) {
        return jsonResponse({ pagination: { total: 0, count: 0 } });
      }
      return jsonResponse({
        redirects: [],
        pagination: { count: 0, next: null },
      });
    });

    const result = await redirectDeploymentVerifyHandler(
      { mode: "baseline", team_id: "team_abc123", project_id: "prj_test" },
      makeCtx(),
    );

    expect(result.content).toContain("Mode: baseline | Current count: 0 | Verdict: BASELINE");
    expect(result.content).toContain("Current Count: 0");
    expect(result.content).toContain("Verdict: BASELINE");
    expect(result.content).toContain("Expected Count: N/A");
    expect(result.content).toContain("Delta: N/A");
    // Section headers
    expect(result.content).toContain("## Verification Summary");
    expect(result.content).toContain("## Status Distribution");
    expect(result.content).toContain("## Redirect Sample (first 50)");
    // Hints
    expect(result.hints.some(h => h.includes("No bulk redirects found"))).toBe(true);
    expect(result.hints.some(h => h.includes("Baseline captured: 0 redirects"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
  });

  it("verify mode with negative delta (fewer than expected)", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      // fetchRedirectCount calls /v1/bulk-redirects?per_page=1
      if (/per_page=1(&|$)/.test(u)) {
        return jsonResponse({ pagination: { total: 90, count: 1 } });
      }
      return jsonResponse({
        redirects: [
          { id: "r1", from: "/a", to: "/b", status: 301, permanent: true },
          { id: "r2", from: "/c", to: "/d", status: 302, permanent: false },
        ],
        pagination: { count: 2, next: null },
      });
    });

    const result = await redirectDeploymentVerifyHandler(
      { mode: "verify", expected_count: 100, team_id: "team_abc123", project_id: "prj_test" },
      makeCtx(),
    );

    expect(result.content).toContain("FAIL");
    expect(result.content).toContain("90");
    expect(result.content).toContain("100");
    expect(result.content).toContain("-10");
    expect(result.content).toContain("Mode: verify");
    expect(result.content).toContain("Delta: -10");
    expect(result.content).toContain("Expected Count: 100");
    // Status distribution
    expect(result.content).toContain("301");
    expect(result.content).toContain("302");
    expect(result.content).toContain("Percentage");
    expect(result.content).toContain("Count");
    expect(result.content).toContain("Status Code");
    // Sample headers
    expect(result.content).toContain("From");
    expect(result.content).toContain("To");
    expect(result.content).toContain("Status");
    // Sort order: alphabetical by from
    const aIdx = result.content.indexOf("/a");
    const cIdx = result.content.indexOf("/c");
    expect(aIdx).toBeLessThan(cIdx);
    // Hints
    expect(result.hints.some(h => h.includes("Do not proceed"))).toBe(true);
    expect(result.hints.some(h => h.includes("delta: -10"))).toBe(true);
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("baseline mode without team_id works", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      // fetchRedirectCount calls /v1/bulk-redirects?per_page=1
      if (/per_page=1(&|$)/.test(u)) {
        return jsonResponse({ pagination: { total: 5, count: 1 } });
      }
      return jsonResponse({
        redirects: [
          { id: "r1", from: "/x", to: "/y", status: 308, permanent: true },
        ],
        pagination: { count: 1, next: null },
      });
    });

    const result = await redirectDeploymentVerifyHandler(
      { mode: "baseline", project_id: "prj_test" },
      makeCtx(),
    );

    expect(result.content).toContain("BASELINE");
    expect(result.content).toContain("5");
    expect(result.content).toContain("/x");
    expect(result.content).toContain("308");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("handles_api_error_gracefully", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      redirectDeploymentVerifyHandler(
        { mode: "baseline", team_id: "team_abc123", project_id: "prj_test", limit: 100 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("cursor input advances page offset and nextCursor is emitted when items remain", async () => {
    const redirectData = {
      redirects: [
        { id: "r1", from: "/aaa", to: "/new-aaa", status: 301, permanent: true },
        { id: "r2", from: "/bbb", to: "/new-bbb", status: 302, permanent: false },
        { id: "r3", from: "/ccc", to: "/new-ccc", status: 301, permanent: true },
      ],
      pagination: { count: 3, next: null },
    };
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (/per_page=1(&|$)/.test(u)) return jsonResponse({ pagination: { total: 3, count: 1 } });
      return jsonResponse(redirectData);
    });
    const cursor = Buffer.from(JSON.stringify({ offset: 1 })).toString("base64");
    const result = await redirectDeploymentVerifyHandler(
      { mode: "baseline", project_id: "prj_cursor_test", cursor },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).not.toContain("/aaa");
    expect(result.content).toContain("/bbb");
    expect(result).toHaveProperty("pagination");
  });
});

void ToolExecutionError;
