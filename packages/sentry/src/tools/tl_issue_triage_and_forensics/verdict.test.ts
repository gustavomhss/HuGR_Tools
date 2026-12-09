// Incident-protocol tests: happy path (full Sentry + Cloudflare + Datadog join)
// and degraded paths (missing / failing providers → explicit penalties).

import { describe, it, expect } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import { InMemoryFingerprintStore, type ApmSignalSource, type EdgeSignalSource, type EdgeSeries } from "@hugr-datadog/shared/incident/protocol";
import type { SentryClient } from "../../adapter/client.js";
import { issueTriageAndForensicsHandler } from "./handler.js";
import { extractRayIds } from "./verdict.js";
import { IssueTriageAndForensicsInput } from "./schema.js";

const NOW = Date.parse("2026-12-08T15:00:00Z");
const H = 3_600_000;
const M = 60_000;
const hourSec = (h: number): number => Math.floor((NOW - h * H) / 1000);

// 24 hourly buckets: quiet until 3h ago, then a spike (first seen 3h ago).
const stats24h: Array<[number, number]> = Array.from({ length: 24 }, (_, i) => {
  const hoursAgo = 23 - i;
  return [hourSec(hoursAgo), hoursAgo <= 2 ? 400 + (2 - hoursAgo) * 50 : 0];
});

const DETAIL = {
  id: "777", title: "TypeError: Cannot read properties of undefined (reading 'total')", status: "unresolved", priority: "high",
  firstSeen: new Date(NOW - 2.5 * H).toISOString(), lastSeen: new Date(NOW - 2 * M).toISOString(), count: "1350",
  culprit: "app/checkout/cart.ts in computeTotal", assignee: null, userCount: 312, level: "error",
  project: { id: "1", slug: "checkout-api", name: "Checkout API" },
  firstRelease: { version: "checkout@42.0.0" }, lastRelease: { version: "checkout@42.0.0" }, tags: [], stats: { "24h": stats24h },
};
const EVENTS = [{ id: "e1", eventID: "e1", timestamp: new Date(NOW - 3 * M).toISOString(), platform: "node", type: "error" }];
const EVENT = {
  id: "e1", eventID: "e1", timestamp: new Date(NOW - 3 * M).toISOString(), platform: "node", type: "error",
  exception: { values: [{ type: "TypeError", value: "x", stacktrace: { frames: [{ filename: "cart.ts", function: "computeTotal", lineno: 10, vars: null, inApp: true }] } }] },
  tags: [{ key: "cf-ray", value: "8c1a2b3c4d5e6f70-GRU" }],
  contexts: { trace: { trace_id: "4bf92f3577b34da6a3ce929d0e0e4736" } },
  request: { url: "https://shop.example.com/api/cart/123/total", method: "POST", headers: [["Cf-Ray", "8c1a2b3c4d5e6f70-GRU"]] },
};

function provider(): SentryClient {
  return {
    get: async (path: string) => {
      if (path.endsWith("/issues/777/")) return DETAIL;
      if (path.endsWith("/issues/777/events/")) return EVENTS;
      if (path.includes("/events/e1/")) return EVENT;
      throw new Error(`unexpected ${path}`);
    },
  } as unknown as SentryClient;
}

function edgeSeries(): EdgeSeries {
  const pts = (f: (i: number) => number) => Array.from({ length: 360 }, (_, i) => ({ t: NOW - (360 - i) * M, v: f(i) }));
  const spike = (i: number) => (i >= 210 ? 60 : 1);
  return {
    total: pts(() => 2000), edge5xx: pts(spike), origin5xx: pts(spike), edgeOnly5xx: pts(() => 0),
    totalRequests: 720_000, total5xx: 9000, byStatus: { "200": 711_000, "500": 9000 },
    top5xxColos: [{ key: "GRU", count: 7000 }], top5xxCountries: [{ key: "BR", count: 7000 }], top5xxPaths: [{ key: "/api/cart/123/total", count: 8000 }],
  };
}

const edge: EdgeSignalSource = {
  statusSeries: async () => edgeSeries(),
  rayLookup: async () => [{ rayName: "8c1a2b3c4d5e6f70", at: EVENT.timestamp, colo: "GRU", country: "BR", path: "/api/cart/123/total", edgeStatus: 500, originStatus: 500 }],
};
const apm: ApmSignalSource = {
  errorSeries: async () => ({
    errors: Array.from({ length: 24 }, (_, i) => ({ t: NOW - (24 - i) * H, v: i >= 21 ? 3000 : 10 })),
    hits: Array.from({ length: 24 }, (_, i) => ({ t: NOW - (24 - i) * H, v: 100_000 })),
    totalErrors: 0, totalHits: 0, queries: { errors: "sum:trace.http.request.errors{service:checkout-api}.as_count()", hits: "h" },
  }),
  findTraces: async () => [{ trace_id: "4bf92f3577b34da6a3ce929d0e0e4736", service: "checkout-api", resource: "POST /api/cart/:id/total", status_code: 500, at: EVENT.timestamp }],
};

function ctx(extras: Record<string, unknown>): ToolContext<SentryClient> {
  return {
    provider: provider(),
    clock: { now: () => NOW },
    user: { id: "u", plan: "pro", scopes: [] } as never,
    env: { HUGR_USD_PER_REQUEST: "0.2" },
    extras: { fingerprintStore: new InMemoryFingerprintStore(), ...extras },
  };
}

