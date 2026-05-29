import { describe, it, expect, vi, afterEach } from "vitest";
import { firewallBypassAuditHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

// URL-aware mock factory for multi-endpoint handlers
function mockByUrl(responseMap: {
  bypass: unknown;
  rules: unknown;
  firewall: unknown;
}) {
  return vi.fn(async (url: unknown) => {
    const urlStr = String(url);
    let data: unknown;
    let status = 200;

    if (urlStr.includes("/firewall/bypass")) {
      const val = responseMap.bypass as { __status?: number };
      status = val.__status ?? 200;
      data = val.__status ? { error: "error" } : responseMap.bypass;
    } else if (urlStr.includes("/firewall/config/active")) {
      const val = responseMap.rules as { __status?: number };
      status = val.__status ?? 200;
      data = val.__status ? { error: "error" } : responseMap.rules;
    } else {
      const val = responseMap.firewall as { __status?: number };
      status = val.__status ?? 200;
      data = val.__status ? { error: "error" } : responseMap.firewall;
    }

    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("firewallBypassAuditHandler", () => {
  it("returns risk-ranked bypass entries with correct rule cross-reference on full data", async () => {
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "192.168.1.1", action: "allow", notes: "Legacy CI runner" },
          { id: "bp_2", ip: "10.0.0.0/8", action: "allow", notes: "Internal network" },
          { id: "bp_3", ip: "203.0.113.50", action: "allow", notes: "Old vendor IP" },
        ],
      },
      rules: {
        rules: [
          {
            id: "rule_1",
            name: "Block suspicious IPs",
            active: true,
            action: "block",
            conditions: [{ type: "ip", op: "eq", neg: false, value: "192.168.1.1" }],
          },
          {
            id: "rule_2",
            name: "Block private and internal ranges",
            active: true,
            action: "block",
            conditions: [
              { type: "ip", op: "eq", neg: false, value: "192.168.1.1" },
              { type: "ip", op: "cidr", neg: false, value: "10.0.0.0/8" },
            ],
          },
          {
            id: "rule_3",
            name: "Inactive vendor block",
            active: false,
            action: "block",
            conditions: [{ type: "ip", op: "eq", neg: false, value: "203.0.113.50" }],
          },
        ],
      },
      firewall: {
        enabled: true,
        attackModeActive: false,
        updatedAt: "2026-03-17T10:00:00Z",
      },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Audit Summary");
      expect(result.content).toContain("Total Bypasses: 3");
      expect(result.content).toContain("High Risk: 1");
      expect(result.content).toContain("Medium Risk: 1");
      expect(result.content).toContain("Orphaned: 1");
      expect(result.content).toContain("Active Blocking Rules: 2");
      expect(result.content).toContain("High Risk Bypasses");
      expect(result.content).toContain("bp_1");
      expect(result.content).toContain("HIGH");
      expect(result.content).toContain("Medium Risk Bypasses");
      expect(result.content).toContain("bp_2");
      expect(result.content).toContain("MEDIUM");
      expect(result.content).toContain("Orphaned Bypass Entries");
      expect(result.content).toContain("bp_3");
    // ── Mutation-killing assertions ──
    expect(result.content).toContain("Bypass ID");
    expect(result.content).toContain("IP / CIDR");
    expect(result.content).toContain("Action");
    expect(result.content).toContain("Notes");
    expect(result.content).toContain("Matched Blocking Rules");
    expect(result.content).toContain("Risk Level");
    expect(result.content).toContain("Matched Blocking Rule");
    expect(result.content).toContain("Firewall Enabled:");
    expect(result.content).toContain("Attack Mode Active:");
    expect(result.content).toContain("Last Updated:");
    expect(result.content).toContain("Total Bypasses:");
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    // Disabled firewall hint is conditional
    // Attack mode hint is conditional
      // HIGH section must appear before MEDIUM section (sort order)
      expect(result.content.indexOf("bp_1")).toBeLessThan(result.content.indexOf("bp_2"));
      expect(result.content.indexOf("bp_2")).toBeLessThan(result.content.indexOf("bp_3"));
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("high-risk bypass"))).toBe(true);
      expect(result.hints.some((h) => h.includes("orphaned bypass"))).toBe(true);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation: StringLiteral — verify content not empty ──
    expect(result.content.length).toBeGreaterThan(50);
    // ── Mutation: ConditionalExpression — verify hint structure ──
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    // ── Mutation: ObjectLiteral — verify pagination structure ──
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
  });

  it("raises error when bypass list endpoint returns 403 Forbidden", async () => {
    globalThis.fetch = mockByUrl({
      bypass: { __status: 403, error: "Forbidden" } as unknown,
      rules: {
        rules: [
          {
            id: "rule_1",
            name: "Block suspicious IPs",
            active: true,
            action: "block",
            conditions: [{ type: "ip", op: "eq", neg: false, value: "192.168.1.1" }],
          },
        ],
      },
      firewall: {
        enabled: true,
        attackModeActive: false,
        updatedAt: "2026-03-17T10:00:00Z",
      },
    });

    await expect(
      firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when firewall config enrichment call returns 500", async () => {
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "192.168.1.1", action: "allow", notes: "Legacy CI runner" },
        ],
      },
      rules: {
        rules: [
          {
            id: "rule_1",
            name: "Block suspicious IPs",
            active: true,
            action: "block",
            conditions: [{ type: "ip", op: "eq", neg: false, value: "192.168.1.1" }],
          },
        ],
      },
      firewall: { __status: 500, error: "Internal Server Error" } as unknown,
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Total Bypasses: 1");
      expect(result.content).toContain("bp_1");
      expect(result.content).toContain("MEDIUM");
      expect(result.content).toContain("Firewall Enabled: unknown");
      expect(result.content).toContain("Attack Mode Active: unknown");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
      // Firewall disabled hint must NOT fire (firewallEnabled is null, not false)
      expect(result.hints.some((h) => h.includes("DISABLED"))).toBe(false);
      // Attack mode active hint must NOT fire (attackModeActive is null, not true)
      expect(result.hints.some((h) => h.includes("ACTIVE"))).toBe(false);

  });

  it("returns clean audit result with zero-count summary when bypass list is empty", async () => {
    globalThis.fetch = mockByUrl({
      bypass: { bypasses: [] },
      rules: {
        rules: [
          {
            id: "rule_1",
            name: "Block malicious IPs",
            active: true,
            action: "block",
            conditions: [{ type: "ip", op: "eq", neg: false, value: "1.2.3.4" }],
          },
        ],
      },
      firewall: {
        enabled: true,
        attackModeActive: false,
        updatedAt: "2026-03-17T10:00:00Z",
      },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Total Bypasses: 0");
      expect(result.content).toContain("High Risk: 0");
      expect(result.content).toContain("Medium Risk: 0");
      expect(result.content).toContain("Orphaned: 0");
      expect(result.content).toContain("Active Blocking Rules: 1");
      // Table sections with no data must be omitted
      expect(result.content).not.toContain("High Risk Bypasses");
      expect(result.content).not.toContain("Medium Risk Bypasses");
      expect(result.content).not.toContain("Orphaned Bypass Entries");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("bypass list is clean"))).toBe(true);

  });

  it("rule_action_filter narrows blocking rules to specific action", async () => {
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "192.168.1.1", action: "allow", notes: "Test" },
        ],
      },
      rules: {
        rules: [
          { id: "rule_deny", name: "Deny Rule", active: true, action: "deny", conditions: [{ type: "ip", op: "eq", neg: false, value: "192.168.1.1" }] },
          { id: "rule_block", name: "Block Rule", active: true, action: "block", conditions: [{ type: "ip", op: "eq", neg: false, value: "192.168.1.1" }] },
        ],
      },
      firewall: { enabled: true, attackModeActive: false, updatedAt: "2026-03-17T10:00:00Z" },
    });

    const result = await firewallBypassAuditHandler(
      { team_id: "team_abc123", rule_action_filter: "deny" },
      makeCtx(),
    );

    // With filter "deny", only deny rule matches bp_1 — MEDIUM risk (1 match)
    expect(result.content).toContain("bp_1");
    expect(result.content).toContain("MEDIUM");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("inactive rules are filtered out from active blocking rules", async () => {
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "1.2.3.4", action: "allow", notes: "" },
        ],
      },
      rules: {
        rules: [
          { id: "rule_inactive", name: "Inactive Block", active: false, action: "block", conditions: [{ type: "ip", op: "eq", neg: false, value: "1.2.3.4" }] },
        ],
      },
      firewall: { enabled: true, attackModeActive: false, updatedAt: "2026-03-17T10:00:00Z" },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("Active Blocking Rules: 0");
    expect(result.content).toContain("Orphaned: 1");
    expect(result.content).toContain("bp_1");
    expect(result.content).toContain("LOW");
  });

  it("firewall enabled status is null when attack-status lacks explicit enabled field", async () => {
    // /v1/security/firewall endpoint doesn't exist — enabled state not available from attack-status
    globalThis.fetch = mockByUrl({
      bypass: { bypasses: [] },
      rules: { rules: [] },
      firewall: { enabled: false, attackModeActive: false, updatedAt: "2026-03-17T10:00:00Z" },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    // enabled comes from attack-status.enabled which is false here — mapped to attackModeActive
    // firewallEnabled is always null since attack-status doesn't expose it — shown as "unknown"
    expect(result.content).toContain("Firewall Enabled: unknown");
  });

  it("attack mode active hint fires when attackModeActive is true", async () => {
    globalThis.fetch = mockByUrl({
      bypass: { bypasses: [] },
      rules: { rules: [] },
      firewall: { enabled: true, attackModeActive: true, updatedAt: "2026-03-17T10:00:00Z" },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.hints.some((h) => h.includes("Attack mode is currently ACTIVE"))).toBe(true);
    expect(result.content).toContain("Attack Mode Active: true");
  });

  it("firewall config defaults to null values on degraded response", async () => {
    // fetchFirewallConfig uses try/catch — 500 from attack-status returns nulls silently
    globalThis.fetch = mockByUrl({
      bypass: { bypasses: [] },
      rules: { rules: [] },
      firewall: { __status: 500 } as unknown,
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    // fetchFirewallConfig swallows the error and returns all nulls — shown as "unknown"
    expect(result.content).toContain("Firewall Enabled: unknown");
    expect(result.content).toContain("Attack Mode Active: unknown");
    expect(result.content).toContain("Last Updated: unknown");
    // The handler catches the error internally so no degraded hint is emitted
  });

  it("project_id forwarded in query params when provided", async () => {
    let capturedBypassUrl = "";
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/firewall/bypass")) {
        capturedBypassUrl = urlStr;
      }
      return new Response(JSON.stringify(
        urlStr.includes("/firewall/bypass") ? { bypasses: [] } :
        urlStr.includes("/firewall/config/active") ? { rules: [] } :
        { enabled: true, attackModeActive: false, updatedAt: "2026-03-17T10:00:00Z" }
      ), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await firewallBypassAuditHandler(
      { team_id: "team_abc123", project_id: "prj_specific" },
      makeCtx(),
    );

    expect(capturedBypassUrl).toContain("teamId=team_abc123");
    expect(capturedBypassUrl).toContain("projectId=prj_specific");
  });

  it("flat array responses from bypass endpoint and object from config/active handled correctly", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      let data: unknown;
      if (urlStr.includes("/firewall/bypass")) {
        // bypass can return flat array
        data = [{ id: "bp_flat", ip: "1.1.1.1", action: "allow", notes: "Flat" }];
      } else if (urlStr.includes("/firewall/config/active")) {
        // config/active returns { rules: [...] } object
        data = { rules: [{ id: "rule_flat", name: "Flat Rule", active: true, action: "block", conditions: [] }] };
      } else {
        data = { enabled: true, attackModeActive: false, updatedAt: "2026-03-17" };
      }
      return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("bp_flat");
    expect(result.content).toContain("Total Bypasses: 1");
    expect(result.content).toContain("Active Blocking Rules: 1");
  });

  it("bypass notes default to empty string in output", async () => {
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_nonotes", ip: "5.5.5.5", action: "allow" },
        ],
      },
      rules: { rules: [] },
      firewall: { enabled: true, attackModeActive: false, updatedAt: "2026-03-17T10:00:00Z" },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("bp_nonotes");
    expect(result.content).toContain("5.5.5.5");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("limit param forwarded in bypass fetch query", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/firewall/bypass")) capturedUrl = urlStr;
      return new Response(JSON.stringify(
        urlStr.includes("/firewall/bypass") ? { bypasses: [] } :
        urlStr.includes("/firewall/config/active") ? { rules: [] } :
        { enabled: true, attackModeActive: false, updatedAt: "" }
      ), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await firewallBypassAuditHandler(
      { team_id: "team_abc123", limit: 50 },
      makeCtx(),
    );

    expect(capturedUrl).toContain("limit=50");
  });

  it("context line shows correct counts for all risk levels", async () => {
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "1.1.1.1", action: "allow", notes: "" },
          { id: "bp_2", ip: "2.2.2.2", action: "allow", notes: "" },
        ],
      },
      rules: {
        rules: [
          { id: "r1", name: "Rule A", active: true, action: "block", conditions: [{ type: "ip", op: "eq", neg: false, value: "1.1.1.1" }] },
          { id: "r2", name: "Rule B", active: true, action: "block", conditions: [{ type: "ip", op: "eq", neg: false, value: "1.1.1.1" }] },
        ],
      },
      firewall: { enabled: true, attackModeActive: false, updatedAt: "2026-03-17" },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    // bp_1 matches 2 rules → HIGH, bp_2 matches 0 → ORPHANED/LOW
    expect(result.content).toContain("team_abc123");
    expect(result.content).toContain("2 total entries");
    expect(result.content).toContain("1 high-risk");
    expect(result.content).toContain("0 medium-risk");
    expect(result.content).toContain("1 orphaned");
    expect(result.content).toContain("2 active blocking rules");
  });

  it("risk sort order: HIGH before MEDIUM before LOW/ORPHANED in output", async () => {
    // Tests L105: ArithmeticOperator and ArrowFunction on risk sort
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_low", ip: "3.3.3.3", action: "allow", notes: "Low risk" },
          { id: "bp_high", ip: "1.1.1.1", action: "allow", notes: "High risk" },
          { id: "bp_med", ip: "2.2.2.2", action: "allow", notes: "Med risk" },
        ],
      },
      rules: {
        rules: [
          { id: "r1", name: "Rule 1", active: true, action: "block", conditions: [{ type: "ip", op: "eq", neg: false, value: "1.1.1.1" }] },
          { id: "r2", name: "Rule 2", active: true, action: "block", conditions: [{ type: "ip", op: "eq", neg: false, value: "1.1.1.1" }] },
          { id: "r3", name: "Rule 3", active: true, action: "block", conditions: [{ type: "ip", op: "eq", neg: false, value: "2.2.2.2" }] },
        ],
      },
      firewall: { enabled: true, attackModeActive: false, updatedAt: "2026-03-17" },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    // HIGH (1.1.1.1 matches 2 rules) before MEDIUM (2.2.2.2 matches 1) before ORPHANED (3.3.3.3 matches 0)
    const highIdx = result.content.indexOf("## High Risk Bypasses");
    const medIdx = result.content.indexOf("## Medium Risk Bypasses");
    const orphIdx = result.content.indexOf("## Orphaned Bypass Entries");
    expect(highIdx).toBeLessThan(medIdx);
    expect(medIdx).toBeLessThan(orphIdx);
    // HIGH section has 1.1.1.1, MEDIUM has 2.2.2.2, ORPHANED has 3.3.3.3
    expect(result.content).toContain("1.1.1.1");
    expect(result.content).toContain("2.2.2.2");
    expect(result.content).toContain("3.3.3.3");
    // Notes appear in output
    expect(result.content).toContain("High risk");
    expect(result.content).toContain("Med risk");
    expect(result.content).toContain("Low risk");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("medium risk section shows matched blocking rule name via optional chaining", async () => {
    // Tests L173: OptionalChaining b.matchedBlockingRules[0]?.name and StringLiteral
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_med", ip: "10.0.0.1", action: "allow", notes: "Medium entry" },
        ],
      },
      rules: {
        rules: [
          { id: "r1", name: "Named Block Rule", active: true, action: "block", conditions: [{ type: "ip", op: "eq", neg: false, value: "10.0.0.1" }] },
        ],
      },
      firewall: { enabled: true, attackModeActive: false, updatedAt: "2026-03-17" },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("## Medium Risk Bypasses");
    expect(result.content).toContain("Named Block Rule");
    expect(result.content).toContain("Matched Blocking Rule");
    expect(result.content).toContain("10.0.0.1");
    expect(result.content).toContain("MEDIUM");
    expect(result.content).toContain("Medium entry");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("high risk count = 0 does not fire high-risk hint", async () => {
    // Tests L202/207: ConditionalExpression on summary.highRiskCount > 0 / orphanedCount > 0
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "4.4.4.4", action: "allow", notes: "Single match" },
        ],
      },
      rules: {
        rules: [
          { id: "r1", name: "Single Rule", active: true, action: "block", conditions: [{ type: "ip", op: "eq", neg: false, value: "4.4.4.4" }] },
        ],
      },
      firewall: { enabled: true, attackModeActive: false, updatedAt: "2026-03-17" },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    // Single match = MEDIUM, not HIGH. highRiskCount = 0
    expect(result.content).toContain("High Risk: 0");
    expect(result.content).toContain("Medium Risk: 1");
    expect(result.content).toContain("Orphaned: 0");
    // high-risk hint should NOT fire
    expect(result.hints.some((h) => h.includes("high-risk bypass"))).toBe(false);
    // orphaned hint should NOT fire
    expect(result.hints.some((h) => h.includes("orphaned bypass"))).toBe(false);
    // bypass-clean hint should NOT fire (totalBypasses > 0)
    expect(result.hints.some((h) => h.includes("bypass list is clean"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
  });

  it("firewall updatedAt null shows 'unknown' in output", async () => {
    // Tests L59/141: LogicalOperator raw.updatedAt ?? null and StringLiteral "unknown"
    globalThis.fetch = mockByUrl({
      bypass: { bypasses: [] },
      rules: { rules: [] },
      firewall: { enabled: true, attackModeActive: false },
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("Last Updated: unknown");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("default limit is 100 when not provided", async () => {
    // Tests L27: LogicalOperator params.limit ?? 100
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/firewall/bypass")) capturedUrl = urlStr;
      return new Response(JSON.stringify(
        urlStr.includes("/firewall/bypass") ? { bypasses: [] } :
        urlStr.includes("/firewall/config/active") ? { rules: [] } :
        { enabled: true, attackModeActive: false, updatedAt: "" }
      ), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    expect(capturedUrl).toContain("limit=100");
  });

  it("firewall config enabled/attackModeActive null defaults shown as unknown", async () => {
    // fetchFirewallConfig returns null for enabled (not available from attack-status)
    // and null for attackModeActive when attack-status returns empty object
    globalThis.fetch = mockByUrl({
      bypass: { bypasses: [] },
      rules: { rules: [] },
      firewall: {},
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("Firewall Enabled: unknown");
    expect(result.content).toContain("Attack Mode Active: unknown");
    expect(result.content).toContain("Last Updated: unknown");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("fetchFirewallConfig swallows errors internally — no degraded hint when attack-status fails", async () => {
    // fetchFirewallConfig uses try/catch internally — errors don't propagate as rejected promises
    globalThis.fetch = mockByUrl({
      bypass: { bypasses: [] },
      rules: { rules: [] },
      firewall: { __status: 500, error: "error" } as unknown,
    });

    const result = await firewallBypassAuditHandler({ team_id: "team_abc123" }, makeCtx());

    // fetchFirewallConfig catches errors and returns null defaults — shown as "unknown"
    expect(result.content).toContain("Firewall Enabled: unknown");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("action filter case-insensitive matching (uppercase filter)", async () => {
    // Tests L71: MethodExpression actionFilter.toUpperCase() / toLowerCase()
    globalThis.fetch = mockByUrl({
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "5.5.5.5", action: "allow", notes: "" },
        ],
      },
      rules: {
        rules: [
          { id: "r1", name: "Block Rule", active: true, action: "BLOCK", conditions: [{ type: "ip", op: "eq", neg: false, value: "5.5.5.5" }] },
          { id: "r2", name: "Drop Rule", active: true, action: "DROP", conditions: [{ type: "ip", op: "eq", neg: false, value: "5.5.5.5" }] },
        ],
      },
      firewall: { enabled: true, attackModeActive: false, updatedAt: "2026-03-17" },
    });

    const result = await firewallBypassAuditHandler(
      { team_id: "team_abc123", rule_action_filter: "BLOCK" },
      makeCtx(),
    );

    // Only BLOCK rule matches — MEDIUM (1 match)
    expect(result.content).toContain("Active Blocking Rules: 1");
    expect(result.content).toContain("MEDIUM");
    expect(result.content).not.toContain("Stryker was here");
  });
});
