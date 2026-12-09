import { describe, it, expect } from "vitest";
import {
  detectOnset, minutesBetween, bestLag, densify, topCounts, estimateImpact, formatUsd, runSignals, applyPenalty,
  describeFailure, rememberAndMatch, InMemoryFingerprintStore, KvFingerprintStore, normalizeRoute, statusMixFromCounts,
  fingerprintHash, normalizeSignals, withSkill, renderSkill, aggregateEdge, crossSystemJoin, resolveIncidentSources,
  classifyLocus, metricTag, DatadogApmSource, type EdgeSignalSource, type ApmSignalSource, type Point, type KvLike,
} from "../../../src/incident/protocol/index.js";

const T0 = Date.parse("2026-12-08T12:00:00Z");
const MIN = 60_000;
const series = (vals: number[], step = MIN, start = T0): Point[] => vals.map((v, i) => ({ t: start + i * step, v }));

describe("onset", () => {
  it("detects the first sustained breach after the split", () => {
    const s = series([2, 3, 2, 3, 2, 3, 2, 40, 45, 50]);
    const r = detectOnset(s, { splitAt: T0 + 6 * MIN });
    expect(r.detected).toBe(true);
    expect(r.onset_at).toBe(new Date(T0 + 7 * MIN).toISOString());
    expect(r.peak_value).toBe(50);
    expect(r.delta_pct).toBeGreaterThan(5);
  });
  it("does not fire on a flat series and handles direction=down", () => {
    expect(detectOnset(series([5, 5, 5, 5, 5, 5]), { splitAt: T0 + 3 * MIN }).detected).toBe(false);
    const drop = detectOnset(series([100, 101, 99, 100, 10, 8, 9]), { splitAt: T0 + 4 * MIN, direction: "down" });
    expect(drop.detected).toBe(true);
  });
  it("returns empty onset when the incident window is empty", () => {
    expect(detectOnset(series([1, 2]), { splitAt: T0 + 10 * MIN }).detected).toBe(false);
  });
  it("minutesBetween is null-safe", () => {
    expect(minutesBetween(T0, T0 + 90_000)).toBe(1.5);
    expect(minutesBetween(null, T0)).toBeNull();
    expect(minutesBetween("garbage", T0)).toBeNull();
  });
});

describe("join primitives", () => {
  it("finds the lag where b trails a", () => {
    const a = [0, 0, 10, 20, 30, 20, 10, 0, 0, 0];
    const b = [0, 0, 0, 0, 10, 20, 30, 20, 10, 0];
    expect(bestLag(a, b, 4)).toEqual({ lag: 2, r: 1 });
  });
  it("densify zero-fills and caps buckets", () => {
    expect(densify([{ t: T0 + MIN, v: 3 }], T0, T0 + 3 * MIN, MIN).map((p) => p.v)).toEqual([0, 3, 0]);
    expect(densify([], 0, 10_000 * MIN, MIN).length).toBe(2000);
  });
  it("topCounts ranks and shares", () => {
    expect(topCounts(["a", "b", "a", null, ""])[0]).toEqual({ value: "a", count: 2, share: 0.667 });
  });
});

describe("impact", () => {
  it("uses input > env > default precedence and picks max(requests, users)", () => {
    const r = estimateImpact({ affected_requests: 10_000, affected_users: 100, rates: { usd_per_request: 0.01 }, env: { HUGR_USD_PER_USER: "2" } });
    expect(r.rate_source).toEqual({ usd_per_request: "input", usd_per_user: "env", usd_per_minute: "default" });
    expect(r.usd_estimate).toBe(200);
    expect(r.severity).toBe("SEV3");
  });
  it("projects hourly burn and escalates severity", () => {
    const r = estimateImpact({ affected_requests: 1000, failing_requests_per_minute: 1000, rates: { usd_per_request: 0.5 } });
    expect(r.usd_per_hour_if_sustained).toBe(30_000);
    expect(r.severity).toBe("SEV1");
  });
  it("formats money compactly", () => {
    expect(formatUsd(2300)).toBe("$2.3k");
    expect(formatUsd(4.5)).toBe("$4.50");
  });
});

