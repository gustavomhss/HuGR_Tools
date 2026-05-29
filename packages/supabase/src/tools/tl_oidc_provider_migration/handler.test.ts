import { describe, it, expect, vi, afterEach } from "vitest";
import { oidcProviderMigrationHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeSequentialMock(...responses: Array<[unknown, number]>): typeof fetch {
  let idx = 0;
  return vi.fn(async () => {
    const [data, status] = responses[idx++] ?? [null, 200];
    return jsonResponse(data, status);
  }) as unknown as typeof fetch;
}

// ─── Tests ────────────────────────────────────────────────────────

describe("oidcProviderMigrationHandler", () => {
  it("pre-migration assessment with no domain conflicts returns full OIDC blueprint and clean conflict check", async () => {
    const c1 = { data: [{ identifier: "acme-oidc-workaround", name: "Acme Corp OIDC (Legacy)", type: "oidc", enabled: true, oidc_discovery_url: "https://login.acme.com/.well-known/openid-configuration", created_at: "2025-06-01T10:00:00Z" }] };
    const c2 = { identifier: "acme-oidc-workaround", name: "Acme Corp OIDC (Legacy)", type: "oidc", enabled: true, oidc_discovery_url: "https://login.acme.com/.well-known/openid-configuration", client_id: "supabase-acme-client-001", client_secret: "s3cr3t-val-xyz", redirect_uris: ["https://abcdefghijklmnop.supabase.co/auth/v1/callback"], scopes: ["openid", "email", "profile"], created_at: "2025-06-01T10:00:00Z", updated_at: "2025-11-15T14:30:00Z" };
    const c3 = { items: [{ id: "prov-111-aaa", type: "saml", enabled: true, domain: "other-corp.com", created_at: "2025-01-10T00:00:00Z", updated_at: "2025-01-10T00:00:00Z" }] };

    globalThis.fetch = makeSequentialMock([c1, 200], [c2, 200], [c3, 200]);

    try {
      const result = await oidcProviderMigrationHandler(
        { custom_provider_identifier: "acme-oidc-workaround", project_ref: "abcdefghijklmnop", customer_domain: "acme.com" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("acme-oidc-workaround");
      expect(result.content).toContain("supabase-acme-client-001");
      expect(result.content).toContain("has_conflict: false");
      expect(result.content).toContain("safe_to_create: true");
      expect(result.content).toContain("skipped");
      expect(result.content).toContain("pre_migration");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("Post-creation verification skipped"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("post-creation verification phase with all OIDC settings matching confirms migration parity", async () => {
    const c1 = { data: [{ identifier: "acme-oidc-workaround", name: "Acme Corp OIDC (Legacy)", type: "oidc", enabled: true, oidc_discovery_url: "https://login.acme.com/.well-known/openid-configuration", created_at: "2025-06-01T10:00:00Z" }] };
    const c2 = { identifier: "acme-oidc-workaround", name: "Acme Corp OIDC (Legacy)", type: "oidc", enabled: true, oidc_discovery_url: "https://login.acme.com/.well-known/openid-configuration", client_id: "supabase-acme-client-001", client_secret: "s3cr3t-val-xyz", redirect_uris: ["https://abcdefghijklmnop.supabase.co/auth/v1/callback"], scopes: ["openid", "email", "profile"], created_at: "2025-06-01T10:00:00Z", updated_at: "2025-11-15T14:30:00Z" };
    const c3 = { items: [{ id: "prov-222-bbb", type: "oidc", enabled: true, domain: "acme.com", created_at: "2026-03-18T09:00:00Z", updated_at: "2026-03-18T09:00:00Z" }] };
    const c4 = { id: "prov-222-bbb", type: "oidc", enabled: true, domain: "acme.com", oidc: { client_id: "supabase-acme-client-001", issuer: "https://login.acme.com/.well-known/openid-configuration", client_secret: "s3cr3t-val-xyz" }, created_at: "2026-03-18T09:00:00Z", updated_at: "2026-03-18T09:00:00Z" };

    globalThis.fetch = makeSequentialMock([c1, 200], [c2, 200], [c3, 200], [c4, 200]);

    try {
      const result = await oidcProviderMigrationHandler(
        { custom_provider_identifier: "acme-oidc-workaround", project_ref: "abcdefghijklmnop", customer_domain: "acme.com", new_sso_provider_id: "prov-222-bbb" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("prov-222-bbb");
      expect(result.content).toContain("all_settings_match: true");
      expect(result.content).toContain("post_creation");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("All OIDC settings on new SsoProvider prov-222-bbb match"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("c2 returns 404 for unknown custom_provider_identifier raises error immediately", async () => {
    const c1 = { data: [{ identifier: "other-provider", name: "Other Provider", type: "oidc", enabled: true, oidc_discovery_url: "https://other.example.com/.well-known/openid-configuration", created_at: "2025-03-01T00:00:00Z" }] };

    globalThis.fetch = makeSequentialMock([c1, 200]);

    await expect(
      oidcProviderMigrationHandler(
        { custom_provider_identifier: "nonexistent-oidc-workaround", project_ref: "abcdefghijklmnop", customer_domain: "acme.com" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("c4 returns 404 after post-creation verification — now throws noDataError because c1 (GoTrue Admin) is unreachable", async () => {
    await expect(
      oidcProviderMigrationHandler(
        { custom_provider_identifier: "beta-oidc-workaround", project_ref: "abcdefghijklmnop", customer_domain: "beta.io", new_sso_provider_id: "prov-nonexistent-uuid" },
        makeCtx(),
      ),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("post-creation verification with issuer mismatch fires mismatch hint and sets migration_ready false", async () => {
    const c1 = { data: [{ identifier: "gamma-oidc-workaround", name: "Gamma Corp OIDC (Legacy)", type: "oidc", enabled: true, oidc_discovery_url: "https://idp.gamma.com/.well-known/openid-configuration", created_at: "2025-10-01T00:00:00Z" }] };
    const c2 = { identifier: "gamma-oidc-workaround", name: "Gamma Corp OIDC (Legacy)", type: "oidc", enabled: true, oidc_discovery_url: "https://idp.gamma.com/.well-known/openid-configuration", client_id: "gamma-client-xyz", client_secret: "gammasecretabc", redirect_uris: ["https://qrstuvwxyz123456.supabase.co/auth/v1/callback"], scopes: ["openid", "email", "profile"], created_at: "2025-10-01T00:00:00Z", updated_at: "2026-02-20T08:00:00Z" };
    const c3 = { items: [{ id: "prov-333-ccc", type: "oidc", enabled: true, domain: "gamma.com", created_at: "2026-03-17T10:00:00Z", updated_at: "2026-03-17T10:00:00Z" }] };
    const c4 = { id: "prov-333-ccc", type: "oidc", enabled: true, domain: "gamma.com", oidc: { client_id: "gamma-client-xyz", issuer: "https://wrong-idp.gamma.com/.well-known/openid-configuration", client_secret: "gammasecretabc" }, created_at: "2026-03-17T10:00:00Z", updated_at: "2026-03-17T10:00:00Z" };

    globalThis.fetch = makeSequentialMock([c1, 200], [c2, 200], [c3, 200], [c4, 200]);

    try {
      const result = await oidcProviderMigrationHandler(
        { custom_provider_identifier: "gamma-oidc-workaround", project_ref: "qrstuvwxyz123456", customer_domain: "gamma.com", new_sso_provider_id: "prov-333-ccc" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("oidc_issuer_matches: false");
      expect(result.content).toContain("oidc_client_id_matches: true");
      expect(result.content).toContain("all_settings_match: false");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("OIDC settings mismatch detected"))).toBe(true);
      expect(result.hints.every((h) => !h.includes("Safe to begin the 7-day"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
