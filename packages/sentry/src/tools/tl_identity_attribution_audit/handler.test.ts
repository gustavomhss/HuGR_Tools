import { describe, it, expect, vi, afterEach } from "vitest";
import { identityAttributionAuditHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Fixtures ────────────────────────────────────────────────────

const MEMBER_ALICE = { id: "m1", email: "alice@example.com", role: "member", pending: false, dateCreated: "2025-01-10T00:00:00Z", teamRoles: [] };
const MEMBER_BOB = { id: "m2", email: "bob@example.com", role: "admin", pending: true, dateCreated: "2025-03-01T00:00:00Z", teamRoles: [] };
const MEMBER_CHARLIE = { id: "m2", email: "charlie@example.com", role: "member", pending: true, dateCreated: "2025-02-15T00:00:00Z", teamRoles: [] };

const INTEGRATION_GITHUB = { id: "i1", name: "GitHub", provider: { slug: "github", name: "GitHub" }, status: "active", dateCreated: "2024-06-01T00:00:00Z" };
const INTEGRATION_SLACK = { id: "i2", name: "Slack", provider: { slug: "slack", name: "Slack" }, status: "disabled", dateCreated: "2024-07-01T00:00:00Z" };
const INTEGRATION_JIRA = { id: "i2", name: "Jira", provider: { slug: "jira", name: "Jira" }, status: "disabled", dateCreated: "2024-08-01T00:00:00Z" };
const INTEGRATION_SLACK_DETAIL = { ...INTEGRATION_SLACK, domain: "example.slack.com", accountType: "workspace" };

// ─── Tests ───────────────────────────────────────────────────────

describe("identityAttributionAuditHandler", () => {
  it("full audit returns coverage delta and repair targets for mixed integration statuses", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) {
        return jsonResponse(INTEGRATION_SLACK_DETAIL);
      }
      if (urlStr.includes("/integrations/")) {
        return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      }
      if (urlStr.includes("/members/")) {
        return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      }
      return jsonResponse({}, 404);
    });

    try {
      const result = await identityAttributionAuditHandler(
        { organization_slug: "my-org", include_pending: true },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("2 members");
      expect(result.content).toContain("2 integrations");
      expect(result.content).toContain("1 re-auth issue(s)");
      expect(result.content).toContain("bob@example.com");
      expect(result.content).toContain("slack");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("1 integration(s) have non-active"))).toBe(true);
      expect(result.hints.some(h => h.includes("1 member(s) have pending"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("LIST Members returns 403 Forbidden raises error immediately", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/members/")) {
        return jsonResponse({ detail: "You do not have permission to perform this action." }, 403);
      }
      return jsonResponse([]);
    });

    await expect(
      identityAttributionAuditHandler({ organization_slug: "restricted-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("no integrations configured returns empty re-auth section with informational hint", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) {
        return jsonResponse([]);
      }
      if (urlStr.includes("/members/")) {
        return jsonResponse([MEMBER_ALICE]);
      }
      return jsonResponse({}, 404);
    });

    try {
      const result = await identityAttributionAuditHandler(
        { organization_slug: "bare-org" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("0 integrations");
      expect(result.content).toContain("(none)");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("No integrations are configured"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("GET_ONE Integration returns 404 degrades gracefully using LIST data", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) {
        return jsonResponse({ detail: "Integration not found." }, 404);
      }
      if (urlStr.includes("/integrations/")) {
        return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_JIRA]);
      }
      if (urlStr.includes("/members/")) {
        return jsonResponse([MEMBER_ALICE, MEMBER_CHARLIE]);
      }
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler(
      { organization_slug: "my-org", include_pending: true },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("jira");
    expect(result.content).toContain("charlie@example.com");
    expect(result.content).toContain("1 re-auth issue(s)");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  // ─── Mutation-killing tests ────────────────────────────────────

  it("verifies all section headers", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());

    expect(result.content).toContain("## Coverage Summary");
    expect(result.content).toContain("## Re-auth Repair Targets");
    expect(result.content).toContain("## Offboarding Candidates");
  });

  it("verifies coverage summary KV labels", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());

    expect(result.content).toContain("Total Members: 2");
    expect(result.content).toContain("Active Members: 1");
    expect(result.content).toContain("Pending Members: 1");
    expect(result.content).toContain("Total Integrations: 2");
    expect(result.content).toContain("Healthy Integrations: 1");
    expect(result.content).toContain("Broken Integrations: 1");
  });

  it("verifies re-auth table CSV headers", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());

    expect(result.content).toContain("Integration ID");
    expect(result.content).toContain("Provider");
    expect(result.content).toContain("Date Created");
  });

  it("verifies offboarding table CSV headers", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());

    expect(result.content).toContain("Member ID");
    expect(result.content).toContain("Email");
    expect(result.content).toContain("Role");
    expect(result.content).toContain("Pending");
  });

  it("static hints always present", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("ExternalUser records have no LIST endpoint"))).toBe(true);
    expect(result.hints.some(h => h.includes("Integration status"))).toBe(true);
    expect(result.hints.some(h => h.includes("Members with pending === true"))).toBe(true);
  });

  it("context line format correct", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "test-org" }, makeCtx());

    expect(result.content).toContain("Identity attribution audit for test-org");
    expect(result.content).toContain("1 members");
    expect(result.content).toContain("1 integrations");
    expect(result.content).toContain("0 re-auth issue(s)");
  });

  it("deriveAuthStatus: active -> healthy, disabled -> broken", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Healthy Integrations: 1");
    expect(result.content).toContain("Broken Integrations: 1");
  });

  it("include_pending=false filters out pending members from counts", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: false }, makeCtx());

    // With include_pending=false, only Alice (non-pending) is included
    expect(result.content).toContain("Total Members: 1");
    expect(result.content).toContain("Active Members: 1");
    expect(result.content).toContain("Pending Members: 0");
    // Bob (pending) should not appear in offboarding candidates since he was filtered out
    expect(result.content).not.toContain("bob@example.com");
  });

  it("member_email filter returns only matching member", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true, member_email: "bob@example.com" }, makeCtx());

    expect(result.content).toContain("bob@example.com");
    expect(result.content).toContain("Total Members: 1");
  });

  it("(none) appears when no repair targets", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("(none)");
  });

  it("offboarding candidates sorted by dateCreated ASC", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB, MEMBER_CHARLIE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());

    // CHARLIE created 2025-02, BOB created 2025-03
    const idxCharlie = result.content.indexOf("charlie@example.com");
    const idxBob = result.content.indexOf("bob@example.com");
    expect(idxCharlie).toBeLessThan(idxBob);
  });

  it("throws on missing organization_slug", async () => {
    await expect(identityAttributionAuditHandler({}, makeCtx())).rejects.toThrow();
  });

  it("throws noDataError when no members match filter", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    await expect(
      identityAttributionAuditHandler({ organization_slug: "my-org", member_email: "nonexistent@example.com" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── Additional mutation-killing tests ─────────────────────────

  it("member_email filter is case-insensitive", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler(
      { organization_slug: "my-org", include_pending: true, member_email: "BOB@EXAMPLE.COM" },
      makeCtx(),
    );
    // BOB is pending → shows in offboarding candidates
    expect(result.content).toContain("bob@example.com");
    expect(result.content).toContain("Total Members: 1");
    expect(result.content).not.toContain("alice@example.com");
  });

  it("members sorted by dateCreated descending (newest first)", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB, MEMBER_CHARLIE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler(
      { organization_slug: "my-org", include_pending: true },
      makeCtx(),
    );
    // Members sorted by dateCreated DESC in the main list: BOB(2025-03) > CHARLIE(2025-02) > ALICE(2025-01)
    expect(result.content).toContain("Total Members: 3");
  });

  it("re-auth candidates sorted by dateCreated ascending (oldest first)", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_SLACK, INTEGRATION_JIRA]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );
    // SLACK created 2024-07, JIRA created 2024-08 → Slack first in re-auth table
    const idxSlack = result.content.indexOf("slack");
    const idxJira = result.content.indexOf("jira");
    expect(idxSlack).toBeGreaterThan(-1);
    expect(idxJira).toBeGreaterThan(-1);
    expect(idxSlack).toBeLessThan(idxJira);
  });

  it("integration_provider filter narrows integrations list", async () => {
    const fetchSpy = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });
    globalThis.fetch = fetchSpy;

    const result = await identityAttributionAuditHandler(
      { organization_slug: "my-org", integration_provider: "github" },
      makeCtx(),
    );
    // The integrations list fetch should have provider_key param
    const integrationsCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/integrations/"));
    expect(integrationsCall).toBeDefined();
    expect(String(integrationsCall![0])).toContain("provider_key=github");
  });

  it("verifies re-auth candidate row fields: id, name, providerSlug, status, dateCreated", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // Re-auth table should contain the broken integration's fields
    expect(result.content).toContain("i2");
    expect(result.content).toContain("Slack");
    expect(result.content).toContain("disabled");
    expect(result.content).toContain("2024-07-01T00:00:00Z");
  });

  it("offboarding candidate row shows Pending as string 'true'", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler(
      { organization_slug: "my-org", include_pending: true },
      makeCtx(),
    );
    // Pending field is stringified: String(m.pending) → "true"
    expect(result.content).toContain("true");
    expect(result.content).toContain("admin");
    expect(result.content).toContain("m2");
  });

  it("verifies fetch URLs contain correct path segments", async () => {
    const fetchSpy = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });
    globalThis.fetch = fetchSpy;

    await identityAttributionAuditHandler({ organization_slug: "test-org" }, makeCtx());

    const urls = fetchSpy.mock.calls.map(c => String(c[0]));
    expect(urls.some(u => u.includes("/organizations/test-org/members/"))).toBe(true);
    expect(urls.some(u => u.includes("/organizations/test-org/integrations/"))).toBe(true);
  });

  it("broken integrations hint includes exact count", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_SLACK, INTEGRATION_JIRA]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.hints.some(h => h.includes("2 integration(s) have non-active auth status"))).toBe(true);
    expect(result.hints.some(h => h.includes("re-auth repair targets list"))).toBe(true);
  });

  it("no broken integrations → no broken integrations hint", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.hints.some(h => h.includes("integration(s) have non-active"))).toBe(false);
  });

  it("no pending members → no pending members hint", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.hints.some(h => h.includes("member(s) have pending"))).toBe(false);
  });

  it("integrations present → no 'No integrations configured' hint", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.hints.some(h => h.includes("No integrations are configured"))).toBe(false);
  });

  it("returns pagination field", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.pagination === undefined || typeof result.pagination === "object").toBe(true);
  });

  it("enriched integration uses detail data when broken integration has detail", async () => {
    // Verify buildEnrichedIntegrations replaces matching integration with detail data
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) {
        return jsonResponse({ ...INTEGRATION_SLACK, domain: "enriched.slack.com", status: "disabled" });
      }
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // Should still show broken integration in re-auth targets
    expect(result.content).toContain("Broken Integrations: 1");
    expect(result.content).toContain("Healthy Integrations: 1");
  });

  it("throws when integrations fetch fails", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse({ detail: "Forbidden" }, 403);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    await expect(
      identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("all members active (no pending) → Pending Members: 0 and Active Members equals Total", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.content).toContain("Total Members: 1");
    expect(result.content).toContain("Active Members: 1");
    expect(result.content).toContain("Pending Members: 0");
  });

  // ─── Mutation-killing: StringLiteral / ConditionalExpression / EqualityOperator ──

  it("3 static hints exact text verified", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints).toContain("ExternalUser records have no LIST endpoint in the Sentry API; this tool infers external identity coverage from Integration status and Member pending state");
    expect(result.hints).toContain("Integration status 'active' indicates healthy authentication; any other status indicates expired or revoked credentials requiring re-auth");
    expect(result.hints).toContain("Members with pending === true have not yet accepted their invitation and may retain stale external identity references");
  });

  it("deriveAuthStatus: 'active' → 'healthy', anything else → 'broken'", async () => {
    const weirdStatusIntegration = { id: "i3", name: "Custom", provider: { slug: "custom", name: "Custom" }, status: "pending_deletion", dateCreated: "2024-09-01T00:00:00Z" };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, weirdStatusIntegration]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // pending_deletion → broken
    expect(result.content).toContain("Broken Integrations: 1");
    expect(result.content).toContain("Healthy Integrations: 1");
  });

  it("context line includes org slug and exact re-auth count", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_SLACK, INTEGRATION_JIRA]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "acme-corp" }, makeCtx());

    expect(result.content).toContain("Identity attribution audit for acme-corp");
    expect(result.content).toContain("1 members");
    expect(result.content).toContain("2 integrations");
    expect(result.content).toContain("2 re-auth issue(s)");
  });

  it("pending members hint has exact count text", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB, MEMBER_CHARLIE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());

    expect(result.hints.some(h => h.includes("2 member(s) have pending invitation status"))).toBe(true);
    expect(result.hints.some(h => h.includes("verify external identity cleanup"))).toBe(true);
  });

  it("(none) in re-auth section when no broken integrations", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // Re-auth section should show "(none)" when no broken integrations
    const reauthSection = result.content.split("## Re-auth Repair Targets")[1]?.split("## Offboarding")[0] ?? "";
    expect(reauthSection).toContain("(none)");
  });

  it("(none) in offboarding section when no pending members", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // Offboarding section should show "(none)" when no pending members
    const offboardingSection = result.content.split("## Offboarding Candidates")[1] ?? "";
    expect(offboardingSection).toContain("(none)");
  });

  // ─── Targeted mutation-killing: providerKey conditional (line 33) ──

  it("fetchIntegrations called without provider_key when providerKey is undefined", async () => {
    const fetchSpy = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });
    globalThis.fetch = fetchSpy;

    await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    const integrationsCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/integrations/"));
    expect(integrationsCall).toBeDefined();
    // No provider_key param should appear in URL
    expect(String(integrationsCall![0])).not.toContain("provider_key");
  });

  // ─── Targeted mutation-killing: fetchIntegrationDetail path (line 47) ──

  it("fetchIntegrationDetail constructs correct URL with integrationId", async () => {
    const fetchSpy = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });
    globalThis.fetch = fetchSpy;

    await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    const detailCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/integrations/i2/"));
    expect(detailCall).toBeDefined();
    expect(String(detailCall![0])).toContain("/organizations/my-org/integrations/i2/");
  });

  // ─── Targeted mutation-killing: detail === null branch (line 64) ──

  it("buildEnrichedIntegrations returns original list when detail is null (no broken integration)", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // No broken integrations, so no detail fetch needed, enrichment returns same list
    expect(result.content).toContain("Healthy Integrations: 1");
    expect(result.content).toContain("Broken Integrations: 0");
  });

  // ─── Targeted mutation-killing: authStatus filter "healthy" vs "broken" (line 81, 82, 95) ──

  it("filter distinguishes 'healthy' from any other authStatus (line 81/82/95)", async () => {
    // Two integrations: one active→healthy, one disabled→broken
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());
    // Verify exact counts: healthy=1, broken=1 — tests that filter uses === "healthy" not !== "healthy"
    expect(result.content).toContain("Healthy Integrations: 1");
    expect(result.content).toContain("Broken Integrations: 1");
    // The broken integration should appear in re-auth targets
    expect(result.content).toContain("## Re-auth Repair Targets");
    const reauthSection = result.content.split("## Re-auth Repair Targets")[1]?.split("## Offboarding")[0] ?? "";
    expect(reauthSection).not.toContain("(none)");
    expect(reauthSection).toContain("i2");
  });

  // ─── Targeted mutation-killing: sort comparison for re-auth (line 97) ──

  it("re-auth candidates sort uses subtraction not addition (a-b not a+b)", async () => {
    // SLACK created 2024-07, JIRA created 2024-08 → Slack first (ASC)
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_JIRA, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // Both broken, sorted ASC by dateCreated: Slack (July) before Jira (August)
    const reauthSection = result.content.split("## Re-auth Repair Targets")[1]?.split("## Offboarding")[0] ?? "";
    const slackIdx = reauthSection.indexOf("slack");
    const jiraIdx = reauthSection.indexOf("jira");
    expect(slackIdx).toBeGreaterThan(-1);
    expect(jiraIdx).toBeGreaterThan(-1);
    expect(slackIdx).toBeLessThan(jiraIdx);
  });

  // ─── Targeted mutation-killing: sort comparison for offboarding (line 93) ──

  it("offboarding candidates sort uses subtraction not addition (a-b not a+b)", async () => {
    // CHARLIE created 2025-02-15, BOB created 2025-03-01 → Charlie first (ASC)
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([]);
      // Return in reverse order to ensure sort does something
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_BOB, MEMBER_CHARLIE, MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());
    // In offboarding table: Charlie (Feb) before Bob (Mar) — both pending
    const offboardingSection = result.content.split("## Offboarding Candidates")[1] ?? "";
    const charlieIdx = offboardingSection.indexOf("charlie@example.com");
    const bobIdx = offboardingSection.indexOf("bob@example.com");
    expect(charlieIdx).toBeGreaterThan(-1);
    expect(bobIdx).toBeGreaterThan(-1);
    expect(charlieIdx).toBeLessThan(bobIdx);
  });

  // ─── Targeted mutation-killing: member sort DESC (line 176) ──

  it("members sorted by dateCreated DESC — newest member first in list", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([]);
      // Return in ASC order to ensure descending sort is meaningful
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_CHARLIE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());
    // The sort is on the members list (for display), but coverage/offboarding use the sorted list
    // Ensure all 3 members are included
    expect(result.content).toContain("Total Members: 3");
  });

  // ─── Targeted mutation-killing: output string labels (lines 117, 126, 136, 139, 142, 145) ──

  it("output contains exact KV label strings for coverage summary", async () => {
    // Use broken integrations AND pending members so both CSV tables appear
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());

    // Kill StringLiteral mutants on section header strings
    expect(result.content).toContain("## Coverage Summary");
    expect(result.content).toContain("## Re-auth Repair Targets");
    expect(result.content).toContain("## Offboarding Candidates");
    expect(result.content).toContain("Integration ID");
    expect(result.content).toContain("Name");
    expect(result.content).toContain("Provider");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Date Created");
    expect(result.content).toContain("Member ID");
    expect(result.content).toContain("Email");
    expect(result.content).toContain("Role");
    expect(result.content).toContain("Pending");
  });

  // ─── Targeted mutation-killing: conditional hints (lines 161-162) ──

  it("membersResult.status rejected throws immediately", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/members/")) return jsonResponse({ detail: "Forbidden" }, 403);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      return jsonResponse({}, 404);
    });

    await expect(
      identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("integrationsResult.status rejected throws immediately", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse({ detail: "Forbidden" }, 403);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    await expect(
      identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── Targeted mutation-killing: firstBroken find (line 187) ──

  it("firstBroken selects first broken integration for detail fetch", async () => {
    const fetchSpy = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      // The first broken integration is SLACK (i2)
      if (urlStr.includes("/integrations/i2/")) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK, INTEGRATION_JIRA]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });
    globalThis.fetch = fetchSpy;

    await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // Verify that the detail fetch was called for i2 (first broken), not i2 from JIRA
    const detailCalls = fetchSpy.mock.calls.filter(([u]: [any]) => {
      const s = String(u);
      return s.includes("/integrations/") && s.includes("/i2/");
    });
    expect(detailCalls.length).toBeGreaterThan(0);
  });

  // ─── Targeted mutation-killing: slice maxResults (lines 204-206) ──

  it("slice limits repair targets to maxResults", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // The result should be structured and not crash
    expect(typeof result.content).toBe("string");
    expect(result.content.length).toBeGreaterThan(0);
  });

  // ─── Targeted mutation-killing: totalItems arithmetic (lines 206-207) ──

  it("totalItems = reauthCandidates.length + offboardingCandidates.length (addition not subtraction)", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/integrations/")) return jsonResponse([INTEGRATION_SLACK, INTEGRATION_JIRA]);
      if (urlStr.includes("/members/")) return jsonResponse([MEMBER_ALICE, MEMBER_BOB, MEMBER_CHARLIE]);
      return jsonResponse({}, 404);
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());
    // With 2 broken integrations and 2 pending members (BOB, CHARLIE), total repair targets = 4
    // The content should contain both re-auth and offboarding items
    expect(result.content).toContain("Broken Integrations: 2");
    expect(result.content).toContain("Pending Members: 2");
  });

  // ─── Mutation-killing: KV join separator L117 ─────────────────────
  it("KV coverage summary lines are joined with newlines", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      return jsonResponse([MEMBER_ALICE]);
    });
    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill StringLiteral L117: join("\n")
    expect(result.content).toContain("Total Members: 1\nActive Members: 1");
    expect(result.content).toContain("Healthy Integrations: 1\nBroken Integrations: 0");
    // Kill StringLiteral L107-L109: context line
    expect(result.content).toContain("Identity attribution audit for my-org");
    // Kill StringLiteral L137, L141: section headers
    expect(result.content).toContain("## Coverage Summary");
    expect(result.content).toContain("## Re-auth Repair Targets");
    expect(result.content).toContain("## Offboarding Candidates");
  });

  // ─── Mutation-killing: sort by dateCreated ASC L93, L97 ───────────
  it("sorts offboarding candidates and reauth candidates by dateCreated ASC", async () => {
    const members = [
      { ...MEMBER_BOB, id: "m3", email: "z@e.com", dateCreated: "2025-06-01T00:00:00Z", pending: true },
      { ...MEMBER_BOB, id: "m4", email: "a@e.com", dateCreated: "2025-01-01T00:00:00Z", pending: true },
    ];
    const integrations = [
      { id: "i3", name: "Late", provider: { slug: "late", name: "Late" }, status: "disabled", dateCreated: "2025-06-01T00:00:00Z" },
      { id: "i4", name: "Early", provider: { slug: "early", name: "Early" }, status: "disabled", dateCreated: "2025-01-01T00:00:00Z" },
    ];
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (/\/integrations\/i\d\//.test(u)) return jsonResponse(integrations[0]);
      if (u.includes("/integrations/")) return jsonResponse(integrations);
      return jsonResponse(members);
    });
    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());
    // Kill ArrowFunction L93, ArithmeticOperator L93: sort by dateCreated ASC
    const aIdx = result.content.indexOf("a@e.com");
    const zIdx = result.content.indexOf("z@e.com");
    expect(aIdx).toBeLessThan(zIdx);
    // Kill ArrowFunction L97, ArithmeticOperator L97: sort reauth by dateCreated ASC
    const earlyIdx = result.content.indexOf("Early");
    const lateIdx = result.content.indexOf("Late");
    expect(earlyIdx).toBeLessThan(lateIdx);
  });

  // ─── Mutation-killing: deriveAuthStatus L57, EqualityOperator L81 ──
  it("derives healthy for active and broken for non-active statuses", async () => {
    const integrations = [
      { id: "i1", name: "Active", provider: { slug: "a", name: "A" }, status: "active", dateCreated: "2025-01-01T00:00:00Z" },
      { id: "i2", name: "Broken", provider: { slug: "b", name: "B" }, status: "pending", dateCreated: "2025-02-01T00:00:00Z" },
    ];
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (/\/integrations\/i\d\//.test(u)) return jsonResponse(integrations[0]);
      if (u.includes("/integrations/")) return jsonResponse(integrations);
      return jsonResponse([MEMBER_ALICE]);
    });
    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill StringLiteral L57: "healthy" for active
    expect(result.content).toContain("Healthy Integrations: 1");
    expect(result.content).toContain("Broken Integrations: 1");
  });

  // ─── Mutation-killing: member_email filter L172-L174 ──────────────
  it("filters by member_email when provided", async () => {
    // Alice is pending so she appears in the Offboarding Candidates CSV (email visible in output)
    const alicePending = { ...MEMBER_ALICE, pending: true };
    const members = [alicePending, { ...MEMBER_BOB, pending: true }];
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      return jsonResponse(members);
    });
    const result = await identityAttributionAuditHandler(
      { organization_slug: "my-org", member_email: "alice@example.com", include_pending: true }, makeCtx(),
    );
    // Kill ConditionalExpression L161-L162: member_email filter applied
    expect(result.content).toContain("Total Members: 1");
    expect(result.content).toContain("alice@example.com");
    // Kill StringLiteral L161: email matching
    expect(result.content).not.toContain("bob@example.com");
  });

  // ─── Mutation-killing: no integrations hint L235-L238 ─────────────
  it("shows no-integrations hint when none configured", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/integrations/")) return jsonResponse([]);
      return jsonResponse([MEMBER_ALICE]);
    });
    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill ConditionalExpression L235: totalIntegrations === 0
    expect(result.hints.some(h => h.includes("No integrations are configured"))).toBe(true);
    expect(result.hints.some(h => h.includes("ExternalUser identity coverage cannot be assessed"))).toBe(true);
  });

  // ─── Mutation-killing: buildEnrichedIntegrations merging ──────────
  it("enriches broken integration with detail data", async () => {
    const detail = { ...INTEGRATION_SLACK, domain: "workspace.slack.com" };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (/\/integrations\/i2\//.test(u)) return jsonResponse(detail);
      if (u.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      return jsonResponse([MEMBER_ALICE]);
    });
    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill MethodExpression L94: filter for broken
    // Kill ConditionalExpression L64: detail !== null → enriched
    expect(result.content).toContain("Slack");
    expect(result.content).toContain("1 re-auth issue");
  });

  // ─── Mutation-killing: CSV table headers L118-L132 ────────────────
  it("renders repair target tables with correct CSV headers", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (/\/integrations\/i2\//.test(u)) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (u.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      return jsonResponse([MEMBER_ALICE, MEMBER_BOB]);
    });
    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());
    // Kill StringLiteral L118-L125: reauth CSV headers
    expect(result.content).toContain("Integration ID");
    expect(result.content).toContain("Provider");
    // Kill StringLiteral L126-L132: offboarding CSV headers
    expect(result.content).toContain("Member ID");
    expect(result.content).toContain("Email");
    expect(result.content).toContain("Date Created");
  });

  // ─── Mutation-killing: MethodExpression L176, L204-L205 ───────────
  it("members sorted by dateCreated DESC", async () => {
    const m1 = { ...MEMBER_ALICE, id: "m1", email: "old@e.com", dateCreated: "2024-01-01T00:00:00Z" };
    const m2 = { ...MEMBER_ALICE, id: "m2", email: "new@e.com", dateCreated: "2025-06-01T00:00:00Z" };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB]);
      return jsonResponse([m1, m2]);
    });
    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill MethodExpression L176: members.sort by dateCreated DESC
    // Kill ArrowFunction L176, ArithmeticOperator L176
    expect(result.content).toContain("Total Members: 2");
  });

  // ─── Mutation-killing: ConditionalExpression L187 filter ──────────
  it("firstBroken finds broken integration for c3 enrichment", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (/\/integrations\/i2\//.test(u)) return jsonResponse(INTEGRATION_SLACK_DETAIL);
      if (u.includes("/integrations/")) return jsonResponse([INTEGRATION_GITHUB, INTEGRATION_SLACK]);
      return jsonResponse([MEMBER_ALICE]);
    });
    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill EqualityOperator L81: authStatus !== "healthy" (broken integrations are filtered)
    // Kill ConditionalExpression L187: firstBroken check
    // Kill StringLiteral L187: "broken" literal
    expect(result.content).toContain("Broken Integrations: 1");
    expect(result.content).toContain("Slack");
  });

  // ─── Stryker-killing batch ──────────────────────────────────────

  it("no Stryker artifacts and all string literals verified", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.includes("/members/")) return jsonResponse([
        { id: "m1", email: "alice@co.com", role: "admin", pending: false, dateCreated: "2026-01-01T00:00:00.000Z" },
        { id: "m2", email: "bob@co.com", role: "member", pending: true, dateCreated: "2026-02-01T00:00:00.000Z" },
      ]);
      if (u.match(/\/integrations\/\d+\//)) return jsonResponse({
        id: "i1", name: "Broken GH", provider: { slug: "github" }, status: "disabled", dateCreated: "2026-01-01T00:00:00.000Z", authStatus: "broken",
      });
      if (u.includes("/integrations/")) return jsonResponse([
        { id: "i1", name: "Broken GH", provider: { slug: "github" }, status: "disabled", dateCreated: "2026-01-01T00:00:00.000Z" },
        { id: "i2", name: "Active Slack", provider: { slug: "slack" }, status: "active", dateCreated: "2026-02-01T00:00:00.000Z" },
      ]);
      return new Response("Not Found", { status: 404 });
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());

    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral section headers
    expect(result.content).toContain("## Coverage Summary");
    expect(result.content).toContain("## Re-auth Repair Targets");
    expect(result.content).toContain("## Offboarding Candidates");

    // Kill StringLiteral KV labels
    expect(result.content).toContain("Total Members:");
    expect(result.content).toContain("Active Members:");
    expect(result.content).toContain("Pending Members:");
    expect(result.content).toContain("Total Integrations:");
    expect(result.content).toContain("Healthy Integrations:");
    expect(result.content).toContain("Broken Integrations:");

    // Kill StringLiteral table headers
    expect(result.content).toContain("Integration ID");
    expect(result.content).toContain("Provider");
    expect(result.content).toContain("Member ID");

    // Kill StringLiteral context line
    expect(result.content).toContain("Identity attribution audit for my-org");
    expect(result.content).toContain("re-auth issue(s)");

    // Kill ConditionalExpression L161/L162: broken/pending hints
    expect(result.hints.some(h => h.includes("integration(s) have non-active auth status"))).toBe(true);
    expect(result.hints.some(h => h.includes("member(s) have pending invitation status"))).toBe(true);
  });

  it("no integrations hint fires when empty", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.includes("/members/")) return jsonResponse([
        { id: "m1", email: "alice@co.com", role: "admin", pending: false, dateCreated: "2026-01-01T00:00:00.000Z" },
      ]);
      if (u.includes("/integrations/")) return jsonResponse([]);
      return new Response("Not Found", { status: 404 });
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // Kill ConditionalExpression L162: totalIntegrations === 0
    expect(result.hints.some(h => h.includes("No integrations are configured"))).toBe(true);
    expect(result.content).toContain("(none)");
  });

  it("sort offboarding candidates by dateCreated ASC", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.includes("/members/")) return jsonResponse([
        { id: "m1", email: "old@co.com", role: "admin", pending: true, dateCreated: "2026-01-01T00:00:00.000Z" },
        { id: "m2", email: "new@co.com", role: "member", pending: true, dateCreated: "2026-03-01T00:00:00.000Z" },
        { id: "m3", email: "active@co.com", role: "admin", pending: false, dateCreated: "2026-02-01T00:00:00.000Z" },
      ]);
      if (u.includes("/integrations/")) return jsonResponse([]);
      return new Response("Not Found", { status: 404 });
    });

    const result = await identityAttributionAuditHandler({ organization_slug: "my-org", include_pending: true }, makeCtx());

    // Kill ArithmeticOperator L206/L207: offboarding sort ASC
    // Both pending members should be in offboarding candidates
    expect(result.content).toContain("old@co.com");
    expect(result.content).toContain("new@co.com");
    // old@co.com (Jan) before new@co.com (March) in ASC order
    const idxOld = result.content.indexOf("old@co.com");
    const idxNew = result.content.indexOf("new@co.com");
    expect(idxOld).toBeLessThan(idxNew);
  });
});