const ARGS = { organization_slug: "acme", issue_id: "777", correlate: { cloudflare_zone_id: "0123456789abcdef0123456789abcdef", datadog_service: "checkout-api" } };

describe("sentry_issue_triage_and_forensics — incident protocol", () => {
  it("schema accepts the correlate block and rejects a malformed zone id", () => {
    expect(IssueTriageAndForensicsInput.safeParse(ARGS).success).toBe(true);
    expect(IssueTriageAndForensicsInput.safeParse({ ...ARGS, correlate: { cloudflare_zone_id: "nope" } }).success).toBe(false);
  });

  it("extracts Ray IDs from tags and headers (deduplicated)", () => {
    expect(extractRayIds(EVENT as never)).toEqual(["8c1a2b3c4d5e6f70-GRU"]);
    expect(extractRayIds({ tags: [{ key: "cf_ray", value: "not-a-ray" }] })).toEqual([]);
  });

  it("happy path: decision with numbers, RayID + trace join, APP locus, impact, skill", async () => {
    const r = await issueTriageAndForensicsHandler(ARGS as never, ctx({ incidentSources: { edge, apm, unavailable: {} } }));
    const decision = r.hints![0]!;
    expect(decision).toContain('Sentry issue 777');
    expect(decision).toContain("NEW_REGRESSION");
    expect(decision).toContain("release checkout@42.0.0");
    expect(decision).toContain("RayID 8c1a2b3c4d5e6f70 (GRU, edge 500/origin 500)");
    expect(decision).toContain("Datadog trace 4bf92f3577b34da6a3ce929d0e0e4736");
    expect(decision).toMatch(/locus APP/);
    expect(decision).toMatch(/~\$\d/);
    expect(r.content.split("\n")[0]).toContain("Issue 777 in acme");
    for (const s of ["## Decision", "## Onset", "## Join", "## Memory", "## Impact", "## Degraded", "## SKILL"]) expect(r.content).toContain(s);
    expect(r.content).toContain("All signals available — no confidence penalty.");
    const skill = (r as unknown as { skill: { next_actions: Array<{ action: string; when: string; command: string; expected_outcome: string }> } }).skill;
    const rollback = skill.next_actions.find((a) => a.action.startsWith("Roll back release checkout@42.0.0"));
    expect(rollback?.when).toMatch(/confidence ≥ 0.6 \(now 0\.\d\d\)/);
    expect(rollback?.command).toContain("/releases/checkout%4042.0.0/commits/");
    expect(skill.next_actions.some((a) => a.command.includes("apm/trace/4bf92f3577b34da6a3ce929d0e0e4736"))).toBe(true);
    expect(skill.next_actions.every((a) => a.action && a.when && a.expected_outcome && a.command)).toBe(true);
    const conf = Number(/confidence (0\.\d\d)/.exec(decision)![1]);
    expect(conf).toBeGreaterThanOrEqual(0.9);
  });

  it("degraded: no Cloudflare/Datadog credentials → Sentry-only verdict with −0.50 penalty and re-run action", async () => {
    const r = await issueTriageAndForensicsHandler(ARGS as never, ctx({ incidentSources: { edge: null, apm: null, unavailable: {} } }));
    expect(r.content).toMatch(/cloudflare_edge \(cloudflare\) not_configured.*−0\.15/);
    expect(r.content).toMatch(/datadog_apm \(datadog\) not_configured.*−0\.15/);
    expect(r.content).toMatch(/cloudflare_ray \(cloudflare\) not_configured.*−0\.10/);
    expect(r.content).toMatch(/datadog_trace \(datadog\) not_configured.*−0\.10/);
    expect(r.hints![0]).toContain("RayID 8c1a2b3c4d5e6f70-GRU (not found in Cloudflare analytics)");
    expect(r.hints![0]).toMatch(/locus PROVIDER/);
    expect(r.content).toContain("Close the blind spot");
    const conf = Number(/confidence (0\.\d\d)/.exec(r.hints![0]!)![1]);
    expect(conf).toBeLessThanOrEqual(0.3);
  });

  it("degraded: a failing Datadog source is reported as failed (sanitized), Cloudflare still joins", async () => {
    const broken: ApmSignalSource = { errorSeries: async () => { throw new Error("Datadog API 503: Service Unavailable (/v1/query)"); }, findTraces: async () => { throw new Error("Timeout after 10000ms"); } };
    const r = await issueTriageAndForensicsHandler(ARGS as never, ctx({ incidentSources: { edge, apm: broken, unavailable: {} } }));
    expect(r.content).toContain("datadog_apm (datadog) failed: HTTP 503");
    expect(r.content).toContain("datadog_trace (datadog) failed: timeout");
    expect(r.content).not.toContain("/v1/query");
    expect(r.hints![0]).toContain("Cloudflare 5xx");
  });

  it("memory: the second identical incident is recognized as seen before", async () => {
    const store = new InMemoryFingerprintStore();
    const c = { ...ctx({ incidentSources: { edge, apm, unavailable: {} } }), extras: { incidentSources: { edge, apm, unavailable: {} }, fingerprintStore: store } };
    await issueTriageAndForensicsHandler(ARGS as never, c);
    const r = await issueTriageAndForensicsHandler(ARGS as never, c);
    expect(r.content).toMatch(/seen before:\n- 100% match \(exact\)/);
  });
});
