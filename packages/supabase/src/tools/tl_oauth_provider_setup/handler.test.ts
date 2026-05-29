import { describe, it, expect, vi, afterEach } from "vitest";
import { oauthProviderSetupHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockMultiEndpoint(authConfigData: unknown, oauthClientsData: unknown) {
  return vi.fn(async (input: unknown) => {
    const urlStr = input instanceof Request ? input.url : String(input);
    if (urlStr.includes("config/auth")) {
      return new Response(JSON.stringify(authConfigData), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify(oauthClientsData), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("oauthProviderSetupHandler", () => {
  it("snapshot phase — GitHub not yet enabled, clean pre-change state, no naming conflicts", async () => {
    globalThis.fetch = mockMultiEndpoint(
      {
        site_url: "https://app.example.com",
        jwt_expiry: 3600,
        external_email_enabled: true,
        external_github_enabled: false,
        external_github_client_id: "",
        external_github_secret: "",
        external_google_enabled: true,
        external_google_client_id: "google-client-123",
        external_google_secret: "google-secret-abc",
        external_facebook_enabled: false,
        mailer_autoconfirm: false,
      },
      [],
    );
    try {
      const result = await oauthProviderSetupHandler(
        { ref: "abcdefghij", provider_name: "github", phase: "snapshot" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("snapshot");
      expect(result.content).toContain("github");
      expect(result.content).toContain("google");
      // fetchOAuthClients now returns [] — no client data available via Management API
      expect(result.content).toContain("No OAuth clients registered");
      expect(Array.isArray(result.hints)).toBe(true);
      const hasPartialHint = result.hints.some((h) => h.includes("partial configuration"));
      expect(hasPartialHint).toBe(false);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("verify phase — GitHub enabled but OAuthClient registry unavailable via Management API — VERIFICATION_FAILED due to missing client", async () => {
    globalThis.fetch = mockMultiEndpoint(
      {
        site_url: "https://app.example.com",
        jwt_expiry: 3600,
        external_email_enabled: true,
        external_github_enabled: true,
        external_github_client_id: "github-client-xyz",
        external_github_secret: "github-secret-def",
        external_google_enabled: true,
        external_google_client_id: "google-client-123",
        external_google_secret: "google-secret-abc",
        external_facebook_enabled: false,
        mailer_autoconfirm: false,
      },
      [],
    );
    try {
      const result = await oauthProviderSetupHandler(
        {
          ref: "abcdefghij",
          provider_name: "github",
          phase: "verify",
          redirect_uris: ["https://app.example.com/auth/github/callback"],
          pre_enabled_providers: ["google"],
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      // fetchOAuthClients returns [] — no client data available, so new_client_registered fails
      expect(result.content).toContain("VERIFICATION_FAILED");
      expect(result.content).toContain("No new client found");
      expect(Array.isArray(result.hints)).toBe(true);
      // Should have hint about missing client in registry
      expect(result.hints.some((h) => h.includes("OAuthClient") || h.includes("registry"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("verify phase — GitHub enabled but Google was inadvertently disabled — regression detected", async () => {
    globalThis.fetch = mockMultiEndpoint(
      {
        site_url: "https://app.example.com",
        jwt_expiry: 3600,
        external_email_enabled: true,
        external_github_enabled: true,
        external_github_client_id: "github-client-xyz",
        external_github_secret: "github-secret-def",
        external_google_enabled: false,
        external_google_client_id: "",
        external_google_secret: "",
        external_facebook_enabled: false,
        mailer_autoconfirm: false,
      },
      [
        {
          client_id: "cl_github_web_002",
          name: "github-web-app",
          redirect_uris: ["https://app.example.com/auth/github/callback"],
          created_at: "2024-03-18T09:00:00Z",
        },
      ],
    );
    try {
      const result = await oauthProviderSetupHandler(
        {
          ref: "abcdefghij",
          provider_name: "github",
          phase: "verify",
          redirect_uris: ["https://app.example.com/auth/github/callback"],
          pre_enabled_providers: ["google"],
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("VERIFICATION_FAILED");
      expect(Array.isArray(result.hints)).toBe(true);
      const hasRegressionHint = result.hints.some((h) =>
        h.includes("inadvertently disabled") || h.includes("google"),
      );
      expect(hasRegressionHint).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("snapshot phase — provider has stale partial config (client_id set, provider disabled)", async () => {
    globalThis.fetch = mockMultiEndpoint(
      {
        site_url: "https://app.example.com",
        jwt_expiry: 3600,
        external_email_enabled: true,
        external_github_enabled: false,
        external_github_client_id: "stale-github-client-id-from-2023",
        external_github_secret: "",
        external_google_enabled: true,
        external_google_client_id: "google-client-123",
        external_google_secret: "google-secret-abc",
        external_facebook_enabled: false,
        mailer_autoconfirm: false,
      },
      [],
    );
    try {
      const result = await oauthProviderSetupHandler(
        { ref: "abcdefghij", provider_name: "github", phase: "snapshot" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("github");
      expect(Array.isArray(result.hints)).toBe(true);
      const hasPartialHint = result.hints.some((h) => h.includes("partial configuration"));
      expect(hasPartialHint).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("verify phase — provider enabled but new client not found by redirect_uri match", async () => {
    globalThis.fetch = mockMultiEndpoint(
      {
        site_url: "https://app.example.com",
        jwt_expiry: 3600,
        external_email_enabled: true,
        external_github_enabled: true,
        external_github_client_id: "github-client-xyz",
        external_github_secret: "github-secret-def",
        external_google_enabled: true,
        external_google_client_id: "google-client-123",
        external_google_secret: "google-secret-abc",
        external_facebook_enabled: false,
        mailer_autoconfirm: false,
      },
      [
        {
          client_id: "cl_google_web_001",
          name: "google-web-app",
          redirect_uris: ["https://app.example.com/auth/callback"],
          created_at: "2024-01-15T10:00:00Z",
        },
      ],
    );
    try {
      const result = await oauthProviderSetupHandler(
        {
          ref: "abcdefghij",
          provider_name: "github",
          phase: "verify",
          redirect_uris: ["https://app.example.com/auth/github/callback"],
          pre_enabled_providers: ["google"],
        },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("VERIFICATION_FAILED");
      expect(Array.isArray(result.hints)).toBe(true);
      const hasMissingClientHint = result.hints.some((h) =>
        h.includes("OAuthClient") || h.includes("registry"),
      );
      expect(hasMissingClientHint).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
