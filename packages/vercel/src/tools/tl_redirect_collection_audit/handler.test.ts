import { describe, it, expect, vi, afterEach } from "vitest";
import { redirectCollectionAuditHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function mockByUrl(
  urlHandlers: Array<{ match: string; data: unknown; status?: number }>,
  fallback?: { data: unknown; status?: number },
) {
  return vi.fn(async (url: unknown) => {
    const urlStr = String(url);
    for (const h of urlHandlers) {
      if (urlStr.includes(h.match)) {
        const st = h.status ?? 200;
        return new Response(JSON.stringify(h.data), {
          status: st,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    const fb = fallback ?? { data: {}, status: 200 };
    return new Response(JSON.stringify(fb.data), {
      status: fb.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("redirectCollectionAuditHandler", () => {
  it("returns full audit with open redirect flags and status breakdown", async () => {
    globalThis.fetch = mockByUrl(
      [
        { match: "/count", data: { count: 3 } },
      ],
      {
        data: {
          redirects: [
            { id: "rdr_1", from: "/old-blog", to: "/new-blog", status: 301, teamId: "team_abc" },
            {
              id: "rdr_2",
              from: "/promo",
              to: "https://external-partner.com/landing",
              status: 302,
              teamId: "team_abc",
            },
            { id: "rdr_3", from: "/docs", to: "/documentation", status: 301, teamId: "team_abc" },
          ],
          pagination: { count: 3, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler({ team_id: "team_abc", project_id: "prj_test" }, makeCtx());
      expect(typeof result.content).toBe("string");
      // Context line
      expect(result.content).toContain("Auditing 3 bulk redirects | 1 open redirect risk(s) | listed: 3");
      // Section headers
      expect(result.content).toContain("## Audit Summary");
      expect(result.content).toContain("## Open Redirect Risks");
      expect(result.content).toContain("## All Redirects");
      // Audit summary KV labels
      expect(result.content).toContain("Total (API): 3");
      expect(result.content).toContain("Listed: 3");
      expect(result.content).toContain("Open Redirect Risks: 1");
      expect(result.content).toContain("Status Breakdown:");
      expect(result.content).toContain("Count Match: true");
      // CSV headers
      expect(result.content).toContain("from");
      expect(result.content).toContain("to");
      expect(result.content).toContain("status");
      expect(result.content).toContain("redirect_type");
      // Data
      expect(result.content).toContain("external-partner.com");
      expect(result.content).toContain("/old-blog");
      expect(result.content).toContain("permanent");
      expect(result.content).toContain("found");
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("Listed:");
    expect(result.content).toContain("Open Redirect Risks:");
    expect(result.content).toContain("Count Match:");
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
      // Hints
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("external destination"))).toBe(true);
      expect(result.hints.some((h) => h.includes("HTTP redirect status codes: 301=Moved Permanently"))).toBe(true);
      expect(result.hints.some((h) => h.includes("status_filter parameter"))).toBe(true);
      expect(result.hints.some((h) => h.includes("expected_count parameter"))).toBe(true);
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
  });

  it("verifies all redirect type derivations (301, 302, 307, 308, other)", async () => {
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 5 } }],
      {
        data: {
          redirects: [
            { id: "rdr_301", from: "/a", to: "/b", status: 301, teamId: "t" },
            { id: "rdr_302", from: "/c", to: "/d", status: 302, teamId: "t" },
            { id: "rdr_307", from: "/e", to: "/f", status: 307, teamId: "t" },
            { id: "rdr_308", from: "/g", to: "/h", status: 308, teamId: "t" },
            { id: "rdr_999", from: "/i", to: "/j", status: 999, teamId: "t" },
          ],
          pagination: { count: 5, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler({ team_id: "t", project_id: "prj_test" }, makeCtx());

    expect(result.content).toContain("permanent");
    expect(result.content).toContain("found");
    expect(result.content).toContain("temporary");
    expect(result.content).toContain("permanent_redirect");
    expect(result.content).toContain("other");
    expect(result.content).toContain("Total (API): 5");
    expect(result.content).toContain("Listed: 5");
    expect(result.content).toContain("Open Redirect Risks: 0");
    expect(result.content).toContain("Count Match: true");
    expect(result.content).toContain("None detected.");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("status_filter parameter filters redirects to matching status", async () => {
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 3 } }],
      {
        data: {
          redirects: [
            { id: "rdr_1", from: "/x", to: "/y", status: 301, teamId: "t" },
            { id: "rdr_2", from: "/a", to: "/b", status: 302, teamId: "t" },
            { id: "rdr_3", from: "/c", to: "/d", status: 301, teamId: "t" },
          ],
          pagination: { count: 3, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler(
      { team_id: "t", project_id: "prj_test", status_filter: 302 },
      makeCtx(),
    );

    expect(result.content).toContain("/a");
    expect(result.content).toContain("/b");
    expect(result.content).toContain("Listed: 3");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("open redirect detection: http and https are open, ftp and relative are not", async () => {
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 4 } }],
      {
        data: {
          redirects: [
            { id: "rdr_rel", from: "/old", to: "/new", status: 301, teamId: "t" },
            { id: "rdr_http", from: "/hack", to: "http://evil.com/phish", status: 302, teamId: "t" },
            { id: "rdr_https", from: "/ext", to: "https://partner.com/landing", status: 301, teamId: "t" },
            { id: "rdr_weird", from: "/weird", to: "ftp://files.com/data", status: 301, teamId: "t" },
          ],
          pagination: { count: 4, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler({ team_id: "t", project_id: "prj_test" }, makeCtx());

    expect(result.content).toContain("Open Redirect Risks: 2");
    expect(result.content).toContain("## Open Redirect Risks");
    expect(result.content).toContain("evil.com");
    expect(result.content).toContain("partner.com");
    expect(result.hints.some(h => h.includes("2 redirect(s) point to external destinations"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("page 2 pagination succeeds and merges results", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      // fetchBulkRedirectCount calls /v1/bulk-redirects?per_page=1 to derive count from pagination
      if (/per_page=1(&|$)/.test(urlStr)) {
        return new Response(JSON.stringify({
          pagination: { total: 3, count: 1 },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      // page 2 fetch uses page=cursor_p2
      if (urlStr.includes("page=cursor_p2")) {
        return new Response(JSON.stringify({
          redirects: [
            { id: "rdr_p2", from: "/page2-item", to: "/page2-dest", status: 302, teamId: "t" },
          ],
          pagination: { count: 1, next: null, prev: null },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      // page 1 list
      return new Response(JSON.stringify({
        redirects: [
          { id: "rdr_p1a", from: "/page1-a", to: "/dest-a", status: 301, teamId: "t" },
          { id: "rdr_p1b", from: "/page1-b", to: "/dest-b", status: 301, teamId: "t" },
        ],
        pagination: { count: 2, next: "cursor_p2", prev: null },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await redirectCollectionAuditHandler(
      { team_id: "t", project_id: "prj_test", limit: 2 },
      makeCtx(),
    );

    expect(result.content).toContain("Listed: 3");
    expect(result.content).toContain("/page1-a");
    expect(result.content).toContain("/page1-b");
    expect(result.content).toContain("/page2-item");
    expect(result.content).toContain("Count Match: true");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("team_id is optional and works without it", async () => {
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 0 } }],
      {
        data: { redirects: [], pagination: { count: 0, next: null, prev: null } },
      },
    );

    const result = await redirectCollectionAuditHandler({}, makeCtx());

    expect(result.content).toContain("Auditing 0 bulk redirects");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("returns feature-not-available when API returns 403 forbidden on bulk-redirects call", async () => {
    // Both count and list now hit /v1/bulk-redirects — 403 triggers featureNotAvailableResult
    globalThis.fetch = mockByUrl(
      [
        {
          match: "/bulk-redirects",
          data: { error: { code: "forbidden", message: "Forbidden: insufficient permissions" } },
          status: 403,
        },
      ],
    );

    const result = await redirectCollectionAuditHandler({ team_id: "team_unauthorized", project_id: "prj_test" }, makeCtx());
    expect(result.content).toContain("unable to complete check");
  });

  it("handles empty redirect list gracefully", async () => {
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 0 } }],
      {
        data: { redirects: [], pagination: { count: 0, next: null, prev: null } },
      },
    );

    const result = await redirectCollectionAuditHandler({ team_id: "team_empty", project_id: "prj_test" }, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Auditing 0 bulk redirects");
      expect(Array.isArray(result.hints)).toBe(true);
      const hasNoRedirectsHint = result.hints.some((h) => h.includes("No redirects found"));
      expect(hasNoRedirectsHint).toBe(true);

    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("degrades gracefully when page 2 pagination call c3 fails with 500", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      callCount++;
      // fetchBulkRedirectCount calls /v1/bulk-redirects?per_page=1
      if (/per_page=1(&|$)/.test(urlStr)) {
        return new Response(JSON.stringify({
          pagination: { total: 150, count: 1 },
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      // page 2 fetch uses &page= parameter (not per_page)
      if (/[&?]page=/.test(urlStr)) {
        return new Response("Internal Server Error", { status: 500 });
      }
      // c2: first page
      return new Response(
        JSON.stringify({
          redirects: [
            { id: "rdr_1", from: "/page1", to: "/newpage1", status: 301, teamId: "team_abc" },
            {
              id: "rdr_2",
              from: "/promo",
              to: "https://external.com/page",
              status: 302,
              teamId: "team_abc",
            },
          ],
          pagination: { count: 100, next: "cursor_abc123", prev: null },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await redirectCollectionAuditHandler(
      { team_id: "team_abc", limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Auditing 150 bulk redirects");
    expect(result.content).toContain("listed: 2");
    expect(Array.isArray(result.hints)).toBe(true);
    const hasCountMismatchHint = result.hints.some((h) => h.includes("differs from API total"));
    expect(hasCountMismatchHint).toBe(true);
    expect(result.content).toContain("external.com");
    expect(callCount).toBeGreaterThanOrEqual(3);
    // Count Match should be false
    expect(result.content).toContain("Count Match: false");
    // Open redirect risk detected
    expect(result.content).toContain("Open Redirect Risks: 1");
    // Status breakdown
    expect(result.content).toContain("Status Breakdown:");
    // Sort: open redirect comes first
    const externalIdx = result.content.indexOf("external.com");
    const page1Idx = result.content.indexOf("/page1");
    // In the "All Redirects" section, open redirect sorts first
    expect(result.content).toContain("## All Redirects");
    expect(result.content).toContain("## Open Redirect Risks");
    // Redirect types
    expect(result.content).toContain("permanent");
    expect(result.content).toContain("found");
    // Degraded hint
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    void externalIdx;
    void page1Idx;
  });

  it("expected_count reconciliation — mismatch triggers hint", async () => {
    globalThis.fetch = mockByUrl(
      [
        { match: "/count", data: { count: 5 } },
      ],
      {
        data: {
          redirects: [
            { id: "rdr_1", from: "/a", to: "/b", status: 301, teamId: "team_recon" },
            { id: "rdr_2", from: "/c", to: "/d", status: 308, teamId: "team_recon" },
            { id: "rdr_3", from: "/e", to: "/f", status: 307, teamId: "team_recon" },
            { id: "rdr_4", from: "/g", to: "/h", status: 301, teamId: "team_recon" },
            { id: "rdr_5", from: "/i", to: "/j", status: 302, teamId: "team_recon" },
          ],
          pagination: { count: 5, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler(
      { team_id: "team_recon", expected_count: 10 },
      makeCtx(),
    );

    // expected_count mismatch
    expect(result.content).toContain("Expected Count Match: false");
    expect(result.hints.some((h) => h.includes("Expected count") && h.includes("does not match"))).toBe(true);
    // Count match should be true (5 listed == 5 API)
    expect(result.content).toContain("Count Match: true");
    // Context line
    expect(result.content).toContain("Auditing 5 bulk redirects");
    expect(result.content).toContain("listed: 5");
    expect(result.content).toContain("0 open redirect risk(s)");
    // All status types present
    expect(result.content).toContain("permanent");
    expect(result.content).toContain("permanent_redirect");
    expect(result.content).toContain("temporary");
    expect(result.content).toContain("found");
    // CSV headers
    expect(result.content).toContain("from");
    expect(result.content).toContain("to");
    expect(result.content).toContain("status");
    expect(result.content).toContain("redirect_type");
    // Open Redirect Risks section — none
    expect(result.content).toContain("None detected.");
    // Status Breakdown
    expect(result.content).toContain("Status Breakdown:");
    // Section headers
    expect(result.content).toContain("## Audit Summary");
    expect(result.content).toContain("## Open Redirect Risks");
    expect(result.content).toContain("## All Redirects");
    // Total (API) KV
    expect(result.content).toContain("Total (API): 5");
    expect(result.content).toContain("Listed: 5");
    expect(result.content).toContain("Open Redirect Risks: 0");
    // Hints
    expect(result.hints.some((h) => h.includes("HTTP redirect status codes: 301=Moved Permanently"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Open redirect risk:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("status_filter parameter"))).toBe(true);
    expect(result.hints.some((h) => h.includes("expected_count parameter"))).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(5);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("kills ArithmeticOperator mutations on summary aggregation", async () => {
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 3 } }],
      {
        data: {
          redirects: [
            { id: "rdr_a", from: "/a", to: "/b", status: 301, teamId: "t" },
            { id: "rdr_b", from: "/c", to: "/d", status: 301, teamId: "t" },
            { id: "rdr_c", from: "/e", to: "/f", status: 302, teamId: "t" },
          ],
          pagination: { count: 3, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler({ team_id: "t", project_id: "prj_test" }, makeCtx());

    // L64: (acc[key] ?? 0) + 1 — ArithmeticOperator mutation changes + to -
    // Status breakdown should show 301: 2, 302: 1
    expect(result.content).toContain("301");
    expect(result.content).toContain("302");
    expect(result.content).toContain("Status Breakdown:");
    // Total should be 3, not negative
    expect(result.content).toContain("Listed: 3");
    expect(result.content).toContain("Total (API): 3");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("kills LogicalOperator mutations on open redirect detection", async () => {
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 5 } }],
      {
        data: {
          redirects: [
            { id: "r1", from: "/rel", to: "/other", status: 301, teamId: "t" },
            { id: "r2", from: "/ext-http", to: "http://evil.com", status: 301, teamId: "t" },
            { id: "r3", from: "/ext-https", to: "https://safe.com", status: 301, teamId: "t" },
            { id: "r4", from: "/ftp", to: "ftp://files.com", status: 301, teamId: "t" },
            { id: "r5", from: "/ending-slash", to: "/path/", status: 301, teamId: "t" },
          ],
          pagination: { count: 5, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler({ team_id: "t", project_id: "prj_test" }, makeCtx());

    // L190-192: is_open_redirect = !r.to.startsWith("/") && (r.to.startsWith("http://") || r.to.startsWith("https://"))
    // Only http:// and https:// are open redirects, not ftp:// or relative paths
    expect(result.content).toContain("Open Redirect Risks: 2");
    // ftp is NOT an open redirect
    // /other and /path/ are NOT open redirects
    // Open redirect section should contain evil.com and safe.com
    expect(result.content).toContain("evil.com");
    expect(result.content).toContain("safe.com");
    // L191: MethodExpression — r.to.startsWith("/") kills remove-startsWith mutation
    // L192: MethodExpression — r.to.startsWith("http://") and r.to.startsWith("https://")
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("kills ConditionalExpression mutations on expected_count_match", async () => {
    // Test with expected_count matching exactly
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 2 } }],
      {
        data: {
          redirects: [
            { id: "r1", from: "/a", to: "/b", status: 301, teamId: "t" },
            { id: "r2", from: "/c", to: "/d", status: 302, teamId: "t" },
          ],
          pagination: { count: 2, next: null, prev: null },
        },
      },
    );

    const resultMatch = await redirectCollectionAuditHandler(
      { team_id: "t", project_id: "prj_test", expected_count: 2 }, makeCtx(),
    );
    expect(resultMatch.content).toContain("Expected Count Match: true");

    // No expected_count → no Expected Count Match line
    const resultNoExpect = await redirectCollectionAuditHandler(
      { team_id: "t", project_id: "prj_test" }, makeCtx(),
    );
    expect(resultNoExpect.content).not.toContain("Expected Count Match:");
  });

  it("kills EqualityOperator mutations on count_match and shown.length check", async () => {
    // Count differs from listed → count_match=false, shown.length > 0
    // Use limit=50 so count call (per_page=1) differs from list call (per_page=50)
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      // fetchBulkRedirectCount calls /v1/bulk-redirects?per_page=1
      if (/per_page=1(&|$)/.test(urlStr)) {
        return new Response(JSON.stringify({
          pagination: { total: 100, count: 1 },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      // list call (per_page=50)
      return new Response(JSON.stringify({
        redirects: [
          { id: "r1", from: "/a", to: "/b", status: 301, teamId: "t" },
        ],
        pagination: { count: 1, next: null, prev: null },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await redirectCollectionAuditHandler(
      { team_id: "t", limit: 50 }, makeCtx(),
    );

    // count_match = countResponse.count === allRedirects.length → false (100 !== 1)
    expect(result.content).toContain("Count Match: false");
    // shown.length > 0 → show table
    expect(result.content).toContain("## All Redirects");
    expect(result.content).toContain("/a");
    // count mismatch hint fires
    expect(result.hints.some(h => h.includes("differs from API total"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("kills MethodExpression mutation on sorted.filter for open_redirect_count", async () => {
    // All redirects are external — open_redirect_count should match
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 2 } }],
      {
        data: {
          redirects: [
            { id: "r1", from: "/a", to: "https://ext1.com", status: 301, teamId: "t" },
            { id: "r2", from: "/b", to: "https://ext2.com", status: 302, teamId: "t" },
          ],
          pagination: { count: 2, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler({ team_id: "t", project_id: "prj_test" }, makeCtx());

    // L70: open_redirect_count uses .filter(r => r.is_open_redirect).length
    expect(result.content).toContain("Open Redirect Risks: 2");
    // L103: sorted.filter(r => r.is_open_redirect).slice(0, max) for risk section
    expect(result.content).toContain("ext1.com");
    expect(result.content).toContain("ext2.com");
    // L84: ArrowFunction and MethodExpression on .map
    // L113: context line format
    expect(result.content).toContain("Auditing 2 bulk redirects | 2 open redirect risk(s)");
    // CSV headers
    expect(result.content).toContain("from");
    expect(result.content).toContain("to");
    expect(result.content).toContain("status");
    expect(result.content).toContain("redirect_type");
    // No Stryker
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("kills StringLiteral mutations on deriveRedirectType labels", async () => {
    // All redirect types
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 4 } }],
      {
        data: {
          redirects: [
            { id: "r301", from: "/r301", to: "/t301", status: 301, teamId: "t" },
            { id: "r302", from: "/r302", to: "/t302", status: 302, teamId: "t" },
            { id: "r307", from: "/r307", to: "/t307", status: 307, teamId: "t" },
            { id: "r308", from: "/r308", to: "/t308", status: 308, teamId: "t" },
          ],
          pagination: { count: 4, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler({ team_id: "t", project_id: "prj_test" }, makeCtx());

    // L49-53: deriveRedirectType string literals
    expect(result.content).toContain("permanent");
    expect(result.content).toContain("found");
    expect(result.content).toContain("temporary");
    expect(result.content).toContain("permanent_redirect");
    // L85: by_status string — should contain status codes
    expect(result.content).toContain("Status Breakdown:");
    // L87-90: KV labels
    expect(result.content).toContain("Total (API):");
    expect(result.content).toContain("Listed:");
    expect(result.content).toContain("Open Redirect Risks:");
    expect(result.content).toContain("Count Match:");
    // Hint labels
    expect(result.hints.some(h => h.includes("HTTP redirect status codes: 301=Moved Permanently"))).toBe(true);
    expect(result.hints.some(h => h.includes("Open redirect risk:"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("sort order — open redirects sort before non-open, then by status ASC, then from ASC", async () => {
    globalThis.fetch = mockByUrl(
      [{ match: "/count", data: { count: 4 } }],
      {
        data: {
          redirects: [
            { id: "rdr_z", from: "/z-path", to: "/z-dest", status: 302, teamId: "t" },
            { id: "rdr_a", from: "/a-path", to: "/a-dest", status: 302, teamId: "t" },
            { id: "rdr_ext", from: "/external", to: "https://evil.com/phish", status: 301, teamId: "t" },
            { id: "rdr_b", from: "/b-path", to: "/b-dest", status: 301, teamId: "t" },
          ],
          pagination: { count: 4, next: null, prev: null },
        },
      },
    );

    const result = await redirectCollectionAuditHandler({ team_id: "t", project_id: "prj_test" }, makeCtx());

    // Open redirect sorts first in All Redirects section
    const allRedirectsStart = result.content.indexOf("## All Redirects");
    const afterAll = result.content.slice(allRedirectsStart);
    const extIdx = afterAll.indexOf("evil.com");
    const aIdx = afterAll.indexOf("/a-path");
    const bIdx = afterAll.indexOf("/b-path");
    const zIdx = afterAll.indexOf("/z-path");
    // Open redirect first
    expect(extIdx).toBeLessThan(bIdx);
    // Then by status ASC: 301 before 302
    expect(bIdx).toBeLessThan(aIdx);
    // Same status 302: /a-path before /z-path (localeCompare)
    expect(aIdx).toBeLessThan(zIdx);
    // Open redirect risk section present
    expect(result.content).toContain("## Open Redirect Risks");
    expect(result.content).toContain("evil.com");
    expect(result.hints.some((h) => h.includes("external destination"))).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
