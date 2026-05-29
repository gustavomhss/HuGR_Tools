import { describe, it, expect, vi, afterEach } from "vitest";
import { teamProvisioningReadinessHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

type FetchInput = Parameters<typeof fetch>[0];

function routedFetch(routes: Record<string, unknown>) {
  return vi.fn(async (input: FetchInput, _init?: RequestInit) => {
    const urlStr = input instanceof Request ? input.url : String(input);
    for (const [pattern, data] of Object.entries(routes)) {
      if (urlStr.includes(pattern)) {
        if (typeof data === "number") {
          return new Response("Error", { status: data });
        }
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Fixtures ────────────────────────────────────────────────────

const TEAMS_NO_CONFLICT = { teams: [{ id: "T002", name: "existing-other-team", description: "Another team" }], more: false, total: 1 };
const TEAMS_EMPTY = { teams: [], more: false, total: 0 };

const USERS_TWO = {
  users: [
    { id: "U001", name: "Alice Smith", email: "alice@example.com", role: "user" },
    { id: "U002", name: "Bob Jones", email: "bob@example.com", role: "user" },
  ],
  more: false,
  total: 2,
};

const USERS_ONE = {
  users: [{ id: "U001", name: "Alice Smith", email: "alice@example.com", role: "user" }],
  more: false,
  total: 1,
};

const LICENSES_TWO = {
  license_allocations: [
    { user: { id: "U001", name: "Alice Smith" }, license: { id: "L1", name: "Full Platform", valid_roles: ["user"] } },
    { user: { id: "U002", name: "Bob Jones" }, license: { id: "L1", name: "Full Platform", valid_roles: ["user"] } },
  ],
  more: false,
  total: 2,
};

const LICENSES_ONE = {
  license_allocations: [
    { user: { id: "U001", name: "Alice Smith" }, license: { id: "L1", name: "Full Platform", valid_roles: ["user"] } },
  ],
  more: false,
  total: 1,
};

const LICENSES_EMPTY = { license_allocations: [], more: false, total: 0 };

const TAGS_TWO = {
  tags: [
    { id: "TAG001", label: "squad-backend" },
    { id: "TAG002", label: "tier-1" },
  ],
  more: false,
  total: 2,
};

const TAGS_EMPTY = { tags: [], more: false, total: 0 };

// ─── Tests ───────────────────────────────────────────────────────

describe("teamProvisioningReadinessHandler", () => {
  it("happy path: all prerequisites met, team is ready to provision", async () => {
    globalThis.fetch = routedFetch({
      "teams": TEAMS_NO_CONFLICT,
      "license": LICENSES_TWO,
      "users": USERS_TWO,
      "tags": TAGS_TWO,
    });

    const result = await teamProvisioningReadinessHandler(
      { team_name: "new-backend-squad", user_ids: ["U001", "U002"], tag_ids: ["TAG001", "TAG002"] },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Ready to Provision: Yes");
    expect(result.content).toContain("Name Conflict: No");
    expect(result.content).toContain("Missing Users: 0");
    expect(result.content).toContain("Unlicensed Users: 0");
    expect(result.content).toContain("Alice Smith");
    expect(result.content).toContain("Full Platform");
    expect(result.content).toContain("squad-backend");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("ready to be provisioned"))).toBe(true);
  });

  it("error: GET /teams returns 500 — critical call fails", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      teamProvisioningReadinessHandler(
        { team_name: "new-backend-squad", user_ids: ["U001"] },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("edge case: proposed user IDs include non-existent ID and found user is unlicensed", async () => {
    globalThis.fetch = routedFetch({
      "teams": TEAMS_EMPTY,
      "license": LICENSES_EMPTY,
      "users": USERS_ONE,
      "tags": TAGS_EMPTY,
    });

    const result = await teamProvisioningReadinessHandler(
      { team_name: "unique-team-name", user_ids: ["U001", "GHOST_ID_999"] },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Ready to Provision: No");
    expect(result.content).toContain("Missing Users: 1");
    expect(result.content).toContain("Unlicensed Users: 1");
    expect(result.content).toContain("GHOST_ID_999");
    expect(result.content).toContain("Found");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("1 user(s) not found in PagerDuty"))).toBe(true);
    expect(result.hints.some((h) => h.includes("1 user(s) have no active license allocation"))).toBe(true);
  });

  it("partial failure: GET /tags returns 500 — enrichment degrades gracefully", async () => {
    globalThis.fetch = routedFetch({
      "teams": TEAMS_EMPTY,
      "license": LICENSES_ONE,
      "users": USERS_ONE,
      "tags": 500,
    });

    const result = await teamProvisioningReadinessHandler(
      { team_name: "new-backend-squad", user_ids: ["U001"], tag_ids: ["TAG001"] },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Provisioning Readiness Summary");
    expect(result.content).toContain("User Roster Readiness");
    expect(result.content).toContain("Alice Smith");
    expect(result.content).toContain("Tag data unavailable");
    expect(result.content).toContain("Invalid Tags: 0");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Tag") && h.includes("unavailable"))).toBe(true);
  });
});
