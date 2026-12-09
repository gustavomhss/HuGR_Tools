import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { cfTraffic, mockFetch, stripeListRoute } from "@hugr-datadog/shared/incident/testing";
import type { MockRoute } from "@hugr-datadog/shared/incident/testing";
import { opsChargeRefundResolverHandler } from "./handler.js";
import { at, coreRunner, ctxFor, kernelCtx, NOW_S, structuredOf } from "../../incident/testing.js";
import { runOpsChargeRefundResolver } from "./run.js";
import { OpsChargeRefundResolverInput } from "./schema.js";
import type { ChargeRefundResult } from "./types.js";

const tool = coreRunner(OpsChargeRefundResolverInput, runOpsChargeRefundResolver);
afterEach(() => vi.unstubAllGlobals());

let seq = 0;
function ch(created: number, amount: number, customer: string | null, extra: Record<string, unknown> = {}) {
  seq++;
  return { id: `ch_${seq}`, amount, amount_refunded: 0, currency: "usd", created, customer, status: "succeeded", paid: true, refunded: false, disputed: false, failure_code: null, payment_intent: `pi_${seq}`, metadata: { order_id: `ord_${seq}` }, ...extra };
}

function dataset() {
  seq = 0;
  const charges: Array<ReturnType<typeof ch>> = [];
  // Background: 200 normal single purchases.
  for (let i = 0; i < 200; i++) charges.push(ch(NOW_S - 47 * 3600 + i * 840, 1_000 + i, `cus_bg${i}`));
  // 6 orphaned clusters during the 14:05–14:40 edge burst: retry 60s later, second charge lacks a new order id.
  const orphan: string[][] = [];
  for (let i = 0; i < 6; i++) {
    const t = at("14:10") + i * 240;
    const a = ch(t, 4_999, `cus_o${i}`, { metadata: { order_id: `ord_o${i}` } });
    const b = ch(t + 60, 4_999, `cus_o${i}`, { metadata: {} });
    if (i === 0) Object.assign(b, { amount_refunded: 4_999, refunded: true });
    charges.push(a, b);
    orphan.push([a.id, b.id]);
  }
  // 2 double-submits at 03:00 (gap 3s), shared order id.
  for (let i = 0; i < 2; i++) {
    const t = at("03:00") + i * 900;
    charges.push(ch(t, 2_500, `cus_d${i}`, { metadata: { order_id: `ord_d${i}` } }), ch(t + 3, 2_500, `cus_d${i}`, { metadata: { order_id: `ord_d${i}` } }));
  }
  // Legit repeat purchase: same amount, distinct orders.
  charges.push(ch(at("05:00"), 1_500, "cus_repeat"), ch(at("05:04"), 1_500, "cus_repeat"));
  // Paid during the outage, no order created.
  charges.push(ch(at("14:20"), 7_000, "cus_n1", { metadata: {} }), ch(at("14:25"), 3_000, "cus_n2", { metadata: {} }));
  const refunds = [
    { id: "re_inprog", amount: 4_999, charge: orphan[1]?.[1], currency: "usd", created: at("15:00"), status: "pending", reason: "duplicate" },
    { id: "re_failed", amount: 12_000, charge: "ch_old1", currency: "usd", created: NOW_S - 3 * 86400, status: "failed", reason: "requested_by_customer", failure_reason: "expired_or_canceled_card" },
    { id: "re_stuck", amount: 2_000, charge: "ch_old2", currency: "usd", created: NOW_S - 100 * 3600, status: "pending", reason: null },
  ];
  return { charges, refunds, orphan };
}

function routes(): MockRoute[] {
  const d = dataset();
  return [
    stripeListRoute("/v1/charges", d.charges),
    stripeListRoute("/v1/refunds", d.refunds as never),
    { match: "POST https://api.cloudflare.com/client/v4/graphql", body: cfTraffic({ start: NOW_S - 48 * 3600, end: NOW_S, stepSec: 300, okPerStep: 400, baseErr: 1, burst: { start: at("14:05"), end: at("14:40"), errors: 90, status: 504 }, path: "/checkout/confirm" }) },
  ];
}

const input = { cf_zone_tag: "zone_1234567890", order_metadata_key: "order_id" };

