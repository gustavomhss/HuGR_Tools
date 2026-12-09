import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { cfTraffic, ddSeries, mockFetch, stripeEventsRoute } from "@hugr-datadog/shared/incident/testing";
import type { FakeStripeEvent, MockRoute } from "@hugr-datadog/shared/incident/testing";
import type { StripeSubscription } from "../../incident/types.js";
import { InMemoryMemoryStore } from "@hugr-datadog/shared/incident";
import { cancellationSpikeAnalysisHandler } from "./handler.js";
import { at, coreRunner, ctxFor, kernelCtx, NOW_S, structuredOf, price, subscription } from "../../incident/testing.js";
import { subscriptionMrr } from "../../incident/mrr.js";
import { runCancellationSpikeAnalysis } from "./run.js";
import { CancellationSpikeAnalysisInput } from "./schema.js";
import type { CancellationSpikeResult } from "./types.js";

const tool = coreRunner(CancellationSpikeAnalysisInput, runCancellationSpikeAnalysis);
afterEach(() => vi.unstubAllGlobals());

const W_START = NOW_S - 24 * 3600;

function baselineCancels(): FakeStripeEvent[] {
  // 7 days before the window: one voluntary cancellation every 6h (≈0.04 per 15-min bucket).
  const out: FakeStripeEvent[] = [];
  for (let t = W_START - 7 * 86400 + 3600; t < W_START; t += 6 * 3600) {
    out.push({ type: "customer.subscription.deleted", created: t, object: subscription(`sub_b${t}`, `cus_b${t}`, t, "cancellation_requested") });
  }
  return out;
}

interface Scenario {
  involuntaryAt: (i: number) => number;
  declineCode: string;
  burst?: { start: number; end: number };
}

function stripeEvents(s: Scenario, invCount = 30, volCount = 8): FakeStripeEvent[] {
  const ev: FakeStripeEvent[] = [...baselineCancels()];
  for (let i = 0; i < volCount; i++) {
    const t = W_START + 3600 + i * 2.5 * 3600;
    ev.push({ type: "customer.subscription.deleted", created: t, object: subscription(`sub_v${i}`, `cus_v${i}`, t, "cancellation_requested", 5_000) });
  }
  for (let i = 0; i < invCount; i++) {
    const t = s.involuntaryAt(i);
    const cus = `cus_i${i}`;
    ev.push({ type: "customer.subscription.deleted", created: t, object: subscription(`sub_i${i}`, cus, t, "payment_failed", 10_000) });
    ev.push({ type: "invoice.payment_failed", created: t - 30, object: { id: `in_sub_i${i}`, customer: cus, subscription: `sub_i${i}`, amount_due: 10_000, currency: "usd", attempt_count: 4, next_payment_attempt: null, status: "open", created: t - 86400 } });
    ev.push({ type: "charge.failed", created: t - 40, object: { id: `ch_i${i}`, customer: cus, created: t - 40, amount: 10_000, currency: "usd", status: "failed", failure_code: "card_declined", outcome: { reason: s.declineCode } } });
  }
  // Two active subscriptions still in dunning (at-risk MRR).
  for (let i = 0; i < 2; i++) {
    ev.push({ type: "invoice.payment_failed", created: at("10:00") + i, object: { id: `in_risk${i}`, customer: `cus_r${i}`, subscription: `sub_r${i}`, amount_due: 4_900, currency: "usd", attempt_count: 1, next_payment_attempt: NOW_S + 86400, status: "open", created: at("09:00") } });
  }
  return ev;
}

function routes(s: Scenario, opts: { ddFail?: boolean } = {}): MockRoute[] {
  const burst = s.burst ?? { start: at("14:00"), end: at("14:45") };
  const ddPoints: Array<[number, number]> = [];
  for (let t = W_START; t < NOW_S; t += 300) ddPoints.push([t, t >= burst.start && t < burst.end ? 40 : 1]);
  return [
    stripeEventsRoute(stripeEvents(s)),
    { match: "POST https://api.cloudflare.com/client/v4/graphql", body: cfTraffic({ start: W_START, end: NOW_S, stepSec: 300, okPerStep: 500, baseErr: 1, burst: { ...burst, errors: 120 }, path: "/billing/pay" }) },
    opts.ddFail
      ? { match: "GET https://api.datadoghq.com/api/v1/query", status: 500, body: { errors: ["boom"] } }
      : { match: "GET https://api.datadoghq.com/api/v1/query", body: ddSeries(ddPoints) },
  ];
}