describe("degraded runner", () => {
  it("penalizes failed and unconfigured signals separately and sanitizes reasons", async () => {
    const r = await runSignals({
      a: { provider: "x", weight: 0.2, fallback: "f", run: async () => 1 },
      b: { provider: "y", weight: 0.15, fallback: "f", run: async () => { throw Object.assign(new Error("boom token=abc"), { status: 503 }); } },
      c: { provider: "z", weight: 0.1, fallback: "f", run: null },
    });
    expect(r.values.a).toBe(1);
    expect(r.confidence_penalty).toBe(0.25);
    expect(r.outcomes.find((o) => o.signal === "b")).toMatchObject({ status: "failed", reason: "HTTP 503" });
    expect(r.outcomes.find((o) => o.signal === "c")?.status).toBe("not_configured");
    expect(JSON.stringify(r.outcomes)).not.toContain("abc");
  });
  it("applyPenalty clamps", () => {
    expect(applyPenalty(0.5, 0.9)).toBe(0.05);
    expect(applyPenalty(1.2, 0)).toBe(0.99);
    expect(describeFailure(new Error("Request timed out after 8000ms"))).toBe("timeout");
  });
});

describe("fingerprint memory", () => {
  it("normalizes routes and status mixes", () => {
    expect(normalizeRoute("https://x.com/users/123/orders/550e8400-e29b-41d4-a716-446655440000?a=1")).toBe("/users/:id/orders/:uuid");
    expect(statusMixFromCounts({ "500": 8, "200": 2 })).toEqual({ "5xx": 0.8, "2xx": 0.2 });
  });
  it("hash is stable across id jitter", () => {
    const a = normalizeSignals({ tool: "t", error_class: "TypeError at line 12", route: "/u/1" });
    const b = normalizeSignals({ tool: "t", error_class: "TypeError at line 99", route: "/u/2" });
    expect(fingerprintHash("t", a)).toBe(fingerprintHash("t", b));
  });
  it("remembers, then matches on the second occurrence", async () => {
    const store = new InMemoryFingerprintStore();
    const sig = { tool: "t", error_class: "DbTimeout", locus: "app", status_mix: { "5xx": 0.9 } };
    const first = await rememberAndMatch(sig, "v1", { store, nowIso: "2026-12-01T00:00:00Z", resolution: "rollback" });
    expect(first.seen_before).toBe(false);
    const second = await rememberAndMatch(sig, "v2", { store, nowIso: "2026-12-08T00:00:00Z" });
    expect(second.seen_before).toBe(true);
    expect(second.matches[0]).toMatchObject({ exact: true, similarity: 1, occurrences: 1, resolution: "rollback" });
    expect((await store.list("t"))[0]!.occurrences).toBe(2);
  });
  it("KV store round-trips and failures degrade to unavailable", async () => {
    const m = new Map<string, string>();
    const kv: KvLike = { get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } };
    const store = new KvFingerprintStore(kv);
    await rememberAndMatch({ tool: "t", error_class: "x" }, "v", { store, nowIso: "2026-12-08T00:00:00Z" });
    expect((await store.list("t")).length).toBe(1);
    const broken: KvLike = { get: async () => { throw new Error("kv down"); }, put: async () => {} };
    const r = await rememberAndMatch({ tool: "t" }, "v", { store: new KvFingerprintStore(broken), nowIso: "x" });
    expect(r.store).toBe("unavailable");
  });
});

describe("skill", () => {
  it("renders every field and appends to content", () => {
    const skill = { intent: "decide", how_to_read: "read", caveats: ["c1"], next_actions: [{ action: "roll back", when: "x>1 (now 3)", expected_outcome: "errors drop", command: "kubectl rollout undo deploy/api" }] };
    const r = withSkill({ content: "body" }, skill);
    expect(r.content.startsWith("body\n\n## SKILL")).toBe(true);
    expect(renderSkill(skill)).toContain("kubectl rollout undo deploy/api");
    expect(r.skill).toBe(skill);
  });
});

