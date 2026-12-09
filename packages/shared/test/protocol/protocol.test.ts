import { describe, it, expect } from "vitest";
import {
  DegradedTracker, classifyError, redact, InMemoryMemoryStore, KvMemoryStore, FileMemoryStore, resolveMemoryStore, processMemoryStore,
  memoryKey, recallAndPersist, detectOnset, summarizeOnset, pointOnset, withAwsRetry, paginate, mapLimit, accountFromArn,
  buildEnvelope, renderEnvelope, extractEnvelope, hugrEnvelopeSchema, injectSkill, type MemoryStore,
} from "../../src/protocol/index.js";
import { z } from "zod";

const noSleep = { maxAttempts: 3, baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} };

describe("degraded", () => {
  it("classifies AWS / HTTP errors", () => {
    expect(classifyError(Object.assign(new Error("x"), { name: "AccessDenied" })).code).toBe("access_denied");
    expect(classifyError(Object.assign(new Error("Rate exceeded"), { name: "ThrottlingException" })).code).toBe("throttled");
    expect(classifyError(new Error("Datadog API 403: Forbidden")).code).toBe("access_denied");
    expect(classifyError(new Error("Timeout after 15000ms")).code).toBe("timeout");
    expect(classifyError(Object.assign(new Error("gone"), { name: "NoSuchEntity" })).code).toBe("not_found");
  });
  it("redacts credentials", () => {
    const r = redact("key AKIAABCDEFGHIJKLMNOP dd " + "a".repeat(32) + " app " + "b".repeat(40));
    expect(r).not.toMatch(/AKIA|aaaa|bbbb/);
  });
  it("never throws and lowers confidence multiplicatively", async () => {
    const t = new DegradedTracker();
    expect(await t.attempt("a", async () => { throw new Error("boom"); }, { penalty: 0.5, impact: "x" })).toBeUndefined();
    t.skip("b", "not_configured", "no key", "y", 0.2);
    expect(t.confidence(1)).toBe(0.4);
    expect(t.sources.map((s) => s.status)).toEqual(["degraded", "skipped"]);
  });
});

describe("memory", () => {
  it("computes deltas, trend, EWMA baseline, new/resolved and first_seen", async () => {
    const store = new InMemoryMemoryStore();
    const t = new DegradedTracker();
    const base = { tool: "t", key: "k", primaryMetric: "risk", higherIsWorse: true, baselineMetrics: ["cpu"] };
    const r1 = await recallAndPersist(store, { ...base, nowIso: "2026-12-01T00:00:00.000Z", metrics: { risk: 50, cpu: 10 }, items: ["a", "b"] }, t);
    expect(r1.block.trend).toBe("first_run");
    const r2 = await recallAndPersist(store, { ...base, nowIso: "2026-12-02T00:00:00.000Z", metrics: { risk: 30, cpu: 20 }, items: ["b", "c"] }, t);
    expect(r2.block).toMatchObject({ trend: "improving", deltas: { risk: -20, cpu: 10 }, new_items: ["c"], resolved_items: ["a"], runs_seen: 2, previous_run_at: "2026-12-01T00:00:00.000Z" });
    expect(r2.firstSeen).toEqual({ b: "2026-12-01T00:00:00.000Z", c: "2026-12-02T00:00:00.000Z" });
    expect((await store.get("k"))!.baseline.cpu).toBe(13); // 10 + 0.3 × (20 − 10)
  });
  it("store failures degrade instead of throwing", async () => {
    const bad: MemoryStore = { kind: "bad", get: async () => { throw new Error("down"); }, put: async () => { throw new Error("down"); } };
    const t = new DegradedTracker();
    const r = await recallAndPersist(bad, { tool: "t", key: "k", nowIso: "x", metrics: {}, items: [], primaryMetric: "r", higherIsWorse: true }, t);
    expect(r.block.persisted).toBe(false);
    expect(r.block.trend).toBe("unknown");
    expect(t.entries.filter((e) => e.code === "store_error")).toHaveLength(2);
  });
  it("KV and file stores round-trip; resolve order", async () => {
    const kvMap = new Map<string, string>();
    const kv = { get: async (k: string) => kvMap.get(k) ?? null, put: async (k: string, v: string) => void kvMap.set(k, v) };
    const files = new Map<string, string>();
    const fs = {
      readFile: async (p: string) => { if (!files.has(p)) throw Object.assign(new Error("nf"), { code: "ENOENT" }); return files.get(p)!; },
      writeFile: async (p: string, d: string) => void files.set(p, d),
      mkdir: async () => undefined,
      rename: async (a: string, b: string) => { files.set(b, files.get(a)!); files.delete(a); },
    };
    const rec = { v: 1 as const, tool: "t", key: "hugr:t:x", run_at: "now", runs_seen: 1, metrics: { a: 1 }, baseline: {}, items: [], first_seen: {} };
    for (const s of [new KvMemoryStore(kv), new FileMemoryStore("/tmp/m", fs)]) {
      expect(await s.get(rec.key)).toBeNull();
      await s.put(rec.key, rec);
      expect(await s.get(rec.key)).toEqual(rec);
    }
    expect([...files.keys()][0]).toBe("/tmp/m/hugr_t_x.json");
    expect(resolveMemoryStore({ HUGR_MEMORY_KV: kv }).kind).toBe("kv");
    expect(resolveMemoryStore({})).toBe(processMemoryStore);
    expect(memoryKey("tool", "123", undefined, "a b")).toBe("hugr:tool:123:_:a_b");
  });
});