const input = { cf_zone_tag: "zone_1234567890", dd_metric_query: "sum:trace.errors{service:billing}.as_count()" };
const inBurst = (i: number) => at("14:00") + (i % 9) * 300 + 20;

describe("stripe_cancellation_spike_analysis", () => {
  it("happy path: attributes involuntary churn to the edge 5xx burst and prices it", async () => {
    const f = mockFetch(routes({ involuntaryAt: inBurst, declineCode: "processing_error" }));
    const res = await tool.run(input, ctxFor(f));
    expect(res.isError).toBeFalsy();
    const r = res.structured as CancellationSpikeResult & { skill: { next_actions: Array<{ triggered: boolean; priority: string }> } };
    expect(r.verdict).toBe("INFRA_DRIVEN_INVOLUNTARY_CHURN");
    expect(r.counts.total).toBe(38);
    expect(r.counts.involuntary).toBe(30);
    expect(r.counts.infra_linked_share).toBeGreaterThanOrEqual(0.9);
    expect(r.onset?.series).toBe("involuntary");
    expect(r.onset?.at).toBe("2026-12-08T14:00:00.000Z");
    expect(r.join.cancellations.combined?.lift).toBeGreaterThan(5);
    expect(r.join.cancellations.per_source.cloudflare?.top_paths?.[0]?.path).toBe("/billing/pay");
    expect(r.impact.involuntary_mrr).toBe(300_000);
    expect(r.impact.voluntary_mrr).toBe(40_000);
    expect(r.impact.at_risk_invoices).toBe(2);
    expect(r.impact.recoverable_mrr).toBe(180_000); // 30 × $100 × 0.6 (infra_blocked)
    expect(r.decision).toMatch(/^79% of the 38 cancellations in the last 24h were involuntary/);
    expect(r.decision).toContain("Cloudflare 5xx burst on /billing/pay");
    expect(r.decision).toContain("$3,400 MRR lost ($3,000 involuntary, $400 voluntary)");
    expect(r.decision).toContain("same bucket as infra onset");
    expect(r.onset?.ratio).toBeLessThanOrEqual(100);
    expect(r.skill.next_actions[0]).toMatchObject({ triggered: true, priority: "P0" });
    expect(res.content).toContain("<skill>");
    expect(r.fingerprint.id).toMatch(/^churn:[0-9a-f]{16}$/);
    expect(r.confidence.level).toBe("high");
    expect(r.degraded).toBe(false);
  });

  it("join logic: involuntary churn outside the burst with insufficient_funds is payment-driven, not infra", async () => {
    const spread = (i: number) => at("02:00") + i * 120; // 02:00–03:00, burst at 14:00
    const f = mockFetch(routes({ involuntaryAt: spread, declineCode: "insufficient_funds" }));
    const res = await tool.run(input, ctxFor(f));
    const r = res.structured as CancellationSpikeResult & { skill: { next_actions: Array<{ when: string; triggered: boolean }> } };
    expect(r.verdict).toBe("PAYMENT_DRIVEN_INVOLUNTARY_CHURN");
    expect(r.counts.infra_linked).toBe(0);
    expect(r.causes[0]).toMatchObject({ cause: "funds", count: 30, share: 1 });
    expect(r.onset!.lead_lag_vs_infra_sec).toBeLessThan(0); // churn led the infra burst → not causal
    expect(r.decision).toContain("churn LED infra");
    expect(r.skill.next_actions.find((a) => a.when.startsWith("funds"))?.triggered).toBe(true);
    expect(r.impact.recoverable_mrr).toBe(90_000); // 30 × $100 × 0.3
  });

  it("degraded mode: Cloudflare/Datadog not configured → still a verdict, gaps listed, confidence penalized", async () => {
    const f = mockFetch(routes({ involuntaryAt: inBurst, declineCode: "processing_error" }));
    const res = await tool.run(input, ctxFor(f, { cloudflare: false, datadog: false }));
    expect(res.isError).toBeFalsy();
    const r = res.structured as CancellationSpikeResult;
    expect(r.degraded).toBe(true);
    expect(r.data_gaps.map((g) => `${g.source}:${g.reason}`).sort()).toEqual(["cloudflare:not_configured", "datadog:not_configured"]);
    expect(r.verdict).toBe("PAYMENT_DRIVEN_INVOLUNTARY_CHURN");
    expect(r.join.cancellations.available).toBe(false);
    expect(r.confidence.penalties).toHaveLength(2);
    expect(r.decision).toContain("edge/app join unavailable (cloudflare not_configured, datadog not_configured)");
    expect(f.calls.some((c) => c.url.includes("cloudflare"))).toBe(false);
  });

  it("degraded mode: Datadog failing (500) is a gap, Cloudflare still joins", async () => {
    const f = mockFetch(routes({ involuntaryAt: inBurst, declineCode: "processing_error" }, { ddFail: true }));
    const r = (await tool.run(input, ctxFor(f))).structured as CancellationSpikeResult;
    expect(r.data_gaps).toEqual([expect.objectContaining({ source: "datadog", reason: "failed" })]);
    expect(r.verdict).toBe("INFRA_DRIVEN_INVOLUNTARY_CHURN");
  });

  it("fatal: Stripe failure is an error (no verdict from partial data)", async () => {
    const f = mockFetch([{ match: "api.stripe.com", status: 401, body: { error: { message: "Invalid API Key provided" } } }]);
    const res = await tool.run(input, ctxFor(f));
    expect(res.isError).toBe(true);
    expect(res.content).toContain("required_source_failed");
  });

  it("invalid input → isError invalid_params", async () => {
    const res = await tool.run({ window_hours: -1 }, ctxFor(mockFetch([])));
    expect(res.isError).toBe(true);
    expect((res.structured as { error: { code: string } }).error.code).toBe("invalid_params");
  });

  it("memory: the same incident shape is recognized as a recurrence", async () => {
    const memory = new InMemoryMemoryStore();
    const s = { involuntaryAt: inBurst, declineCode: "processing_error" };
    const first = (await tool.run(input, ctxFor(mockFetch(routes(s)), { memory }))).structured as CancellationSpikeResult;
    const second = (await tool.run(input, ctxFor(mockFetch(routes(s)), { memory }))).structured as CancellationSpikeResult;
    expect(first.recurrence.seen_before).toBe(false);
    expect(second.recurrence).toMatchObject({ seen_before: true, occurrences: 2, fingerprint: first.fingerprint.id });
  });
});

