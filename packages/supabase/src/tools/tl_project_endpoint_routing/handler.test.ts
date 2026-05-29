import { describe, it, expect, vi, afterEach } from "vitest";
import { projectEndpointRoutingHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

function mockByUrl(c2Data: unknown, c3Data: unknown, c3Status = 200) {
  return vi.fn(async (input: string | Request) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.includes("custom-hostname")) {
      return new Response(JSON.stringify(c2Data), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (c3Status !== 200) {
      return new Response("Internal Server Error", { status: c3Status });
    }
    return new Response(JSON.stringify(c3Data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("projectEndpointRoutingHandler", () => {
  it("returns CUSTOM_HOSTNAME routing when custom hostname is active", async () => {
    globalThis.fetch = mockByUrl(
      { custom_hostname: "api.example.com", status: "active", ssl: { status: "active" }, data: [] },
      { custom_domain: "myapp", status: "active" },
    );
    try {
      const result = await projectEndpointRoutingHandler(
        { project_ref: "abcdefghijkl", mode: "investigation" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("api.example.com");
      expect(result.content).toContain("CUSTOM_HOSTNAME");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("primary endpoint"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("returns VANITY_SUBDOMAIN routing when no active custom hostname but vanity subdomain is active", async () => {
    globalThis.fetch = mockByUrl(
      { custom_hostname: null, status: "not_configured", ssl: { status: "unknown" }, data: [] },
      { custom_domain: "myapp", status: "active" },
    );
    try {
      const result = await projectEndpointRoutingHandler(
        { project_ref: "abcdefghijkl", mode: "investigation" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("myapp.supabase.co");
      expect(result.content).toContain("VANITY_SUBDOMAIN");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("returns DEFAULT routing when neither custom hostname nor vanity subdomain is active", async () => {
    globalThis.fetch = mockByUrl(
      { custom_hostname: null, status: "not_configured", ssl: { status: "unknown" }, data: [] },
      { custom_domain: null, status: "not_configured" },
    );
    try {
      const result = await projectEndpointRoutingHandler(
        { project_ref: "abcdefghijkl", mode: "investigation" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("abcdefghijkl.supabase.co");
      expect(result.content).toContain("DEFAULT");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("default routing"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("degrades gracefully when vanity subdomain endpoint returns 500", async () => {
    globalThis.fetch = mockByUrl(
      { custom_hostname: "api.example.com", status: "active", ssl: { status: "active" }, data: [] },
      null,
      500,
    );
    const result = await projectEndpointRoutingHandler(
      { project_ref: "abcdefghijkl", mode: "investigation" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("api.example.com");
    expect(result.content).toContain("CUSTOM_HOSTNAME");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("shows DNS_PENDING hint when custom hostname is configured but not yet active", async () => {
    globalThis.fetch = mockByUrl(
      {
        custom_hostname: "api.example.com",
        status: "2_initiated",
        ssl: { status: "pending" },
        data: [
          {
            type: "CNAME",
            status: "pending",
            verification_records: [
              { type: "CNAME", name: "api.example.com", value: "abcdefghijkl.supabase.co" },
            ],
          },
        ],
      },
      { custom_domain: null, status: "not_configured" },
    );
    try {
      const result = await projectEndpointRoutingHandler(
        { project_ref: "abcdefghijkl", mode: "investigation" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("abcdefghijkl.supabase.co");
      expect(result.content).toContain("DEFAULT");
      expect(result.content).toContain("2_initiated");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("not yet active") && h.includes("2_initiated"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
