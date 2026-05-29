import { describe, it, expect, vi, afterEach } from "vitest";
import { sessionPolicyEvidenceHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("sessionPolicyEvidenceHandler", () => {
  it("returns formatted SOC 2 evidence artifact with full session config", async () => {
    globalThis.fetch = mockApiResponse({
      session_configuration: {
        account_subdomain: "acme",
        created_at: "2024-01-01T00:00:00Z",
        updated_at: "2024-03-01T00:00:00Z",
        session_timeout_minutes: 1440,
        require_https: true,
        require_mfa: true,
        mobile_app_session_timeout: 0,
      },
    });

    const result = await sessionPolicyEvidenceHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Session Policy Settings");
    expect(result.content).toContain("Setting");
    expect(result.content).toContain("SOC 2 Relevance");
    expect(result.content).toContain("Yes");
    expect(result.content).toContain("CC6.1");
    expect(result.content).toContain("CC6.7");
    expect(result.content).toContain("1440 minutes");
    expect(result.content).toContain("Audit Evidence Metadata");
    expect(result.content).toContain("GET /session_configurations");
    expect(result.content).toContain("SessionConfiguration");
    expect(result.content).toContain("acme");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("singleton"))).toBe(true);
    expect(result.hints.every((h) => !h.includes("MFA enforcement is disabled"))).toBe(true);
    expect(result.hints.every((h) => !h.includes("HTTPS enforcement is disabled"))).toBe(true);
    expect(result.hints.every((h) => !h.includes("exceeds 24 hours"))).toBe(true);
  });

  it("raises error when API returns 403 forbidden", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: { message: "Forbidden", code: 2010 } }), { status: 403 });
    });

    await expect(
      sessionPolicyEvidenceHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("emits MFA-disabled dynamic hint when require_mfa is false", async () => {
    globalThis.fetch = mockApiResponse({
      session_configuration: {
        account_subdomain: "acme",
        created_at: "2024-01-01T00:00:00Z",
        updated_at: "2024-03-01T00:00:00Z",
        session_timeout_minutes: 480,
        require_https: true,
        require_mfa: false,
        mobile_app_session_timeout: 0,
      },
    });

    const result = await sessionPolicyEvidenceHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("No");
    expect(result.content).toContain("require_mfa");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("MFA enforcement is disabled"))).toBe(true);
    expect(result.hints.some((h) => h.includes("CC6.1"))).toBe(true);
  });

  it("emits session timeout hint when timeout exceeds 24 hours", async () => {
    globalThis.fetch = mockApiResponse({
      session_configuration: {
        account_subdomain: "acme",
        created_at: "2024-01-01T00:00:00Z",
        updated_at: "2024-03-01T00:00:00Z",
        session_timeout_minutes: 2880,
        require_https: true,
        require_mfa: true,
        mobile_app_session_timeout: 0,
      },
    });

    const result = await sessionPolicyEvidenceHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("2880 minutes");
    expect(result.content).toContain("GET /session_configurations");
    expect(result.content).toContain("SessionConfiguration");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("2880 minutes"))).toBe(true);
    expect(result.hints.some((h) => h.includes("exceeds 24 hours") || h.includes("24 hours"))).toBe(true);
  });
});