describe("sources + join", () => {
  const edgeRows = [
    ...[0, 1, 2, 3].map((i) => ({ count: 1000, dimensions: { datetimeMinute: new Date(T0 + i * MIN).toISOString(), edgeResponseStatus: 200, originResponseStatus: 200 } })),
    ...[0, 1, 2, 3].map((i) => ({ count: 5, dimensions: { datetimeMinute: new Date(T0 + i * MIN).toISOString(), edgeResponseStatus: 502, originResponseStatus: 502 } })),
    ...[4, 5, 6, 7].map((i) => ({ count: 900, dimensions: { datetimeMinute: new Date(T0 + i * MIN).toISOString(), edgeResponseStatus: 200, originResponseStatus: 200 } })),
    ...[4, 5, 6, 7].map((i) => ({ count: 300, dimensions: { datetimeMinute: new Date(T0 + i * MIN).toISOString(), edgeResponseStatus: 500, originResponseStatus: 500 } })),
  ];
  const breakdown = [{ count: 1200, dimensions: { coloCode: "GRU", clientCountryName: "BR", clientRequestPath: "/checkout" } }];
  const edgeSeries = aggregateEdge(edgeRows, breakdown);

  it("aggregateEdge splits edge vs origin 5xx", () => {
    expect(edgeSeries.total5xx).toBe(1220);
    expect(edgeSeries.top5xxColos[0]).toEqual({ key: "GRU", count: 1200 });
    expect(edgeSeries.edgeOnly5xx.every((p) => p.v === 0)).toBe(true);
  });

  const edge: EdgeSignalSource = { statusSeries: async () => edgeSeries, rayLookup: async () => [] };
  const apm: ApmSignalSource = {
    errorSeries: async () => ({ errors: series([1, 1, 1, 1, 200, 220, 210, 230]), hits: series([1000, 1000, 1000, 1000, 1200, 1200, 1200, 1200]), totalErrors: 0, totalHits: 0, queries: { errors: "q", hits: "h" } }),
    findTraces: async () => [],
  };
  const primary = { name: "provider_errors", provider: "sentry", points: series([0, 1, 0, 1, 50, 60, 55, 58]) };

  it("joins all three systems, classifies app locus, no penalty", async () => {
    const r = await crossSystemJoin({
      since: T0, until: T0 + 8 * MIN, splitAt: T0 + 4 * MIN, bucketMs: MIN, primary,
      config: { cloudflare_zone_id: "a".repeat(32), datadog_service: "api" }, sources: { edge, apm, unavailable: {} },
    });
    expect(r.locus).toBe("app");
    expect(r.confidence_penalty).toBe(0);
    expect(r.first_mover?.onset_at).toBe(new Date(T0 + 4 * MIN).toISOString());
    expect(r.edge?.incident_5xx).toBe(1200);
    expect(r.edge?.top_colo).toBe("GRU");
    expect(r.lead_lag.length).toBeGreaterThan(0);
  });

  it("degrades with explicit penalties when sources are missing or failing", async () => {
    const failing: ApmSignalSource = { ...apm, errorSeries: async () => { throw new Error("Datadog API 403: Forbidden"); } };
    const r = await crossSystemJoin({
      since: T0, until: T0 + 8 * MIN, splitAt: T0 + 4 * MIN, bucketMs: MIN, primary,
      config: { datadog_service: "api" }, sources: { edge: null, apm: failing, unavailable: {} },
    });
    expect(r.confidence_penalty).toBe(0.3);
    expect(r.outcomes.map((o) => o.status).sort()).toEqual(["failed", "not_configured"]);
    expect(r.locus).toBe("provider");
  });

  it("classifyLocus detects edge-originated failures", () => {
    const l = classifyLocus({ incident_requests: 1000, incident_5xx: 100, incident_5xx_rate: 0.1, baseline_5xx_rate: 0.001, edge_only_share: 0.9, top_colo: null, top_country: null, top_path: null, failing_requests_per_minute: 10 }, null, [], null);
    expect(l.locus).toBe("edge");
  });

  it("resolveIncidentSources builds from BYOK headers and reports gaps", () => {
    const none = resolveIncidentSources({ extras: {} });
    expect(none.edge).toBeNull();
    expect(none.unavailable.apm).toMatch(/not supplied/);
    const bad = resolveIncidentSources({ extras: { providerHeaders: { "CF-API-TOKEN": "x".repeat(40), "DD-API-KEY": "nothex", "DD-APPLICATION-KEY": "nothex" } } });
    expect(bad.edge).not.toBeNull();
    expect(bad.apm).toBeNull();
    expect(bad.unavailable.apm).toMatch(/invalid format/);
  });

  it("DatadogApmSource builds scoped metric queries and parses pointlists", async () => {
    const calls: string[] = [];
    const dd = {
      queryMetrics: async (q: string) => { calls.push(q); return { series: [{ pointlist: [[T0, 2], [T0 + MIN, 3]] }] }; },
      searchSpansAdvanced: async () => ({ data: [{ attributes: { trace_id: "123", service: "api", resource_name: "GET /x", attributes: { http: { status_code: 500 } } } }] }),
    };
    const src = new DatadogApmSource(dd as never);
    const s = await src.errorSeries({ service: "Api Svc}", env: "prod", since: T0, until: T0 + MIN });
    expect(calls[0]).toBe("sum:trace.http.request.errors{service:api_svc_,env:prod}.as_count()");
    expect(s.totalErrors).toBe(5);
    expect((await src.findTraces({ query: "q", since: T0, until: T0 + MIN }))[0]).toMatchObject({ trace_id: "123", status_code: 500 });
    expect(metricTag("a b")).toBe("a_b");
  });
});
