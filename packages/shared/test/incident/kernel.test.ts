import { describe, expect, it } from "vitest";
import {
  baselineOf, bestLag, buildFingerprint, bucketize, detectOnset, InMemoryMemoryStore, joinSeries, joinStrength,
  mixSignature, money, pearson, recallAndRemember, robustFlags, runSources, scoreConfidence, withSkill,
} from "../../src/incident/index.js";

describe("withSkill", () => {
  it("injects the skill into structured + content and orders triggered actions first", () => {
    const r = withSkill(
      { content: "x", structured: { a: 1 } },
      {
        intent: "i",
        how_to_read: ["h"],
        caveats: ["c"],
        next_actions: [
          { when: "a", triggered: false, priority: "P0", action: "A" },
          { when: "b", triggered: true, priority: "P2", action: "B" },
        ],
      },
    );
    expect(r.structured.skill.next_actions.map((a) => a.action)).toEqual(["B", "A"]);
    expect(r.content).toContain("<skill>");
    expect(r.content).toContain("[TRIGGERED] P2 when b");
      });
});

describe("onset + join", () => {
  const w = { start: 0, end: 100 * 60 };
  const starts = Array.from({ length: 100 }, (_, i) => i * 60);
  it("detects the first bucket over baseline with z and ratio", () => {
    const counts = Array.from({ length: 100 }, (_, i) => (i >= 40 && i < 50 ? 12 : 1));
    const o = detectOnset(counts, starts, baselineOf(new Array(200).fill(1)), 60, { z: 3 });
    expect(o).toMatchObject({ index: 40, ts: 2400, peakValue: 12, endTs: 3000 });
  });
  it("bucketize ignores out-of-window events", () => {
    expect(bucketize([-5, 0, 59, 60, 6000], (t) => t, w, 60).slice(0, 2)).toEqual([2, 1]);
  });
  it("join: concentrated events give high overlap, lift and lag", () => {
    const infra = starts.map((_, i) => (i >= 40 && i < 50 ? 50 : 1));
    const events = starts.map((_, i) => (i >= 42 && i < 52 ? 5 : 0));
    const flags = robustFlags(infra, { floor: 5 });
    const j = joinSeries(events, infra, flags, starts, 60, 2);
    expect(j.overlap_share).toBe(1);
    expect(j.lift).toBeGreaterThan(5);
    expect(j.best_lag_buckets).toBe(2);
    expect(joinStrength(j)).toBeGreaterThan(0.8);
    expect(bestLag(infra, events).lag).toBe(2);
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
  });
});

describe("fingerprint + memory", () => {
  it("quantized mixes hash identically for small fluctuations", () => {
    expect(mixSignature({ a: 41, b: 59 })).toEqual(mixSignature({ a: 44, b: 56 }));
    expect(buildFingerprint("x", { m: mixSignature({ a: 41, b: 59 }) }).id).toBe(buildFingerprint("x", { m: mixSignature({ a: 44, b: 56 }) }).id);
    expect(buildFingerprint("x", { a: 1, b: 2 }).id).toBe(buildFingerprint("x", { b: 2, a: 1 }).id);
  });
  it("recalls recurrence", async () => {
    const m = new InMemoryMemoryStore();
    expect((await recallAndRemember(m, "t", "fp", "s1", 1000)).seen_before).toBe(false);
    expect(await recallAndRemember(m, "t", "fp", "s2", 2000)).toMatchObject({ seen_before: true, occurrences: 2, previous_summary: "s1" });
    expect((await recallAndRemember(undefined, "t", "fp", "s", 0)).persisted).toBe(false);
  });
});

describe("runSources + confidence", () => {
  it("records not_configured and failed optional sources; fatal on required failure", async () => {
    const r = await runSources({
      a: { required: true, impact: "x", run: async () => 1 },
      b: { required: false, impact: "y", run: null },
      c: { required: false, impact: "z", run: async () => { throw new Error("boom"); } },
    });
    expect(r.values.a).toBe(1);
    expect(r.degraded).toBe(true);
    expect(r.fatal).toBeNull();
    expect(r.gaps.map((g) => `${g.source}:${g.reason}`)).toEqual(["b:not_configured", "c:failed"]);
    const f = await runSources({ a: { required: true, impact: "x", run: async () => { throw new Error("down"); } } });
    expect(f.fatal?.detail).toBe("down");
    const leak = await runSources({ a: { required: false, impact: "x", run: async () => { throw new Error("<script>alert(1)</script>bad"); } } });
    expect(leak.gaps[0]?.detail).toBe("bad"); // provider text is sanitized before it reaches data_gaps
    const c = scoreConfidence([{ name: "x", weight: 1, score: 1, reason: "" }], r.gaps);
    expect(c.score).toBe(0.64);
  });
});

describe("money", () => {
  it("formats money per currency", () => {
    expect(money(1_842_000)).toBe("$18,420");
    expect(money(1999)).toBe("$19.99");
    expect(money(5000, "jpy")).toBe("5,000 JPY");
  });
});
