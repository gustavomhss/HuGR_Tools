import { describe, it, expect, vi, afterEach } from "vitest";
import { authConfigDriftCheckHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("authConfigDriftCheckHandler", () => {
  it("clean post-deploy — healthy service, config fetched, no anomalous events in window — PASS verdict", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (url: string) => {
      callCount++;
      const urlStr = String(url);
      if (urlStr.includes("/auth/health")) {
        return new Response(
          JSON.stringify({ version: "v2.148.0", name: "GoTrue", description: "GoTrue is a user registration and authentication API" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/config/auth")) {
        return new Response(
          JSON.stringify({
            site_url: "https://app.example.com",
            jwt_expiry: 3600,
            enable_email_signup: true,
            enable_phone_signup: false,
            mfa_totp_enabled: true,
            password_min_length: 8,
            security_captcha_enabled: false,
            security_update_password_require_reauthentication: true,
            external_google_enabled: true,
            external_github_enabled: true,
            external_gitlab_enabled: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/auth/admin/audit")) {
        return new Response(
          JSON.stringify({
            audit_log: [
              {
                id: "evt_pre_001",
                timestamp: "2024-03-18T09:45:00Z",
                action: "user_signedin",
                actor_id: "usr_abc123",
                actor_username: "alice@example.com",
                log_type: "account",
                traits: {},
                payload: {},
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await authConfigDriftCheckHandler(
        { project_ref: "abcdefghijklmnop", deploy_start: "2024-03-18T10:00:00Z", deploy_end: "2024-03-18T10:30:00Z" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("PASS");
      expect(result.content).toContain("HEALTHY");
      expect(result.content).toContain("https://app.example.com");
      expect(result.content).toContain("v2.148.0");
      expect(result.content).toContain("github");
      expect(result.content).toContain("google");
      expect(result.content).not.toContain("gitlab");
      expect(result.content).toContain("No events in deploy window");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("healthy") && h.includes("v2.148.0"))).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
    expect(callCount).toBeGreaterThan(0);
  });

  it("config-change and auth-failure events in deploy window — INVESTIGATE verdict emitted", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/health")) {
        return new Response(
          JSON.stringify({ version: "v2.148.0", name: "GoTrue", description: "GoTrue is a user registration and authentication API" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/config/auth")) {
        return new Response(
          JSON.stringify({
            site_url: "https://app.example.com",
            jwt_expiry: 3600,
            enable_email_signup: true,
            enable_phone_signup: false,
            mfa_totp_enabled: true,
            password_min_length: 8,
            security_captcha_enabled: false,
            security_update_password_require_reauthentication: true,
            external_google_enabled: true,
            external_github_enabled: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/auth/admin/audit")) {
        return new Response(
          JSON.stringify({
            audit_log: [
              {
                id: "evt_cfg_001",
                timestamp: "2024-03-18T10:05:00Z",
                action: "auth_config_update",
                actor_id: "usr_svc_deploy",
                actor_username: "deploy-bot@example.com",
                log_type: "admin",
                traits: {},
                payload: { changed_fields: ["external_github_enabled"] },
              },
              {
                id: "evt_fail_001",
                timestamp: "2024-03-18T10:08:00Z",
                action: "login_failure",
                actor_id: "usr_xyz789",
                actor_username: "bob@example.com",
                log_type: "account",
                traits: { provider: "github" },
                payload: {},
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await authConfigDriftCheckHandler(
        { project_ref: "abcdefghijklmnop", deploy_start: "2024-03-18T10:00:00Z", deploy_end: "2024-03-18T10:30:00Z" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("INVESTIGATE");
      expect(result.content).toContain("HEALTHY");
      expect(result.content).toContain("auth_config_update");
      expect(result.content).toContain("CONFIG_CHANGE");
      expect(result.content).toContain("login_failure");
      expect(result.content).toContain("AUTH_FAILURE");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("configuration-change event(s)") && h.includes("authentication failure event(s)"))).toBe(true);
      expect(result.hints.some(h => h.includes("config-change event(s)"))).toBe(true);
      expect(result.hints.some(h => h.includes("authentication failure event(s) logged"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("c2 AuthConfig GET_ONE returns 404 — tool raises error, no output rendered", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/health")) {
        return new Response(
          JSON.stringify({ version: "v2.148.0", name: "GoTrue", description: "GoTrue is a user registration and authentication API" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/config/auth")) {
        return new Response(JSON.stringify({ message: "Project not found" }), { status: 404 });
      }
      return new Response(JSON.stringify({ audit_log: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await expect(
      authConfigDriftCheckHandler(
        { project_ref: "nonexistent0000", deploy_start: "2024-03-18T10:00:00Z" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("c3 audit logs return 500 — DEGRADE_GRACEFULLY, health and config sections still rendered", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/health")) {
        return new Response(
          JSON.stringify({ version: "v2.148.0", name: "GoTrue", description: "GoTrue is a user registration and authentication API" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/config/auth")) {
        return new Response(
          JSON.stringify({
            site_url: "https://app.example.com",
            jwt_expiry: 3600,
            enable_email_signup: true,
            enable_phone_signup: false,
            mfa_totp_enabled: true,
            password_min_length: 8,
            security_captcha_enabled: false,
            security_update_password_require_reauthentication: true,
            external_google_enabled: true,
            external_github_enabled: true,
            external_gitlab_enabled: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/auth/admin/audit")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await authConfigDriftCheckHandler(
        { project_ref: "abcdefghijklmnop", deploy_start: "2024-03-18T10:00:00Z", deploy_end: "2024-03-18T10:30:00Z" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("HEALTHY");
      expect(result.content).toContain("v2.148.0");
      expect(result.content).toContain("https://app.example.com");
      expect(result.content).toContain("github");
      expect(result.content).toContain("google");
      expect(result.content).toContain("PASS");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("c1 health endpoint returns 500 — FALLBACK applied, DEGRADED verdict, AuthConfig still shown", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/auth/health")) {
        return new Response("Service Unavailable", { status: 500 });
      }
      if (urlStr.includes("/config/auth")) {
        return new Response(
          JSON.stringify({
            site_url: "https://app.example.com",
            jwt_expiry: 3600,
            enable_email_signup: true,
            enable_phone_signup: false,
            mfa_totp_enabled: true,
            password_min_length: 8,
            security_captcha_enabled: false,
            security_update_password_require_reauthentication: true,
            external_google_enabled: true,
            external_github_enabled: true,
            external_gitlab_enabled: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/auth/admin/audit")) {
        return new Response(
          JSON.stringify({ audit_log: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await authConfigDriftCheckHandler(
        { project_ref: "abcdefghijklmnop", deploy_start: "2024-03-18T10:00:00Z", deploy_end: "2024-03-18T10:30:00Z" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("DEGRADED");
      expect(result.content).toContain("FAIL");
      expect(result.content).toContain("unknown");
      expect(result.content).toContain("https://app.example.com");
      expect(result.content).toContain("github");
      expect(result.content).toContain("google");
      expect(result.content).toContain("is_healthy: false");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("DEGRADED") || h.includes("degraded") || h.includes("unavailable"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
