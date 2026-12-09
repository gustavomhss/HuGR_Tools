import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { cfTraffic, mockFetch, stripeListRoute } from "@hugr-datadog/shared/incident/testing";
import type { MockRoute } from "@hugr-datadog/shared/incident/testing";
import { disputePortfolioReviewHandler } from "./handler.js";
import { coreRunner, ctxFor, kernelCtx, NOW_S, structuredOf } from "../../incident/testing.js";
import { adjust, expectedValues, hasDuplicateSiblingExport } from "./testable.js";
import { runDisputePortfolioReview } from "./run.js";
import { DisputePortfolioReviewInput } from "./schema.js";
import type { DisputePortfolioResult } from "./types.js";

const tool = coreRunner(DisputePortfolioReviewInput, runDisputePortfolioReview);
afterEach(() => vi.unstubAllGlobals());

const DAY = 86400;
const econ = { counter_fee_cents: 1500, counter_fee_refunded_on_win: true, effort_cost_cents: 2500, min_hours_to_respond: 4 };

function charge(id: string, created: number, extra: Record<string, unknown> = {}) {
  return { id, amount: 10_000, amount_refunded: 0, currency: "usd", created, customer: `cus_${id}`, status: "succeeded", paid: true, refunded: false, disputed: true, failure_code: null, payment_intent: `pi_${id}`, ...extra };
}

function dispute(id: string, reason: string, status: string, created: number, amount: number, extra: Record<string, unknown> = {}, chargeExtra: Record<string, unknown> = {}) {
  return {
    id,
    amount,
    currency: "usd",
    reason,
    status,
    created,
    is_charge_refundable: false,
    charge: charge(`ch_${id}`, created - 5 * DAY, { amount, ...chargeExtra }),
    evidence_details: { due_by: null, has_evidence: false, past_due: false, submission_count: 0 },
    ...extra,
  };
}

const DUP_CHARGE_AT = NOW_S - 6 * DAY;

function history() {
  const out: Array<ReturnType<typeof dispute>> = [];
  const add = (reason: string, n: number, won: number) => {
    for (let i = 0; i < n; i++) out.push(dispute(`dp_${reason}_${i}`, reason, i < won ? "won" : "lost", NOW_S - (40 + ((i * 7) % 130)) * DAY, 10_000));
  };
  add("fraudulent", 20, 15);
  add("product_not_received", 20, 4);
  add("duplicate", 10, 1);
  add("subscription_canceled", 10, 5);
  // Intake spike: 5/day fraud warnings over the last 3 days (closed by issuer → not open).
  for (let d = 1; d <= 3; d++) for (let i = 0; i < 5; i++) out.push(dispute(`dp_spike_${d}_${i}`, "fraudulent", "warning_closed", NOW_S - d * DAY + i * 600, 5_000));
  return out;
}

function openDisputes() {
  const due = (h: number) => ({ evidence_details: { due_by: NOW_S + h * 3600, has_evidence: false, past_due: false, submission_count: 0 } });
  return [
    dispute("dp_fraud_3ds", "fraudulent", "needs_response", NOW_S - 2 * DAY, 50_000, due(30), { payment_method_details: { card: { three_d_secure: { result: "authenticated" }, checks: { cvc_check: "pass" } } } }),
    dispute("dp_pnr_small", "product_not_received", "needs_response", NOW_S - 3 * DAY, 2_000, due(200)),
    { ...dispute("dp_dup", "duplicate", "needs_response", NOW_S - 1 * DAY, 8_000, due(150)), charge: charge("ch_dup", DUP_CHARGE_AT, { amount: 8_000, customer: "cus_dup" }) },
    dispute("dp_inquiry", "product_not_received", "warning_needs_response", NOW_S - 2 * DAY, 3_000, { ...due(300), is_charge_refundable: true }),
    dispute("dp_late", "fraudulent", "needs_response", NOW_S - 6 * DAY, 30_000, due(2)),
  ];
}

