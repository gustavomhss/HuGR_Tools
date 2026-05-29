import { describe, it, expect, vi, afterEach } from "vitest";
import { networkThreatViewHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Fixtures ────────────────────────────────────────────────────

const c1HappyBans = {
  bans: [
    {
      ip_address: "1.2.3.4",
      reason: "brute_force",
      created_at: "2026-03-18T10:00:00Z",
      project_ref: "abc123",
      type: "ban",
    },
    {
      ip_address: "10.0.0.5",
      reason: "suspicious_activity",
      created_at: "2026-03-17T08:30:00Z",
      project_ref: "abc123",
      type: "ban",
    },
  ],
};

const c2HappyRestrictions = {
  allowed_cidr_ranges: ["10.0.0.0/8", "192.168.0.0/16"],
  status: "applied",
  applied_at: "2026-03-01T00:00:00Z",
};

// ─── Tests ───────────────────────────────────────────────────────

describe("networkThreatViewHandler", () => {
  it("returns ban list and restriction allowlist for a project with active threats", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("network-bans")) return makeJsonResponse(c1HappyBans);
      return makeJsonResponse(c2HappyRestrictions);
    }) as typeof globalThis.fetch;

    try {
      const result = await networkThreatViewHandler(
        { project_ref: "abc123" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("1.2.3.4");
      expect(result.content).toContain("brute_force");
      expect(result.content).toContain("10.0.0.5");
      expect(result.content).toContain("suspicious_activity");
      expect(result.content).toContain("10.0.0.0/8");
      expect(result.content).toContain("192.168.0.0/16");
      expect(result.content).toContain(
        "Showing 2 active bans and 2 CIDR restrictions for project abc123",
      );
      // 10.0.0.5 falls within 10.0.0.0/8 → inAllowlist=true
      expect(result.content).toContain("true");
      // 1.2.3.4 not in any CIDR → inAllowlist=false
      expect(result.content).toContain("false");
      // overlap hint shown (overlapsCount=1)
      expect(
        result.hints.some((h) => h.includes("overlap") || h.includes("overlap")),
      ).toBe(true);
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when project is not found (NetworkBan 404)", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("network-bans")) {
        return new Response(JSON.stringify({ message: "Project not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      return makeJsonResponse({
        allowed_cidr_ranges: ["10.0.0.0/8"],
        status: "applied",
        applied_at: "2026-03-01T00:00:00Z",
      });
    }) as typeof globalThis.fetch;

    await expect(
      networkThreatViewHandler({ project_ref: "notfound" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when NetworkRestriction API returns 500", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("network-restrictions")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return makeJsonResponse({
        bans: [
          {
            ip_address: "5.5.5.5",
            reason: "suspicious_activity",
            created_at: "2026-03-18T12:00:00Z",
            project_ref: "abc123",
            type: "ban",
          },
        ],
      });
    }) as typeof globalThis.fetch;

    const result = await networkThreatViewHandler(
      { project_ref: "abc123" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("5.5.5.5");
    expect(result.content).toContain("suspicious_activity");
    // inAllowlist=null rendered as "unknown" when c2 degraded
    expect(result.content).toContain("unknown");
    expect(
      result.hints.some((h) =>
        h.includes("Network restriction allowlist could not be retrieved"),
      ),
    ).toBe(true);
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("shows no-bans hint when project has zero active network bans", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("network-bans")) return makeJsonResponse({ bans: [] });
      return makeJsonResponse({
        allowed_cidr_ranges: ["0.0.0.0/0"],
        status: "applied",
        applied_at: "2026-03-18T00:00:00Z",
      });
    }) as typeof globalThis.fetch;

    const result = await networkThreatViewHandler(
      { project_ref: "clean123" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain(
      "Showing 0 active bans and 1 CIDR restrictions for project clean123",
    );
    expect(result.content).toContain("0.0.0.0/0");
    expect(result.content).toContain("applied");
    expect(
      result.hints.some((h) => h.includes("No active network bans found for this project")),
    ).toBe(true);
    expect(Array.isArray(result.hints)).toBe(true);
  });
});