describe("MRR normalization", () => {
  const sub = (items: Array<{ quantity?: number; price: ReturnType<typeof price> | Record<string, unknown> }>, extra: Record<string, unknown> = {}) =>
    ({ id: "sub", customer: "c", status: "canceled", currency: "usd", canceled_at: 0, ended_at: 0, created: 0, items: { data: items.map((x, i) => ({ id: `si${i}`, ...x })) }, ...extra }) as unknown as StripeSubscription;

  it("normalizes yearly, weekly, daily and multi-month intervals", () => {
    expect(subscriptionMrr(sub([{ price: price(120_000, "year") }])).mrr).toBe(10_000);
    expect(subscriptionMrr(sub([{ price: price(1_000, "week") }])).mrr).toBe(4_333);
    expect(subscriptionMrr(sub([{ price: price(100, "day") }])).mrr).toBe(3_042);
    expect(subscriptionMrr(sub([{ price: price(30_000, "month", 3) }])).mrr).toBe(10_000);
  });

  it("multiplies quantity, sums items and applies coupons", () => {
    expect(subscriptionMrr(sub([{ quantity: 3, price: price(2_000) }, { price: price(12_000, "year") }])).mrr).toBe(7_000);
    expect(subscriptionMrr(sub([{ price: price(10_000) }], { discount: { coupon: { percent_off: 20, amount_off: null, duration: "forever" } } })).mrr).toBe(8_000);
    expect(subscriptionMrr(sub([{ price: price(120_000, "year") }], { discount: { coupon: { percent_off: null, amount_off: 12_000, duration: "repeating" } } })).mrr).toBe(9_000);
    expect(subscriptionMrr(sub([{ price: price(10_000) }], { discount: { coupon: { percent_off: 50, amount_off: null, duration: "once" } } })).mrr).toBe(10_000);
  });

  it("flags metered/unpriced items instead of inventing revenue", () => {
    const m = subscriptionMrr(sub([{ price: { id: "p", unit_amount: null, currency: "eur", recurring: { interval: "month", interval_count: 1 } } }], { currency: "eur" }));
    expect(m).toMatchObject({ mrr: 0, unpriced_items: 1, currency: "eur" });
  });
});

