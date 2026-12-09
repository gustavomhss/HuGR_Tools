import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import { buildIncidentContext, CloudflareEdgeClient, compactJson, DatadogSignalsClient, infraClientsFromContext, InMemoryMemoryStore, parseParams, toToolResult, withSkill } from "../../src/incident/index.js";
import { cfTraffic, ddSeries, mockFetch } from "../../src/incident/testing.js";
import { z } from "zod";

afterEach(() => vi.unstubAllGlobals());

const NO_RETRY = { maxRetries: 0 };
const ctx = (headers?: Record<string, string>, userId = "u1"): ToolContext<unknown> => ({
  user: { id: userId, plan: "pro", scopes: [], ...(headers ? { extras: { providerHeaders: headers } } : {}) },
  provider: {},
  clock: { now: () => 5_000 },
});

describe("CloudflareEdgeClient", () => {
  it("aggregates GraphQL rows into buckets, statuses and normalized paths", async () => {
    const f = mockFetch([{ match: "graphql", body: cfTraffic({ start: 0, end: 1200, stepSec: 300, okPerStep: 100, burst: { start: 600, end: 900, errors: 25, status: 502 }, path: "/billing/in_1234567890" }) }]);
    vi.stubGlobal("fetch", f);
    const cf = new CloudflareEdgeClient({ apiToken: "cf_token_1234567890", retry: NO_RETRY });
    const t = await cf.edgeTimeline({ zoneTag: "z", window: { start: 0, end: 1200 }, paths: ["/billing"] }, 300);
    expect(t.err5xx).toEqual([0, 0, 25, 0]);
    expect(t.errRate[2]).toBeCloseTo(0.2);
    expect(t.byStatus).toEqual({ "502": 25 });
    expect(Object.keys(t.byPath)).toEqual(["/billing/:id"]);
    expect(JSON.parse(f.calls[0]!.body!).variables.filter.OR).toEqual([{ clientRequestPath_like: "/billing%" }]);
  });

  it("surfaces GraphQL errors and rejects short tokens", async () => {
    vi.stubGlobal("fetch", mockFetch([{ match: "graphql", body: { data: null, errors: [{ message: "zone not authorized" }] } }]));
    const cf = new CloudflareEdgeClient({ apiToken: "cf_token_1234567890", retry: NO_RETRY });
    await expect(cf.edgeTimeline({ zoneTag: "z", window: { start: 0, end: 1 } }, 60)).rejects.toThrow("zone not authorized");
    expect(() => new CloudflareEdgeClient({ apiToken: "x" })).toThrow(/Invalid CF-API-TOKEN/);
  });
});

describe("DatadogSignalsClient", () => {
  it("sums metric series into buckets on the configured site", async () => {
    const f = mockFetch([{ match: "api.datadoghq.eu/api/v1/query", body: ddSeries([[0, 1], [60, 2], [300, 5]]) }]);
    vi.stubGlobal("fetch", f);
    const dd = new DatadogSignalsClient({ apiKey: "a", appKey: "b", site: "datadoghq.eu", retry: NO_RETRY });
    expect((await dd.metricTimeline("q", { start: 0, end: 600 }, 300)).values).toEqual([3, 5]);
    expect(f.calls[0]?.url).toContain("from=0&to=600");
  });

  it("rejects a malformed DD-SITE (no host injection)", () => {
    expect(() => new DatadogSignalsClient({ apiKey: "a", appKey: "b", site: "evil.com/x?" })).toThrow(/Invalid DD-SITE/);
  });
});

describe("bridge", () => {
  it("builds optional clients from BYOK provider headers; malformed credentials degrade to undefined", () => {
    const both = infraClientsFromContext(ctx({ "CF-API-TOKEN": "cf_token_1234567890", "DD-API-KEY": "a", "DD-APPLICATION-KEY": "b", "DD-SITE": "us5.datadoghq.com" }));
    expect(both.cloudflare).toBeInstanceOf(CloudflareEdgeClient);
    expect(both.datadog).toBeInstanceOf(DatadogSignalsClient);
    const bad = infraClientsFromContext(ctx({ "CF-API-TOKEN": "x", "DD-API-KEY": "a", "DD-APPLICATION-KEY": "b", "DD-SITE": "bad/site" }));
    expect(bad).toEqual({ cloudflare: undefined, datadog: undefined });
    expect(infraClientsFromContext(ctx())).toEqual({ cloudflare: undefined, datadog: undefined });
  });

  it("scopes recurrence memory per user and tolerates a missing clock/user", async () => {
    const a = buildIncidentContext(ctx(undefined, "tenant_a"), {});
    const b = buildIncidentContext(ctx(undefined, "tenant_b"), {});
    expect(a.now()).toBe(5_000);
    await a.memory!.put("k", { fingerprint: "f", occurrences: 1, first_seen: 1, last_seen: 1, last_summary: "secret of tenant a" });
    expect(await a.memory!.get("k")).not.toBeNull();
    expect(await b.memory!.get("k")).toBeNull();
    const bare = buildIncidentContext({ provider: {} } as unknown as ToolContext<unknown>, {});
    expect(typeof bare.now()).toBe("number");
    const injected = new InMemoryMemoryStore();
    expect(buildIncidentContext({ ...ctx(), extras: { incident: { memory: injected } } }, {}).memory).toBe(injected);
  });

  it("parseParams throws ToolExecutionError(invalid_params) listing the bad fields", () => {
    const schema = z.object({ n: z.number() }).strict();
    expect(() => parseParams(schema, { n: "x" })).toThrowError(/n: /);
    try {
      parseParams(schema, { n: "x" });
    } catch (e) {
      expect((e as { code: string }).code).toBe("invalid_params");
    }
    expect(parseParams(schema, { n: 1 })).toEqual({ n: 1 });
  });

  it("toToolResult: hints carry triggered actions + gaps; structured JSON is compact and excludes the skill", () => {
    const r = withSkill(
      { content: "decision", structured: { rows: Array.from({ length: 40 }, (_, i) => i), data_gaps: [{ source: "datadog", reason: "failed", impact: "no app join" }] } },
      {
        intent: "i",
        how_to_read: [],
        caveats: [],
        next_actions: [
          { when: "w1", triggered: true, priority: "P1", action: "do 1" },
          { when: "w2", triggered: false, priority: "P0", action: "do 2" },
        ],
      },
    );
    const out = toToolResult(r);
    expect(out.hints).toEqual(["P1 — do 1 (when w1)", "degraded: datadog failed — no app join"]);
    const json = /<structured>\n([\s\S]*)\n<\/structured>/.exec(out.content)![1]!;
    const parsed = JSON.parse(json) as { rows: unknown[]; skill?: unknown };
    expect(parsed.rows).toHaveLength(26); // 25 + "… +15 more"
    expect(parsed.skill).toBeUndefined();
    expect(compactJson({ s: "x".repeat(500) }).length).toBeLessThan(450);
  });
});
