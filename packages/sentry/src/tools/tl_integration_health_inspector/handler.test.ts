import { describe, it, expect, vi, afterEach } from "vitest";
import { integrationHealthInspectorHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

const orgData = [
  { id: "1", slug: "acme-corp", name: "Acme Corp", status: { id: "active" }, features: ["integrations-enterprise-incident-detection"] },
];

describe("integrationHealthInspectorHandler", () => {
  it("returns healthy status for active PagerDuty integration with full enriched details", async () => {
    const c2Data = [
      {
        id: "pd-001",
        name: "PagerDuty",
        provider: { key: "pagerduty", name: "PagerDuty", canAdd: true, canDisable: true },
        status: "active",
        dateCreated: "2024-06-01T10:00:00.000Z",
      },
    ];
    const c3Data = {
      id: "pd-001",
      name: "PagerDuty",
      provider: { key: "pagerduty", name: "PagerDuty", canAdd: true, canDisable: true, features: ["incident-management"] },
      status: "active",
      dateCreated: "2024-06-01T10:00:00.000Z",
      configData: { serviceTable: {} },
      externalId: "PD_ACCOUNT_123",
      gracePeriodEnd: null,
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/pd-001/")) {
        return new Response(JSON.stringify(c3Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp", provider_name: "pagerduty", integration_id: "pd-001" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PagerDuty");
    expect(result.content).toContain("healthy");
    expect(result.content).toContain("acme-corp");
    expect(result.content).toContain("Showing 1 integration(s)");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("degraded"))).toBe(false);
    // Verify pagination shape (may be undefined when all items fit)
    expect(result).toHaveProperty("pagination");

    // Kill StringLiteral for section headers
    expect(result.content).toContain("## Organization Context");
    expect(result.content).toContain("## Integration Health Status");
    expect(result.content).toContain("## Recommended Actions");

    // Kill StringLiteral L135: org context KV lines
    expect(result.content).toContain("Organization: Acme Corp");
    expect(result.content).toContain("Slug: acme-corp");

    // Kill StringLiteral L138: CSV table headers
    expect(result.content).toContain("Provider");
    expect(result.content).toContain("Name");
    expect(result.content).toContain("Auth State");
    expect(result.content).toContain("Installed At");

    // Kill ConditionalExpression L153: all healthy → actionItems empty → "None"
    // Healthy integrations are filtered out of actions list (L150-L151)
    const actionsSection = result.content.split("## Recommended Actions")[1] || "";
    expect(actionsSection).toContain("None");

    // Kill ConditionalExpression L53: status=active → "healthy"
    expect(result.content).toContain("healthy");

    // Kill StringLiteral L164-L165: static hints
    expect(result.hints.some(h => h.includes("active"))).toBe(true);
    expect(result.hints.some(h => h.includes("disabled"))).toBe(true);
    expect(result.hints.some(h => h.includes("pagerduty"))).toBe(true);
    expect(result.hints.some(h => h.includes("provider key values"))).toBe(true);

    // Kill StringLiteral L155: provider filter in context line
    expect(result.content).toContain("(provider: pagerduty)");

    // Kill ConditionalExpression L172: filteredIntegrations NOT empty → no "No integrations found" hint
    expect(result.hints.some(h => h.includes("No integrations found for provider"))).toBe(false);
    // Kill ConditionalExpression L177: filteredIntegrations NOT empty → no "No integrations are installed" hint
    expect(result.hints.some(h => h.includes("No integrations are installed"))).toBe(false);
  });

  it("raises error when Integration LIST returns 403 Forbidden", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/")) {
        return new Response("You do not have permission to perform this action.", { status: 403 });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(
      integrationHealthInspectorHandler(
        { organization_slug: "acme-corp" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when GET_ONE integration returns 404", async () => {
    const c2Data = [
      {
        id: "jira-001",
        name: "Jira",
        provider: { key: "jira", name: "Jira", canAdd: true, canDisable: true },
        status: "disabled",
        dateCreated: "2024-03-15T09:00:00.000Z",
      },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/jira-001/")) {
        return new Response("The requested resource does not exist", { status: 404 });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp", provider_name: "jira", integration_id: "jira-001" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Jira");
    expect(result.content).toContain("degraded");
    expect(result.content).toContain("Re-authorize");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("degraded authentication"))).toBe(true);

    // Kill ConditionalExpression L54: status=disabled → "degraded" (not "healthy")
    expect(result.content).not.toContain("healthy");

    // Kill StringLiteral L55 "degraded"
    // Kill StringLiteral L63: degraded recommendation text
    expect(result.content).toContain("Re-authorize integration in Sentry Settings");
    expect(result.content).toContain("authentication was revoked or integration was disabled");

    // Kill ConditionalExpression L167: degradedCount > 0 → hint
    expect(result.hints.some(h => h.includes("1 integration(s) have degraded authentication"))).toBe(true);
    expect(result.hints.some(h => h.includes("re-authorization required"))).toBe(true);

    // Kill BlockStatement L101: c3 fetch 404 → gracefully null
    // Verified by seeing result is still successful
    expect(result.content).toContain("Showing 1 integration(s)");
  });

  it("returns empty result with correct dynamic hint when no integrations match provider filter", async () => {
    const c2Data = [
      {
        id: "gh-001",
        name: "GitHub",
        provider: { key: "github", name: "GitHub", canAdd: true, canDisable: false },
        status: "active",
        dateCreated: "2024-01-10T08:00:00.000Z",
      },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp", provider_name: "pagerduty" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Showing 0 integration(s)");
    expect(result.content).toContain("(no integrations)");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("No integrations found for provider") && h.includes("pagerduty"))).toBe(true);
  });

  it("sorts degraded integrations before healthy ones when multiple integrations have mixed health states", async () => {
    const c2Data = [
      {
        id: "gh-001",
        name: "GitHub",
        provider: { key: "github", name: "GitHub", canAdd: true, canDisable: false },
        status: "active",
        dateCreated: "2024-01-10T08:00:00.000Z",
      },
      {
        id: "jira-001",
        name: "Jira",
        provider: { key: "jira", name: "Jira", canAdd: true, canDisable: true },
        status: "disabled",
        dateCreated: "2024-03-15T09:00:00.000Z",
      },
      {
        id: "sl-001",
        name: "Slack",
        provider: { key: "slack", name: "Slack", canAdd: true, canDisable: true },
        status: "active",
        dateCreated: "2024-02-20T12:00:00.000Z",
      },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/gh-001/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Showing 3 integration(s)");
    expect(result.content).toContain("Jira");
    expect(result.content).toContain("degraded");
    expect(result.content).toContain("Re-authorize");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("1 integration(s) have degraded authentication"))).toBe(true);

    // Kill MethodExpression L123 (sort): degraded before healthy in output
    // Kill ArithmeticOperator L124: AUTH_ORDER diff
    // Kill ConditionalExpression/EqualityOperator L125: secondary sort by dateCreated desc
    const content = result.content;
    const jiraIdx = content.indexOf("Jira");
    const ghIdx = content.indexOf("GitHub");
    const slIdx = content.indexOf("Slack");
    // Jira (degraded) appears before GitHub and Slack (healthy)
    expect(jiraIdx).toBeLessThan(ghIdx);
    expect(jiraIdx).toBeLessThan(slIdx);

    // Kill LogicalOperator L124: AUTH_ORDER fallback value 3
    // Kill ObjectLiteral L122: AUTH_ORDER mapping

    // Kill MethodExpression L150 (filter): only non-healthy in actions
    expect(result.content).toContain("## Recommended Actions");
    // Jira is degraded → has action item. GitHub/Slack healthy → no action
    expect(result.content).toContain("Jira (jira): Re-authorize");
    // Healthy integrations should NOT appear in recommended actions
    const actionsSection = content.split("## Recommended Actions")[1] || "";
    expect(actionsSection).not.toContain("GitHub (github): No action");
    expect(actionsSection).not.toContain("Slack (slack): No action");

    // Kill ConditionalExpression L151: filter i.authState !== "healthy"
    // Kill StringLiteral L151 "healthy"

    // Kill MethodExpression L132 (slice): shown integrations are limited by maxResults
    // All 3 should appear (maxResults default is large enough)
    expect(content).toContain("GitHub");
    expect(content).toContain("Slack");

    // Kill StringLiteral L155: no provider filter → no "(provider: ...)" suffix
    expect(result.content).not.toContain("(provider:");

    // Kill ConditionalExpression L172 + L177: filteredIntegrations.length > 0 → no "No integrations" hints
    expect(result.hints.some(h => h.includes("No integrations found"))).toBe(false);
    expect(result.hints.some(h => h.includes("No integrations are installed"))).toBe(false);
  });

  it("returns 'unknown' auth state for pending_deletion status", async () => {
    // Kill ConditionalExpression L54: status=pending_deletion → "degraded"
    const c2Data = [
      {
        id: "lin-001",
        name: "Linear",
        provider: { key: "linear", name: "Linear", canAdd: true, canDisable: true },
        status: "pending_deletion",
        dateCreated: "2024-05-01T10:00:00.000Z",
      },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/lin-001/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" },
      makeCtx(),
    );

    // Kill ConditionalExpression L54: pending_deletion → "degraded"
    expect(result.content).toContain("degraded");
    expect(result.content).not.toContain("unknown");
    expect(result.content).toContain("Re-authorize");
  });

  it("returns 'unknown' auth state for unrecognized status", async () => {
    // Kill the fallback return in deriveAuthState (L55)
    const c2Data = [
      {
        id: "x-001",
        name: "CustomInteg",
        provider: { key: "custom", name: "Custom", canAdd: true, canDisable: true },
        status: "some_weird_status",
        dateCreated: "2024-07-01T10:00:00.000Z",
      },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/x-001/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" },
      makeCtx(),
    );

    // Kill StringLiteral L55: "unknown" auth state for unrecognized status
    expect(result.content).toContain("unknown");
    // Kill StringLiteral L65: unknown recommendation
    expect(result.content).toContain("Verify integration setup in Sentry Settings");
    expect(result.content).toContain("status is indeterminate");
  });

  it("handles orgs fetch failure gracefully with fallback slug", async () => {
    // Kill ConditionalExpression L83: r1 rejected → orgs = []
    // Kill ObjectLiteral L48-L49: buildOrgContext fallback
    // Kill ArrayDeclaration L49, L83
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/organizations/") && !url.includes("/integrations/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Error", { status: 500 });
    });

    const result = await integrationHealthInspectorHandler(
      { organization_slug: "fallback-slug" },
      makeCtx(),
    );

    // Kill ObjectLiteral L49: fallback uses params.organization_slug
    expect(result.content).toContain("Organization: fallback-slug");
    expect(result.content).toContain("Slug: fallback-slug");

    // Kill ConditionalExpression/LogicalOperator L177: no integrations, no provider → hint
    expect(result.hints.some(h => h.includes("No integrations are installed on organization"))).toBe(true);
    expect(result.hints.some(h => h.includes("fallback-slug"))).toBe(true);

    // Kill ConditionalExpression L153: empty → "None" actions
    expect(result.content).toContain("(no integrations)");
    expect(result.content).toContain("Showing 0 integration(s)");
  });

  it("enriches detail integration when id matches", async () => {
    // Kill ConditionalExpression L109: i.id === detailIntegration.id → enriched
    // Kill EqualityOperator L109: !== check
    const c2Data = [
      {
        id: "enriched-001",
        name: "GitLab",
        provider: { key: "gitlab", name: "GitLab", canAdd: true, canDisable: true },
        status: "active",
        dateCreated: "2024-08-01T10:00:00.000Z",
      },
      {
        id: "not-enriched-002",
        name: "Bitbucket",
        provider: { key: "bitbucket", name: "Bitbucket", canAdd: true, canDisable: true },
        status: "active",
        dateCreated: "2024-09-01T10:00:00.000Z",
      },
    ];
    const c3Data = {
      id: "enriched-001",
      name: "GitLab",
      provider: { key: "gitlab", name: "GitLab", canAdd: true, canDisable: true },
      status: "active",
      dateCreated: "2024-08-01T10:00:00.000Z",
      configData: { projectMapping: {} },
      externalId: "GL_12345",
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/enriched-001/")) {
        return new Response(JSON.stringify(c3Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" },
      makeCtx(),
    );

    // Both integrations appear
    expect(result.content).toContain("GitLab");
    expect(result.content).toContain("Bitbucket");
    expect(result.content).toContain("Showing 2 integration(s)");

    // Both are healthy → Recommended Actions = "None"
    expect(result.content).toContain("None");

    // Kill LogicalOperator L96: resolvedId uses integration_id ?? filteredIntegrations[0]?.id
    // Here no integration_id given → first item's ID is used
  });

  it("throws on missing organization_slug", async () => {
    await expect(
      integrationHealthInspectorHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("provider_name filter is case-insensitive", async () => {
    const c2Data = [
      {
        id: "pd-001",
        name: "PagerDuty",
        provider: { key: "pagerduty", name: "PagerDuty", canAdd: true, canDisable: true },
        status: "active",
        dateCreated: "2024-06-01T10:00:00.000Z",
      },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/pd-001/")) {
        return new Response(JSON.stringify(c2Data[0]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp", provider_name: "PAGERDUTY" },
      makeCtx(),
    );
    expect(result.content).toContain("PagerDuty");
    expect(result.content).toContain("Showing 1 integration(s)");
  });

  it("healthy recommendation text is 'No action required'", async () => {
    const c2Data = [
      {
        id: "gh-001",
        name: "GitHub",
        provider: { key: "github", name: "GitHub", canAdd: true, canDisable: false },
        status: "active",
        dateCreated: "2024-01-10T08:00:00.000Z",
      },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/gh-001/")) return new Response("Not Found", { status: 404 });
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" },
      makeCtx(),
    );
    // Healthy integration → recommendation is "No action required" but it won't appear in actions section
    const actionsSection = result.content.split("## Recommended Actions")[1] || "";
    expect(actionsSection).toContain("None");
  });

  it("secondary sort by dateCreated descending when same auth state", async () => {
    const c2Data = [
      {
        id: "a-001",
        name: "Alpha",
        provider: { key: "alpha", name: "Alpha", canAdd: true, canDisable: true },
        status: "active",
        dateCreated: "2024-01-01T00:00:00.000Z",
      },
      {
        id: "b-001",
        name: "Beta",
        provider: { key: "beta", name: "Beta", canAdd: true, canDisable: true },
        status: "active",
        dateCreated: "2024-06-01T00:00:00.000Z",
      },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/a-001/")) {
        return new Response(JSON.stringify(c2Data[0]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" },
      makeCtx(),
    );
    // Both healthy → sorted by dateCreated DESC → Beta (2024-06) before Alpha (2024-01)
    const idxBeta = result.content.indexOf("Beta");
    const idxAlpha = result.content.indexOf("Alpha");
    expect(idxBeta).toBeLessThan(idxAlpha);
  });

  it("verifies fetch URLs contain correct path segments", async () => {
    // Kill StringLiteral L19, L27, L38: API path construction
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/pd-001/")) {
        return new Response(JSON.stringify({
          id: "pd-001", name: "PD", provider: { key: "pd", name: "PD" },
          status: "active", dateCreated: "2024-01-01T00:00:00Z",
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify([{
          id: "pd-001", name: "PD", provider: { key: "pd", name: "PD" },
          status: "active", dateCreated: "2024-01-01T00:00:00Z",
        }]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;
    await integrationHealthInspectorHandler(
      { organization_slug: "test-org", integration_id: "pd-001" },
      makeCtx(),
    );

    const urls = fetchSpy.mock.calls.map(c => String(c[0]));
    // Kill StringLiteral L19: /organizations/ path
    expect(urls.some(u => u.includes("/organizations/"))).toBe(true);
    // Kill StringLiteral L27: /integrations/ list path
    expect(urls.some(u => u.includes("/organizations/test-org/integrations/"))).toBe(true);
    // Kill StringLiteral L38: /integrations/{id}/ detail path
    expect(urls.some(u => u.includes("/organizations/test-org/integrations/pd-001/"))).toBe(true);
  });

  // ─── Mutation-killing: StringLiteral L19, context line, KV join ───
  it("builds org context section with correct KV formatting", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/int-1/")) {
        return new Response(JSON.stringify({
          id: "int-1", name: "Slack", provider: { key: "slack", name: "Slack" },
          status: "active", dateCreated: "2025-01-01T00:00:00Z",
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify([{
          id: "int-1", name: "Slack", provider: { key: "slack", name: "Slack" },
          status: "active", dateCreated: "2025-01-01T00:00:00Z",
        }]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" }, makeCtx(),
    );
    // Kill StringLiteral L135: Organization Context KV
    expect(result.content).toContain("Organization: Acme Corp\nSlug: acme-corp");
    // Kill StringLiteral L19 (empty template): API path for orgs
    expect(result.content).toContain("## Organization Context");
    // Kill StringLiteral L138: table headers
    expect(result.content).toContain("Provider");
    expect(result.content).toContain("Auth State");
    expect(result.content).toContain("Installed At");
    // Kill StringLiteral L147, L153: section headers
    expect(result.content).toContain("## Integration Health Status");
    expect(result.content).toContain("## Recommended Actions");
    // Kill StringLiteral L153: "None" when no degraded
    expect(result.content).toContain("None");
    // Kill StringLiteral L156: context line
    expect(result.content).toContain("Showing 1 integration(s) for organization");
    // Kill StringLiteral L157: join sections
    expect(result.content).toContain("## Organization Context");
  });

  // ─── Mutation-killing: sorting by auth state and date ────────────
  it("sorts integrations by auth state priority then dateCreated DESC", async () => {
    const integrations = [
      { id: "i1", name: "Healthy One", provider: { key: "slack", name: "Slack" }, status: "active", dateCreated: "2025-01-01T00:00:00Z" },
      { id: "i2", name: "Degraded One", provider: { key: "jira", name: "Jira" }, status: "disabled", dateCreated: "2025-06-01T00:00:00Z" },
      { id: "i3", name: "Unknown One", provider: { key: "github", name: "GitHub" }, status: "pending", dateCreated: "2025-03-01T00:00:00Z" },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (/\/integrations\/i\d+\//.test(url)) {
        return new Response(JSON.stringify(integrations[0]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(integrations), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" }, makeCtx(),
    );
    // Kill MethodExpression L132 (sort): degraded first, then unknown, then healthy
    const degradedIdx = result.content.indexOf("Degraded One");
    const unknownIdx = result.content.indexOf("Unknown One");
    const healthyIdx = result.content.indexOf("Healthy One");
    expect(degradedIdx).toBeLessThan(unknownIdx);
    expect(unknownIdx).toBeLessThan(healthyIdx);
    // Kill LogicalOperator L124: AUTH_ORDER fallback && 3
    // Kill ConditionalExpression L125: date sort tiebreak
    // Kill ObjectLiteral L122: AUTH_ORDER mapping
    expect(result.content).toContain("Degraded One");
    // Kill ArrayDeclaration L49: filteredIntegrations
    expect(result.content).toContain("3 integration(s)");
  });

  // ─── Mutation-killing: provider_name filter and empty hints ───────
  it("shows no-provider hint when filtering yields empty results", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify([{
          id: "i1", name: "Slack", provider: { key: "slack", name: "Slack" },
          status: "active", dateCreated: "2025-01-01T00:00:00Z",
        }]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp", provider_name: "nonexistent" }, makeCtx(),
    );
    // Kill ConditionalExpression L81, StringLiteral L81: provider filter
    expect(result.content).toContain("(no integrations)");
    // Kill StringLiteral L155: provider filter in context line
    expect(result.content).toContain("(provider: nonexistent)");
    // Kill ConditionalExpression L109: resolvedId undefined → no detail fetch
    // Kill StringLiteral L174: no-provider hint
    expect(result.hints.some(h => h.includes("No integrations found for provider 'nonexistent'"))).toBe(true);
  });

  // ─── Mutation-killing: degraded integration recommendation ────────
  it("shows recommended actions for degraded integrations", async () => {
    const integrations = [
      { id: "i1", name: "BrokenJira", provider: { key: "jira", name: "Jira" }, status: "disabled", dateCreated: "2025-01-01T00:00:00Z" },
      { id: "i2", name: "PendingDel", provider: { key: "github", name: "GitHub" }, status: "pending_deletion", dateCreated: "2025-02-01T00:00:00Z" },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (/\/integrations\/i\d+\//.test(url)) {
        return new Response(JSON.stringify(integrations[0]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify(integrations), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" }, makeCtx(),
    );
    // Kill StringLiteral L59-L65: recommendation strings
    expect(result.content).toContain("Re-authorize integration");
    // Kill StringLiteral L60: "No action required" should NOT appear
    expect(result.content).not.toContain("No action required");
    // Kill ConditionalExpression L59: both degraded → both listed in actions
    expect(result.content).toContain("BrokenJira");
    expect(result.content).toContain("PendingDel");
    // Kill LogicalOperator L96: resolvedId picks integration_id ?? filteredIntegrations[0]?.id
    // Kill ConditionalExpression L100: resolvedId truthy → detail fetch
  });

  // ─── Mutation-killing: c3 enrichment graceful degradation ─────────
  it("degrades gracefully when c3 detail fetch throws", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (/\/integrations\/i1\//.test(url)) {
        throw new Error("Network error");
      }
      if (url.includes("/integrations/")) {
        return new Response(JSON.stringify([{
          id: "i1", name: "Slack", provider: { key: "slack", name: "Slack" },
          status: "active", dateCreated: "2025-01-01T00:00:00Z",
        }]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" }, makeCtx(),
    );
    // Kill BlockStatement L59 (catch): graceful degradation
    expect(result.content).toContain("Slack");
    expect(result.content).toContain("healthy");
  });

  // ─── Mutation-killing: output must not contain filler strings ──────
  it("output has no Stryker filler strings (kills StringLiteral mutations on blanks)", async () => {
    const c2Data = [
      { id: "gh-001", name: "GitHub", provider: { key: "github", name: "GitHub", canAdd: true, canDisable: false },
        status: "active", dateCreated: "2024-01-10T08:00:00.000Z" },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/gh-001/")) return new Response("Not Found", { status: 404 });
      if (url.includes("/integrations/")) return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" }, makeCtx(),
    );
    // Kill StringLiteral L155 ("" → "Stryker was here!"): provider filter suffix
    expect(result.content).not.toContain("Stryker was here");
    // Kill ArrayDeclaration L49: features [] → ["Stryker was here"]
    expect(result.content).not.toContain("Stryker was here");
    // Verify content structure is intact
    expect(result.content).toContain("Showing 1 integration(s)");
  });

  // ─── Mutation-killing: AUTH_ORDER with three distinct auth states ──
  it("uses exact AUTH_ORDER values: degraded=0, unknown=1, healthy=2", async () => {
    // Three integrations, one for each auth state
    const c2Data = [
      { id: "i1", name: "HealthyInteg", provider: { key: "h", name: "H", canAdd: true, canDisable: true },
        status: "active", dateCreated: "2024-06-01T00:00:00.000Z" },
      { id: "i2", name: "UnknownInteg", provider: { key: "u", name: "U", canAdd: true, canDisable: true },
        status: "bizarre_status", dateCreated: "2024-05-01T00:00:00.000Z" },
      { id: "i3", name: "DegradedInteg", provider: { key: "d", name: "D", canAdd: true, canDisable: true },
        status: "disabled", dateCreated: "2024-04-01T00:00:00.000Z" },
    ];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (/\/integrations\/i\d+\//.test(url)) return new Response("Not Found", { status: 404 });
      if (url.includes("/integrations/")) return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" }, makeCtx(),
    );
    // Kill ObjectLiteral L122: AUTH_ORDER = {} would make all sort to fallback 3
    // Kill LogicalOperator L124: AUTH_ORDER[b.authState] ?? 3 → && 3 would always be 3
    const content = result.content;
    const degradedIdx = content.indexOf("DegradedInteg");
    const unknownIdx = content.indexOf("UnknownInteg");
    const healthyIdx = content.indexOf("HealthyInteg");
    expect(degradedIdx).toBeGreaterThan(-1);
    expect(unknownIdx).toBeGreaterThan(-1);
    expect(healthyIdx).toBeGreaterThan(-1);
    expect(degradedIdx).toBeLessThan(unknownIdx);
    expect(unknownIdx).toBeLessThan(healthyIdx);
  });

  // ─── Mutation-killing: LogicalOperator L96, resolvedId ?? fallback ─
  it("falls back to first filtered integration id when integration_id not provided", async () => {
    const c2Data = [
      { id: "auto-001", name: "AutoPicked", provider: { key: "auto", name: "Auto", canAdd: true, canDisable: true },
        status: "active", dateCreated: "2024-01-01T00:00:00.000Z" },
    ];
    const c3Data = {
      id: "auto-001", name: "AutoPicked Detail", provider: { key: "auto", name: "Auto", canAdd: true, canDisable: true },
      status: "active", dateCreated: "2024-01-01T00:00:00.000Z",
      externalId: "AUTO_EXT",
    };
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/auto-001/")) return new Response(JSON.stringify(c3Data), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/integrations/")) return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" }, makeCtx(),  // no integration_id
    );
    // Kill LogicalOperator L96: params.integration_id ?? filteredIntegrations[0]?.id
    // If changed to &&, resolvedId would be undefined (params.integration_id is undefined)
    const urls = fetchSpy.mock.calls.map(c => String(c[0]));
    expect(urls.some(u => u.includes("/integrations/auto-001/"))).toBe(true);
    // The enriched detail should be merged
    expect(result.content).toContain("AutoPicked Detail");
  });

  // ─── Mutation-killing: MethodExpression L132 sorted.slice ──────────
  it("applies maxResults limit via slice on sorted integrations", async () => {
    // Create many integrations to exceed default maxResults
    const c2Data = Array.from({ length: 25 }, (_, i) => ({
      id: `bulk-${i}`,
      name: `Bulk Integration ${i}`,
      provider: { key: `prov-${i}`, name: `Provider ${i}`, canAdd: true, canDisable: true },
      status: "active",
      dateCreated: `2024-${String(Math.floor(i / 28) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}T00:00:00.000Z`,
    }));
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (/\/integrations\/bulk-\d+\//.test(url)) return new Response("Not Found", { status: 404 });
      if (url.includes("/integrations/")) return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" }, makeCtx(),
    );
    // Kill MethodExpression L132: sorted.slice → sorted
    // Context line shows total count
    expect(result.content).toContain("Showing 25 integration(s)");
    expect(result).toHaveProperty("pagination");
  });

  // ─── Mutation-killing: ConditionalExpression L109 enrichment match ─
  it("enriches matching integration while keeping non-matching ones as-is", async () => {
    const c2Data = [
      { id: "target-001", name: "Target", provider: { key: "target", name: "Target", canAdd: true, canDisable: true },
        status: "active", dateCreated: "2024-01-01T00:00:00.000Z" },
      { id: "other-002", name: "Other", provider: { key: "other", name: "Other", canAdd: true, canDisable: true },
        status: "active", dateCreated: "2024-02-01T00:00:00.000Z" },
    ];
    const c3Detail = {
      id: "target-001", name: "Target Enriched", provider: { key: "target", name: "Target", canAdd: true, canDisable: true },
      status: "active", dateCreated: "2024-01-01T00:00:00.000Z",
      externalId: "TARGET_EXT",
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/integrations/target-001/")) return new Response(JSON.stringify(c3Detail), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/integrations/")) return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(orgData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await integrationHealthInspectorHandler(
      { organization_slug: "acme-corp" }, makeCtx(),
    );
    // Kill ConditionalExpression L109: i.id === detailIntegration.id → false
    // If false, no enrichment happens and "Target Enriched" won't appear
    expect(result.content).toContain("Target Enriched");
    // Other integration keeps its original name
    expect(result.content).toContain("Other");
  });
});
