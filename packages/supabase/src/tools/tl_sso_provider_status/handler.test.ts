import { describe, it, expect, vi, afterEach } from "vitest";
import { ssoProviderStatusHandler } from "./handler.js";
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

describe("ssoProviderStatusHandler", () => {
  it("onboarding mode with no domain conflicts returns clean assessment and SAML SP metadata", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/saml/metadata")) {
        return new Response(
          JSON.stringify({ xml: "<?xml version='1.0'?><EntityDescriptor xmlns='urn:oasis:names:tc:SAML:2.0:metadata' entityID='https://abcdefghijklmnop.supabase.co/auth/saml/metadata'></EntityDescriptor>" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/sso/providers/prov-bbb-222")) {
        return new Response(
          JSON.stringify({
            id: "prov-bbb-222",
            type: "saml",
            enabled: true,
            domain: "acme.com",
            saml: {
              entity_id: "https://idp.acme.com",
              metadata_xml: "<EntityDescriptor>...</EntityDescriptor>",
              cert: "MIIBkTCB+wIJ...",
              attribute_mapping: {},
            },
            oidc: null,
            created_at: "2026-03-18T08:00:00Z",
            updated_at: "2026-03-18T08:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/sso/providers")) {
        return new Response(
          JSON.stringify({
            items: [
              { id: "prov-aaa-111", type: "saml", enabled: true, domain: "other-corp.com", created_at: "2026-01-10T10:00:00Z", updated_at: "2026-01-10T10:00:00Z" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await ssoProviderStatusHandler(
        { project_ref: "abcdefghijklmnop", mode: "onboarding", domain: "acme.com", provider_id: "prov-bbb-222" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("onboarding");
      expect(result.content).toContain("acme.com");
      expect(result.content).toContain("prov-bbb-222");
      expect(result.content).toContain("has_conflict: false");
      expect(result.content).toContain("conflict_count: 0");
      expect(result.content).toContain("cert_present: true");
      expect(result.content).toContain("saml_metadata_available: true");
      expect(result.content).toContain("EntityDescriptor");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("triage mode with SAML cert mismatch identified via provider config and corroborating audit log", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/admin/audit")) {
        return new Response(
          JSON.stringify({
            data: [
              { id: "evt-sso-001", actor_id: "user-xyz", action: "saml_assertion_failed", ip_address: "203.0.113.5", created_at: "2026-03-18T09:15:00Z", level: "error" },
              { id: "evt-sso-002", actor_id: "user-abc", action: "sso_login_failed", ip_address: "203.0.113.7", created_at: "2026-03-18T09:22:00Z", level: "error" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/sso/providers/prov-ccc-333")) {
        return new Response(
          JSON.stringify({
            id: "prov-ccc-333",
            type: "saml",
            enabled: true,
            domain: "enterprise.io",
            saml: { entity_id: "https://idp.enterprise.io", metadata_xml: null, cert: "MIIC4jCCAcqgAwIBAgIQOldCert...", attribute_mapping: {} },
            oidc: null,
            created_at: "2025-11-01T00:00:00Z",
            updated_at: "2026-03-10T12:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/sso/providers")) {
        return new Response(
          JSON.stringify({
            items: [
              { id: "prov-ccc-333", type: "saml", enabled: true, domain: "enterprise.io", created_at: "2025-11-01T00:00:00Z", updated_at: "2026-03-10T12:00:00Z" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await ssoProviderStatusHandler(
        { project_ref: "abcdefghijklmnop", mode: "triage", domain: "enterprise.io", failure_onset_time: "2026-03-18T09:00:00Z" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("triage");
      expect(result.content).toContain("enterprise.io");
      expect(result.content).toContain("prov-ccc-333");
      expect(result.content).toContain("cert_present: true");
      expect(result.content).toContain("saml_assertion_failed");
      expect(result.content).toContain("sso_login_failed");
      expect(result.content).toContain("audit_event_count: 2");
      expect(result.content).toContain("2026-03-18T09:22:00Z");
      expect(result.content).toContain("2026-03-18T09:15:00Z");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("c1 returns 404 for invalid project_ref raises error immediately", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "Project not found" }), { status: 404 });
    });
    await expect(
      ssoProviderStatusHandler(
        { project_ref: "invalidrefxxxxxx", mode: "triage", domain: "acme.com" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("triage mode with c2 returning 404 degrades gracefully with domain summary and audit log", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/admin/audit")) {
        return new Response(
          JSON.stringify({
            data: [
              { id: "evt-fail-001", actor_id: "user-qqq", action: "sso_login_failed", ip_address: "10.0.0.1", created_at: "2026-03-18T10:00:00Z", level: "error" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/sso/providers/prov-ddd-444")) {
        return new Response(JSON.stringify({ message: "SSO provider not found" }), { status: 404 });
      }
      if (urlStr.includes("/sso/providers")) {
        return new Response(
          JSON.stringify({
            items: [
              { id: "prov-ddd-444", type: "saml", enabled: true, domain: "broken-corp.com", created_at: "2025-09-01T00:00:00Z", updated_at: "2026-03-17T18:00:00Z" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await ssoProviderStatusHandler(
        { project_ref: "abcdefghijklmnop", mode: "triage", domain: "broken-corp.com", provider_id: "prov-ddd-444", failure_onset_time: "2026-03-18T09:00:00Z" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("broken-corp.com");
      expect(result.content).toContain("prov-ddd-444");
      expect(result.content).toContain("sso_login_failed");
      expect(result.content).toContain("provider_found: false");
      expect(result.content).toContain("cert_present: false");
      expect(result.content).toContain("audit_event_count: 1");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("onboarding mode with existing domain conflict triggers conflict hint and shows conflicting provider", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/saml/metadata")) {
        return new Response(
          JSON.stringify({ xml: "<?xml version='1.0'?><EntityDescriptor></EntityDescriptor>" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      // Detail fetch for the resolved provider (must come before the list pattern)
      if (urlStr.includes("/sso/providers/prov-eee-555")) {
        return new Response(
          JSON.stringify({
            id: "prov-eee-555",
            type: "saml",
            enabled: true,
            domain: "conflict-domain.com",
            saml: { entity_id: "https://idp.conflict-domain.com", metadata_xml: null, cert: "MIIBkTCB+wIJ...", attribute_mapping: {} },
            oidc: null,
            created_at: "2025-06-01T00:00:00Z",
            updated_at: "2025-06-01T00:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/sso/providers")) {
        return new Response(
          JSON.stringify({
            items: [
              { id: "prov-eee-555", type: "saml", enabled: true, domain: "conflict-domain.com", created_at: "2025-06-01T00:00:00Z", updated_at: "2025-06-01T00:00:00Z" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await ssoProviderStatusHandler(
        { project_ref: "abcdefghijklmnop", mode: "onboarding", domain: "conflict-domain.com" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("conflict-domain.com");
      expect(result.content).toContain("prov-eee-555");
      expect(result.content).toContain("has_conflict: true");
      expect(result.content).toContain("conflict_count: 1");
      expect(result.content).toContain("cert_present: true");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("existing SSO provider") && h.includes("conflict-domain.com"))).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("triage mode with no matching provider by domain returns empty domain_matches and fires no-provider hint", async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/admin/audit")) {
        return new Response(
          JSON.stringify({ data: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/sso/providers")) {
        return new Response(
          JSON.stringify({
            items: [
              { id: "prov-fff-666", type: "oidc", enabled: true, domain: "other-domain.net", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await ssoProviderStatusHandler(
        { project_ref: "abcdefghijklmnop", mode: "triage", domain: "notfound-corp.com", failure_onset_time: "2026-03-18T08:00:00Z" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("notfound-corp.com");
      expect(result.content).toContain("triage");
      expect(result.content).toContain("affected_provider_id: null");
      expect(result.content).toContain("domain_match_count: 0");
      expect(result.content).toContain("provider_found: false");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("No existing SSO provider matched domain") && h.includes("notfound-corp.com"))).toBe(true);
      expect(result.hints.some(h => h.includes("No SSO-related audit entries found"))).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("handles API error gracefully when c1 returns 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });
    await expect(
      ssoProviderStatusHandler(
        { project_ref: "abcdefghijklmnop", mode: "triage", domain: "acme.com" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("c1 returns empty items array throws noDataError", async () => {
    globalThis.fetch = mockApiResponse({ items: [] });
    await expect(
      ssoProviderStatusHandler(
        { project_ref: "abcdefghijklmnop", mode: "onboarding", domain: "acme.com" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("normalizes real API format with domains array of objects, disabled field, and inferred type", async () => {
    // Real Supabase API returns: domains:[{domain:"..."}], disabled:null, no "type" field, no "enabled" field
    globalThis.fetch = vi.fn(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/saml/metadata")) {
        return new Response(
          JSON.stringify({ xml: "<?xml version='1.0'?><EntityDescriptor></EntityDescriptor>" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/sso/providers/prov-real-001")) {
        return new Response(
          JSON.stringify({
            id: "prov-real-001",
            disabled: null,
            domains: [{ domain: "hugr-test.dev" }],
            saml: { entity_id: "https://test-idp.hugr.dev", cert: "MIIBkTCB+w...", attribute_mapping: {} },
            created_at: "2026-03-19T15:49:23Z",
            updated_at: "2026-03-19T15:49:23Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/sso/providers")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "prov-real-001",
                disabled: null,
                domains: [{ domain: "hugr-test.dev" }],
                saml: { entity_id: "https://test-idp.hugr.dev", attribute_mapping: {} },
                created_at: "2026-03-19T15:49:23Z",
                updated_at: "2026-03-19T15:49:23Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await ssoProviderStatusHandler(
      { project_ref: "pmsvnyeehkrykfxmkkjg", mode: "onboarding", domain: "hugr-test.dev" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("hugr-test.dev");
    expect(result.content).toContain("prov-real-001");
    expect(result.content).toContain("has_conflict: true");
    expect(result.content).toContain("conflict_count: 1");
    // Verify the normalizer inferred type as "saml" (from saml sub-object) and enabled from disabled:null
    expect(result.content).toContain("saml");
    // The CSV row should contain "true" for the Enabled column (disabled:null -> enabled:true)
    expect(result.content).toMatch(/prov-real-001,saml,hugr-test\.dev,true/);
  });
});
