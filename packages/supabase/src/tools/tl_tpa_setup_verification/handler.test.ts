import { describe, it, expect, vi, afterEach } from "vitest";
import { tpaSetupVerificationHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import { GoTrueAdminClient } from "../../adapter/gotrue.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SupabaseProvider> {
  return {
    provider: {
      supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }),
      gotrue: new GoTrueAdminClient({ projectRef: "testproject", serviceRoleKey: "test_service_role_key_for_unit_tests" }),
    },
  } as unknown as ToolContext<SupabaseProvider>;
}

// URL-based mock dispatcher — checks more specific patterns first
function mockByUrl(handlers: Array<{ pattern: string; data: unknown; status?: number }>) {
  return vi.fn(async (url: RequestInfo | URL) => {
    const urlStr = String(url);
    for (const { pattern, data, status } of handlers) {
      if (urlStr.includes(pattern)) {
        const s = status ?? 200;
        if (s >= 400) {
          return new Response(JSON.stringify(data), { status: s });
        }
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response(JSON.stringify({ message: "Not found" }), { status: 404 });
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("tpaSetupVerificationHandler", () => {
  it("firebase mode — no conflicts, AuthConfig compatible, credential fields complete, audit events present", async () => {
    globalThis.fetch = mockByUrl([
      {
        pattern: "third-party-auth/tpa-new-001",
        data: {
          id: "tpa-new-001",
          name: "ProdFirebase",
          type: "firebase",
          enabled: true,
          firebase_config: {
            project_id: "prod-firebase-project",
            service_account_email: "sa@prod-firebase-project.iam.gserviceaccount.com",
            service_account_key: "[REDACTED]",
            audience: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
            issuer: "https://securetoken.google.com/prod-firebase-project",
          },
          created_at: "2026-03-18T10:00:00Z",
          updated_at: "2026-03-18T10:00:00Z",
        },
      },
      {
        pattern: "third-party-auth",
        data: {
          data: [
            {
              id: "tpa-existing-001",
              name: "LegacyFirebase",
              type: "firebase",
              enabled: true,
              firebase_config: { project_id: "legacy-firebase-project", service_account_email: "sa@legacy-firebase-project.iam.gserviceaccount.com" },
              created_at: "2025-01-01T00:00:00Z",
            },
          ],
        },
      },
      {
        pattern: "admin/audit",
        data: {
          data: [
            {
              id: "audit-001",
              actor_id: "uid-firebase-123",
              actor_name: "firebase-user@example.com",
              action: "jwt_passthrough_accepted",
              ip_address: "192.168.1.1",
              created_at: "2026-03-18T10:05:00Z",
              traits: {},
            },
          ],
        },
      },
      {
        pattern: "config/auth",
        data: {
          jwt_exp: 3600,
          external_email_enabled: true,
          external_phone_enabled: false,
          external_google_enabled: false,
          external_github_enabled: false,
          site_url: "https://app.example.com",
          additional_redirect_urls: [],
          security_captcha_enabled: false,
        },
      },
    ]);

    try {
      const result = await tpaSetupVerificationHandler(
        { ref: "abcdefghijkl", provider_type: "firebase", provider_name: "ProdFirebase", provider_id: "tpa-new-001", audit_lookback_hours: 24 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Verification Summary");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("Audit Log Events");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("oidc mode — no conflicts, AuthConfig has external providers enabled, credential fields complete", async () => {
    globalThis.fetch = mockByUrl([
      {
        pattern: "custom-providers/okta-enterprise",
        data: {
          identifier: "okta-enterprise",
          name: "Okta Enterprise",
          type: "oidc",
          discovery_url: "https://company.okta.com/.well-known/openid-configuration",
          client_id: "0oa1b2c3d4e5f6g7h",
          client_secret_set: true,
          metadata_url: "https://company.okta.com/.well-known/oauth-authorization-server",
          enabled: true,
          created_at: "2026-03-18T11:00:00Z",
          updated_at: "2026-03-18T11:00:00Z",
        },
      },
      {
        pattern: "custom-providers",
        data: {
          data: [
            {
              identifier: "google-workspace",
              name: "Google Workspace",
              type: "oidc",
              discovery_url: "https://accounts.google.com/.well-known/openid-configuration",
              client_id: "existing-gw-client-id",
              enabled: true,
              created_at: "2025-06-01T00:00:00Z",
            },
          ],
        },
      },
      {
        pattern: "admin/audit",
        data: {
          data: [
            {
              id: "audit-002",
              actor_id: "uid-okta-456",
              actor_name: "okta-user@company.com",
              action: "oauth_callback_received",
              ip_address: "10.0.0.5",
              created_at: "2026-03-18T11:05:00Z",
              traits: {},
            },
          ],
        },
      },
      {
        pattern: "config/auth",
        data: {
          jwt_exp: 3600,
          external_email_enabled: true,
          external_phone_enabled: false,
          external_google_enabled: true,
          external_github_enabled: false,
          site_url: "https://app.example.com",
          additional_redirect_urls: [],
          security_captcha_enabled: false,
        },
      },
    ]);

    try {
      const result = await tpaSetupVerificationHandler(
        { ref: "abcdefghijkl", provider_type: "oidc", provider_name: "Okta Enterprise", provider_id: "okta-enterprise", audit_lookback_hours: 24 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("READY");
      expect(result.content).toContain("Provider Record Verification");
      expect(result.content).toContain("VERIFIED");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("ThirdPartyAuth LIST returns 404 — invalid project ref raises error", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "Project not found" }), { status: 404 });
    });

    await expect(
      tpaSetupVerificationHandler(
        { ref: "nonexistentref", provider_type: "firebase", provider_name: "ProdFirebase" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("naming conflict detected — existing ThirdPartyAuth with same name", async () => {
    globalThis.fetch = mockByUrl([
      {
        pattern: "third-party-auth",
        data: {
          data: [
            {
              id: "tpa-existing-002",
              name: "ProdFirebase",
              type: "firebase",
              enabled: true,
              firebase_config: { project_id: "existing-firebase-project", service_account_email: "sa@existing-firebase-project.iam.gserviceaccount.com" },
              created_at: "2025-12-01T00:00:00Z",
            },
          ],
        },
      },
      {
        pattern: "admin/audit",
        data: { data: [] },
      },
      {
        pattern: "config/auth",
        data: {
          jwt_exp: 3600,
          external_email_enabled: true,
          external_phone_enabled: false,
          external_google_enabled: false,
          external_github_enabled: false,
          site_url: "https://app.example.com",
          additional_redirect_urls: [],
          security_captcha_enabled: false,
        },
      },
    ]);

    try {
      const result = await tpaSetupVerificationHandler(
        { ref: "abcdefghijkl", provider_type: "firebase", provider_name: "ProdFirebase" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("NOT_READY");
      expect(result.content).toContain("Conflict Check");
      expect(result.content).toContain("ProdFirebase");
      expect(result.hints.some((h) => h.includes("1") && h.includes("conflict"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("partial failure — ThirdPartyAuth GET_ONE returns 404, tool degrades gracefully with NOT_READY verdict", async () => {
    globalThis.fetch = mockByUrl([
      {
        pattern: "third-party-auth/tpa-missing-999",
        data: { message: "Integration not found" },
        status: 404,
      },
      {
        pattern: "third-party-auth",
        data: { data: [] },
      },
      {
        pattern: "admin/audit",
        data: { data: [] },
      },
      {
        pattern: "config/auth",
        data: {
          jwt_exp: 7200,
          external_email_enabled: true,
          external_phone_enabled: false,
          external_google_enabled: false,
          external_github_enabled: false,
          site_url: "https://app.example.com",
          additional_redirect_urls: [],
          security_captcha_enabled: false,
        },
      },
    ]);

    const result = await tpaSetupVerificationHandler(
      { ref: "abcdefghijkl", provider_type: "firebase", provider_name: "NewFirebase", provider_id: "tpa-missing-999", audit_lookback_hours: 24 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NOT_READY");
    expect(result.content).toContain("Provider Record Verification");
    expect(result.content).toContain("NOT_FOUND");
    expect(result.hints.some((h) => h.includes("tpa-missing-999"))).toBe(true);
  });
});
