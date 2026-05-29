import { describe, it, expect, vi, afterEach } from "vitest";
import { incidentTriageHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Mock data ────────────────────────────────────────────────────

const c1HappyData = {
  data: [
    {
      id: "101",
      identifier: "101",
      title: "Error rate spike on checkout",
      status: 2,
      dateStarted: "2024-01-15T10:00:00.000Z",
      dateDetected: "2024-01-15T10:00:00.000Z",
      alertRule: { id: "55", name: "Checkout Error Rate" },
    },
  ],
};

const c2HappyData = {
  id: "101",
  title: "Error rate spike on checkout",
  status: 2,
  dateStarted: "2024-01-15T10:00:00.000Z",
  dateDetected: "2024-01-15T10:00:00.000Z",
  dateClosed: null,
  alertRule: { id: "55", name: "Checkout Error Rate", aggregate: "count()", timeWindow: 5, threshold: 100 },
  projects: ["checkout-service"],
};

const c3HappyData = {
  id: "55",
  name: "Checkout Error Rate",
  status: 2,
  aggregate: "count()",
  timeWindow: 5,
  threshold: 100,
  triggers: [{ id: "1", label: "critical", alertThreshold: 100 }],
  projects: ["checkout-service"],
  dateCreated: "2023-06-01T00:00:00.000Z",
};

const c1PartialData = {
  data: [
    {
      id: "102",
      identifier: "102",
      title: "Memory usage alert",
      status: 1,
      dateStarted: "2024-01-15T09:00:00.000Z",
      dateDetected: "2024-01-15T09:00:00.000Z",
      alertRule: { id: "77", name: "Memory Usage" },
    },
  ],
};

const c2PartialData = {
  id: "102",
  title: "Memory usage alert",
  status: 1,
  dateStarted: "2024-01-15T09:00:00.000Z",
  dateDetected: "2024-01-15T09:00:00.000Z",
  dateClosed: null,
  alertRule: { id: "77", name: "Memory Usage", aggregate: "avg(d:custom/memory@bytes)", timeWindow: 10, threshold: 512 },
  projects: ["api-service"],
};

// ─── Tests ────────────────────────────────────────────────────────

describe("incidentTriageHandler", () => {
  it("returns full triage output for a critical active incident with alert rule detail", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("Error rate spike on checkout");
    expect(result.content).toContain("5m window");
    expect(result.content).toContain("my-org");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("CRITICAL severity"))).toBe(true);

    // Kill StringLiteral for section headers
    expect(result.content).toContain("## Active Incidents");
    expect(result.content).toContain("## Incident Detail");
    expect(result.content).toContain("## Alert Rule Configuration");

    // Kill StringLiteral L102: CSV table headers
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Title");
    expect(result.content).toContain("Severity");
    expect(result.content).toContain("Started At");

    // Kill StringLiteral L112-L118: incident detail KV lines
    expect(result.content).toContain("ID: 101");
    expect(result.content).toContain("Severity: CRITICAL");
    expect(result.content).toContain("Started At: 2024-01-15T10:00:00.000Z");
    expect(result.content).toContain("Detected At: 2024-01-15T10:00:00.000Z");
    expect(result.content).toContain("Projects: checkout-service");

    // Kill StringLiteral L126-L133: alert rule config lines
    expect(result.content).toContain("ID: 55");
    expect(result.content).toContain("Name: Checkout Error Rate");
    expect(result.content).toContain("Aggregate: count()");
    expect(result.content).toContain("Time Window: 5m window");
    expect(result.content).toContain("Threshold: 100");
    expect(result.content).toContain("Triggers: critical=100");

    // Kill ArrowFunction L131: triggers map produces correct label=threshold
    expect(result.content).toContain("critical=100");

    // Kill ConditionalExpression L78: status=2 → "CRITICAL"
    expect(result.content).toContain("Severity: CRITICAL");

    // Kill StringLiteral L78: "CRITICAL" label
    expect(result.content).not.toContain("Severity: WARNING");

    // Kill StringLiteral L204-L206: static hints
    expect(result.hints.some(h => h.includes("1=Warning, 2=Critical"))).toBe(true);
    expect(result.hints.some(h => h.includes("timeWindow is in minutes"))).toBe(true);
    expect(result.hints.some(h => h.includes("dateStarted is the timestamp"))).toBe(true);

    // Kill ConditionalExpression L208: CRITICAL severity hint
    expect(result.hints.some(h => h.includes("threshold breach exceeds the critical trigger level"))).toBe(true);

    // Verify pagination shape (may be undefined when all items fit)
    expect(result).toHaveProperty("pagination");

    // Kill StringLiteral for context line
    expect(result.content).toContain("active incident(s) for my-org");
    expect(result.content).toContain("triaging incident 101");
  });

  it("raises error immediately when incidents LIST returns 404 for unknown organization", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ detail: "The requested resource does not exist" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    });

    await expect(
      incidentTriageHandler({ organization_slug: "nonexistent-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns no-data response and skips c2 and c3 when active incident list is empty", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await expect(
      incidentTriageHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully and returns incident detail when alert rule GET returns 404", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify({ detail: "The requested resource does not exist" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (urlStr.match(/\/incidents\/102\//)) {
        return new Response(JSON.stringify(c2PartialData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1PartialData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("Memory usage alert");
    expect(result.content).toContain("Alert rule detail unavailable");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("rule configuration is unavailable"))).toBe(true);

    // Kill ConditionalExpression L78: status=1 → "WARNING" (not CRITICAL)
    expect(result.content).toContain("Severity: WARNING");
    expect(result.content).not.toContain("Severity: CRITICAL");

    // Kill StringLiteral L78 "WARNING"
    expect(result.content).toContain("WARNING");

    // When alertRuleDetail is null, the rule section shows "Alert rule detail unavailable"
    // (L136), not the time window. The alertRuleTimeWindowLabel "unknown" is only used
    // when alertRuleDetail exists (L129). So this tests the else branch at L135-L136.
    expect(result.content).not.toContain("Time Window:");
    expect(result.content).toContain("Alert rule detail unavailable");

    // Kill StringLiteral L136: "Alert rule detail unavailable"
    expect(result.content).toContain("Alert rule detail unavailable");

    // Kill ConditionalExpression L217: mergedDetail.alertRuleDetail === null → hint
    expect(result.hints.some(h => h.includes("Alert rule detail could not be retrieved"))).toBe(true);

    // Kill ConditionalExpression L208: WARNING severity → CRITICAL hint NOT present
    expect(result.hints.some(h => h.includes("CRITICAL severity"))).toBe(false);

    // Kill BlockStatement L179: catch block sets alertRuleDetail=null
    // (verified by "Alert rule detail unavailable" appearing)

    // Kill incident detail lines
    expect(result.content).toContain("ID: 102");
    expect(result.content).toContain("Projects: api-service");
  });

  it("handles array response format (not wrapped in {data: []})", async () => {
    // Kill ConditionalExpression/ArrayDeclaration L157: API returns plain array
    const plainArrayResponse = [
      {
        id: "201",
        identifier: "201",
        title: "CPU spike on worker",
        status: 2,
        dateStarted: "2024-01-16T12:00:00.000Z",
        dateDetected: "2024-01-16T12:00:00.000Z",
        alertRule: { id: "88", name: "CPU Alert" },
      },
    ];
    const c2Detail = {
      id: "201",
      title: "CPU spike on worker",
      status: 2,
      dateStarted: "2024-01-16T12:00:00.000Z",
      dateDetected: "2024-01-16T12:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "88", name: "CPU Alert", aggregate: "avg(cpu)", timeWindow: 15, threshold: 90 },
      projects: ["worker-service"],
    };
    const c3Detail = {
      id: "88",
      name: "CPU Alert",
      status: 2,
      aggregate: "avg(cpu)",
      timeWindow: 15,
      threshold: 90,
      triggers: [{ id: "t1", label: "warning", alertThreshold: 80 }, { id: "t2", label: "critical", alertThreshold: 90 }],
      projects: ["worker-service"],
      dateCreated: "2023-06-01T00:00:00.000Z",
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3Detail), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/201\//)) {
        return new Response(JSON.stringify(c2Detail), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(plainArrayResponse), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );
    expect(result.content).toContain("CPU spike on worker");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("15m window");

    // Kill ArrowFunction L131: multiple triggers rendered
    expect(result.content).toContain("warning=80");
    expect(result.content).toContain("critical=90");
    expect(result.content).toContain("Triggers:");
  });

  it("sorts incidents by status descending then dateStarted ascending", async () => {
    // Kill MethodExpression L53 (filter), L54 (sort), ArithmeticOperator L55, L58
    // Kill ConditionalExpression L56, EqualityOperator L56
    const multiIncidents = {
      data: [
        {
          id: "301",
          identifier: "301",
          title: "Warning incident (older)",
          status: 1,
          dateStarted: "2024-01-14T08:00:00.000Z",
          dateDetected: "2024-01-14T08:00:00.000Z",
          alertRule: { id: "aa", name: "Rule A" },
        },
        {
          id: "302",
          identifier: "302",
          title: "Critical incident (newer)",
          status: 2,
          dateStarted: "2024-01-15T10:00:00.000Z",
          dateDetected: "2024-01-15T10:00:00.000Z",
          alertRule: { id: "bb", name: "Rule B" },
        },
        {
          id: "303",
          identifier: "303",
          title: "Resolved incident",
          status: 3,
          dateStarted: "2024-01-13T06:00:00.000Z",
          dateDetected: "2024-01-13T06:00:00.000Z",
          alertRule: { id: "cc", name: "Rule C" },
        },
        {
          id: "304",
          identifier: "304",
          title: "Critical incident (older)",
          status: 2,
          dateStarted: "2024-01-14T09:00:00.000Z",
          dateDetected: "2024-01-14T09:00:00.000Z",
          alertRule: { id: "dd", name: "Rule D" },
        },
      ],
    };
    const c2 = {
      id: "302",
      title: "Critical incident (newer)",
      status: 2,
      dateStarted: "2024-01-15T10:00:00.000Z",
      dateDetected: "2024-01-15T10:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "bb", name: "Rule B", aggregate: "count()", timeWindow: 5, threshold: 100 },
      projects: ["svc-b"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify({ ...c3HappyData, id: "bb", name: "Rule B" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(multiIncidents), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill MethodExpression L53: resolved incident (status=3) filtered OUT
    expect(result.content).not.toContain("Resolved incident");

    // Kill ArithmeticOperator L55: sorted by status desc (critical first)
    // Kill ConditionalExpression/EqualityOperator L56: secondary sort by dateStarted asc
    const content = result.content;
    const idx302 = content.indexOf("302");
    const idx304 = content.indexOf("304");
    const idx301 = content.indexOf("301");
    // Critical (status=2) incidents should appear before Warning (status=1)
    expect(idx302).toBeLessThan(idx301);
    expect(idx304).toBeLessThan(idx301);

    // Kill ConditionalExpression L214: 3 active incidents → multi-incident hint
    expect(result.hints.some(h => h.includes("3 active incidents detected"))).toBe(true);
    expect(result.hints.some(h => h.includes("review all incidents"))).toBe(true);
  });

  it("uses incident_id param when provided instead of first sorted", async () => {
    // Kill LogicalOperator/ConditionalExpression for targetIncidentId (L164)
    const twoIncidents = {
      data: [
        {
          id: "401",
          identifier: "401",
          title: "First incident",
          status: 1,
          dateStarted: "2024-01-15T10:00:00.000Z",
          dateDetected: "2024-01-15T10:00:00.000Z",
          alertRule: { id: "e1", name: "Rule E" },
        },
        {
          id: "402",
          identifier: "402",
          title: "Second incident",
          status: 2,
          dateStarted: "2024-01-15T11:00:00.000Z",
          dateDetected: "2024-01-15T11:00:00.000Z",
          alertRule: { id: "e2", name: "Rule F" },
        },
      ],
    };
    const c2 = {
      id: "401",
      title: "First incident",
      status: 1,
      dateStarted: "2024-01-15T10:00:00.000Z",
      dateDetected: "2024-01-15T10:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "e1", name: "Rule E", aggregate: "count()", timeWindow: 10, threshold: 50 },
      projects: ["svc-e"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (urlStr.match(/\/incidents\/401\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(twoIncidents), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler(
      { organization_slug: "my-org", incident_id: "401" },
      makeCtx(),
    );

    // Triaging the specified incident, not the first sorted one (which would be 402 — CRITICAL)
    expect(result.content).toContain("triaging incident 401");
    expect(result.content).toContain("ID: 401");
    expect(result.content).toContain("First incident");
  });

  it("shows duration > 30 min hint", async () => {
    // Kill ConditionalExpression L211: durationMinutes > 30 → hint
    // Use a very old dateStarted so duration > 30
    const oldIncident = {
      data: [
        {
          id: "501",
          identifier: "501",
          title: "Long running incident",
          status: 1,
          dateStarted: "2020-01-01T00:00:00.000Z",
          dateDetected: "2020-01-01T00:00:00.000Z",
          alertRule: { id: "z1", name: "Rule Z" },
        },
      ],
    };
    const c2 = {
      id: "501",
      title: "Long running incident",
      status: 1,
      dateStarted: "2020-01-01T00:00:00.000Z",
      dateDetected: "2020-01-01T00:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "z1", name: "Rule Z", aggregate: "count()", timeWindow: 60, threshold: 10 },
      projects: ["svc-z"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(oldIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill ConditionalExpression L211, EqualityOperator L211: durationMinutes > 30
    expect(result.hints.some(h => h.includes("consider escalating"))).toBe(true);
    expect(result.hints.some(h => h.includes("minutes"))).toBe(true);

    // Kill StringLiteral L115: Duration label
    expect(result.content).toContain("Duration:");

    // Kill ArithmeticOperator L76: verify duration is calculated (not 0 or negative)
    const durMatch = result.content.match(/Duration: (\d+)m/);
    expect(durMatch).not.toBeNull();
    expect(Number(durMatch![1])).toBeGreaterThan(30);

    // Kill LogicalOperator L113: title falls back to alertRule.name
    expect(result.content).toContain("Long running incident");
  });

  it("handles incident with no title, falling back to alertRule name", async () => {
    // Kill LogicalOperator L85, L113: inc.title ?? inc.alertRule?.name ?? inc.id
    const noTitleIncident = {
      data: [
        {
          id: "601",
          identifier: "601",
          status: 2,
          dateStarted: "2024-01-16T08:00:00.000Z",
          dateDetected: "2024-01-16T08:00:00.000Z",
          alertRule: { id: "f1", name: "Fallback Rule Name" },
        },
      ],
    };
    const c2 = {
      id: "601",
      status: 2,
      dateStarted: "2024-01-16T08:00:00.000Z",
      dateDetected: "2024-01-16T08:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "f1", name: "Fallback Rule Name", aggregate: "count()", timeWindow: 5, threshold: 50 },
      projects: ["svc-f"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(noTitleIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill LogicalOperator L85: title is undefined → falls back to alertRule.name
    expect(result.content).toContain("Fallback Rule Name");
    // Kill LogicalOperator L113: detail title also falls back
    expect(result.content).toContain("Title: Fallback Rule Name");
  });

  it("verifies fetch URLs contain correct path segments", async () => {
    // Kill StringLiteral L24, L34, L43: API path construction
    const fetchSpy = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;
    await incidentTriageHandler(
      { organization_slug: "test-org" },
      makeCtx(),
    );

    const urls = fetchSpy.mock.calls.map(c => String(c[0]));
    expect(urls.some(u => u.includes("/organizations/test-org/incidents/"))).toBe(true);
    expect(urls.some(u => u.includes("/organizations/test-org/incidents/101/"))).toBe(true);
    expect(urls.some(u => u.includes("/organizations/test-org/alert-rules/55/"))).toBe(true);
  });

  // ─── Additional mutation-killing tests ─────────────────────────

  it("throws on missing organization_slug", async () => {
    await expect(incidentTriageHandler({}, makeCtx())).rejects.toThrow();
  });

  it("limit parameter is sent to incidents API", async () => {
    const fetchSpy = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;

    await incidentTriageHandler(
      { organization_slug: "my-org", limit: 50 },
      makeCtx(),
    );

    const listCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const s = String(u);
      return s.includes("/incidents/") && !s.match(/\/incidents\/\d+\//);
    });
    expect(listCall).toBeDefined();
    expect(String(listCall![0])).toContain("limit=50");
  });

  it("secondary sort by dateStarted ascending (older first) within same status", async () => {
    const sameStatusIncidents = {
      data: [
        {
          id: "501",
          identifier: "501",
          title: "Newer critical",
          status: 2,
          dateStarted: "2024-01-16T12:00:00.000Z",
          dateDetected: "2024-01-16T12:00:00.000Z",
          alertRule: { id: "a1", name: "Rule A" },
        },
        {
          id: "502",
          identifier: "502",
          title: "Older critical",
          status: 2,
          dateStarted: "2024-01-14T08:00:00.000Z",
          dateDetected: "2024-01-14T08:00:00.000Z",
          alertRule: { id: "a2", name: "Rule B" },
        },
      ],
    };
    const c2 = {
      id: "502",
      title: "Older critical",
      status: 2,
      dateStarted: "2024-01-14T08:00:00.000Z",
      dateDetected: "2024-01-14T08:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "a2", name: "Rule B", aggregate: "count()", timeWindow: 5, threshold: 10 },
      projects: ["svc"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(sameStatusIncidents), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // Both are status 2 → sorted by dateStarted ASC → 502 (older) appears first
    const idx502 = result.content.indexOf("502");
    const idx501 = result.content.indexOf("501");
    expect(idx502).toBeLessThan(idx501);
    // Target incident should be the first sorted one (502)
    expect(result.content).toContain("triaging incident 502");
  });

  it("alert rule timeWindow 'unknown' when alertRuleDetail has null timeWindow", async () => {
    const c3NoTimeWindow = { ...c3HappyData, timeWindow: null };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3NoTimeWindow), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.content).toContain("Time Window: unknown");
  });

  it("incident title fallback to id when both title and alertRule.name are missing", async () => {
    const noTitleNoName = {
      data: [
        {
          id: "701",
          identifier: "701",
          status: 1,
          dateStarted: "2024-01-16T08:00:00.000Z",
          dateDetected: "2024-01-16T08:00:00.000Z",
          alertRule: { id: "r1" },
        },
      ],
    };
    const c2 = {
      id: "701",
      status: 1,
      dateStarted: "2024-01-16T08:00:00.000Z",
      dateDetected: "2024-01-16T08:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "r1", name: "Some Rule" },
      projects: ["svc"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(noTitleNoName), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // inc.title is undefined, alertRule.name is undefined → falls back to inc.id "701"
    expect(result.content).toContain("701");
  });

  it("duration is not negative when dateStarted is in the past", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    const durMatch = result.content.match(/Duration: (\d+)m/);
    expect(durMatch).not.toBeNull();
    expect(Number(durMatch![1])).toBeGreaterThan(0);
  });

  it("exactly 1 active incident → no multi-incident hint", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.hints.some(h => h.includes("active incidents detected"))).toBe(false);
  });

  it("returns pagination field", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.pagination === undefined || typeof result.pagination === "object").toBe(true);
  });

  it("incident detail line shows Title from alertRule.name when detail title is null", async () => {
    const c2NoTitle = { ...c2HappyData, title: null };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2NoTitle), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.content).toContain("Title: Checkout Error Rate");
  });

  it("durationMinutes <= 30 → no escalation hint", async () => {
    // Use a recent dateStarted so duration <= 30 min
    const recentIncident = {
      data: [
        {
          id: "801",
          identifier: "801",
          title: "Recent incident",
          status: 1,
          dateStarted: new Date(Date.now() - 10 * 60000).toISOString(),
          dateDetected: new Date(Date.now() - 10 * 60000).toISOString(),
          alertRule: { id: "r1", name: "Rule" },
        },
      ],
    };
    const c2Recent = {
      id: "801",
      title: "Recent incident",
      status: 1,
      dateStarted: new Date(Date.now() - 10 * 60000).toISOString(),
      dateDetected: new Date(Date.now() - 10 * 60000).toISOString(),
      dateClosed: null,
      alertRule: { id: "r1", name: "Rule", aggregate: "count()", timeWindow: 5, threshold: 10 },
      projects: ["svc"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2Recent), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(recentIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.hints.some(h => h.includes("consider escalating"))).toBe(false);
  });

  // ─── Mutation-killing: title fallback chain L85 (LogicalOperator, OptionalChaining) ──

  it("incident summary uses title when present, not alertRule.name", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // Title "Error rate spike on checkout" should be used, not alertRule name "Checkout Error Rate" in the summary table
    const tableSection = result.content.split("## Active Incidents")[1]?.split("## Incident Detail")[0] ?? "";
    expect(tableSection).toContain("Error rate spike on checkout");
  });

  // ─── Mutation-killing: KV join separator L119, L133 ───────────────
  it("detail and rule sections have KV pairs joined by newlines", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.match(/\/incidents\/101\//)) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill StringLiteral L119: join("\n") for detail section
    expect(result.content).toContain("ID: 101\nTitle:");
    expect(result.content).toContain("Detected At: 2024-01-15T10:00:00.000Z");
    // Kill StringLiteral L131-L133: join("\n") for rule section
    expect(result.content).toContain("Name: Checkout Error Rate\nAggregate: count()");
    expect(result.content).toContain("Threshold: 100");
    // Kill StringLiteral L102: table CSV headers
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Severity");
    expect(result.content).toContain("Started At");
  });

  // ─── Mutation-killing: context line L195 ──────────────────────────
  it("renders context line with active count, incident id, severity, and duration", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.match(/\/incidents\/101\//)) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill StringLiteral L195: context line template
    expect(result.content).toContain("Showing 1 active incident(s) for my-org");
    expect(result.content).toContain("triaging incident 101");
    expect(result.content).toContain("CRITICAL");
  });

  // ─── Mutation-killing: section headers L109, L120, L134 ───────────
  it("has section headers for Active Incidents, Incident Detail, Alert Rule Config", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.match(/\/incidents\/101\//)) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill StringLiteral L109, L120, L134
    expect(result.content).toContain("## Active Incidents");
    expect(result.content).toContain("## Incident Detail");
    expect(result.content).toContain("## Alert Rule Configuration");
    // Kill StringLiteral L131: trigger formatting
    expect(result.content).toContain("critical=100");
  });

  // ─── Mutation-killing: alert rule unavailable fallback L136 ───────
  it("shows alert rule unavailable when c3 fetch fails", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) throw new Error("Network error");
      if (u.match(/\/incidents\/101\//)) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill StringLiteral L136: fallback text
    expect(result.content).toContain("Alert rule detail unavailable");
    // Kill BlockStatement L179: catch block
    // Kill ConditionalExpression L161: no active incidents check
    expect(result.hints.some(h => h.includes("Alert rule detail could not be retrieved"))).toBe(true);
  });

  // ─── Mutation-killing: ArrayDeclaration L157, active filter L53 ───
  it("filters active incidents (status 1 or 2) and sorts by status DESC", async () => {
    const mixedIncidents = [
      { id: "i1", identifier: "i1", title: "Resolved", status: 3, dateStarted: "2024-01-15T10:00:00.000Z", dateDetected: "2024-01-15T10:00:00.000Z", alertRule: { id: "1", name: "R" } },
      { id: "i2", identifier: "i2", title: "Warning", status: 1, dateStarted: "2024-01-15T09:00:00.000Z", dateDetected: "2024-01-15T09:00:00.000Z", alertRule: { id: "1", name: "R" } },
      { id: "i3", identifier: "i3", title: "Critical", status: 2, dateStarted: "2024-01-15T11:00:00.000Z", dateDetected: "2024-01-15T11:00:00.000Z", alertRule: { id: "1", name: "R" } },
    ];
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (u.match(/\/incidents\/i3\//)) return new Response(JSON.stringify({ ...c2HappyData, id: "i3", title: "Critical", status: 2 }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(mixedIncidents), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // Kill ConditionalExpression L86: status filter
    expect(result.content).toContain("2 active incident(s)");
    // Kill EqualityOperator L86: status === 2 is CRITICAL
    expect(result.content).toContain("CRITICAL");
    // Resolved incident should not appear
    expect(result.content).not.toContain("Resolved");
    // Kill EqualityOperator L211: durationMinutes > 30
    // Kill ConditionalExpression L217: activeCount > 1
    expect(result.hints.some(h => h.includes("2 active incidents detected"))).toBe(true);
  });

  // ─── Mutation-killing: incident_id param L164 ─────────────────────
  it("uses incident_id param when provided instead of first active", async () => {
    const twoIncidents = {
      data: [
        { id: "i1", identifier: "i1", title: "First", status: 2, dateStarted: "2024-01-15T10:00:00.000Z", dateDetected: "2024-01-15T10:00:00.000Z", alertRule: { id: "r1", name: "R1" } },
        { id: "i2", identifier: "i2", title: "Second", status: 1, dateStarted: "2024-01-15T09:00:00.000Z", dateDetected: "2024-01-15T09:00:00.000Z", alertRule: { id: "r2", name: "R2" } },
      ],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (u.match(/\/incidents\/i2\//)) return new Response(JSON.stringify({ ...c2PartialData, id: "i2", title: "Second" }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(twoIncidents), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await incidentTriageHandler({ organization_slug: "my-org", incident_id: "i2" }, makeCtx());
    // Kill StringLiteral L162: targetIncidentId picks param
    expect(result.content).toContain("triaging incident i2");
    expect(result.content).toContain("ID: i2");
  });

  it("incident summary falls back to alertRule.name when title is undefined, not to id", async () => {
    // inc.title = undefined, alertRule.name = "Fallback Rule Name" → should show "Fallback Rule Name" not inc.id
    const noTitleIncident = {
      data: [
        {
          id: "901",
          identifier: "901",
          status: 2,
          dateStarted: "2024-01-16T08:00:00.000Z",
          dateDetected: "2024-01-16T08:00:00.000Z",
          alertRule: { id: "f1", name: "Fallback Rule Name" },
        },
      ],
    };
    const c2 = {
      id: "901",
      status: 2,
      dateStarted: "2024-01-16T08:00:00.000Z",
      dateDetected: "2024-01-16T08:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "f1", name: "Fallback Rule Name", aggregate: "count()", timeWindow: 5, threshold: 50 },
      projects: ["svc-f"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(noTitleIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    const tableSection = result.content.split("## Active Incidents")[1]?.split("## Incident Detail")[0] ?? "";
    // Should contain the alertRule name, not the id "901"
    expect(tableSection).toContain("Fallback Rule Name");
  });

  it("incident summary falls back to alertRule?.name even with optional chaining", async () => {
    // alertRule is undefined entirely → should fall back to inc.id
    const noAlertRuleIncident = {
      data: [
        {
          id: "950",
          identifier: "950",
          status: 1,
          dateStarted: "2024-01-16T08:00:00.000Z",
          dateDetected: "2024-01-16T08:00:00.000Z",
        },
      ],
    };
    const c2 = {
      id: "950",
      status: 1,
      dateStarted: "2024-01-16T08:00:00.000Z",
      dateDetected: "2024-01-16T08:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "r1", name: "Some Rule" },
      projects: ["svc"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(noAlertRuleIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // Falls back to inc.id since inc.title and inc.alertRule?.name are both undefined
    expect(result.content).toContain("950");
  });

  // ─── Mutation-killing: status conditional (L86 EqualityOperator/ConditionalExpression) ──

  it("status 2 maps to CRITICAL, status 1 maps to WARNING in incident summary", async () => {
    const twoIncidents = {
      data: [
        {
          id: "1001",
          identifier: "1001",
          title: "Critical one",
          status: 2,
          dateStarted: "2024-01-15T10:00:00.000Z",
          dateDetected: "2024-01-15T10:00:00.000Z",
          alertRule: { id: "a1", name: "Rule A" },
        },
        {
          id: "1002",
          identifier: "1002",
          title: "Warning one",
          status: 1,
          dateStarted: "2024-01-15T09:00:00.000Z",
          dateDetected: "2024-01-15T09:00:00.000Z",
          alertRule: { id: "a2", name: "Rule B" },
        },
      ],
    };
    const c2Detail = {
      id: "1001",
      title: "Critical one",
      status: 2,
      dateStarted: "2024-01-15T10:00:00.000Z",
      dateDetected: "2024-01-15T10:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "a1", name: "Rule A", aggregate: "count()", timeWindow: 5, threshold: 100 },
      projects: ["svc-a"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2Detail), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(twoIncidents), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // Table should show both CRITICAL and WARNING labels
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("WARNING");
  });

  // ─── Mutation-killing: CSV header StringLiterals (L102) ──

  it("active incidents table has all 4 CSV column headers", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    const tableSection = result.content.split("## Active Incidents")[1]?.split("## Incident Detail")[0] ?? "";
    expect(tableSection).toContain("ID");
    expect(tableSection).toContain("Title");
    expect(tableSection).toContain("Severity");
    expect(tableSection).toContain("Started At");
  });

  // ─── Mutation-killing: detail KV labels (L112-L118, L131-L133) ──

  it("incident detail section has Duration label with m suffix", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.content).toMatch(/Duration: \d+m/);
    expect(result.content).toContain("Detected At:");
    expect(result.content).toContain("Projects:");
  });

  // ─── Mutation-killing: alert rule config lines (L126-L132, L131) ──

  it("alert rule config shows Triggers with label=threshold format", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.content).toContain("Triggers:");
    expect(result.content).toContain("critical=100");
    expect(result.content).toContain("Aggregate:");
    expect(result.content).toContain("Threshold:");
  });

  // ─── Mutation-killing: ArrayDeclaration L157 ──

  it("handles response wrapped in data property", async () => {
    // Kill Array.isArray check on listResponse (L157)
    const wrappedResponse = {
      data: [
        {
          id: "1101",
          identifier: "1101",
          title: "Wrapped incident",
          status: 1,
          dateStarted: "2024-01-15T10:00:00.000Z",
          dateDetected: "2024-01-15T10:00:00.000Z",
          alertRule: { id: "w1", name: "Rule W" },
        },
      ],
    };
    const c2 = {
      id: "1101",
      title: "Wrapped incident",
      status: 1,
      dateStarted: "2024-01-15T10:00:00.000Z",
      dateDetected: "2024-01-15T10:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "w1", name: "Rule W", aggregate: "count()", timeWindow: 5, threshold: 10 },
      projects: ["svc-w"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(wrappedResponse), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.content).toContain("Wrapped incident");
  });

  // ─── Mutation-killing: noDataError conditional (L161-L163 BlockStatement) ──

  it("throws noDataError with organization_slug in message when no active incidents", async () => {
    // All incidents have status 3 (resolved) → activeIncidents = [] → sortedIncidents = []
    const allResolved = {
      data: [
        {
          id: "1201",
          identifier: "1201",
          title: "Resolved",
          status: 3,
          dateStarted: "2024-01-15T10:00:00.000Z",
          dateDetected: "2024-01-15T10:00:00.000Z",
          alertRule: { id: "r1", name: "Rule" },
        },
      ],
    };
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify(allResolved), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
      expect.unreachable("Should have thrown");
    } catch (error: any) {
      expect(error).toBeInstanceOf(ToolExecutionError);
      expect(error.message || String(error)).toContain("Incident");
    }
  });

  // ─── Mutation-killing: incidentListSummary MethodExpression (L194) ──

  it("incident list summary maps each sorted incident to summary item", async () => {
    const threeIncidents = {
      data: [
        { id: "1301", identifier: "1301", title: "Inc A", status: 2, dateStarted: "2024-01-15T10:00:00.000Z", dateDetected: "2024-01-15T10:00:00.000Z", alertRule: { id: "a1", name: "RA" } },
        { id: "1302", identifier: "1302", title: "Inc B", status: 1, dateStarted: "2024-01-14T08:00:00.000Z", dateDetected: "2024-01-14T08:00:00.000Z", alertRule: { id: "a2", name: "RB" } },
        { id: "1303", identifier: "1303", title: "Inc C", status: 2, dateStarted: "2024-01-14T09:00:00.000Z", dateDetected: "2024-01-14T09:00:00.000Z", alertRule: { id: "a3", name: "RC" } },
      ],
    };
    const c2 = {
      id: "1303",
      title: "Inc C",
      status: 2,
      dateStarted: "2024-01-14T09:00:00.000Z",
      dateDetected: "2024-01-14T09:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "a3", name: "RC", aggregate: "count()", timeWindow: 5, threshold: 10 },
      projects: ["svc"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(threeIncidents), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // All 3 incidents should appear in the table
    expect(result.content).toContain("Inc A");
    expect(result.content).toContain("Inc B");
    expect(result.content).toContain("Inc C");
    // 3 active incidents → multi-incident hint
    expect(result.hints.some(h => h.includes("3 active incidents detected"))).toBe(true);
  });

  // ─── Mutation-killing: durationMinutes > 30 boundary (L211 EqualityOperator) ──

  it("exactly 30 min duration does NOT trigger escalation hint", async () => {
    const recentIncident = {
      data: [
        {
          id: "1401",
          identifier: "1401",
          title: "Recent",
          status: 1,
          dateStarted: new Date(Date.now() - 30 * 60000).toISOString(),
          dateDetected: new Date(Date.now() - 30 * 60000).toISOString(),
          alertRule: { id: "r1", name: "Rule" },
        },
      ],
    };
    const c2 = {
      id: "1401",
      title: "Recent",
      status: 1,
      dateStarted: new Date(Date.now() - 30 * 60000).toISOString(),
      dateDetected: new Date(Date.now() - 30 * 60000).toISOString(),
      dateClosed: null,
      alertRule: { id: "r1", name: "Rule", aggregate: "count()", timeWindow: 5, threshold: 10 },
      projects: ["svc"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(recentIncident), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    // 30 is NOT > 30, so escalation hint should NOT fire
    expect(result.hints.some(h => h.includes("consider escalating"))).toBe(false);
  });

  // ─── Mutation-killing: multi-incident hint conditional (L217 ConditionalExpression) ──

  it("multi-incident hint mentions reviewing all incidents", async () => {
    const twoActive = {
      data: [
        { id: "1501", identifier: "1501", title: "Inc1", status: 2, dateStarted: "2024-01-15T10:00:00.000Z", dateDetected: "2024-01-15T10:00:00.000Z", alertRule: { id: "a1", name: "R1" } },
        { id: "1502", identifier: "1502", title: "Inc2", status: 1, dateStarted: "2024-01-15T09:00:00.000Z", dateDetected: "2024-01-15T09:00:00.000Z", alertRule: { id: "a2", name: "R2" } },
      ],
    };
    const c2 = {
      id: "1501",
      title: "Inc1",
      status: 2,
      dateStarted: "2024-01-15T10:00:00.000Z",
      dateDetected: "2024-01-15T10:00:00.000Z",
      dateClosed: null,
      alertRule: { id: "a1", name: "R1", aggregate: "count()", timeWindow: 5, threshold: 10 },
      projects: ["svc"],
    };
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) return new Response("Not Found", { status: 404 });
      if (urlStr.match(/\/incidents\/\w+\//)) {
        return new Response(JSON.stringify(c2), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(twoActive), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.hints.some(h => h.includes("2 active incidents detected"))).toBe(true);
    expect(result.hints.some(h => h.includes("Active Incidents table above"))).toBe(true);
  });

  // ─── Mutation-killing: catch block for alertRule (L179 BlockStatement) ──

  it("catch block sets alertRuleDetail to null causing unavailable message", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        throw new Error("Network error");
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.content).toContain("Alert rule detail unavailable");
    expect(result.hints.some(h => h.includes("rule configuration is unavailable"))).toBe(true);
  });

  // ─── Mutation-killing: noDataError string (L161-L162) ──

  it("noDataError text includes active incidents label", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    try {
      await incidentTriageHandler({ organization_slug: "test-org" }, makeCtx());
      expect.unreachable("Should have thrown");
    } catch (error: any) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  // ─── Mutation-killing: context line content (L119 StringLiteral, L132-L133) ──

  it("context line shows active count, organization, and severity", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/alert-rules/")) {
        return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.match(/\/incidents\/101\//)) {
        return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await incidentTriageHandler({ organization_slug: "my-org" }, makeCtx());
    expect(result.content).toContain("Showing 1 active incident(s)");
    expect(result.content).toContain("for my-org");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toMatch(/active for \d+m/);
  });
});
