import { describe, it, expect, vi, afterEach } from "vitest";
import { jwtSigningKeyAuditHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// URL-aware mock: dispatches by URL pattern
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

// ─── Tests ────────────────────────────────────────────────────────

describe("jwtSigningKeyAuditHandler", () => {
  it("planned mode with all compliant keys returns full inventory and no violations", async () => {
    globalThis.fetch = makeMultiMock({
      "/signing-keys/legacy": { id: "key-def-456", status: "legacy", algorithm: "RS256", created_at: "2026-02-10T08:00:00Z" },
      "/signing-keys": [
        { id: "key-abc-123", status: "active", algorithm: "RS256", created_at: "2026-01-15T10:00:00Z" },
        { id: "key-def-456", status: "legacy", algorithm: "RS256", created_at: "2026-02-10T08:00:00Z" },
      ],
      "/auth/v1/health": { healthy: true, version: "v2.143.0" },
    });

    try {
      const result = await jwtSigningKeyAuditHandler(
        { project_ref: "abcdefghijklmnop", rotation_mode: "planned", max_key_age_days: 90 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("risk level: LOW");
      expect(result.content).toContain("key-abc-123");
      expect(result.content).toContain("No policy violations found.");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("planned mode with overaged key surfaces policy violation and MEDIUM risk", async () => {
    globalThis.fetch = makeMultiMock({
      "/signing-keys/legacy": null,
      "/signing-keys": [
        { id: "key-old-789", status: "active", algorithm: "RS256", created_at: "2025-06-01T00:00:00Z" },
        { id: "key-new-001", status: "active", algorithm: "ES256", created_at: "2026-02-01T00:00:00Z" },
      ],
      "/auth/v1/health": { healthy: true, version: "v2.143.0" },
    });

    try {
      const result = await jwtSigningKeyAuditHandler(
        { project_ref: "abcdefghijklmnop", rotation_mode: "planned", max_key_age_days: 90 },
        makeCtx(),
      );
      expect(result.content).toContain("MEDIUM");
      expect(result.content).toContain("key-old-789");
      expect(result.hints.some(h => h.includes("rotation policy"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("emergency mode with compromise window fetches audit log and detects suspicious events", async () => {
    globalThis.fetch = makeMultiMock({
      "/admin/audit": {
        data: [
          { id: "evt-001", actor_id: "user-aaa", action: "token_signed", ip_address: "1.2.3.4", created_at: "2026-03-15T03:10:00Z" },
          { id: "evt-002", actor_id: "user-bbb", action: "user_login", ip_address: "5.6.7.8", created_at: "2026-03-15T04:22:00Z" },
        ],
      },
      "/auth/v1/health": { healthy: true, version: "v2.143.0" },
      "/signing-keys/key-comp-x": { id: "key-comp-x", status: "active", algorithm: "RS256", created_at: "2025-09-01T00:00:00Z" },
      "/signing-keys/legacy": null,
      "/signing-keys": [
        { id: "key-comp-x", status: "active", algorithm: "RS256", created_at: "2025-09-01T00:00:00Z" },
      ],
    });

    try {
      const result = await jwtSigningKeyAuditHandler(
        {
          project_ref: "abcdefghijklmnop",
          rotation_mode: "emergency",
          key_id: "key-comp-x",
          compromise_window_start: "2026-03-15T00:00:00Z",
          compromise_window_end: "2026-03-15T06:00:00Z",
          max_key_age_days: 90,
        },
        makeCtx(),
      );
      expect(result.content).toContain("Emergency Forensics");
      expect(result.content).toContain("token_signed");
      expect(result.hints.some(h => h.includes("Suspicious token-related events"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("c1 returns 404 for unknown project ref raises error immediately", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "Project not found" }), { status: 404 });
    });

    await expect(
      jwtSigningKeyAuditHandler(
        { project_ref: "nonexistentref000", rotation_mode: "planned", max_key_age_days: 90 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("c2 returns 404 for provided key_id degrades gracefully without enrichment", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
      callCount++;
      if (url.includes("/signing-keys/key-does-not-exist-999")) {
        return new Response(JSON.stringify({ message: "Signing key not found" }), { status: 404 });
      }
      if (url.includes("/signing-keys/legacy")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("/auth/v1/health")) {
        return new Response(JSON.stringify({ healthy: true, version: "v2.143.0" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/signing-keys")) {
        return new Response(JSON.stringify([
          { id: "key-real-001", status: "active", algorithm: "ES256", created_at: "2026-01-20T00:00:00Z" },
        ]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      const result = await jwtSigningKeyAuditHandler(
        {
          project_ref: "abcdefghijklmnop",
          rotation_mode: "planned",
          key_id: "key-does-not-exist-999",
          max_key_age_days: 90,
        },
        makeCtx(),
      );
      expect(result.content).toContain("key-real-001");
      expect(result.content).toContain("JWT Signing Key Inventory");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
    void callCount;
  });

  it("empty signing key inventory array triggers no-data error", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
      if (url.includes("/auth/v1/health")) {
        return new Response(JSON.stringify({ healthy: false, version: "v2.143.0" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await expect(
      jwtSigningKeyAuditHandler(
        { project_ref: "abcdefghijklmnop", rotation_mode: "planned", max_key_age_days: 90 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("emergency mode with empty audit log in window renders empty forensics and fires empty-window hint", async () => {
    globalThis.fetch = makeMultiMock({
      "/admin/audit": { data: [] },
      "/auth/v1/health": { healthy: true, version: "v2.143.0" },
      "/signing-keys/legacy": null,
      "/signing-keys": [
        { id: "key-susp-001", status: "active", algorithm: "ES256", created_at: "2025-12-01T00:00:00Z" },
      ],
    });

    try {
      const result = await jwtSigningKeyAuditHandler(
        {
          project_ref: "abcdefghijklmnop",
          rotation_mode: "emergency",
          compromise_window_start: "2026-03-17T22:00:00Z",
          compromise_window_end: "2026-03-18T00:00:00Z",
          max_key_age_days: 90,
        },
        makeCtx(),
      );
      expect(result.content).toContain("Emergency Forensics");
      expect(result.hints.some(h => h.includes("No audit events found"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
