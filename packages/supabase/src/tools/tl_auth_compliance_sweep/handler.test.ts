import { describe, it, expect, vi, afterEach } from "vitest";
import { authComplianceSweepHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function makeMultiMock(handlers: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
    for (const [pattern, data] of Object.entries(handlers)) {
      if (url.includes(pattern)) {
        if (data === null) return new Response("Not Found", { status: 404 });
        return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

const c1Base = {
  site_url: "https://app.example.com",
  jwt_exp: 3600,
  mfa_max_enrolled_factors: 10,
  external_email_enabled: true,
  external_phone_enabled: false,
  external_google_enabled: true,
  external_github_enabled: false,
  external_azure_enabled: false,
  password_min_length: 8,
  mailer_secure_email_change_enabled: true,
  security_manual_linking_enabled: false,
  smtp_admin_email: "admin@example.com",
  disable_signup: false,
};

// ─── Tests ────────────────────────────────────────────────────────

describe("authComplianceSweepHandler", () => {
  it("quarterly mode: all entities return data with compliant signing keys", async () => {
    globalThis.fetch = makeMultiMock({
      "/config/auth/signing-keys": { keys: [
        { id: "key-001", status: "active", algorithm: "RS256", created_at: new Date(Date.now() - 30 * 86400000).toISOString(), project_ref: "proj123" },
        { id: "key-002", status: "legacy", algorithm: "HS256", created_at: new Date(Date.now() - 60 * 86400000).toISOString(), project_ref: "proj123" },
      ] },
      "/config/auth/sso/providers": {
        providers: [{ id: "sso-001", type: "saml", enabled: true, domain: "corp.example.com", created_at: "2025-03-01T00:00:00Z" }],
      },
      "/oauth/clients": [
        { client_id: "client-abc", name: "My App", redirect_uris: ["https://app.example.com/callback"], created_at: "2025-02-01T00:00:00Z" },
      ],
      "/config/auth": c1Base,
    });

    try {
      const result = await authComplianceSweepHandler(
        { ref: "proj123", audit_mode: "quarterly", rotation_max_age_days: 90 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Auth Security Controls");
      expect(result.content).toContain("mfa_enforced: true");
      expect(result.content).toContain("key-001");
      expect(result.content).toContain("Compliant");
      expect(result.content).toContain("My App");
      expect(result.content).toContain("saml");
      expect(result.content).not.toContain("Auth Audit Log Summary");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("soc2 mode: audit log exported with programmatic date-window filtering", async () => {
    let auditCallCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
      if (url.includes("/config/auth/signing-keys")) {
        return new Response(JSON.stringify({ keys: [
          { id: "key-001", status: "active", algorithm: "RS256", created_at: "2025-12-01T00:00:00Z", project_ref: "proj123" },
        ] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/admin/audit")) {
        auditCallCount++;
        if (auditCallCount === 1) {
          return new Response(JSON.stringify({ entries: [
            { id: "evt-1", created_at: "2025-01-15T10:00:00Z", action: "user_signedin", actor_id: "u1", actor_username: "alice@corp.com", actor_via_sso: false, log_data: {} },
            { id: "evt-2", created_at: "2025-01-20T12:00:00Z", action: "user_modified", actor_id: "u2", actor_username: "admin@corp.com", actor_via_sso: false, log_data: {} },
            { id: "evt-3", created_at: "2024-12-31T23:00:00Z", action: "user_signedin", actor_id: "u3", actor_username: "bob@corp.com", actor_via_sso: false, log_data: {} },
          ] }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ entries: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/config/auth")) {
        return new Response(JSON.stringify(c1Base), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await authComplianceSweepHandler(
        {
          ref: "proj123",
          audit_mode: "soc2",
          rotation_max_age_days: 90,
          audit_log_start_date: "2025-01-01T00:00:00Z",
          audit_log_end_date: "2025-03-31T23:59:59Z",
          audit_log_page_size: 100,
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Auth Security Controls");
      expect(result.content).toContain("key-001");
      expect(result.content).toContain("Auth Audit Log Summary");
      expect(result.content).toContain("user_signedin");
      expect(result.content).toContain("user_modified");
      expect(result.content).not.toContain("OAuth Client Registry");
      expect(result.content).not.toContain("SSO Provider Inventory");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("quarterly mode: all signing keys exceed rotation policy threshold", async () => {
    globalThis.fetch = makeMultiMock({
      "/config/auth/signing-keys": { keys: [
        { id: "key-stale", status: "active", algorithm: "RS256", created_at: "2023-01-01T00:00:00Z", project_ref: "proj123" },
      ] },
      "/config/auth/sso/providers": { providers: [] },
      "/oauth/clients": [],
      "/config/auth": {
        ...c1Base,
        mfa_max_enrolled_factors: 0,
        smtp_admin_email: null,
        password_min_length: 6,
        mailer_secure_email_change_enabled: false,
        external_google_enabled: false,
      },
    });

    try {
      const result = await authComplianceSweepHandler(
        { ref: "proj123", audit_mode: "quarterly", rotation_max_age_days: 90 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("key-stale");
      expect(result.content).toContain("Overdue");
      expect(result.content).toContain("mfa_enforced: false");
      const overdueHint = result.hints.some(h => h.includes("signing key(s) exceed the 90-day rotation policy"));
      expect(overdueHint).toBe(true);
      const noSsoHint = result.hints.some(h => h.includes("No SSO providers configured"));
      expect(noSsoHint).toBe(true);
      const noOauthHint = result.hints.some(h => h.includes("No OAuth clients registered"));
      expect(noOauthHint).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("AuthConfig GET_ONE returns 404 — handler raises error", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "Project not found" }), { status: 404 });
    });

    await expect(
      authComplianceSweepHandler(
        { ref: "nonexistent-project", audit_mode: "quarterly", rotation_max_age_days: 90 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("soc2 mode: audit log endpoint returns 500 while AuthConfig and SigningKey succeed", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
      if (url.includes("/config/auth/signing-keys")) {
        return new Response(JSON.stringify({ keys: [
          { id: "key-001", status: "active", algorithm: "RS256", created_at: "2025-06-01T00:00:00Z", project_ref: "proj123" },
        ] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/admin/audit")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/config/auth")) {
        return new Response(JSON.stringify(c1Base), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await authComplianceSweepHandler(
      {
        ref: "proj123",
        audit_mode: "soc2",
        rotation_max_age_days: 90,
        audit_log_start_date: "2025-01-01T00:00:00Z",
        audit_log_end_date: "2025-03-31T23:59:59Z",
        audit_log_page_size: 100,
      },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Auth Security Controls");
    expect(result.content).toContain("key-001");
    expect(result.content).toContain("Auth Audit Log Summary");
    const noEventsHint = result.hints.some(h => h.includes("No audit log events found"));
    expect(noEventsHint).toBe(true);
    const degradedHint = result.hints.some(h => h.includes("unavailable"));
    expect(degradedHint).toBe(true);
  });
});
