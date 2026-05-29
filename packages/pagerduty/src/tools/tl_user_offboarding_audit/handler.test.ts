import { describe, it, expect, vi, afterEach } from "vitest";
import { userOffboardingAuditHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Mock data ───────────────────────────────────────────────────

const janeUser = {
  id: "U1ABC",
  name: "Jane Doe",
  email: "jane.doe@example.com",
  role: "user",
  time_zone: "UTC",
  team_ids: ["T1AAA", "T2BBB"],
  created_at: "2023-01-15T10:00:00Z",
};

// ─── Tests ───────────────────────────────────────────────────────

describe("userOffboardingAuditHandler", () => {
  // ── Test 1: HAPPY_PATH ──────────────────────────────────────
  it("returns full offboarding audit for active user with sessions and OAuth delegations", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/sessions")) {
        return jsonResponse({
          user_sessions: [
            { id: "S001", type: "browser", summary: "Chrome on macOS", created_at: "2026-03-10T08:00:00Z" },
            { id: "S002", type: "mobile", summary: "iOS app", created_at: "2026-03-12T14:00:00Z" },
          ],
        });
      }
      if (urlStr.includes("/oauth_delegations")) {
        return jsonResponse({
          user_oauth_delegations: [
            { id: "D001", description: "Jenkins integration", client_id: "CLIENT_J01", created_at: "2025-06-01T10:00:00Z" },
          ],
        });
      }
      if (urlStr.includes("/license_allocations")) {
        return jsonResponse({
          license_allocations: [
            { user: { id: "U1ABC", name: "Jane Doe", email: "jane.doe@example.com" }, license: { id: "LIC001", name: "Full User" } },
          ],
          total: 50,
        });
      }
      if (urlStr.includes("/teams")) {
        return jsonResponse({
          teams: [
            { id: "T1AAA", name: "Platform SRE", description: "Platform reliability team", default_role: "responder" },
            { id: "T2BBB", name: "Backend Engineering", description: "Backend services team", default_role: "responder" },
          ],
          more: false,
          total: 2,
        });
      }
      if (urlStr.includes("/users/U1ABC")) {
        return jsonResponse({ user: janeUser });
      }
      // c1: /users?query=...
      return jsonResponse({ users: [janeUser], more: false, total: 1 });
    });

    const result = await userOffboardingAuditHandler(
      { user_email: "jane.doe@example.com" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("jane.doe@example.com");
    expect(result.content).toContain("S001");
    expect(result.content).toContain("D001");
    expect(result.content).toContain("Platform SRE");
    expect(result.content).toContain("Full User");
    expect(result.content).toContain("ACTIVE");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("2 active session"))).toBe(true);
    expect(result.hints.some((h) => h.includes("1 OAuth delegation"))).toBe(true);
  });

  // ── Test 2: ERROR — user not found ─────────────────────────
  it("throws NoDataError when user email is not found in PagerDuty", async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonResponse({ users: [], more: false, total: 0 }),
    );

    await expect(
      userOffboardingAuditHandler({ user_email: "nonexistent@example.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ── Test 3: PARTIAL_FAILURE — sessions + OAuth degraded ────
  it("degrades gracefully when sessions and OAuth endpoints return errors", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/sessions")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (urlStr.includes("/oauth_delegations")) {
        return new Response("Forbidden", { status: 403 });
      }
      if (urlStr.includes("/license_allocations")) {
        return jsonResponse({
          license_allocations: [
            { user: { id: "U1ABC", name: "Jane Doe", email: "jane.doe@example.com" }, license: { id: "LIC001", name: "Full User" } },
          ],
          total: 50,
        });
      }
      if (urlStr.includes("/teams")) {
        return jsonResponse({
          teams: [{ id: "T1AAA", name: "Platform SRE", description: "", default_role: "responder" }],
          more: false,
          total: 1,
        });
      }
      if (urlStr.includes("/users/U1ABC")) {
        return jsonResponse({
          user: { ...janeUser, team_ids: ["T1AAA"] },
        });
      }
      return jsonResponse({
        users: [{ ...janeUser, team_ids: ["T1AAA"] }],
        more: false,
        total: 1,
      });
    });

    const result = await userOffboardingAuditHandler(
      { user_email: "jane.doe@example.com" },
      makeCtx(),
    );
    expect(result.content).toContain("0 active sessions");
    expect(result.content).toContain("0 OAuth delegations");
    expect(result.content).toContain("Platform SRE");
    expect(result.content).toContain("Full User");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  // ── Test 4: FEATURE — DELETED verification status ──────────
  it("reports DELETED verification status when c7 returns 404 after account deletion", async () => {
    let userDetailCount = 0;

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/sessions")) {
        return jsonResponse({ user_sessions: [] });
      }
      if (urlStr.includes("/oauth_delegations")) {
        return jsonResponse({ user_oauth_delegations: [] });
      }
      if (urlStr.includes("/license_allocations")) {
        return jsonResponse({ license_allocations: [], total: 49 });
      }
      if (urlStr.includes("/teams")) {
        return jsonResponse({ teams: [], more: false, total: 0 });
      }
      if (urlStr.includes("/users/U1ABC")) {
        userDetailCount++;
        if (userDetailCount >= 2) {
          // c7 — simulates account deleted
          return new Response("Not Found", { status: 404 });
        }
        // c2 — initial profile fetch
        return jsonResponse({ user: { ...janeUser, team_ids: [] } });
      }
      // c1
      return jsonResponse({
        users: [{ ...janeUser, team_ids: [] }],
        more: false,
        total: 1,
      });
    });

    const result = await userOffboardingAuditHandler(
      { user_email: "jane.doe@example.com", verify_mode: true },
      makeCtx(),
    );
    expect(result.content).toContain("DELETED");
    expect(result.content).toContain("offboarding complete");
    expect(result.content).toContain("0 active sessions");
    expect(result.content).toContain("0 OAuth delegations");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("confirmed deleted"))).toBe(true);
  });

  // ── Test 5: EDGE_CASE — shell account with all-zero counts ─
  it("handles shell account with no sessions, no OAuth, no teams, and no license", async () => {
    const shellUser = {
      id: "U2XYZ",
      name: "Shell Account",
      email: "shell@example.com",
      role: "observer",
      time_zone: "UTC",
      team_ids: [],
      created_at: "2025-12-01T00:00:00Z",
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/sessions")) {
        return jsonResponse({ user_sessions: [] });
      }
      if (urlStr.includes("/oauth_delegations")) {
        return jsonResponse({ user_oauth_delegations: [] });
      }
      if (urlStr.includes("/license_allocations")) {
        return jsonResponse({ license_allocations: [], total: 50 });
      }
      if (urlStr.includes("/teams")) {
        return jsonResponse({ teams: [], more: false, total: 0 });
      }
      if (urlStr.includes("/users/U2XYZ")) {
        return jsonResponse({ user: shellUser });
      }
      return jsonResponse({ users: [shellUser], more: false, total: 1 });
    });

    const result = await userOffboardingAuditHandler(
      { user_email: "shell@example.com" },
      makeCtx(),
    );
    expect(result.content).toContain("shell@example.com");
    expect(result.content).toContain("observer");
    expect(result.content).toContain("0 active sessions");
    expect(result.content).toContain("0 OAuth delegations");
    expect(result.content).toContain("None");
    expect(result.content).toContain("ACTIVE");
    expect(Array.isArray(result.hints)).toBe(true);
  });
});