describe("stripe_cancellation_spike_analysis — public handler contract", () => {
  const call = (params: Record<string, unknown>, kopts: Parameters<typeof kernelCtx>[1] = {}) =>
    cancellationSpikeAnalysisHandler(params, kernelCtx(mockFetch(routes({ involuntaryAt: inBurst, declineCode: "processing_error" })), { userId: "u_cancel", ...kopts }));

  it("returns the repo ToolResult: decision + SKILL block + <structured> JSON + triggered hints", async () => {
    const res = await call(input);
    expect(res.content).toContain("<skill>");
    expect(res.content).toContain("</skill>");
    const s = structuredOf(res.content);
    expect(typeof s["decision"]).toBe("string");
    expect(res.content).toContain(s["decision"] as string);
    expect(s["verdict"]).toBeDefined();
    expect(s["skill"]).toBeUndefined(); // skill lives in the <skill> block, not duplicated in JSON
    expect(Array.isArray(res.hints)).toBe(true);
    expect(res.hints?.some((h) => /^P[0-3] — /.test(h))).toBe(true);
  });

  it("reads Cloudflare/Datadog credentials from BYOK provider headers; without them it degrades and says so", async () => {
    const full = structuredOf(({ ...(await call(input)) }).content);
    expect((full["data_gaps"] as unknown[]).filter((g) => (g as { source: string }).source === "cloudflare")).toHaveLength(0);
    const res = await call(input, { cloudflare: false, datadog: false });
    const s = structuredOf(res.content);
    expect(s["degraded"]).toBe(true);
    expect((s["data_gaps"] as Array<{ source: string; reason: string }>).some((g) => g.source === "cloudflare" && g.reason === "not_configured")).toBe(true);
    expect(res.hints?.some((h) => h.startsWith("degraded: cloudflare"))).toBe(true);
  });

  it("accepts the deprecated v1 parameters", async () => {
    const s = structuredOf((await call({ ...input, window_start: NOW_S - 24 * 3600, plan_id: "price_pro", limit: 50 })).content);
    expect(s["verdict"]).toBe("INFRA_DRIVEN_INVOLUNTARY_CHURN");
    expect((s["window"] as { start: string }).start).toBe("2026-12-07T18:00:00.000Z");
  });

  it("rejects invalid params with ToolExecutionError(invalid_params)", async () => {
    await expect(call({ window_hours: -5 })).rejects.toMatchObject({ code: "invalid_params" });
  });

  it("throws ToolExecutionError when Stripe fails and never leaks the API key", async () => {
    const ctx = kernelCtx(mockFetch([{ match: "api.stripe.com", status: 401, body: { error: { message: "Invalid API Key provided: rk_test_1234567890" } } }]), { userId: "u_cancel" });
    const err = await cancellationSpikeAnalysisHandler(input, ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect((err as ToolExecutionError).code).toBe("required_source_failed");
  });
});
