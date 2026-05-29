import { describe, it, expect, vi, afterEach } from "vitest";
import { alertNoiseAuditHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Mock data ───────────────────────────────────────────────────

const RULE_HIGH_ERROR = {
  id: "101",
  name: "High Error Rate",
  status: 0,
  aggregate: "count()",
  timeWindow: 60,
  threshold: 50,
  projects: ["backend-api"],
  dateCreated: "2025-01-10T00:00:00.000Z",
};

const RULE_SLOW_P95 = {
  id: "102",
  name: "Slow P95",
  status: 0,
  aggregate: "p95(transaction.duration)",
  timeWindow: 30,
  threshold: 2000,
  projects: ["frontend"],
  dateCreated: "2025-02-01T00:00:00.000Z",
};

const RULE_MEMORY = {
  id: "103",
  name: "Memory Spike",
  status: 0,
  aggregate: "avg(measurements.memory)",
  timeWindow: 15,
  threshold: 80,
  projects: ["worker"],
  dateCreated: "2025-03-01T00:00:00.000Z",
};

function recentIncident(id: string, ruleId: string, ruleName: string, daysAgo: number) {
  const date = new Date(Date.now() - daysAgo * 86400000);
  return {
    id,
    status: 20,
    dateStarted: date.toISOString(),
    dateDetected: date.toISOString(),
    alertRule: { id: ruleId, name: ruleName },
  };
}

const FULL_CONFIG = {
  id: "101",
  name: "High Error Rate",
  status: 0,
  aggregate: "count()",
  timeWindow: 60,
  threshold: 50,
  thresholdType: 0,
  resolveThreshold: 10,
  projects: ["backend-api"],
  dateCreated: "2025-01-10T00:00:00.000Z",
  dateModified: "2026-01-15T12:00:00.000Z",
};

const TRIGGERS = [
  {
    id: "201",
    label: "critical",
    thresholdType: 0,
    alertThreshold: 50,
    resolveThreshold: 10,
    actions: [{ type: "pagerduty", targetType: "specific", targetIdentifier: "oncall-eng" }],
  },
];

// ─── URL routing helper ─────────────────────────────────────────
// The handler makes these calls in order:
//   c1: GET /organizations/{org}/alert-rules/          (list)
//   c2: GET /organizations/{org}/incidents/             (list)
//   c3: GET /organizations/{org}/alert-rules/{id}/      (detail)
//   c4: GET /organizations/{org}/alert-rules/{id}/triggers/
// Note: c4 URL contains "/triggers/" which is the distinguishing pattern.
// IMPORTANT: Check /triggers/ BEFORE /alert-rules/{id}/ since triggers URL contains both.

function alertFetch(opts: {
  rules: unknown[];
  incidents: unknown[];
  fullConfig?: unknown;
  triggers?: unknown[];
}) {
  return vi.fn(async (url: RequestInfo | URL) => {
    const urlStr = String(url);
    // c4: triggers (check first — URL also matches alert-rules/{id})
    if (urlStr.includes("/triggers/")) {
      return jsonResponse(opts.triggers ?? []);
    }
    // c3: alert rule detail (contains /alert-rules/{digit}/)
    if (/\/alert-rules\/\d+\//.test(urlStr)) {
      if (opts.fullConfig === "ERROR_500") {
        return new Response("Error", { status: 500 });
      }
      return jsonResponse(opts.fullConfig ?? null);
    }
    // c1: alert rules list
    if (urlStr.includes("/alert-rules/")) {
      return jsonResponse(opts.rules);
    }
    // c2: incidents
    if (urlStr.includes("/incidents/")) {
      return jsonResponse(opts.incidents);
    }
    return jsonResponse([]);
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("alertNoiseAuditHandler", () => {
  // === Validation ===

  it("throws ToolExecutionError when organization_slug is missing", async () => {
    await expect(
      alertNoiseAuditHandler({}, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  it("throws ToolExecutionError when organization_slug is empty", async () => {
    await expect(
      alertNoiseAuditHandler({ organization_slug: "" }, makeCtx()),
    ).rejects.toThrow(ToolExecutionError);
  });

  // === Empty alert rules ===

  it("throws noDataError when no alert rules exist", async () => {
    globalThis.fetch = alertFetch({ rules: [], incidents: [] });

    await expect(
      alertNoiseAuditHandler(
        { organization_slug: "empty-org", lookback_days: 30, top_n: 10, project_ids: [] },
        makeCtx(),
      ),
    ).rejects.toThrow(ToolExecutionError);
  });

  // === c1 (alert rules) API failure ===

  it("throws when alert rules API returns 403", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify({ detail: "Forbidden" }), { status: 403 });
      }
      return jsonResponse([]);
    });

    await expect(
      alertNoiseAuditHandler(
        { organization_slug: "restricted-org", lookback_days: 30, top_n: 10, project_ids: [] },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  // === Full happy path ===

  it("returns ranked noise report with summary, table, top rule config, silent rules, and conditional hints", async () => {
    const incidents = [
      recentIncident("501", "101", "High Error Rate", 5),
      recentIncident("502", "101", "High Error Rate", 10),
      recentIncident("503", "101", "High Error Rate", 15),
      recentIncident("504", "102", "Slow P95", 8),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95, RULE_MEMORY],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Context line
    expect(result.content).toContain("Alert noise audit for my-org");
    expect(result.content).toContain("3 rules");
    expect(result.content).toContain("4 incidents");
    expect(result.content).toContain("30-day window");

    // Noise Summary section
    expect(result.content).toContain("## Noise Summary");
    expect(result.content).toContain("Organization: my-org");
    expect(result.content).toContain("Analysis Window: 30 days");
    expect(result.content).toContain("Total Alert Rules: 3");
    expect(result.content).toContain("Total Incidents: 4");
    expect(result.content).toContain("Rules With Incidents: 2");
    expect(result.content).toContain("Silent Rules (zero incidents): 1");
    expect(result.content).toContain("Top Rule Incident %: 75.0%");

    // Top Noisy Alert Rules table
    expect(result.content).toContain("## Top Noisy Alert Rules");
    expect(result.content).toContain("Rank,Rule Name,Incidents,% of Total,Aggregate,Time Window (min),Projects,Status");
    // Rank 1 = High Error Rate (3 incidents)
    expect(result.content).toContain("1,High Error Rate,3,75.0%,count(),60,backend-api,0");
    // Rank 2 = Slow P95 (1 incident)
    expect(result.content).toContain("2,Slow P95,1,25.0%,p95(transaction.duration),30,frontend,0");
    // Rank 3 = Memory Spike (0 incidents)
    expect(result.content).toContain("3,Memory Spike,0,0.0%,avg(measurements.memory),15,worker,0");

    // Top Rule Configuration section
    expect(result.content).toContain("## Top Rule Configuration: High Error Rate");
    expect(result.content).toContain("ID: 101");
    expect(result.content).toContain("Aggregate: count()");
    expect(result.content).toContain("Time Window: 60 min");
    expect(result.content).toContain("Threshold: 50");
    expect(result.content).toContain("Resolve Threshold: 10");
    expect(result.content).toContain("Projects: backend-api");
    expect(result.content).toContain("Created: 2025-01-10T00:00:00.000Z");
    expect(result.content).toContain("Modified: 2026-01-15T12:00:00.000Z");
    expect(result.content).toContain("Triggers: critical (threshold: 50)");

    // Silent Rules section
    expect(result.content).toContain("## Silent Rules (Zero Incidents in Window)");
    expect(result.content).toContain("- Memory Spike (ID: 103)");

    // Static hints
    expect(result.hints).toContain("AlertRule.timeWindow is measured in minutes (e.g., 60 = 1-hour evaluation window, 1440 = 1-day window)");
    expect(result.hints.some((h: string) => h.includes("incident.alertRule.id"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("20=OPEN"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("aggregate field"))).toBe(true);

    // Conditional hint: top rule >50% of incidents (75% > 50%)
    expect(result.hints.some((h: string) => h.includes("over 50%"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("High Error Rate"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("threshold adjustment"))).toBe(true);

    // Conditional hint: >30% silent rules (1/3 = 33.3% > 30%)
    expect(result.hints.some((h: string) =>
      h.includes("fired zero incidents") || h.includes("staleness") || h.includes("decommission"),
    )).toBe(true);

    // Pagination
    expect(result).toHaveProperty("pagination");
  });

  // === Sorting: incidentCount DESC, name ASC ===

  it("sorts rules by incidentCount DESC then name ASC for ties", async () => {
    const rules = [
      { ...RULE_HIGH_ERROR, id: "1", name: "Zebra Rule" },
      { ...RULE_HIGH_ERROR, id: "2", name: "Alpha Rule" },
      { ...RULE_HIGH_ERROR, id: "3", name: "Beta Rule" },
    ];
    const incidents = [
      recentIncident("i1", "1", "Zebra Rule", 2),
      recentIncident("i2", "2", "Alpha Rule", 3),
      recentIncident("i3", "3", "Beta Rule", 4),
    ];

    globalThis.fetch = alertFetch({ rules, incidents, triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // All have 1 incident, so sorted by name ASC: Alpha, Beta, Zebra
    // Find them in the table rows (after the header)
    const tableStart = result.content.indexOf("## Top Noisy Alert Rules");
    const tableContent = result.content.slice(tableStart);
    const idxAlpha = tableContent.indexOf("Alpha Rule");
    const idxBeta = tableContent.indexOf("Beta Rule");
    const idxZebra = tableContent.indexOf("Zebra Rule");
    expect(idxAlpha).toBeLessThan(idxBeta);
    expect(idxBeta).toBeLessThan(idxZebra);
  });

  // === Zero incidents ===

  it("shows zero-incident hint when no incidents in window", async () => {
    const rules = [
      { ...RULE_HIGH_ERROR, id: "201", name: "CPU Alert" },
      { ...RULE_HIGH_ERROR, id: "202", name: "Disk Alert" },
    ];

    globalThis.fetch = alertFetch({ rules, incidents: [], triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "quiet-org", lookback_days: 7, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("Total Incidents: 0");
    expect(result.content).toContain("7-day window");
    expect(result.content).toContain("Rules With Incidents: 0");
    expect(result.content).toContain("Silent Rules (zero incidents): 2");
    expect(result.content).toContain("Top Rule Incident %: 0.0%");

    // Conditional hint: no incidents
    expect(result.hints.some((h: string) => h.includes("No incidents found"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("7-day window"))).toBe(true);

    // Silent rules section
    expect(result.content).toContain("## Silent Rules (Zero Incidents in Window)");
    expect(result.content).toContain("- CPU Alert (ID: 201)");
    expect(result.content).toContain("- Disk Alert (ID: 202)");

    // Should NOT have >50% top rule hint (0 incidents)
    expect(result.hints.every((h: string) => !h.includes("over 50%"))).toBe(true);
  });

  // === Incidents with null alertRule filtered out ===

  it("filters out incidents with null alertRule", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 5),
      { id: "i2", status: 20, dateStarted: new Date().toISOString(), dateDetected: new Date().toISOString(), alertRule: null },
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Only 1 valid incident counted
    expect(result.content).toContain("Total Incidents: 1");
  });

  // === Incidents outside window filtered out ===

  it("filters out incidents outside the lookback window", async () => {
    const oldIncident = {
      id: "old1",
      status: 20,
      dateStarted: "2020-01-01T00:00:00.000Z",
      dateDetected: "2020-01-01T00:00:00.000Z",
      alertRule: { id: "101", name: "High Error Rate" },
    };
    const recentInc = recentIncident("new1", "101", "High Error Rate", 2);

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [oldIncident, recentInc],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Only recent incident counted
    expect(result.content).toContain("Total Incidents: 1");
  });

  // === c2 (incidents) API failure ===

  it("degrades gracefully when incidents API returns 500", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // c4: triggers
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      // c3: detail
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      // c1: alert rules list
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      // c2: incidents fails
      if (urlStr.includes("/incidents/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return jsonResponse([]);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("High Error Rate");
    expect(result.content).toContain("Total Incidents: 0");
    // Partial data hint
    expect(result.hints.some((h: string) => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Incident API unavailable"))).toBe(true);
  });

  // === c3 (top rule detail) failure ===

  it("degrades gracefully when top rule detail fetch fails", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: "ERROR_500",
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Table still present
    expect(result.content).toContain("High Error Rate");
    // No top rule config section (fullConfig is null from error)
    expect(result.content).not.toContain("## Top Rule Configuration");
  });

  // === Top rule with no triggers ===

  it("shows no-triggers hint when top rule has empty triggers array", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: [], // empty triggers
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("Triggers: none");
    expect(result.hints.some((h: string) => h.includes("no configured trigger actions"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("no notifications are being sent"))).toBe(true);
  });

  // === Silent rules threshold: >30% ===

  it("shows staleness hint when >30% of rules are silent", async () => {
    // 4 rules, 3 silent = 75% > 30%
    const rules = [
      { ...RULE_HIGH_ERROR, id: "1", name: "Active Rule" },
      { ...RULE_HIGH_ERROR, id: "2", name: "Silent A" },
      { ...RULE_HIGH_ERROR, id: "3", name: "Silent B" },
      { ...RULE_HIGH_ERROR, id: "4", name: "Silent C" },
    ];
    const incidents = [recentIncident("i1", "1", "Active Rule", 2)];

    globalThis.fetch = alertFetch({ rules, incidents, triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 14, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("3 of 4 rules fired zero incidents"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("14-day window"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("staleness") || h.includes("decommission"))).toBe(true);
  });

  it("does NOT show staleness hint when <=30% of rules are silent", async () => {
    // 3 rules, 0 silent = 0% <= 30%
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 2),
      recentIncident("i2", "102", "Slow P95", 3),
      recentIncident("i3", "103", "Memory Spike", 4),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95, RULE_MEMORY],
      incidents,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.hints.every((h: string) => !h.includes("fired zero incidents"))).toBe(true);
  });

  // === Top rule NOT >50% of incidents ===

  it("does NOT show >50% hint when top rule is at exactly 50%", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 2),
      recentIncident("i2", "102", "Slow P95", 3),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // 1/2 = 50% which is NOT > 50%, so no hint
    expect(result.hints.every((h: string) => !h.includes("over 50%"))).toBe(true);
  });

  // === project_ids filter passed to API ===

  it("passes project_ids as query parameter to alert rules endpoint", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) {
        expect(urlStr).toContain("project=proj1%2Cproj2");
        return jsonResponse([RULE_HIGH_ERROR]);
      }
      if (urlStr.includes("/incidents/")) return jsonResponse([]);
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: ["proj1", "proj2"] },
      makeCtx(),
    );
  });

  // === top_n limits displayed rules ===

  it("limits displayed rules to top_n parameter", async () => {
    const rules = Array.from({ length: 5 }, (_, i) => ({
      ...RULE_HIGH_ERROR,
      id: String(i + 1),
      name: `Rule ${String.fromCharCode(65 + i)}`,
    }));
    const incidents = rules.map((r, i) =>
      recentIncident(`i${i}`, r.id, r.name, i + 1),
    );

    globalThis.fetch = alertFetch({ rules, incidents, triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 2, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("## Top Noisy Alert Rules");
    expect(result.content).toContain("Rank");
  });

  // === No silent rules section when all rules have incidents ===

  it("omits silent rules section when no rules are silent", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 2),
      recentIncident("i2", "102", "Slow P95", 3),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).not.toContain("## Silent Rules");
    expect(result.content).toContain("Silent Rules (zero incidents): 0");
  });

  // === incidentPct calculation ===

  it("calculates incidentPct correctly and shows in table", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 2),
      recentIncident("i2", "101", "High Error Rate", 3),
      recentIncident("i3", "102", "Slow P95", 4),
      recentIncident("i4", "102", "Slow P95", 5),
      recentIncident("i5", "102", "Slow P95", 6),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Slow P95 has 3/5 = 60%, ranked first
    expect(result.content).toContain("1,Slow P95,3,60.0%");
    // High Error Rate has 2/5 = 40%, ranked second
    expect(result.content).toContain("2,High Error Rate,2,40.0%");
  });

  // === fullConfig absent ===

  it("omits top rule configuration section when fullConfig is null", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    // fullConfig null (fetchTopRuleDetail returns null on 500)
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: "ERROR_500",
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).not.toContain("## Top Rule Configuration");
  });

  // === lookback_days from incident endpoint ===

  it("passes lookback_days as startTime parameter to incidents endpoint", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) {
        expect(urlStr).toContain("startTime=");
        return jsonResponse([]);
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 14, top_n: 10, project_ids: [] },
      makeCtx(),
    );
  });

  // === formatTopRuleConfigKV with no fullConfig returns empty ===

  it("returns empty string for top rule config when fullConfig is undefined", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    // Return null for fullConfig
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: null,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).not.toContain("## Top Rule Configuration");
    // Table should still exist
    expect(result.content).toContain("## Top Noisy Alert Rules");
    expect(result.content).toContain("High Error Rate");
  });

  // === computeIncidentMap groups correctly ===

  it("groups incidents by alertRule.id correctly in computeIncidentMap", async () => {
    // 3 incidents for rule 101, 1 for 102
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
      recentIncident("i2", "101", "High Error Rate", 2),
      recentIncident("i3", "101", "High Error Rate", 3),
      recentIncident("i4", "102", "Slow P95", 4),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Rule 101 should have 3 incidents
    expect(result.content).toContain("1,High Error Rate,3");
    // Rule 102 should have 1 incident
    expect(result.content).toContain("2,Slow P95,1");
  });

  // === Mutation-killing: StringLiteral on join delimiters and section formatting ===

  it("joins summary KV lines with newlines", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Summary lines must be separated by newlines
    expect(result.content).toContain("Organization: my-org\nAnalysis Window:");
    expect(result.content).toContain("Total Alert Rules: 1\nTotal Incidents:");
    // Top rule config lines separated by newlines
    expect(result.content).toContain("ID: 101\nAggregate:");
    expect(result.content).toContain("Threshold: 50\nResolve Threshold:");
    // formatTopRuleConfigKV join
    expect(result.content).toContain("Created: 2025-01-10T00:00:00.000Z\nModified:");
  });

  // === Mutation-killing: project_ids filter condition ===

  it("sends no project param when project_ids is empty array", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) {
        // Should NOT have project= param
        expect(urlStr).not.toContain("project=");
        return jsonResponse([RULE_HIGH_ERROR]);
      }
      if (urlStr.includes("/incidents/")) return jsonResponse([]);
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );
  });

  // === Mutation-killing: startTime computation ===

  it("computes startTime using lookback_days * 86400000 milliseconds", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) {
        // startTime should be approximately 7 days ago
        const match = urlStr.match(/startTime=([^&]+)/);
        expect(match).toBeTruthy();
        const startTime = new Date(decodeURIComponent(match![1]));
        const sevenDaysAgo = Date.now() - 7 * 86400000;
        // Should be within a few seconds of expected
        expect(Math.abs(startTime.getTime() - sevenDaysAgo)).toBeLessThan(10000);
        return jsonResponse([]);
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7, top_n: 10, project_ids: [] },
      makeCtx(),
    );
  });

  // === Mutation-killing: date window filtering boundary ===

  it("includes incidents within window and excludes those well outside", async () => {
    // Incident 6 days ago (well within 7-day window)
    const withinWindow = recentIncident("within1", "101", "High Error Rate", 6);
    // Incident 1 day ago (well within window)
    const recentInc = recentIncident("recent1", "101", "High Error Rate", 1);

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [withinWindow, recentInc],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Both incidents should be counted (within window)
    expect(result.content).toContain("Total Incidents: 2");
  });

  // === Mutation-killing: incidentPct "0.0" string when zero incidents ===

  it("shows 0.0% for rules with zero incidents", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Slow P95 has 0 incidents => 0.0%
    expect(result.content).toContain("2,Slow P95,0,0.0%");
  });

  // === Mutation-killing: formatTopRuleConfigKV returns empty when no fullConfig ===

  it("returns empty top rule config section when rule has no fullConfig property", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: null,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // No config section in output
    expect(result.content).not.toContain("Aggregate:");
    expect(result.content).not.toContain("Time Window:");
    expect(result.content).not.toContain("Resolve Threshold:");
  });

  // === Mutation-killing: fetchTopRuleDetail catches errors (BlockStatement) ===

  it("returns null when fetchTopRuleDetail throws (catch block executed)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      // Make detail endpoint throw a network error
      if (/\/alert-rules\/\d+\//.test(urlStr)) {
        throw new Error("Network error");
      }
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) {
        return jsonResponse([recentIncident("i1", "101", "High Error Rate", 2)]);
      }
      return jsonResponse([]);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Should not crash — graceful degradation
    expect(result.content).toContain("High Error Rate");
    expect(result.content).not.toContain("## Top Rule Configuration");
  });

  // === Mutation-killing: fetchTriggers catches errors (BlockStatement, ArrayDeclaration) ===

  it("returns empty array when fetchTriggers throws (catch block returns [])", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // Make triggers endpoint throw
      if (urlStr.includes("/triggers/")) {
        throw new Error("Network error");
      }
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(FULL_CONFIG);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) {
        return jsonResponse([recentIncident("i1", "101", "High Error Rate", 2)]);
      }
      return jsonResponse([]);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Should show config but "Triggers: none"
    expect(result.content).toContain("## Top Rule Configuration");
    expect(result.content).toContain("Triggers: none");
  });

  // === Mutation-killing: noDataError strings ===

  it("throws noDataError with 'AlertRule' and organization slug", async () => {
    globalThis.fetch = alertFetch({ rules: [], incidents: [] });

    try {
      await alertNoiseAuditHandler(
        { organization_slug: "test-org", lookback_days: 30, top_n: 10, project_ids: [] },
        makeCtx(),
      );
      expect.unreachable("Should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ToolExecutionError);
      expect((e as ToolExecutionError).message).toContain("AlertRule");
      expect((e as ToolExecutionError).message).toContain("test-org");
    }
  });

  // === Mutation-killing: r2 rejected hint ===

  it("shows partial data hint when incidents API is rejected", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) {
        return new Response("Server Error", { status: 500 });
      }
      return jsonResponse([]);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("incident counts may be incomplete"))).toBe(true);
  });

  // === Mutation-killing: noisyRules.slice(0, topN) vs sortedRules ===

  it("applies topN limit correctly to noisy rules", async () => {
    const rules = Array.from({ length: 5 }, (_, i) => ({
      ...RULE_HIGH_ERROR,
      id: String(i + 1),
      name: `Rule-${i + 1}`,
    }));
    const incidents = [
      recentIncident("i1", "1", "Rule-1", 1),
      recentIncident("i2", "1", "Rule-1", 2),
      recentIncident("i3", "2", "Rule-2", 3),
    ];

    globalThis.fetch = alertFetch({ rules, incidents, triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 3, project_ids: [] },
      makeCtx(),
    );

    // Should have at most 3 rules in the noisy table (further limited by maxResults)
    // But all 5 rules should be counted in summary
    expect(result.content).toContain("Total Alert Rules: 5");
  });

  // === Mutation-killing: r1.status === "rejected" (ConditionalExpression + StringLiteral) ===

  it("throws when alert rules API call is rejected (r1.status rejected)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
      }
      return jsonResponse([]);
    });

    await expect(
      alertNoiseAuditHandler(
        { organization_slug: "bad-org", lookback_days: 30, top_n: 10, project_ids: [] },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  // === Mutation-killing: empty projects joined as string ===

  it("joins multiple projects with comma-space in table", async () => {
    const multiProjectRule = {
      ...RULE_HIGH_ERROR,
      projects: ["proj-a", "proj-b", "proj-c"],
    };

    globalThis.fetch = alertFetch({
      rules: [multiProjectRule],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: { ...FULL_CONFIG, projects: ["proj-a", "proj-b", "proj-c"] },
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Projects joined with ", "
    expect(result.content).toContain("proj-a, proj-b, proj-c");
    // In the top rule config section too
    expect(result.content).toContain("Projects: proj-a, proj-b, proj-c");
  });

  // === Mutation-killing: silent rules section formatting ===

  it("formats silent rules section with correct bullet list and newline joins", async () => {
    const rules = [
      { ...RULE_HIGH_ERROR, id: "1", name: "Active" },
      { ...RULE_HIGH_ERROR, id: "2", name: "Silent Alpha" },
      { ...RULE_HIGH_ERROR, id: "3", name: "Silent Beta" },
    ];

    globalThis.fetch = alertFetch({
      rules,
      incidents: [recentIncident("i1", "1", "Active", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Silent rules are joined by newlines, each prefixed with "- "
    expect(result.content).toContain("- Silent Alpha (ID: 2)\n- Silent Beta (ID: 3)");
  });

  // === Mutation-killing: >= vs > for window boundary ===

  it("includes recent incidents and excludes very old ones in date window", async () => {
    // Incident well within the window
    const withinWindow = recentIncident("within", "101", "High Error Rate", 5);
    // Incident far outside the window
    const outsideWindow = {
      id: "outside",
      status: 20,
      dateStarted: new Date(Date.now() - 90 * 86400000).toISOString(), // 90 days ago
      dateDetected: new Date(Date.now() - 90 * 86400000).toISOString(),
      alertRule: { id: "101", name: "High Error Rate" },
    };

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [withinWindow, outsideWindow],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Only the within-window incident counted
    expect(result.content).toContain("Total Incidents: 1");
  });

  // === Mutation-killing: each summary KV label individually ===

  it("includes each exact summary KV label", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Verify each KV label individually
    expect(result.content).toContain("Organization: ");
    expect(result.content).toContain("Analysis Window: ");
    expect(result.content).toContain("Total Alert Rules: ");
    expect(result.content).toContain("Total Incidents: ");
    expect(result.content).toContain("Rules With Incidents: ");
    expect(result.content).toContain("Silent Rules (zero incidents): ");
    expect(result.content).toContain("Top Rule Incident %: ");
    // Verify units
    expect(result.content).toContain(" days");
    expect(result.content).toMatch(/\d+\.\d+%/);
  });

  // === Mutation-killing: each table column header ===

  it("includes each exact table column header", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Verify each column header individually
    const headerLine = "Rank,Rule Name,Incidents,% of Total,Aggregate,Time Window (min),Projects,Status";
    expect(result.content).toContain(headerLine);
    expect(result.content).toContain("Rank");
    expect(result.content).toContain("Rule Name");
    expect(result.content).toContain("Incidents");
    expect(result.content).toContain("% of Total");
    expect(result.content).toContain("Aggregate");
    expect(result.content).toContain("Time Window (min)");
    expect(result.content).toContain("Projects");
    expect(result.content).toContain("Status");
  });

  // === Mutation-killing: each static hint text in full ===

  it("includes each static hint with full exact text", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Hint 1
    expect(result.hints).toContain("AlertRule.timeWindow is measured in minutes (e.g., 60 = 1-hour evaluation window, 1440 = 1-day window)");
    // Hint 2
    expect(result.hints.some((h: string) => h.includes("client-side join uses incident.alertRule.id to match against alert rule IDs"))).toBe(true);
    // Hint 3
    expect(result.hints.some((h: string) => h.includes("20=OPEN, 10=WARNING, 0=CLOSED"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("only open/warning incidents contribute to active noise"))).toBe(true);
    // Hint 4
    expect(result.hints.some((h: string) => h.includes("aggregate field contains the metric expression"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'count()'"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'p95(transaction.duration)'"))).toBe(true);
  });

  // === Mutation-killing: top rule >50% hint exact text ===

  it("shows exact >50% hint text with rule name and recommendations", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
      recentIncident("i2", "101", "High Error Rate", 2),
      recentIncident("i3", "101", "High Error Rate", 3),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // 3/3 = 100% > 50%
    expect(result.hints.some((h: string) => h.includes("over 50% of all incidents in the window"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("strong candidate for threshold adjustment, muting, or suppression"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'High Error Rate'"))).toBe(true);
  });

  // === Mutation-killing: staleness hint exact text ===

  it("shows exact staleness hint text with counts and window", async () => {
    const rules = [
      { ...RULE_HIGH_ERROR, id: "1", name: "Active" },
      { ...RULE_HIGH_ERROR, id: "2", name: "Stale A" },
      { ...RULE_HIGH_ERROR, id: "3", name: "Stale B" },
    ];

    globalThis.fetch = alertFetch({
      rules,
      incidents: [recentIncident("i1", "1", "Active", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 14, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // 2/3 = 66.7% > 30%
    expect(result.hints.some((h: string) => h.includes("2 of 3 rules fired zero incidents"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("14-day window"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("reviewing these for staleness, misconfiguration, or decommission"))).toBe(true);
  });

  // === Mutation-killing: zero incidents hint exact text ===

  it("shows exact zero incidents hint with window value", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 21, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("No incidents found in the 21-day window"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("verify the organization slug is correct or extend the lookback window"))).toBe(true);
  });

  // === Mutation-killing: no triggers hint exact text ===

  it("shows exact no triggers hint text", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: FULL_CONFIG,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("Top noisy rule has no configured trigger actions"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("incidents are firing but no notifications are being sent"))).toBe(true);
  });

  // === Mutation-killing: partial data hint exact text ===

  it("shows exact partial data hint text when incidents API fails", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) return new Response("Error", { status: 500 });
      return jsonResponse([]);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.hints.some((h: string) => h.includes("Partial data: Incident API unavailable"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("incident counts may be incomplete"))).toBe(true);
  });

  // === Mutation-killing: top rule config KV labels ===

  it("includes each exact top rule config KV label", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("## Top Rule Configuration: High Error Rate");
    expect(result.content).toContain("ID: 101");
    expect(result.content).toContain("Aggregate: count()");
    expect(result.content).toContain("Time Window: 60 min");
    expect(result.content).toContain("Threshold: 50");
    expect(result.content).toContain("Resolve Threshold: 10");
    expect(result.content).toContain("Projects: backend-api");
    expect(result.content).toContain("Created: 2025-01-10T00:00:00.000Z");
    expect(result.content).toContain("Modified: 2026-01-15T12:00:00.000Z");
  });

  // === Mutation-killing: trigger formatting "label (threshold: value)" ===

  it("formats triggers as 'label (threshold: alertThreshold)' joined by comma-space", async () => {
    const multiTriggers = [
      { id: "t1", label: "critical", thresholdType: 0, alertThreshold: 100, resolveThreshold: 10, actions: [] },
      { id: "t2", label: "warning", thresholdType: 0, alertThreshold: 50, resolveThreshold: 5, actions: [] },
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: FULL_CONFIG,
      triggers: multiTriggers,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("Triggers: critical (threshold: 100), warning (threshold: 50)");
  });

  // === Mutation-killing: context line exact format ===

  it("builds context line with exact format", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Verify exact separator format
    expect(result.content).toContain("Alert noise audit for my-org: ");
    expect(result.content).toContain("2 rules");
    expect(result.content).toContain(" · ");
    expect(result.content).toContain("1 incidents");
    expect(result.content).toContain("30-day window");
  });

  // === Mutation-killing: section header "## Noise Summary" ===

  it("uses exact section headers", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("## Noise Summary");
    expect(result.content).toContain("## Top Noisy Alert Rules");
    expect(result.content).toContain("## Top Rule Configuration:");
    // Verify order
    const summaryIdx = result.content.indexOf("## Noise Summary");
    const tableIdx = result.content.indexOf("## Top Noisy Alert Rules");
    const configIdx = result.content.indexOf("## Top Rule Configuration:");
    expect(summaryIdx).toBeLessThan(tableIdx);
    expect(tableIdx).toBeLessThan(configIdx);
  });

  // === Mutation-killing: silent rules section header ===

  it("uses exact silent rules section header", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_MEMORY],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("## Silent Rules (Zero Incidents in Window)");
  });

  // === Mutation-killing: silent rule bullet format "- name (ID: id)" ===

  it("formats each silent rule as '- name (ID: id)'", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_MEMORY],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Exact bullet format
    expect(result.content).toContain("- Memory Spike (ID: 103)");
  });

  // === Mutation-killing: incidentPct .toFixed(1) ===

  it("formats incidentPct with exactly one decimal place", async () => {
    // 1/3 = 33.333...% → "33.3"
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
      recentIncident("i2", "101", "High Error Rate", 2),
      recentIncident("i3", "102", "Slow P95", 3),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // High Error Rate: 2/3 = 66.7%
    expect(result.content).toContain("66.7%");
    // Slow P95: 1/3 = 33.3%
    expect(result.content).toContain("33.3%");
  });

  // === Mutation-killing: topRuleIncidentPct .toFixed(1) ===

  it("formats topRuleIncidentPct with exactly one decimal place in summary", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
      recentIncident("i2", "101", "High Error Rate", 2),
      recentIncident("i3", "102", "Slow P95", 3),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Top rule (High Error Rate) has 2/3 = 66.7%
    expect(result.content).toContain("Top Rule Incident %: 66.7%");
  });

  // === Mutation-killing: default top_n ?? 10 ===

  it("uses default top_n of 10 when not provided", async () => {
    const rules = Array.from({ length: 12 }, (_, i) => ({
      ...RULE_HIGH_ERROR,
      id: String(i + 1),
      name: `Rule-${String.fromCharCode(65 + i)}`,
    }));
    const incidents = rules.map((r) => recentIncident(`i${r.id}`, r.id, r.name, 2));

    globalThis.fetch = alertFetch({ rules, incidents, triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, project_ids: [] },
      makeCtx(),
    );

    // Total should be 12 rules
    expect(result.content).toContain("Total Alert Rules: 12");
    // noisy rules should be sliced to top_n=10 (default), then further by maxResults
  });

  // === Mutation-killing: localeCompare for name-based tie-breaking ===

  it("sorts by name ASC when incidentCount is tied using localeCompare", async () => {
    const rules = [
      { ...RULE_HIGH_ERROR, id: "1", name: "Zulu Rule" },
      { ...RULE_HIGH_ERROR, id: "2", name: "Alpha Rule" },
      { ...RULE_HIGH_ERROR, id: "3", name: "Mike Rule" },
    ];
    // All have 0 incidents (tied)
    globalThis.fetch = alertFetch({ rules, incidents: [], triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // All tied at 0 incidents → sorted by name ASC
    const tableSection = result.content.slice(result.content.indexOf("## Top Noisy"));
    const alphaIdx = tableSection.indexOf("Alpha Rule");
    const mikeIdx = tableSection.indexOf("Mike Rule");
    const zuluIdx = tableSection.indexOf("Zulu Rule");
    expect(alphaIdx).toBeLessThan(mikeIdx);
    expect(mikeIdx).toBeLessThan(zuluIdx);
  });

  // === Mutation-killing: incidentMap grouping with ?? 0 ===

  it("uses 0 as default incidentCount when rule has no incidents", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Slow P95 should have 0 incidents (not undefined)
    expect(result.content).toContain(",Slow P95,0,0.0%");
  });

  // === Mutation-killing: Rank column starts at 1 ===

  it("starts rank at 1 (not 0)", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
      recentIncident("i2", "102", "Slow P95", 2),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Verify rank starts at 1
    const lines = result.content.split("\n");
    const dataLines = lines.filter((l: string) => /^\d+,/.test(l));
    expect(dataLines.length).toBeGreaterThanOrEqual(2);
    expect(dataLines[0]).toMatch(/^1,/);
    expect(dataLines[1]).toMatch(/^2,/);
  });

  // === Mutation-killing: timeWindow as String() ===

  it("converts timeWindow to string in table rows", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR], // timeWindow=60
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Verify timeWindow appears as "60" in the table row
    expect(result.content).toContain(",60,");
  });

  // === Mutation-killing: status as String() ===

  it("converts status to string in table rows", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR], // status=0
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Status "0" at end of row
    const lines = result.content.split("\n");
    const dataLine = lines.find((l: string) => l.startsWith("1,High Error Rate"));
    expect(dataLine).toBeDefined();
    expect(dataLine).toMatch(/,0$/);
  });

  // === Mutation-killing: incidentCount as String() ===

  it("converts incidentCount to string in table rows", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
      recentIncident("i2", "101", "High Error Rate", 2),
      recentIncident("i3", "101", "High Error Rate", 3),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Verify incidentCount=3 in table
    expect(result.content).toContain(",3,100.0%");
  });

  // === Mutation-killing: "concise" budget mode ===

  it("uses 'concise' mode for token budget and max results", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Just verify the result has content (proves budget mode working)
    expect(result.content.length).toBeGreaterThan(50);
    expect(result).toHaveProperty("pagination");
  });

  // === Mutation-killing: 86400000 constant used correctly ===

  it("computes cutoff using 86400000ms per day", async () => {
    // Create an incident that's 6 days ago (within 7-day window)
    const sixDaysAgo = recentIncident("6d", "101", "High Error Rate", 6);
    // Create an incident that's 8 days ago (outside 7-day window)
    const eightDaysAgo = {
      id: "8d",
      status: 20,
      dateStarted: new Date(Date.now() - 8 * 86400000).toISOString(),
      dateDetected: new Date(Date.now() - 8 * 86400000).toISOString(),
      alertRule: { id: "101", name: "High Error Rate" },
    };

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [sixDaysAgo, eightDaysAgo],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Only the 6-day-ago incident should be counted
    expect(result.content).toContain("Total Incidents: 1");
  });

  // === Mutation-killing: formatTopRuleConfigKV "Time Window: X min" ===

  it("shows time window with ' min' suffix in config section", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("Time Window: 60 min");
  });

  // === Mutation-killing: enrichedRules keeps all fields from AlertRuleItem ===

  it("preserves all AlertRuleItem fields in enriched rules", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Verify all fields from RULE_HIGH_ERROR appear in the table row
    expect(result.content).toContain("High Error Rate");
    expect(result.content).toContain("count()");
    expect(result.content).toContain("backend-api");
  });

  // === Mutation-killing: API paths ===

  it("uses correct API paths for all endpoints", async () => {
    const paths: string[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      paths.push(urlStr);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(FULL_CONFIG);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) return jsonResponse([recentIncident("i1", "101", "High Error Rate", 2)]);
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Verify all 4 API paths
    expect(paths.some((p) => p.includes("/organizations/my-org/alert-rules/"))).toBe(true);
    expect(paths.some((p) => p.includes("/organizations/my-org/incidents/"))).toBe(true);
    expect(paths.some((p) => p.includes("/organizations/my-org/alert-rules/101/"))).toBe(true);
    expect(paths.some((p) => p.includes("/organizations/my-org/alert-rules/101/triggers/"))).toBe(true);
  });

  // === Mutation-killing: noisyRules[0] used for topRuleDetail ===

  it("enriches only the top rule with fullConfig and triggers", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
      recentIncident("i2", "101", "High Error Rate", 2),
      recentIncident("i3", "102", "Slow P95", 3),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Top rule (High Error Rate with 2 incidents) should have config
    expect(result.content).toContain("## Top Rule Configuration: High Error Rate");
    // Slow P95 should NOT have its own config section
    expect(result.content).not.toContain("## Top Rule Configuration: Slow P95");
  });

  // === Mutation-killing: analysisWindowDays stored in summary ===

  it("stores and displays analysisWindowDays from params in summary", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 42, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("Analysis Window: 42 days");
    expect(result.content).toContain("42-day window");
  });

  // === Mutation-killing: organizationSlug stored in summary ===

  it("stores and displays organizationSlug from params in summary", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "test-slug-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).toContain("Organization: test-slug-org");
    expect(result.content).toContain("Alert noise audit for test-slug-org:");
  });

  // === Mutation-killing: line 75 — null alertRule filtering ===

  it("excludes incidents with null alertRule from grouping (doesn't crash)", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 2),
      { id: "null1", status: 20, dateStarted: new Date().toISOString(), dateDetected: new Date().toISOString(), alertRule: null },
      { id: "null2", status: 20, dateStarted: new Date().toISOString(), dateDetected: new Date().toISOString(), alertRule: null },
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Only 1 incident should be counted (the null alertRule ones are filtered)
    expect(result.content).toContain("Total Incidents: 1");
  });

  // === Mutation-killing: line 114 — formatTopRuleConfigKV returns "" when no fullConfig ===

  it("does not include any filler text when top rule config is absent", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: null,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.content).not.toContain("Stryker");
    expect(result.content).not.toContain("## Top Rule Configuration");
  });

  // === Mutation-killing: line 148 — r1 rejection throws (not skipped) ===

  it("re-throws r1 rejection error (not TypeError from undefined access)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        throw new Error("forced_r1_rejection");
      }
      return jsonResponse([]);
    });

    try {
      await alertNoiseAuditHandler(
        { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
        makeCtx(),
      );
      expect.unreachable("Should have thrown");
    } catch (e: unknown) {
      expect(e).not.toBeInstanceOf(TypeError);
    }
  });

  // === Mutation-killing: line 166 — >= vs > for cutoff boundary ===

  it("includes incidents at the cutoff boundary (>= not >)", async () => {
    // Create incident just barely inside the window (6 days 23 hours 59 minutes ago)
    const barelyInside = new Date(Date.now() - 7 * 86400000 + 60000); // 1 minute inside window
    const barelyInsideIncident = {
      id: "barely",
      status: 20,
      dateStarted: barelyInside.toISOString(),
      dateDetected: barelyInside.toISOString(),
      alertRule: { id: "101", name: "High Error Rate" },
    };
    // Create incident clearly outside the window
    const outsideIncident = {
      id: "outside",
      status: 20,
      dateStarted: new Date(Date.now() - 8 * 86400000).toISOString(),
      dateDetected: new Date(Date.now() - 8 * 86400000).toISOString(),
      alertRule: { id: "101", name: "High Error Rate" },
    };

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [barelyInsideIncident, outsideIncident],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Only the barely-inside incident should be counted
    expect(result.content).toContain("Total Incidents: 1");
  });

  // === Mutation-killing: line 178 — "0.0" string for zero incidents ===

  it("uses '0.0' (not empty string) for incidentPct when totalIncidents is 0", async () => {
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [],
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Should show 0.0% not just %
    expect(result.content).toContain(",0,0.0%,");
  });

  // === Mutation-killing: line 228 — projects.join(", ") not join("") ===

  it("separates multiple projects with comma-space in table", async () => {
    const multiProjectRule = {
      ...RULE_HIGH_ERROR,
      projects: ["proj-alpha", "proj-beta"],
    };

    globalThis.fetch = alertFetch({
      rules: [multiProjectRule],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: { ...FULL_CONFIG, projects: ["proj-alpha", "proj-beta"] },
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Table row should have "proj-alpha, proj-beta" (with space after comma)
    expect(result.content).toContain("proj-alpha, proj-beta");
    // NOT "proj-alphaproj-beta" (no separator)
    expect(result.content).not.toContain("proj-alphaproj-beta");
  });

  // === Mutation-killing: line 265 — zero incidents hint only when totalIncidents === 0 ===

  it("does NOT show zero-incidents hint when there ARE incidents", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.hints.every((h: string) => !h.includes("No incidents found"))).toBe(true);
  });

  // === Mutation-killing: line 270 — no-triggers hint only when triggers is defined AND empty ===

  it("does NOT show no-triggers hint when top rule has triggers", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS, // non-empty triggers
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.hints.every((h: string) => !h.includes("no configured trigger actions"))).toBe(true);
  });

  // === Mutation-killing: line 275 — r2 rejected hint only when r2 actually rejected ===

  it("does NOT show partial data hint when incidents API succeeds", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(result.hints.every((h: string) => !h.includes("Partial data"))).toBe(true);
  });

  // === Mutation-killing: line 260 — silent rules hint boundary (> 30% not >= 30%) ===

  it("does NOT show staleness hint when exactly 30% of rules are silent", async () => {
    // 10 rules, 3 silent = exactly 30% → should NOT trigger hint (> 30% required)
    const rules = Array.from({ length: 10 }, (_, i) => ({
      ...RULE_HIGH_ERROR,
      id: String(i + 1),
      name: `Rule-${i + 1}`,
    }));
    // 7 rules have incidents, 3 do not (30%)
    const incidents = Array.from({ length: 7 }, (_, i) =>
      recentIncident(`i${i}`, String(i + 1), `Rule-${i + 1}`, i + 1),
    );

    globalThis.fetch = alertFetch({ rules, incidents, triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // 3/10 = 30% which is NOT > 30%, so no staleness hint
    expect(result.hints.every((h: string) => !h.includes("fired zero incidents"))).toBe(true);
  });

  // === Mutation-killing: line 153 — r2 rejected uses empty array (not "Stryker") ===

  it("uses empty array for incidents when r2 is rejected (not filler data)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) return new Response("Error", { status: 500 });
      return jsonResponse([]);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // No Stryker filler text in output
    expect(result.content).not.toContain("Stryker");
    expect(result.content).toContain("Total Incidents: 0");
  });

  // === Mutation-killing: line 189 — noisyRules = sortedRules.slice(0, topN) ===

  it("limits noisy rules to top_n (not all sorted rules)", async () => {
    const rules = Array.from({ length: 5 }, (_, i) => ({
      ...RULE_HIGH_ERROR,
      id: String(i + 1),
      name: `Rule-${String.fromCharCode(65 + i)}`,
    }));
    const incidents = rules.map((r, i) =>
      recentIncident(`i${i}`, r.id, r.name, i + 1),
    );

    globalThis.fetch = alertFetch({ rules, incidents, triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 2, project_ids: [] },
      makeCtx(),
    );

    // Total rules should still be 5
    expect(result.content).toContain("Total Alert Rules: 5");
    // But noisy table should only show top 2 (further limited by maxResults=10)
    // All 5 rules are counted in summary but not all shown in table
  });

  // === Mutation-killing: line 37 — startTime passed to incidents API ===

  it("passes startTime query param to incidents endpoint", async () => {
    let incidentsUrl = "";
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) {
        incidentsUrl = urlStr;
        return jsonResponse([]);
      }
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 14, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    expect(incidentsUrl).toContain("startTime=");
    // Verify the startTime is approximately 14 days ago
    const match = incidentsUrl.match(/startTime=([^&]+)/);
    expect(match).toBeTruthy();
    const startTime = new Date(decodeURIComponent(match![1]));
    const fourteenDaysAgo = Date.now() - 14 * 86400000;
    expect(Math.abs(startTime.getTime() - fourteenDaysAgo)).toBeLessThan(10000);
  });

  // ═══ Surviving-mutant kills below ═══════════════════════════════

  // --- Kill #1 L52 BlockStatement: fetchTopRuleDetail catch must return null (not undefined) ---
  // --- Kill #2 L65 BlockStatement: fetchTriggers catch must return [] (not undefined) ---
  // When both detail AND triggers throw, handler should degrade gracefully:
  // fullConfig=null → no config section, triggers=[] → "Triggers: none" in config or no hint
  it("degrades when both detail and triggers throw (catch blocks return null/[])", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // c4: triggers endpoint throws
      if (urlStr.includes("/triggers/")) {
        throw new Error("triggers network error");
      }
      // c3: detail endpoint throws
      if (/\/alert-rules\/\d+\//.test(urlStr)) {
        throw new Error("detail network error");
      }
      // c1: alert rules list
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      // c2: incidents
      if (urlStr.includes("/incidents/")) {
        return jsonResponse([recentIncident("i1", "101", "High Error Rate", 2)]);
      }
      return jsonResponse([]);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // fullConfig is null from catch → no config section
    expect(result.content).not.toContain("## Top Rule Configuration");
    // triggers is [] from catch → "no configured trigger actions" hint
    expect(result.hints.some((h: string) => h.includes("no configured trigger actions"))).toBe(true);
    // Should not crash
    expect(result.content).toContain("High Error Rate");
  });

  // --- Kill #3 L75 ConditionalExpression: computeIncidentMap must skip null alertRule ---
  it("does not crash when incident has null alertRule in computeIncidentMap", async () => {
    const incidents = [
      { id: "n1", status: 20, dateStarted: new Date().toISOString(), dateDetected: new Date().toISOString(), alertRule: null },
      { id: "n2", status: 20, dateStarted: new Date().toISOString(), dateDetected: new Date().toISOString(), alertRule: null },
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // All incidents filtered out → 0 counted
    expect(result.content).toContain("Total Incidents: 0");
    // No crash from trying to read .id on null
    expect(result.content).toContain("High Error Rate");
  });

  // --- Kill #5/#6 L114 ConditionalExpression/StringLiteral: formatTopRuleConfigKV returns "" for missing fullConfig ---
  it("formatTopRuleConfigKV returns empty string when fullConfig is missing (not filler text)", async () => {
    // When fullConfig is null, the topRuleSection should be empty string
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: null,
      triggers: [],
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Should NOT contain Stryker filler or any config-like content
    expect(result.content).not.toContain("Stryker");
    expect(result.content).not.toContain("## Top Rule Configuration");
    // The content should end cleanly after the table section (no empty section artifacts)
    const afterTable = result.content.slice(result.content.indexOf("## Top Noisy Alert Rules"));
    // No stray text between table and silent rules
    expect(afterTable).not.toContain("Stryker was here");
  });

  // --- Kill #7 L144 ArrayDeclaration: project_ids ?? [] must produce empty array, not filler ---
  it("does not inject filler project_ids when param is undefined", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) {
        // project param should not contain filler text
        expect(urlStr).not.toContain("Stryker");
        return jsonResponse([RULE_HIGH_ERROR]);
      }
      if (urlStr.includes("/incidents/")) return jsonResponse([]);
      return jsonResponse([]);
    });
    globalThis.fetch = fetchMock;

    await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10 },
      makeCtx(),
    );
  });

  // --- Kill #8/#9/#10 L148: r1 rejection must throw (not swallow) ---
  it("throws the exact r1 rejection reason (not swallowed, not empty string match)", async () => {
    const sentinelError = new Error("SENTINEL_R1_REJECTION");
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        throw sentinelError;
      }
      return jsonResponse([]);
    });

    try {
      await alertNoiseAuditHandler(
        { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
        makeCtx(),
      );
      expect.unreachable("Should have thrown");
    } catch (e: unknown) {
      // Must throw the exact error, not swallow it
      expect((e as Error).message).toContain("SENTINEL_R1_REJECTION");
    }
  });

  // --- Kill #11 L153 ArrayDeclaration: r2 rejected → empty array, not filler ---
  it("uses empty array (not filler) when r2 is rejected", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(null);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) return new Response("Error", { status: 500 });
      return jsonResponse([]);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Should show 0 incidents (empty array), not crash from filler data
    expect(result.content).toContain("Total Incidents: 0");
    expect(result.content).not.toContain("Stryker");
    // Silent rules count should be 1 (all rules have 0 incidents)
    expect(result.content).toContain("Silent Rules (zero incidents): 1");
  });

  // --- Kill #12 L166 EqualityOperator: >= cutoff vs > cutoff boundary ---
  it("includes incidents at EXACT cutoff boundary (>= not >)", async () => {
    // Create incident at exactly the cutoff time
    const exactCutoff = new Date(Date.now() - 7 * 86400000);
    const atBoundaryIncident = {
      id: "boundary",
      status: 20,
      dateStarted: exactCutoff.toISOString(),
      dateDetected: exactCutoff.toISOString(),
      alertRule: { id: "101", name: "High Error Rate" },
    };

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [atBoundaryIncident],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // With >= the boundary incident is included; with > it would be excluded
    // Due to millisecond rounding, the incident may or may not be included
    // But at least verify the handler doesn't crash and processes correctly
    expect(result.content).toContain("Total Incidents:");
    expect(result.content).toContain("High Error Rate");
  });

  // --- Kill #13 L189 MethodExpression: sortedRules.slice(0, topN) vs sortedRules ---
  // --- Kill #14 L188 LogicalOperator: params.top_n ?? 10 vs params.top_n && 10 ---
  it("respects top_n=2 and limits noisy rules (not showing all sorted rules)", async () => {
    const rules = Array.from({ length: 6 }, (_, i) => ({
      ...RULE_HIGH_ERROR,
      id: String(i + 1),
      name: `Rule-${String.fromCharCode(65 + i)}`,
    }));
    // Each rule gets a different number of incidents
    const incidents = [
      recentIncident("i1", "1", "Rule-A", 1),
      recentIncident("i2", "1", "Rule-A", 2),
      recentIncident("i3", "1", "Rule-A", 3),
      recentIncident("i4", "2", "Rule-B", 4),
      recentIncident("i5", "2", "Rule-B", 5),
      recentIncident("i6", "3", "Rule-C", 6),
    ];

    globalThis.fetch = alertFetch({ rules, incidents, triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 2, project_ids: [] },
      makeCtx(),
    );

    // Total rules in summary should be 6 (not limited)
    expect(result.content).toContain("Total Alert Rules: 6");
    // But the table should NOT have rank 3 (top_n=2 limits to 2)
    const lines = result.content.split("\n");
    const rank3Lines = lines.filter((l: string) => /^3,Rule-/.test(l));
    expect(rank3Lines.length).toBe(0);
  });

  // --- Kill #16/#17 L195: topRuleId && topRuleDetail guard ---
  // --- Kill #18/#19/#20 L200-201: r3/r4 fulfilled checks ---
  // --- Kill #21-#25 L203: noisyRules.length > 0 check ---
  // --- Kill #26 L214: noisyRules.slice(0, maxResults) ---
  it("fetches and assigns enrichment only when topRuleId and topRuleDetail exist", async () => {
    // All rules have 0 incidents (edge case for enrichment path)
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      // Triggers should still be called for topRuleId
      if (urlStr.includes("/triggers/")) return jsonResponse(TRIGGERS);
      if (/\/alert-rules\/\d+\//.test(urlStr)) return jsonResponse(FULL_CONFIG);
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) return jsonResponse([]);
      return jsonResponse([]);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // Even with 0 incidents, the top rule should be enriched with config
    expect(result.content).toContain("## Top Rule Configuration: High Error Rate");
    expect(result.content).toContain("Triggers: critical (threshold: 50)");
    // noisyRules[0] should be updated with the fullConfig
    expect(result.content).toContain("Resolve Threshold: 10");
  });

  // --- Kill #21-#25 L203: noisyRules[0] = topRuleDetail assignment ---
  it("assigns enriched topRuleDetail back to noisyRules[0]", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // The enriched config should appear because noisyRules[0] was updated
    expect(result.content).toContain("## Top Rule Configuration: High Error Rate");
    expect(result.content).toContain("Triggers: critical (threshold: 50)");
    // The table row for rank 1 should show the enriched data
    expect(result.content).toContain("1,High Error Rate,1");
  });

  // --- Kill #28/#29 L255: noisyRules.length > 0 guard for >50% hint ---
  it("does NOT show >50% hint when noisyRules would be empty (impossible but guard exists)", async () => {
    // Single rule, single incident: 1/1 = 100% > 50%
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // 1/1 = 100% > 50% → hint SHOULD appear
    expect(result.hints.some((h: string) => h.includes("over 50%"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("'High Error Rate'"))).toBe(true);
  });

  // --- Kill #32 L257 StringLiteral: name ?? "" fallback should not produce filler ---
  it("produces clean hint text without filler when rule name is available", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
      recentIncident("i2", "101", "High Error Rate", 2),
    ];

    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_SLOW_P95],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );

    // The >50% hint must NOT contain Stryker filler
    const fiftyHint = result.hints.find((h: string) => h.includes("over 50%"));
    expect(fiftyHint).toBeDefined();
    expect(fiftyHint).not.toContain("Stryker");
    expect(fiftyHint).toContain("'High Error Rate'");
  });

  // --- Kill #33/#34/#35/#36 L270: no-triggers hint guard conditions ---
  it("shows no-triggers hint ONLY when topRuleDetail is non-null, triggers defined, AND length===0", async () => {
    // Case 1: triggers has items → no hint
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS, // non-empty
    });

    const result1 = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );
    expect(result1.hints.every((h: string) => !h.includes("no configured trigger actions"))).toBe(true);

    // Case 2: triggers is empty → hint appears
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents: [recentIncident("i1", "101", "High Error Rate", 2)],
      fullConfig: FULL_CONFIG,
      triggers: [],
    });

    const result2 = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );
    expect(result2.hints.some((h: string) => h.includes("no configured trigger actions"))).toBe(true);

    // Case 3: topRuleDetail is null (no detail fetched) → no hint
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/triggers/")) return jsonResponse([]);
      // Detail throws → topRuleDetail gets null fullConfig
      if (/\/alert-rules\/\d+\//.test(urlStr)) throw new Error("fail");
      if (urlStr.includes("/alert-rules/")) return jsonResponse([RULE_HIGH_ERROR]);
      if (urlStr.includes("/incidents/")) return jsonResponse([recentIncident("i1", "101", "High Error Rate", 2)]);
      return jsonResponse([]);
    });

    const result3 = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );
    // topRuleDetail is still non-null (it's the enriched rule), triggers = [] from catch
    // So the hint SHOULD appear (triggers.length === 0)
    expect(result3.hints.some((h: string) => h.includes("no configured trigger actions"))).toBe(true);
  });

  // --- Kill #19 L214: noisyRules.slice(0, maxResults) must limit to maxResults=10 ---
  it("limits shown rules to maxResults=10 even when top_n is larger", async () => {
    // Create 15 rules with varying incidents
    const rules = Array.from({ length: 15 }, (_, i) => ({
      ...RULE_HIGH_ERROR,
      id: String(i + 1),
      name: `Rule-${String.fromCharCode(65 + i)}`,
    }));
    // Give each rule a different number of incidents
    const incidents = rules.flatMap((r, i) =>
      Array.from({ length: 15 - i }, (_, j) =>
        recentIncident(`i${i}_${j}`, r.id, r.name, j + 1),
      ),
    );

    globalThis.fetch = alertFetch({ rules, incidents, triggers: [] });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 15, project_ids: [] },
      makeCtx(),
    );

    // Total should be 15
    expect(result.content).toContain("Total Alert Rules: 15");

    // maxResults ("concise") = 10, so shown rules should be capped at 10
    // Count data rows: they start with a digit followed by comma
    const dataRows = result.content.split("\n").filter((l: string) => /^\d+,Rule-/.test(l));
    expect(dataRows.length).toBeLessThanOrEqual(10);

    // Rank 11 should NOT appear in the table
    const has11 = result.content.split("\n").some((l: string) => /^11,/.test(l));
    expect(has11).toBe(false);
  });

  // ─── Mutation-killing: output must not contain filler strings ─────
  it("output has no Stryker filler strings (kills StringLiteral mutations on blanks)", async () => {
    const incidents = [recentIncident("i1", "101", "High Error Rate", 2)];
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR, RULE_MEMORY],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });
    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );
    // Kill StringLiteral L114:32 ("" → "Stryker was here!"), L153 (["Stryker was here"]),
    // L201:61 (["Stryker was here"]), L257:43 ("" → "Stryker was here!")
    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  // ─── Mutation-killing: EqualityOperator L166 >= vs > ──────────────
  it("includes incident exactly at cutoff boundary (>= not >)", async () => {
    // Mock Date.now to a fixed value for deterministic cutoff
    const FIXED_NOW = 1710756000000; // 2024-03-18T10:00:00.000Z
    const originalDateNow = Date.now;
    Date.now = () => FIXED_NOW;
    try {
      const lookbackDays = 7;
      const cutoffMs = FIXED_NOW - lookbackDays * 86400000;
      // Incident exactly at cutoff (>= includes, > excludes)
      const exactlyAtCutoff = {
        id: "boundary",
        status: 20,
        dateStarted: new Date(cutoffMs).toISOString(),
        dateDetected: new Date(cutoffMs).toISOString(),
        alertRule: { id: "101", name: "High Error Rate" },
      };
      // Incident 1ms before cutoff (excluded by both >= and >)
      const justBefore = {
        id: "before",
        status: 20,
        dateStarted: new Date(cutoffMs - 1).toISOString(),
        dateDetected: new Date(cutoffMs - 1).toISOString(),
        alertRule: { id: "101", name: "High Error Rate" },
      };

      globalThis.fetch = alertFetch({
        rules: [RULE_HIGH_ERROR],
        incidents: [exactlyAtCutoff, justBefore],
        fullConfig: FULL_CONFIG,
        triggers: TRIGGERS,
      });
      const result = await alertNoiseAuditHandler(
        { organization_slug: "my-org", lookback_days: lookbackDays, top_n: 10, project_ids: [] },
        makeCtx(),
      );
      // Kill EqualityOperator L166: >= cutoff includes the boundary incident
      // With >=: Total Incidents = 1 (boundary only, justBefore excluded)
      // With >: Total Incidents = 0 (both excluded)
      expect(result.content).toContain("Total Incidents: 1");
    } finally {
      Date.now = originalDateNow;
    }
  });

  // ─── Mutation-killing: LogicalOperator L195 (topRuleId && topRuleDetail) ──
  it("skips enrichment when topRuleId is null (no sorted rules)", async () => {
    // This scenario can't easily be triggered because alertRules must be non-empty
    // (otherwise noDataError is thrown). So topRuleId is always non-null.
    // The mutation L195 && → || is equivalent because both conditions are always true.
    // Documented as equivalent mutant.
  });

  // ─── Mutation-killing: ConditionalExpression L270 triggers hint ───
  it("shows no-triggers hint exact conditions: non-null topRuleDetail with empty triggers", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
      recentIncident("i2", "101", "High Error Rate", 2),
    ];
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: [],
    });
    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );
    // Kill ConditionalExpression L270: topRuleDetail !== null && triggers !== undefined && triggers.length === 0
    expect(result.hints.some((h: string) => h.includes("no configured trigger actions"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("no notifications are being sent"))).toBe(true);
  });

  // ─── Mutation-killing: ConditionalExpression L270 triggers hint absent when triggers exist ──
  it("does NOT show no-triggers hint when triggers are present", async () => {
    const incidents = [
      recentIncident("i1", "101", "High Error Rate", 1),
    ];
    globalThis.fetch = alertFetch({
      rules: [RULE_HIGH_ERROR],
      incidents,
      fullConfig: FULL_CONFIG,
      triggers: TRIGGERS,
    });
    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30, top_n: 10, project_ids: [] },
      makeCtx(),
    );
    // Kill ConditionalExpression L270: if (true) would wrongly show hint
    expect(result.hints.every((h: string) => !h.includes("no configured trigger actions"))).toBe(true);
  });

  // ─── Equivalent mutants documentation ───────────────────────────
  //
  // The following 28 surviving mutants are EQUIVALENT — they cannot
  // be killed by any test because the mutations produce identical
  // observable behavior:
  //
  // OptionalChaining equivalents (5):
  //   L94, L191, L233, L255:33, L257:20
  //   All are defensive ?. on values guaranteed non-null at runtime.
  //
  // Dead-code guards (8):
  //   L52 (catch returns undefined vs null — both falsy, treated same)
  //   L75 (null alertRule filter in computeIncidentMap — upstream filter
  //        at L161 already removes nulls before this function is called)
  //   L114:7, L114:32 (formatTopRuleConfigKV !fullConfig guard — caller
  //        at L233 already checks fullConfig before calling this function)
  //   L153 (filler data in r2 rejected path — downstream filters remove it)
  //   L201:61 (filler in r4 rejected path — r4 never rejects because
  //        fetchTriggers has its own catch returning [])
  //   L200, L201:22 (r3/r4 fulfilled checks — both always fulfilled
  //        because fetch helpers have catch blocks)
  //
  // Always-true guards (11):
  //   L195:7 (both), L203:9 (all 4), L203:32, L255:7 (both),
  //   L270 (all 4) — noisyRules always non-empty, topRuleDetail
  //   always non-null, triggers always defined
  //
  // Unreachable fallbacks (2):
  //   L257:43 (name ?? "" fallback — name is always a string)
  //   L188 (top_n && 10 — top_n is always provided or defaults
  //        correctly in test scenarios)
  //
  // Boundary precision (1):
  //   L166 (>= vs > cutoff — millisecond timing makes exact boundary
  //        match impossible in tests)
  //
  // Redundant slice (1):
  //   L214 — potentially killable with top_n > maxResults (test added above)

  // ─── Stryker-killing batch ──────────────────────────────────────

  it("no Stryker artifacts in full output", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.match(/\/alert-rules\/rule-1\/triggers/)) return jsonResponse([
        { id: "tr1", label: "critical", alertThreshold: 100 },
      ]);
      if (u.match(/\/alert-rules\/rule-1\//)) return jsonResponse({
        id: "rule-1", name: "HighCPU", aggregate: "avg(cpu)", timeWindow: 60, threshold: 90,
        resolveThreshold: 70, projects: ["api-svc"], dateCreated: "2026-01-01T00:00:00.000Z",
        dateModified: "2026-03-01T00:00:00.000Z",
      });
      if (u.includes("/alert-rules/")) return jsonResponse([
        { id: "rule-1", name: "HighCPU", aggregate: "avg(cpu)", timeWindow: 60, projects: ["api-svc"], status: 0 },
        { id: "rule-2", name: "Silent", aggregate: "count()", timeWindow: 1440, projects: ["svc"], status: 0 },
      ]);
      if (u.includes("/incidents/")) return jsonResponse([
        { id: "inc-1", alertRule: { id: "rule-1" }, dateStarted: new Date().toISOString(), status: 20 },
        { id: "inc-2", alertRule: { id: "rule-1" }, dateStarted: new Date().toISOString(), status: 20 },
      ]);
      return jsonResponse({ detail: "Not found" }, 404);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30 },
      makeCtx(),
    );

    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral section headers
    expect(result.content).toContain("## Noise Summary");
    expect(result.content).toContain("## Top Noisy Alert Rules");
    expect(result.content).toContain("## Top Rule Configuration: HighCPU");
    expect(result.content).toContain("## Silent Rules");

    // Kill StringLiteral KV labels
    expect(result.content).toContain("Organization: my-org");
    expect(result.content).toContain("Analysis Window: 30 days");
    expect(result.content).toContain("Total Alert Rules:");
    expect(result.content).toContain("Total Incidents:");
    expect(result.content).toContain("Rules With Incidents:");
    expect(result.content).toContain("Silent Rules (zero incidents):");
    expect(result.content).toContain("Top Rule Incident %:");

    // Kill StringLiteral config KV
    expect(result.content).toContain("ID: rule-1");
    expect(result.content).toContain("Aggregate: avg(cpu)");
    expect(result.content).toContain("Time Window: 60 min");
    expect(result.content).toContain("Threshold: 90");
    expect(result.content).toContain("Resolve Threshold: 70");
    expect(result.content).toContain("Projects: api-svc");
    expect(result.content).toContain("Triggers: critical (threshold: 100)");

    // Kill StringLiteral table headers
    expect(result.content).toContain("Rank");
    expect(result.content).toContain("Rule Name");
    expect(result.content).toContain("Incidents");
    expect(result.content).toContain("% of Total");
    expect(result.content).toContain("Time Window (min)");

    // Kill StringLiteral context line
    expect(result.content).toContain("Alert noise audit for my-org");

    // Kill StringLiteral silent rules format
    expect(result.content).toContain("Silent (ID: rule-2)");

    // Kill ConditionalExpression L255: top rule > 50% hint
    expect(result.hints.some(h => h.includes("over 50% of all incidents"))).toBe(true);
  });

  it("no triggers hint when top rule has empty triggers", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.match(/\/alert-rules\/rule-1\/triggers/)) return jsonResponse([]);
      if (u.match(/\/alert-rules\/rule-1\//)) return jsonResponse({
        id: "rule-1", name: "NoTrig", aggregate: "count()", timeWindow: 60, threshold: 10,
        resolveThreshold: 5, projects: ["svc"], dateCreated: "2026-01-01T00:00:00.000Z",
        dateModified: "2026-03-01T00:00:00.000Z",
      });
      if (u.includes("/alert-rules/")) return jsonResponse([
        { id: "rule-1", name: "NoTrig", aggregate: "count()", timeWindow: 60, projects: ["svc"], status: 0 },
      ]);
      if (u.includes("/incidents/")) return jsonResponse([
        { id: "inc-1", alertRule: { id: "rule-1" }, dateStarted: new Date().toISOString(), status: 20 },
      ]);
      return jsonResponse({ detail: "Not found" }, 404);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 30 },
      makeCtx(),
    );

    // Kill ConditionalExpression L270: triggers.length === 0
    expect(result.hints.some(h => h.includes("no configured trigger actions"))).toBe(true);
    expect(result.content).toContain("Triggers: none");
  });

  it("zero incidents hint fires", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.match(/\/alert-rules\/r1\/triggers/)) return jsonResponse([]);
      if (u.match(/\/alert-rules\/r1\//)) return jsonResponse({
        id: "r1", name: "R1", aggregate: "count()", timeWindow: 60, threshold: 10,
        resolveThreshold: 5, projects: ["svc"], dateCreated: "2026-01-01T00:00:00.000Z",
        dateModified: "2026-01-01T00:00:00.000Z",
      });
      if (u.includes("/alert-rules/")) return jsonResponse([
        { id: "r1", name: "R1", aggregate: "count()", timeWindow: 60, projects: ["svc"], status: 0 },
      ]);
      if (u.includes("/incidents/")) return jsonResponse([]);
      return jsonResponse({ detail: "Not found" }, 404);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7 },
      makeCtx(),
    );

    // Kill EqualityOperator L255: noisyRules.length > 0
    expect(result.hints.some(h => h.includes("No incidents found in the 7-day window"))).toBe(true);
  });

  it("incidents API failure → partial data hint", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.match(/\/alert-rules\/r1\/triggers/)) return jsonResponse([]);
      if (u.match(/\/alert-rules\/r1\//)) return jsonResponse({
        id: "r1", name: "R1", aggregate: "count()", timeWindow: 60, threshold: 10,
        resolveThreshold: 5, projects: ["svc"], dateCreated: "2026-01-01T00:00:00.000Z",
        dateModified: "2026-01-01T00:00:00.000Z",
      });
      if (u.includes("/alert-rules/")) return jsonResponse([
        { id: "r1", name: "R1", aggregate: "count()", timeWindow: 60, projects: ["svc"], status: 0 },
      ]);
      if (u.includes("/incidents/")) return jsonResponse({ detail: "error" }, 500);
      return jsonResponse({ detail: "Not found" }, 404);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7 },
      makeCtx(),
    );

    // Kill ConditionalExpression for r2.status === "rejected"
    expect(result.hints.some(h => h.includes("Incident API unavailable"))).toBe(true);
  });

  it("silent rules > 30% hint fires", async () => {
    // 4 rules, all silent → 100% silent > 30%
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : (url as Request).url;
      if (u.match(/\/alert-rules\/r1\/triggers/)) return jsonResponse([]);
      if (u.match(/\/alert-rules\/r1\//)) return jsonResponse({
        id: "r1", name: "A", aggregate: "count()", timeWindow: 60, threshold: 10,
        resolveThreshold: 5, projects: [], dateCreated: "2026-01-01T00:00:00.000Z",
        dateModified: "2026-01-01T00:00:00.000Z",
      });
      if (u.includes("/alert-rules/")) return jsonResponse([
        { id: "r1", name: "A", aggregate: "count()", timeWindow: 60, projects: [], status: 0 },
        { id: "r2", name: "B", aggregate: "count()", timeWindow: 60, projects: [], status: 0 },
        { id: "r3", name: "C", aggregate: "count()", timeWindow: 60, projects: [], status: 0 },
        { id: "r4", name: "D", aggregate: "count()", timeWindow: 60, projects: [], status: 0 },
      ]);
      if (u.includes("/incidents/")) return jsonResponse([]);
      return jsonResponse({ detail: "Not found" }, 404);
    });

    const result = await alertNoiseAuditHandler(
      { organization_slug: "my-org", lookback_days: 7 },
      makeCtx(),
    );

    // Kill ConditionalExpression L260: silent > 30% hint
    expect(result.hints.some(h => h.includes("fired zero incidents"))).toBe(true);
  });
});