function routes(): MockRoute[] {
  const twin = charge("ch_dup_twin", DUP_CHARGE_AT + 45, { amount: 8_000, customer: "cus_dup", disputed: false });
  return [
    stripeListRoute("/v1/disputes", [...history(), ...openDisputes()]),
    stripeListRoute("/v1/charges", [charge("ch_dup", DUP_CHARGE_AT, { amount: 8_000, customer: "cus_dup" }), twin]),
    {
      match: "POST https://api.cloudflare.com/client/v4/graphql",
      body: cfTraffic({ start: DUP_CHARGE_AT - 1800, end: DUP_CHARGE_AT + 1800, stepSec: 300, okPerStep: 300, baseErr: 1, burst: { start: DUP_CHARGE_AT - 300, end: DUP_CHARGE_AT + 600, errors: 80, status: 504 }, path: "/checkout/confirm" }),
    },
  ];
}

const input = { cf_zone_tag: "zone_1234567890" };

describe("stripe_dispute_portfolio_review", () => {
  it("happy path: fight / accept / refund / missed with EV, intake onset and orphaned-charge join", async () => {
    const f = mockFetch(routes());
    const res = await tool.run(input, ctxFor(f, { datadog: false }));
    expect(res.isError).toBeFalsy();
    const r = res.structured as DisputePortfolioResult & { skill: { next_actions: Array<{ when: string; triggered: boolean; params?: Record<string, unknown> }> } };
    const rec = Object.fromEntries(r.decisions.map((d) => [d.dispute, d.recommendation]));
    expect(rec).toEqual({ dp_fraud_3ds: "FIGHT", dp_pnr_small: "ACCEPT", dp_dup: "ACCEPT", dp_inquiry: "REFUND_INQUIRY", dp_late: "MISSED_DEADLINE" });
    const dup = r.decisions.find((d) => d.dispute === "dp_dup")!;
    expect(dup.factors.map((x) => x.factor).sort()).toEqual(["duplicate_sibling_unrefunded", "edge_5xx_at_charge_time"]);
    expect(dup.p_win).toBeLessThan(0.02);
    const fraud = r.decisions.find((d) => d.dispute === "dp_fraud_3ds")!;
    expect(fraud.base_p_win).toBeCloseTo(0.683, 3); // g=(25+0.4·10)/(60+10)=0.414; (15+5g)/(20+5)
    expect(fraud.p_win).toBeGreaterThan(0.9);
    expect(r.portfolio).toMatchObject({ open: 5, fight: 1, accept: 2, refund_inquiry: 1, missed: 1, due_48h: 1, fight_amount: 50_000 });
    expect(r.join).toMatchObject({ checked: 3, duplicate_sibling_found: 1, edge_error_at_charge: 1 });
    expect(r.intake.onset).not.toBeNull();
    expect(r.decision).toMatch(/^Fight 1 of 5 open disputes \(\$500 at stake → expected recovery \$4\d\d/);
    expect(r.decision).toContain("orphaned-charge pattern");
    expect(r.skill.next_actions.find((a) => a.when.startsWith("duplicate twin"))).toMatchObject({ triggered: true, params: { disputes: ["dp_dup"] } });
    expect(r.data_gaps.map((g) => g.source)).toEqual(["datadog"]);
    expect(r.history.by_reason.find((s) => s.reason === "duplicate")?.raw_win_rate).toBe(0.1);
  });

  it("degraded: no Cloudflare/Datadog → twin-charge evidence still drives ACCEPT, edge factor absent, confidence penalized", async () => {
    const r = (await tool.run(input, ctxFor(mockFetch(routes()), { cloudflare: false, datadog: false }))).structured as DisputePortfolioResult;
    const dup = r.decisions.find((d) => d.dispute === "dp_dup")!;
    expect(dup.recommendation).toBe("ACCEPT");
    expect(dup.factors.map((x) => x.factor)).toEqual(["duplicate_sibling_unrefunded"]);
    expect(r.degraded).toBe(true);
    expect(r.confidence.penalties).toHaveLength(2);
  });

  it("degraded: Cloudflare failing is reported per check, not fatal", async () => {
    const rs = routes().map((x) => (String(x.match).includes("cloudflare") ? { ...x, status: 500, body: { errors: [{ message: "upstream" }] } } : x));
    const r = (await tool.run(input, ctxFor(mockFetch(rs), { datadog: false }))).structured as DisputePortfolioResult;
    expect(r.data_gaps.find((g) => g.source === "cloudflare")).toMatchObject({ reason: "failed" });
    expect(r.decisions).toHaveLength(5);
  });

  it("fatal: Stripe down → isError", async () => {
    const res = await tool.run(input, ctxFor(mockFetch([{ match: "api.stripe.com", status: 403, body: { error: { message: "down" } } }])));
    expect(res.isError).toBe(true);
    expect(res.content).toContain("required_source_failed");
  });
});

describe("dispute EV model", () => {
  it("EV(fight) = P·amount − effort − counter_fee·(1−P)", () => {
    expect(expectedValues(10_000, 0.6, econ)).toEqual({ fight: 6_000 - 2_500 - 600, accept: 0 });
    expect(expectedValues(10_000, 0.6, { ...econ, counter_fee_refunded_on_win: false }).fight).toBe(2_000);
    expect(expectedValues(2_000, 0.2, econ).fight).toBeLessThan(0);
  });
  it("evidence logits move P(win) in the right direction and stay in (0,1)", () => {
    expect(adjust(0.5, [{ factor: "x", logit: 1.5 }])).toBeCloseTo(0.818, 2);
    expect(adjust(0.5, [{ factor: "x", logit: -2.5 }])).toBeCloseTo(0.076, 2);
    expect(adjust(1, [])).toBeLessThan(1);
  });
  it("duplicate sibling requires same amount within 10 min and not refunded", () => {
    const base = { id: "a", amount: 100, amount_refunded: 0, created: 1000, status: "succeeded" } as never;
    expect(hasDuplicateSiblingExport(base, [{ id: "b", amount: 100, amount_refunded: 0, created: 1300, status: "succeeded" } as never])).toBe(true);
    expect(hasDuplicateSiblingExport(base, [{ id: "b", amount: 100, amount_refunded: 100, created: 1300, status: "succeeded" } as never])).toBe(false);
    expect(hasDuplicateSiblingExport(base, [{ id: "b", amount: 100, amount_refunded: 0, created: 2000, status: "succeeded" } as never])).toBe(false);
  });
});

describe("stripe_dispute_portfolio_review — public handler contract", () => {
  const call = (params: Record<string, unknown>, kopts: Parameters<typeof kernelCtx>[1] = {}) =>
    disputePortfolioReviewHandler(params, kernelCtx(mockFetch(routes()), { userId: "u_dispute", ...kopts }));

  it("returns the repo ToolResult: decision + SKILL block + <structured> JSON + triggered hints", async () => {
    const res = await call(input);
    expect(res.content).toContain("<skill>");
    expect(res.content).toContain("</skill>");
    const s = structuredOf(res.content);
    expect(typeof s["decision"]).toBe("string");
    expect(res.content).toContain(s["decision"] as string);
    expect(s["portfolio"]).toBeDefined();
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
    const s = structuredOf((await call({ ...input, created_gte: NOW_S - 180 * 86400, created_lte: NOW_S, status: null, limit: 10 })).content);
    expect((s["portfolio"] as { open: number }).open).toBe(5);
  });

  it("rejects invalid params with ToolExecutionError(invalid_params)", async () => {
    await expect(call({ window_hours: -5 })).rejects.toMatchObject({ code: "invalid_params" });
  });

  it("throws ToolExecutionError when Stripe fails and never leaks the API key", async () => {
    const ctx = kernelCtx(mockFetch([{ match: "api.stripe.com", status: 401, body: { error: { message: "Invalid API Key provided: rk_test_1234567890" } } }]), { userId: "u_dispute" });
    const err = await disputePortfolioReviewHandler(input, ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect((err as ToolExecutionError).code).toBe("required_source_failed");
  });
});
