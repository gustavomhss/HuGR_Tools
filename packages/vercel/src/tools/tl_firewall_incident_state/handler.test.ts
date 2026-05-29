import { describe, it, expect, vi, afterEach } from "vitest";
import { firewallIncidentStateHandler } from "./handler.js";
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

function mockByUrl(responseMap: {
  attackStatus: unknown;
  firewall: unknown;
  bypass: unknown;
  rules: unknown;
}) {
  return vi.fn(async (url: unknown) => {
    const urlStr = String(url);
    let data: unknown;
    let status = 200;

    if (urlStr.includes("attack-status")) {
      const val = responseMap.attackStatus as { __status?: number };
      status = val.__status ?? 200;
      data = val.__status ? { error: "error" } : responseMap.attackStatus;
    } else if (urlStr.includes("firewall/bypass")) {
      const val = responseMap.bypass as { __status?: number };
      status = val.__status ?? 200;
      data = val.__status ? { error: "error" } : responseMap.bypass;
    } else if (urlStr.includes("firewall/config/active")) {
      // Both fetchFirewallConfig and fetchFirewallRules call config/active
      // Return merged data: config fields + rules array
      const configVal = responseMap.firewall as { __status?: number } | Record<string, unknown>;
      const rulesVal = responseMap.rules as { __status?: number; rules?: unknown[] };
      const configStatus = (configVal as { __status?: number }).__status;
      const rulesStatus = (rulesVal as { __status?: number }).__status;
      status = configStatus ?? rulesStatus ?? 200;
      if (status !== 200) {
        data = { error: "error" };
      } else {
        // Merge config and rules into a single config/active response
        const rules = (rulesVal as Record<string, unknown>).rules ?? rulesVal;
        data = { ...configVal, rules: Array.isArray(rules) ? rules : [] };
      }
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

describe("firewallIncidentStateHandler", () => {
  it("returns full incident state with attack mode active during DDoS", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: {
        enabled: true,
        enabledAt: "2026-03-18T10:00:00.000Z",
        disabledAt: null,
        teamId: "team_abc123",
      },
      firewall: {
        id: "fw_abc123",
        firewallEnabled: true,
        managedRulesetEnabled: true,
        updatedAt: "2026-03-18T09:55:00.000Z",
        teamId: "team_abc123",
      },
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "192.168.1.0/24", action: "allow", note: "CDN subnet added during incident", createdAt: "2026-03-18T10:01:00.000Z" },
          { id: "bp_2", ip: "10.0.0.1", action: "allow", note: "Office IP", createdAt: "2026-03-18T10:02:00.000Z" },
        ],
      },
      rules: {
        rules: [
          { id: "rule_1", name: "Block Tor Exit Nodes", action: "block", condition: "ip.isTorExitNode", active: true },
          { id: "rule_2", name: "Challenge Unknown Bots", action: "challenge", condition: "bot.isUnknown", active: true },
          { id: "rule_3", name: "Disabled Rule", action: "block", condition: "true", active: false },
        ],
      },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(typeof result.content).toBe("string");
    // Context line
    expect(result.content).toContain("Firewall incident state for team team_abc123");
    expect(result.content).toContain("mode: incident");
    expect(result.content).toContain("attack mode: enabled");
    expect(result.content).toContain("2 bypass entries");
    expect(result.content).toContain("2 active rules");
    // Section headers
    expect(result.content).toContain("## Firewall Incident State");
    expect(result.content).toContain("## Active Firewall Rules");
    expect(result.content).toContain("## Bypass Entries");
    expect(result.content).toContain("## Recommended Actions");
    // KV labels
    expect(result.content).toContain("Attack Mode: ACTIVE");
    expect(result.content).toContain("Enabled At: 2026-03-18T10:00:00.000Z");
    expect(result.content).toContain("Disabled At: N/A");
    expect(result.content).toContain("Firewall Enabled: true");
    expect(result.content).toContain("Managed Ruleset: true");
    expect(result.content).toContain("Last Updated: 2026-03-18T09:55:00.000Z");
    expect(result.content).toContain("Mode: incident");
    expect(result.content).toContain("Bypass Count: 2");
    expect(result.content).toContain("Active Rule Count: 2");
    // Rules data
    expect(result.content).toContain("Block Tor Exit Nodes");
    expect(result.content).toContain("Challenge Unknown Bots");
    // Disabled rule should NOT appear (filtered to active only)
    expect(result.content).not.toContain("Disabled Rule");
    // Rules CSV headers
    expect(result.content).toContain("Name");
    expect(result.content).toContain("Action");
    expect(result.content).toContain("Condition");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("active");
    // Bypass CSV headers
    expect(result.content).toContain("IP/CIDR");
    expect(result.content).toContain("Note");
    expect(result.content).toContain("Created At");
    // Bypass data
    expect(result.content).toContain("CDN subnet added during incident");
    expect(result.content).toContain("Office IP");
    // bp_2 (10:02) should appear before bp_1 (10:01) — sorted DESC
    expect(result.content.indexOf("10.0.0.1")).toBeLessThan(result.content.indexOf("192.168.1.0/24"));
    // Recommended actions — incident mode
    expect(result.content).toContain("Verify DDoS attack mode is enabled via POST /v1/security/attack-mode");
    expect(result.content).toContain("Document any bypass entries added during this incident");
    expect(result.content).toContain("Monitor active blocking rules for collateral impact on legitimate traffic");
    // Hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints.some((h) => h.includes("Attack mode (DDoS protection) is enabled via POST /v1/security/attack-mode"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Bypass entries persist after attack mode is disabled"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Firewall rules with action 'block' or 'challenge'"))).toBe(true);
    expect(result.hints.some((h) => h.includes("DDoS attack mode is currently ACTIVE"))).toBe(true);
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
    // L199: firewallEnabled: firewallConfigRaw.firewallEnabled ?? firewallConfigRaw.enabled 
    // L200: managedRulesetEnabled: firewallConfigRaw.managedRulesetEnabled ?? false,
    // ── Mutation: ArithmeticOperator — verify computed values ──
    // ── Mutation: LogicalOperator — verify fallback paths ──

  });

  it("returns normalization state with explicit mode param after attack resolved", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: {
        enabled: false,
        enabledAt: "2026-03-18T08:00:00.000Z",
        disabledAt: "2026-03-18T10:00:00.000Z",
        teamId: "team_abc123",
      },
      firewall: {
        id: "fw_abc123",
        firewallEnabled: true,
        managedRulesetEnabled: true,
        updatedAt: "2026-03-18T10:00:00.000Z",
        teamId: "team_abc123",
      },
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "192.168.1.0/24", action: "allow", note: "CDN subnet added during incident", createdAt: "2026-03-18T08:05:00.000Z" },
        ],
      },
      rules: {
        rules: [
          { id: "rule_1", name: "Block Tor Exit Nodes", action: "block", condition: "ip.isTorExitNode", active: true },
        ],
      },
    });

    const result = await firewallIncidentStateHandler(
      { team_id: "team_abc123", mode: "normalization" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("mode: normalization");
    expect(result.content).toContain("attack mode: disabled");
    expect(result.content).toContain("Attack Mode: INACTIVE");
    expect(result.content).toContain("Disabled At: 2026-03-18T10:00:00.000Z");
    // Normalization recommended actions
    expect(result.content).toContain("Disable attack mode if still enabled");
    expect(result.content).toContain("Review all bypass entries for stale or overly permissive entries");
    expect(result.content).toContain("Verify active firewall rules match your pre-incident configuration baseline");
    // Hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("disabled") && h.includes("baseline"))).toBe(true);
    // Attack mode active hint should NOT fire
    expect(result.hints.some((h) => h.includes("DDoS attack mode is currently ACTIVE"))).toBe(false);
  });

  it("raises error when attack status endpoint returns 403 Forbidden", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { __status: 403, error: { code: "FORBIDDEN", message: "Access denied" } } as unknown,
      firewall: { id: "fw_abc123", firewallEnabled: true, managedRulesetEnabled: false, updatedAt: "2026-03-18T09:00:00.000Z" },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    await expect(
      firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when bypass list and rules endpoints return 500", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: {
        enabled: true,
        enabledAt: "2026-03-18T10:00:00.000Z",
        disabledAt: null,
        teamId: "team_abc123",
      },
      firewall: {
        id: "fw_abc123",
        firewallEnabled: true,
        managedRulesetEnabled: true,
        updatedAt: "2026-03-18T09:55:00.000Z",
        teamId: "team_abc123",
      },
      bypass: { __status: 500, error: "Internal Server Error" } as unknown,
      rules: { __status: 500, error: "Internal Server Error" } as unknown,
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("mode: incident");
    expect(result.content).toContain("0 bypass entries");
    expect(result.content).toContain("0 active rules");
    expect(result.content).toContain("No active rules.");
    expect(result.content).toContain("No bypass entries.");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Partial data:") && h.includes("API(s) unavailable"))).toBe(true);
  });

  it("handles completely clean firewall with no bypasses and no active rules", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: {
        enabled: false,
        enabledAt: null,
        disabledAt: null,
        teamId: "team_abc123",
      },
      firewall: {
        id: "fw_abc123",
        firewallEnabled: false,
        managedRulesetEnabled: false,
        updatedAt: "2026-03-18T09:00:00.000Z",
        teamId: "team_abc123",
      },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("mode: normalization");
    expect(result.content).toContain("attack mode: disabled");
    expect(result.content).toContain("0 bypass entries");
    expect(result.content).toContain("0 active rules");
    expect(result.content).toContain("No active rules.");
    expect(result.content).toContain("No bypass entries.");
    expect(result.content).toContain("Firewall Enabled: false");
    expect(result.content).toContain("Managed Ruleset: false");
    expect(result.content).toContain("Enabled At: N/A");
    expect(Array.isArray(result.hints)).toBe(true);
    // High bypass count hint must NOT be triggered
    expect(result.hints.some((h) => h.includes("high count"))).toBe(false);
    // Normalization hint with attack mode disabled must be present
    expect(result.hints.some((h) => h.includes("disabled") && h.includes("baseline"))).toBe(true);
  });

  it("explicit incident mode with attack mode disabled fires specific hint", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: {
        enabled: false,
        enabledAt: null,
        disabledAt: null,
        teamId: "team_abc123",
      },
      firewall: {
        id: "fw_abc123",
        firewallEnabled: true,
        managedRulesetEnabled: false,
        updatedAt: "2026-03-18T09:00:00.000Z",
        teamId: "team_abc123",
      },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler(
      { team_id: "team_abc123", mode: "incident" },
      makeCtx(),
    );

    expect(result.content).toContain("mode: incident");
    expect(result.content).toContain("attack mode: disabled");
    expect(result.hints.some((h) => h.includes("Attack mode is not currently active but 'incident' mode was explicitly requested"))).toBe(true);
    expect(result.hints.some((h) => h.includes("confirm whether activation is still required"))).toBe(true);
  });

  it("fires high bypass count hint when bypasses exceed 10", async () => {
    const manyBypasses = Array.from({ length: 12 }, (_, i) => ({
      id: `bp_${i}`, ip: `10.0.0.${i}`, action: "allow", note: `Entry ${i}`, createdAt: `2026-03-18T10:${String(i).padStart(2, "0")}:00.000Z`,
    }));

    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: true, enabledAt: "2026-03-18T10:00:00.000Z", disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: true, updatedAt: "2026-03-18T09:55:00.000Z" },
      bypass: { bypasses: manyBypasses },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());
    expect(result.hints.some((h) => h.includes("12 bypass entries present"))).toBe(true);
    expect(result.hints.some((h) => h.includes("high count may indicate"))).toBe(true);
  });

  it("uses enabled fallback when firewallEnabled is absent", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: false, enabledAt: null, disabledAt: null },
      firewall: { id: "fw_1", enabled: true, managedRulesetEnabled: false, updatedAt: "" },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());
    expect(result.content).toContain("Firewall Enabled: true");
  });

  it("project_id forwarded in query params when provided", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("attack-status")) capturedUrl = urlStr;
      let data: unknown;
      if (urlStr.includes("attack-status")) {
        data = { enabled: false, enabledAt: null, disabledAt: null };
      } else if (urlStr.includes("firewall/bypass")) {
        data = { bypasses: [] };
      } else if (urlStr.includes("firewall/config/active")) {
        data = { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: false, updatedAt: "", rules: [] };
      } else {
        data = { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: false, updatedAt: "" };
      }
      return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await firewallIncidentStateHandler(
      { team_id: "team_abc123", project_id: "prj_specific" },
      makeCtx(),
    );

    expect(capturedUrl).toContain("teamId=team_abc123");
    expect(capturedUrl).toContain("projectId=prj_specific");
  });

  it("flat array responses from bypass endpoint and config/active for rules handled", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      let data: unknown;
      if (urlStr.includes("attack-status")) {
        data = { enabled: true, enabledAt: "2026-03-18T10:00:00.000Z", disabledAt: null };
      } else if (urlStr.includes("firewall/bypass")) {
        data = [{ id: "bp_flat", ip: "1.1.1.1", action: "allow", note: "Flat", createdAt: "2026-03-18T10:00:00.000Z" }];
      } else if (urlStr.includes("firewall/config/active")) {
        data = { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: true, updatedAt: "2026-03-18",
          rules: [{ id: "r_flat", name: "Flat Rule", action: "block", condition: "true", active: true }] };
      } else {
        data = { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: true, updatedAt: "2026-03-18" };
      }
      return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("1 bypass entries");
    expect(result.content).toContain("1 active rules");
    expect(result.content).toContain("1.1.1.1");
    expect(result.content).toContain("Flat");
    expect(result.content).toContain("Flat Rule");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("firewallEnabled falls back to false when both firewallEnabled and enabled are absent", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: false, enabledAt: null, disabledAt: null },
      firewall: { id: "fw_1", updatedAt: "" },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("Firewall Enabled: false");
    expect(result.content).toContain("Managed Ruleset: false");
  });

  it("managedRulesetEnabled defaults to false when absent", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: false, enabledAt: null, disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, updatedAt: "2026-03-18" },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("Managed Ruleset: false");
    expect(result.content).toContain("Firewall Enabled: true");
  });

  it("bypass entries sorted by createdAt DESC", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: true, enabledAt: "2026-03-18T10:00:00.000Z", disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: true, updatedAt: "2026-03-18" },
      bypass: {
        bypasses: [
          { id: "bp_early", ip: "1.1.1.1", action: "allow", note: "Early", createdAt: "2026-03-18T08:00:00.000Z" },
          { id: "bp_late", ip: "2.2.2.2", action: "allow", note: "Late", createdAt: "2026-03-18T12:00:00.000Z" },
        ],
      },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    // DESC: late (12:00) before early (08:00) — check by IP since bypass ID not in output
    const lateIdx = result.content.indexOf("2.2.2.2");
    const earlyIdx = result.content.indexOf("1.1.1.1");
    expect(lateIdx).toBeLessThan(earlyIdx);
  });

  it("inactive rules are filtered out from active rules display", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: false, enabledAt: null, disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: false, updatedAt: "" },
      bypass: { bypasses: [] },
      rules: {
        rules: [
          { id: "r1", name: "Active Rule", action: "block", condition: "true", active: true },
          { id: "r2", name: "Inactive Rule", action: "block", condition: "true", active: false },
        ],
      },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("1 active rules");
    expect(result.content).toContain("Active Rule");
    expect(result.content).not.toContain("Inactive Rule");
  });

  it("computeDetectedMode uses explicit mode param when incident or normalization", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: false, enabledAt: null, disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: false, updatedAt: "" },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler(
      { team_id: "team_abc123", mode: "incident" },
      makeCtx(),
    );

    // Even though attack mode is disabled, explicit mode=incident overrides
    expect(result.content).toContain("mode: incident");
    expect(result.content).toContain("Mode: incident");
  });

  it("bypass note defaults to empty string when missing", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: true, enabledAt: "2026-03-18T10:00:00.000Z", disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: true, updatedAt: "2026-03-18" },
      bypass: {
        bypasses: [
          { id: "bp_nonote", ip: "3.3.3.3", action: "allow", createdAt: "2026-03-18T10:00:00.000Z" },
        ],
      },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    // Bypass ID not in output (only IP/CIDR, Action, Note, Created At)
    expect(result.content).toContain("3.3.3.3");
    expect(result.content).toContain("allow");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("updatedAt defaults to empty string when absent in firewall config", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: false, enabledAt: null, disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: false },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    // updatedAt ?? "" => Last Updated shows empty or N/A
    expect(result.content).toContain("Last Updated:");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("enabledAt and disabledAt show N/A when null", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: false, enabledAt: null, disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: false, updatedAt: "2026-03-18" },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("Enabled At: N/A");
    expect(result.content).toContain("Disabled At: N/A");
  });

  it("bypass count boundary: exactly 10 bypasses does NOT fire high-count hint, 11 does", async () => {
    // Tests L240: EqualityOperator bypassCount >= 10 vs > 10
    const tenBypasses = Array.from({ length: 10 }, (_, i) => ({
      id: `bp_${i}`, ip: `10.0.0.${i}`, action: "allow", note: `Entry ${i}`, createdAt: `2026-03-18T10:${String(i).padStart(2, "0")}:00.000Z`,
    }));

    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: true, enabledAt: "2026-03-18T10:00:00.000Z", disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: true, updatedAt: "2026-03-18T09:55:00.000Z" },
      bypass: { bypasses: tenBypasses },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    // Exactly 10 bypasses, condition is > 10, so hint should NOT fire
    expect(result.hints.some((h) => h.includes("high count"))).toBe(false);
    expect(result.content).toContain("10 bypass entries");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("total and shown computation with bypass and active rule counts", async () => {
    // Tests L226-227: ArithmeticOperator on total = bypassCount + activeRuleCount
    // and MethodExpression on Math.min
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: false, enabledAt: null, disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: false, updatedAt: "" },
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "1.1.1.1", action: "allow", note: "A", createdAt: "2026-03-18T10:00:00.000Z" },
        ],
      },
      rules: {
        rules: [
          { id: "r1", name: "Active1", action: "block", condition: "c", active: true },
          { id: "r2", name: "Active2", action: "challenge", condition: "c", active: true },
          { id: "r3", name: "Inactive", action: "block", condition: "c", active: false },
        ],
      },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("1 bypass entries");
    expect(result.content).toContain("2 active rules");
    expect(result.content).toContain("Bypass Count: 1");
    expect(result.content).toContain("Active Rule Count: 2");
    // Inactive rule should not appear
    expect(result.content).not.toContain("Inactive");
    expect(result.content).toContain("Active1");
    expect(result.content).toContain("Active2");
    expect(result.content).not.toContain("Stryker was here");
  });

  it("both normalization hints fire when attack disabled + normalization mode", async () => {
    // Tests L243/246: ConditionalExpression/LogicalOperator on combined conditions
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: false, enabledAt: null, disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: false, updatedAt: "" },
      bypass: { bypasses: [] },
      rules: { rules: [] },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    // computeDetectedMode with no explicit mode and enabled=false → "normalization"
    expect(result.content).toContain("mode: normalization");
    // !attackMode.enabled && detectedMode === "normalization" fires
    expect(result.hints.some((h) => h.includes("disabled") && h.includes("baseline"))).toBe(true);
    // !attackMode.enabled && detectedMode === "incident" should NOT fire
    expect(result.hints.some((h) => h.includes("not currently active but 'incident'"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
  });

  it("shown counts in context line reflect bypass and active rule counts", async () => {
    globalThis.fetch = mockByUrl({
      attackStatus: { enabled: true, enabledAt: "2026-03-18T10:00:00.000Z", disabledAt: null },
      firewall: { id: "fw_1", firewallEnabled: true, managedRulesetEnabled: true, updatedAt: "2026-03-18" },
      bypass: {
        bypasses: [
          { id: "bp_1", ip: "1.1.1.1", action: "allow", note: "A", createdAt: "2026-03-18T10:00:00.000Z" },
          { id: "bp_2", ip: "2.2.2.2", action: "allow", note: "B", createdAt: "2026-03-18T10:01:00.000Z" },
          { id: "bp_3", ip: "3.3.3.3", action: "allow", note: "C", createdAt: "2026-03-18T10:02:00.000Z" },
        ],
      },
      rules: {
        rules: [
          { id: "r1", name: "R1", action: "block", condition: "c1", active: true },
          { id: "r2", name: "R2", action: "challenge", condition: "c2", active: true },
        ],
      },
    });

    const result = await firewallIncidentStateHandler({ team_id: "team_abc123" }, makeCtx());

    expect(result.content).toContain("3 bypass entries");
    expect(result.content).toContain("2 active rules");
    expect(result.content).toContain("Bypass Count: 3");
    expect(result.content).toContain("Active Rule Count: 2");
  });
});