describe("onset", () => {
  const pts = [0, 0, 95, 0, 95, 96, 97].map((v, i) => ({ t: i * 60_000, v }));
  it("requires k consecutive breaches and reports the earliest qualifying run", () => {
    const o = detectOnset(pts, (v) => v > 90, { signal: "cpu", source: "cw", minConsecutive: 2 });
    expect(o).toMatchObject({ detected: true, firstBreachMs: 4 * 60_000, ongoing: true, breachPoints: 4 });
    expect(detectOnset(pts, (v) => v > 90, { signal: "cpu", source: "cw", minConsecutive: 1 }).firstBreachMs).toBe(2 * 60_000);
  });
  it("summarizes the earliest signal", () => {
    const s = summarizeOnset([pointOnset("b", "x", 10 * 60_000, true), detectOnset(pts, (v) => v > 90, { signal: "cpu", source: "cw", minConsecutive: 2 })], "m", 20 * 60_000);
    expect(s).toMatchObject({ detected: true, signal: "cpu", first_breach_at: new Date(4 * 60_000).toISOString(), duration_minutes: 16, ongoing: true });
  });
});

describe("aws helpers", () => {
  it("retries throttling only", async () => {
    let n = 0;
    await expect(withAwsRetry(async () => { n++; throw Object.assign(new Error("slow"), { name: "ThrottlingException" }); }, noSleep)).rejects.toThrow();
    expect(n).toBe(3);
    n = 0;
    await expect(withAwsRetry(async () => { n++; throw Object.assign(new Error("no"), { name: "AccessDenied" }); }, noSleep)).rejects.toThrow();
    expect(n).toBe(1);
  });
  it("paginates with a page cap", async () => {
    const r = await paginate(async (t) => ({ items: [Number(t ?? 0)], next: String(Number(t ?? 0) + 1) }), (p) => p.items, (p) => p.next, 3);
    expect(r).toEqual({ items: [0, 1, 2], pages: 3, truncated: true });
  });
  it("mapLimit keeps order and collects errors", async () => {
    const r = await mapLimit([1, 2, 3], 2, async (x) => { if (x === 2) throw new Error("x"); return x * 10; });
    expect(r.results).toEqual([10, undefined, 30]);
    expect(r.errors).toHaveLength(1);
    expect(accountFromArn("arn:aws:iam::123456789012:role/x")).toBe("123456789012");
  });
});

describe("envelope", () => {
  it("renders valid JSON under the size cap and validates", () => {
    const t = new DegradedTracker();
    const env = buildEnvelope({
      tool: "x", nowMs: 0, scope: {}, tracker: t, findings: { items: Array.from({ length: 2_000 }, (_, i) => ({ i, pad: "y".repeat(40) })) },
      decision: { verdict: "v", headline: "h", score: 1, score_semantics: "s", confidence: 1, counts: {}, rationale: [] },
      onset: summarizeOnset([], "m", 0), join: { keys: [], edges: [], correlations: [] },
      memory: { key: "k", store: "s", previous_run_at: null, runs_seen: 1, trend: "first_run", deltas: {}, baseline: null, new_items: [], resolved_items: [], persisted: true },
      impact: { summary: "", affected_count: 0, affected_resources: [], blast_radius: {}, estimated_cost_usd: null, cost_model: null },
      next_actions: [], skill: injectSkill({ name: "s", version: "1", path: "p", always: ["a"], byVerdict: { v: ["b"] }, byTag: { t: ["c"], u: ["d"] }, interpret: [] }, "v", ["t"]),
    });
    expect(env.skill.rules).toEqual(["a", "b", "c"]);
    const out = renderEnvelope(env, 20_000);
    expect(out.length).toBeLessThan(21_000);
    const parsed = hugrEnvelopeSchema(z.object({ items: z.array(z.unknown()) })).parse(extractEnvelope(out));
    expect(parsed.truncated).toBe(true);
    expect(parsed.findings.items.length).toBeLessThan(2_000);
  });
});
