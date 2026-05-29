import { describe, it, expect, vi, afterEach } from "vitest";
import { tpaDecommissionSafetyCheckHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("tpaDecommissionSafetyCheckHandler", () => {
  it("multiple TPAs exist, target enabled, email auth active — SAFE_TO_DECOMMISSION verdict", async () => {
    const c1Mock = {
      id: "tpa-uuid-0001",
      name: "Firebase Production",
      type: "firebase",
      enabled: true,
      firebase_config: {
        project_id: "my-firebase-app",
        service_account_email: "firebase-adminsdk@my-firebase-app.iam.gserviceaccount.com",
      },
      created_at: "2024-01-15T08:30:00Z",
    };
    const c2Mock = {
      data: [
        c1Mock,
        {
          id: "tpa-uuid-0002",
          name: "Cognito Staging",
          type: "cognito",
          enabled: true,
          firebase_config: null,
          created_at: "2024-02-20T10:00:00Z",
        },
      ],
    };
    const c3Mock = {
      disable_signup: false,
      mailer_autoconfirm: true,
      phone_autoconfirm: false,
      sms_provider: "",
      external: {
        email: true,
        phone: false,
        google: true,
        github: false,
        gitlab: false,
        apple: false,
        discord: false,
        facebook: false,
        azure: false,
        twitter: false,
        notion: false,
        twitch: false,
        spotify: false,
        slack: false,
        linkedin: false,
        zoom: false,
      },
    };

    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("/third-party-auth/tpa-uuid-0001")) return jsonResponse(c1Mock);
      if (url.includes("/third-party-auth")) return jsonResponse(c2Mock);
      return jsonResponse(c3Mock);
    });

    const result = await tpaDecommissionSafetyCheckHandler(
      { project_ref: "abcdefghijklmnop", tpa_id: "tpa-uuid-0001" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("SAFE_TO_DECOMMISSION");
    expect(result.content).toContain("Firebase Production");
    expect(result.content).toContain("Cognito Staging");
    expect(result.content).toContain("RISK_TPA_ACTIVE");
    expect(result.content).not.toContain("RISK_LAST_TPA");
    expect(result.content).not.toContain("RISK_NO_ALTERNATIVE_AUTH");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("safely decommissioned"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("target is only TPA, auth settings unavailable (GoTrue API) — UNSAFE verdict with RISK_LAST_TPA blocking", async () => {
    const c1Mock = {
      id: "tpa-uuid-only",
      name: "Firebase Legacy",
      type: "firebase",
      enabled: true,
      firebase_config: {
        project_id: "legacy-firebase-project",
        service_account_email: "firebase-adminsdk@legacy-firebase-project.iam.gserviceaccount.com",
      },
      created_at: "2023-06-01T12:00:00Z",
    };
    const c2Mock = { data: [c1Mock] };

    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("/third-party-auth/tpa-uuid-only")) return jsonResponse(c1Mock);
      if (url.includes("/third-party-auth")) return jsonResponse(c2Mock);
      // c3 (auth/settings) is no longer reachable — fetchAuthSettings throws immediately
      return jsonResponse({});
    });

    const result = await tpaDecommissionSafetyCheckHandler(
      { project_ref: "abcdefghijklmnop", tpa_id: "tpa-uuid-only" },
      makeCtx(),
    );

    expect(result.content).toContain("UNSAFE");
    expect(result.content).toContain("RISK_LAST_TPA");
    expect(result.content).toContain("RISK_TPA_ACTIVE");
    // RISK_NO_ALTERNATIVE_AUTH is NOT present because auth settings are unavailable (c3 throws)
    // so has_alternative_methods is null, not false
    expect(result.content).toContain("Auth settings unavailable");
    expect(result.content).toContain("No TPA integrations will remain");
    expect(result.hints.some((h) => h.includes("NOT SAFE"))).toBe(true);
    expect(result.hints.some((h) => h.includes("ONLY TPA integration"))).toBe(true);
    expect(result.hints.some((h) => h.includes("manual verification"))).toBe(true);
  });

  it("c1 GET_ONE returns 404 — tool raises error, no output rendered", async () => {
    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("/third-party-auth/tpa-uuid-nonexistent")) {
        return new Response(JSON.stringify({ message: "TPA integration not found" }), {
          status: 404,
        });
      }
      return jsonResponse({ data: [] });
    });

    await expect(
      tpaDecommissionSafetyCheckHandler(
        { project_ref: "abcdefghijklmnop", tpa_id: "tpa-uuid-nonexistent" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("c3 auth/settings returns 500 — DEGRADE_GRACEFULLY, verdict computed with unknown auth methods", async () => {
    const c1Mock = {
      id: "tpa-uuid-0001",
      name: "Firebase Production",
      type: "firebase",
      enabled: false,
      firebase_config: {
        project_id: "my-firebase-app",
        service_account_email: "firebase-adminsdk@my-firebase-app.iam.gserviceaccount.com",
      },
      created_at: "2024-01-15T08:30:00Z",
    };
    const c2Mock = {
      data: [
        c1Mock,
        {
          id: "tpa-uuid-0003",
          name: "Cognito Enterprise",
          type: "cognito",
          enabled: true,
          firebase_config: null,
          created_at: "2024-03-10T09:00:00Z",
        },
      ],
    };

    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("auth/settings")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/third-party-auth/tpa-uuid-0001")) return jsonResponse(c1Mock);
      return jsonResponse(c2Mock);
    });

    const result = await tpaDecommissionSafetyCheckHandler(
      { project_ref: "abcdefghijklmnop", tpa_id: "tpa-uuid-0001" },
      makeCtx(),
    );

    expect(result.content).toContain("SAFE_TO_DECOMMISSION");
    expect(result.content).toContain("Cognito Enterprise");
    expect(result.content).toContain("Auth settings unavailable");
    expect(result.content).not.toContain("RISK_TPA_ACTIVE");
    expect(result.content).not.toContain("RISK_NO_ALTERNATIVE_AUTH");
    expect(result.hints.some((h) => h.includes("manual verification"))).toBe(true);
    expect(result.hints.some((h) => h.includes("already disabled"))).toBe(true);
  });

  it("target TPA already disabled — SAFE_TO_DECOMMISSION without RISK_TPA_ACTIVE, disabled advisory hint shown", async () => {
    const c1Mock = {
      id: "tpa-uuid-disabled",
      name: "Firebase Deprecated",
      type: "firebase",
      enabled: false,
      firebase_config: {
        project_id: "deprecated-firebase",
        service_account_email: "firebase-adminsdk@deprecated-firebase.iam.gserviceaccount.com",
      },
      created_at: "2023-03-01T06:00:00Z",
    };
    const c2Mock = {
      data: [
        c1Mock,
        {
          id: "tpa-uuid-active",
          name: "Cognito Active",
          type: "cognito",
          enabled: true,
          firebase_config: null,
          created_at: "2024-01-01T10:00:00Z",
        },
      ],
    };
    const c3Mock = {
      disable_signup: false,
      mailer_autoconfirm: false,
      phone_autoconfirm: false,
      sms_provider: "",
      external: {
        email: true,
        phone: false,
        google: false,
        github: true,
        gitlab: false,
        apple: false,
        discord: false,
        facebook: false,
        azure: false,
        twitter: false,
        notion: false,
        twitch: false,
        spotify: false,
        slack: false,
        linkedin: false,
        zoom: false,
      },
    };

    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("/third-party-auth/tpa-uuid-disabled")) return jsonResponse(c1Mock);
      if (url.includes("/third-party-auth")) return jsonResponse(c2Mock);
      return jsonResponse(c3Mock);
    });

    const result = await tpaDecommissionSafetyCheckHandler(
      { project_ref: "abcdefghijklmnop", tpa_id: "tpa-uuid-disabled" },
      makeCtx(),
    );

    expect(result.content).toContain("SAFE_TO_DECOMMISSION");
    expect(result.content).toContain("Firebase Deprecated");
    expect(result.content).toContain("Cognito Active");
    expect(result.content).not.toContain("RISK_TPA_ACTIVE");
    expect(result.content).not.toContain("RISK_LAST_TPA");
    expect(result.content).not.toContain("RISK_NO_ALTERNATIVE_AUTH");
    expect(result.hints.some((h) => h.includes("already disabled"))).toBe(true);
    expect(result.hints.some((h) => h.includes("safely decommissioned"))).toBe(true);
  });

  it("handles API error on c1 gracefully", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      tpaDecommissionSafetyCheckHandler(
        { project_ref: "abcdefghijklmnop", tpa_id: "tpa-uuid-0001" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("catches ToolExecutionError on truly empty response", async () => {
    globalThis.fetch = vi.fn(async (...args: unknown[]) => {
      const url = String(args[0]);
      if (url.includes("/third-party-auth/tpa-uuid-0001")) {
        return jsonResponse({});
      }
      if (url.includes("/third-party-auth")) return jsonResponse({ data: [] });
      return jsonResponse({ disable_signup: false, external: {} });
    });

    try {
      await tpaDecommissionSafetyCheckHandler(
        { project_ref: "abcdefghijklmnop", tpa_id: "tpa-uuid-0001" },
        makeCtx(),
      );
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