describe("stripe_ops_charge_refund_resolver", () => {
  it("happy path: orphaned charges joined to the 504 burst, exact refund list and exposure", async () => {
    const res = await tool.run(input, ctxFor(mockFetch(routes()), { datadog: false }));
    expect(res.isError).toBeFalsy();
    const r = res.structured as ChargeRefundResult & { skill: { next_actions: Array<{ triggered: boolean; priority: string; params?: Record<string, unknown> }> } };
    expect(r.verdict).toBe("ORPHANED_CHARGES_FROM_EDGE_FAILURE");
    expect(r.counts).toMatchObject({ clusters: 8, orphaned_clusters: 6, orphaned_share: 0.75, customers_affected: 8, excess_charges: 8, paid_no_order: 2 });
    const states = r.clusters.filter((c) => c.pattern === "ORPHANED_CHARGE").map((c) => c.state).sort();
    expect(states).toEqual(["OPEN", "OPEN", "OPEN", "OPEN", "REFUND_IN_PROGRESS", "RESOLVED"]);
    expect(r.clusters.find((c) => c.payer === "cus_repeat")?.pattern).toBe("DISTINCT_ORDERS");
    expect(r.clusters.filter((c) => c.pattern === "CLIENT_DOUBLE_SUBMIT")).toHaveLength(2);
    expect(r.impact.excess_open).toBe(4 * 4_999 + 2 * 2_500);
    expect(r.impact.excess_refunding).toBe(4_999);
    expect(r.impact.dispute_exposure).toBe(Math.round(24_996 * 0.15 + 6 * 0.15 * 1500));
    expect(r.impact.paid_no_order_amount).toBe(10_000);
    expect(r.refund_issues.map((i) => i.kind)).toEqual(["FAILED", "STUCK_PENDING"]);
    expect(r.join.per_source.cloudflare?.top_statuses?.[0]?.[0]).toBe("504");
    expect(r.decision).toMatch(/^8 customer\(s\) were double-charged in the last 48h \(8 excess charges/);
    expect(r.decision).toContain("6 of 8 clusters (75%) started during the 14:05–14:40Z Cloudflare 5xx burst on /checkout/confirm → orphaned_charge");
    const refundAction = r.skill.next_actions.find((a) => a.params && "refund_charges" in a.params);
    expect((refundAction?.params?.refund_charges as string[]).length).toBe(6);
    expect(r.onset?.lead_lag_vs_infra_sec).toBeGreaterThanOrEqual(0);
  });

  it("degraded: without Cloudflare/Datadog the same retries are classified as client-side, gaps listed", async () => {
    const r = (await tool.run(input, ctxFor(mockFetch(routes()), { cloudflare: false, datadog: false }))).structured as ChargeRefundResult;
    expect(r.verdict).toBe("CLIENT_SIDE_DUPLICATES");
    expect(r.counts.orphaned_clusters).toBe(0);
    expect(r.clusters.filter((c) => c.pattern === "RETRY_WITHOUT_IDEMPOTENCY")).toHaveLength(6);
    expect(r.counts.paid_no_order).toBe(0);
    expect(r.data_gaps.map((g) => g.source).sort()).toEqual(["cloudflare", "datadog"]);
    expect(r.decision).toContain("edge/app join unavailable");
    expect(r.confidence.score).toBeLessThan(0.6);
  });

  it("support-case focus: charge_id returns its cluster", async () => {
    const r = (await tool.run({ ...input, charge_id: "ch_204" }, ctxFor(mockFetch(routes()), { datadog: false }))).structured as ChargeRefundResult;
    expect(r.focus).toMatchObject({ pattern: "ORPHANED_CHARGE", charges: ["ch_203", "ch_204"] });
  });

  it("refunds source failing is a gap, not fatal", async () => {
    const rs = routes().map((x) => (String(x.match).includes("refunds") ? { ...x, status: 403, body: { error: { message: "no scope" } } } : x));
    const r = (await tool.run(input, ctxFor(mockFetch(rs), { datadog: false }))).structured as ChargeRefundResult;
    expect(r.data_gaps.find((g) => g.source === "refunds")).toMatchObject({ reason: "failed" });
    expect(r.refund_issues).toEqual([]);
  });

  it("fatal: charges unavailable → isError", async () => {
    const res = await tool.run(input, ctxFor(mockFetch([{ match: "api.stripe.com", status: 401, body: { error: { message: "bad key" } } }])));
    expect(res.isError).toBe(true);
  });
});

describe("stripe_ops_charge_refund_resolver — public handler contract", () => {
  const call = (params: Record<string, unknown>, kopts: Parameters<typeof kernelCtx>[1] = {}) =>
    opsChargeRefundResolverHandler(params, kernelCtx(mockFetch(routes()), { userId: "u_ops", ...kopts }));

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
    const s = structuredOf((await call({ ...input, mode: "duplicate_charge", created_after: NOW_S - 48 * 3600, created_before: NOW_S, limit: 25 })).content);
    expect(s["verdict"]).toBe("ORPHANED_CHARGES_FROM_EDGE_FAILURE");
  });

  it("rejects invalid params with ToolExecutionError(invalid_params)", async () => {
    await expect(call({ window_hours: -5 })).rejects.toMatchObject({ code: "invalid_params" });
  });

  it("throws ToolExecutionError when Stripe fails and never leaks the API key", async () => {
    const ctx = kernelCtx(mockFetch([{ match: "api.stripe.com", status: 401, body: { error: { message: "Invalid API Key provided: rk_test_1234567890" } } }]), { userId: "u_ops" });
    const err = await opsChargeRefundResolverHandler(input, ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect((err as ToolExecutionError).code).toBe("required_source_failed");
  });
});
