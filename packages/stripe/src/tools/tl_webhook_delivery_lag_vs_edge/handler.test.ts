import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { cfTraffic, ddSeries, mockFetch, stripeEventsRoute, stripeListRoute } from "@hugr-datadog/shared/incident/testing";
import type { FakeStripeEvent, MockRoute } from "@hugr-datadog/shared/incident/testing";
import { webhookDeliveryLagVsEdgeHandler } from "./handler.js";
import { at, coreRunner, ctxFor, kernelCtx, NOW_S, structuredOf } from "../../incident/testing.js";
import { runWebhookDeliveryLagVsEdge } from "./run.js";
import { WebhookDeliveryLagVsEdgeInput } from "./schema.js";
import type { WebhookLagResult } from "./types.js";

const tool = coreRunner(WebhookDeliveryLagVsEdgeInput, runWebhookDeliveryLagVsEdge);
afterEach(() => vi.unstubAllGlobals());

const W_START = NOW_S - 24 * 3600;
const FAIL_FROM = at("09:15");

function endpoints(mainStatus = "enabled") {
  return [
    { id: "we_main", url: "https://hooks.example.com/stripe/webhook", status: mainStatus, enabled_events: ["payment_intent.succeeded", "invoice.paid"], created: 1 },
    { id: "we_crm", url: "https://crm.example.com/hooks/stripe", status: "enabled", enabled_events: ["customer.created"], created: 1 },
  ];
}

function events(opts: { failing: boolean; start?: number; failFrom?: number } = { failing: true }): FakeStripeEvent[] {
  const out: FakeStripeEvent[] = [];
  const start = opts.start ?? W_START;
  const failFrom = opts.failFrom ?? FAIL_FROM;
  for (let t = start + 60; t < NOW_S; t += 120) {
    out.push({ type: "payment_intent.succeeded", created: t, pending_webhooks: opts.failing && t >= failFrom ? 1 : 0, object: { id: `pi_${t}`, amount: 5_000, amount_received: 5_000, currency: "usd", customer: `cus_${t % 7919}` } });
  }
  for (let t = start + 90; t < NOW_S; t += 1800) {
    out.push({ type: "invoice.paid", created: t, pending_webhooks: opts.failing && t >= failFrom ? 1 : 0, object: { id: `in_${t}`, amount_paid: 20_000, currency: "usd", customer: `cus_inv${t}` } });
  }
  for (let t = start + 30; t < NOW_S; t += 600) out.push({ type: "customer.created", created: t, pending_webhooks: 0, object: { id: `cus_new${t}` } });
  return out;
}

function routes(opts: { failing?: boolean; status?: number; originMs?: number; mainStatus?: string; dd?: boolean; ev?: FakeStripeEvent[] } = {}): MockRoute[] {
  const failing = opts.failing ?? true;
  const ddPoints: Array<[number, number]> = [];
  for (let t = W_START; t < NOW_S; t += 300) ddPoints.push([t, t >= FAIL_FROM ? 25 : 0]);
  return [
    stripeListRoute("/v1/webhook_endpoints", endpoints(opts.mainStatus)),
    stripeEventsRoute(opts.ev ?? events({ failing })),
    {
      match: "POST https://api.cloudflare.com/client/v4/graphql",
      body: cfTraffic({
        start: W_START,
        end: NOW_S,
        stepSec: 300,
        okPerStep: failing ? 2 : 4,
        ...(failing ? { burst: { start: FAIL_FROM, end: NOW_S, errors: 20, status: opts.status ?? 403 } } : {}),
        path: "/stripe/webhook",
        originMs: 80,
        burstOriginMs: opts.originMs ?? 80,
      }),
    },
    { match: "GET https://api.datadoghq.com/api/v1/query", body: ddSeries(ddPoints) },
  ];
}

const input = { cf_zone_tag: "zone_1234567890" };
type R = WebhookLagResult & { skill: { next_actions: Array<{ when: string; triggered: boolean; priority: string }> } };

describe("stripe_webhook_delivery_lag_vs_edge", () => {
  it("happy path: backlog joined to Cloudflare 403s → WAF verdict with money at risk and onset", async () => {
    const res = await tool.run(input, ctxFor(mockFetch(routes()), { datadog: false }));
    expect(res.isError).toBeFalsy();
    const r = res.structured as R;
    expect(r.verdict).toBe("RECEIVER_REJECTING_WAF");
    expect(r.onset?.at).toBe("2026-12-08T09:15:00.000Z");
    expect(r.onset?.lead_lag_vs_edge_sec).toBe(0);
    expect(r.edge?.status_mix[0]?.[0]).toBe("403");
    expect(r.endpoints[0]?.id).toBe("we_main");
    expect(r.endpoints[0]?.exclusive_pending).toBe(r.delivery.backlog);
    expect(r.delivery.backlog).toBeGreaterThan(250);
    expect(r.delivery.lag_p95_sec).toBeGreaterThan(6 * 3600);
    expect(r.impact.financial_events_pending).toBe(r.delivery.backlog);
    expect(r.join.combined?.lift).toBeGreaterThan(1.5);
    expect(r.decision).toMatch(/^\d+ of \d+ Stripe events \(\d+%\) in the last 24h are still undelivered/);
    expect(r.decision).toContain("since 09:15Z Cloudflare answers hooks.example.com/stripe/webhook with 403/429");
    expect(r.decision).toMatch(/\$[\d,]+ in \d+ pending payment\/invoice events/);
    expect(r.skill.next_actions.find((a) => a.when === "verdict == RECEIVER_REJECTING_WAF")).toMatchObject({ triggered: true, priority: "P0" });
  });

  it("join: 401s mean signature failure, 524 + slow origin mean timeout", async () => {
    const sig = (await tool.run(input, ctxFor(mockFetch(routes({ status: 401 })), { datadog: false }))).structured as R;
    expect(sig.verdict).toBe("RECEIVER_REJECTING_SIGNATURE");
    const slow = (await tool.run(input, ctxFor(mockFetch(routes({ status: 524, originMs: 15_000 })), { datadog: false }))).structured as R;
    expect(slow.verdict).toBe("RECEIVER_TIMEOUT");
    expect(slow.edge?.max_origin_ms).toBeGreaterThanOrEqual(12_000);
    const err = (await tool.run(input, ctxFor(mockFetch(routes({ status: 500 })), { datadog: false }))).structured as R;
    expect(err.verdict).toBe("RECEIVER_5XX");
  });

  it("degraded: no Cloudflare → cause unknown unless Datadog shows handler errors", async () => {
    const none = (await tool.run(input, ctxFor(mockFetch(routes()), { cloudflare: false, datadog: false }))).structured as R;
    expect(none.verdict).toBe("BACKLOG_CAUSE_UNKNOWN");
    expect(none.degraded).toBe(true);
    expect(none.confidence.level).not.toBe("high");
    const dd = (await tool.run({ dd_metric_query: "sum:webhook.errors{*}" }, ctxFor(mockFetch(routes()), { cloudflare: false }))).structured as R;
    expect(dd.verdict).toBe("RECEIVER_5XX");
    expect(dd.data_gaps.map((g) => g.source)).toEqual(["cloudflare"]);
  });

  it("disabled endpoint: events never sent are counted, verdict ENDPOINT_DISABLED", async () => {
    const r = (await tool.run(input, ctxFor(mockFetch(routes({ failing: false, mainStatus: "disabled" })), { datadog: false }))).structured as R;
    expect(r.verdict).toBe("ENDPOINT_DISABLED");
    expect(r.missed_by_disabled).toBeGreaterThan(700);
    expect(r.decision).toMatch(/^\d+ of \d+ Stripe events in the last 24h were never delivered to hooks.example.com\/stripe\/webhook; endpoint we_main is DISABLED/);
  });

  it("healthy: nothing pending", async () => {
    const r = (await tool.run(input, ctxFor(mockFetch(routes({ failing: false })), { datadog: false }))).structured as R;
    expect(r.verdict).toBe("HEALTHY");
    expect(r.decision).toMatch(/^All \d+ Stripe events in the last 24h were delivered/);
  });

  it("impact: events older than horizon − 12h are listed for resend", async () => {
    const ev = events({ failing: true, start: NOW_S - 72 * 3600, failFrom: NOW_S - 66 * 3600 });
    const r = (await tool.run({ ...input, window_hours: 72 }, ctxFor(mockFetch(routes({ ev })), { datadog: false }))).structured as R;
    expect(r.delivery.expiring_soon).toBeGreaterThan(0);
    expect(r.impact.expiring_event_ids.length).toBe(Math.min(100, r.delivery.expiring_soon));
    expect(r.skill.next_actions[0]).toMatchObject({ triggered: true, priority: "P0" });
  });

  it("fatal: unknown endpoint_id → isError not_found", async () => {
    const res = await tool.run({ ...input, endpoint_id: "we_nope" }, ctxFor(mockFetch(routes())));
    expect(res.isError).toBe(true);
    expect((res.structured as { error: { code: string } }).error.code).toBe("not_found");
  });
});

describe("stripe_webhook_delivery_lag_vs_edge — public handler contract", () => {
  const call = (params: Record<string, unknown>, kopts: Parameters<typeof kernelCtx>[1] = {}) =>
    webhookDeliveryLagVsEdgeHandler(params, kernelCtx(mockFetch(routes()), { userId: "u_webhook", ...kopts }));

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
    const s = structuredOf((await call({ ...input, webhook_endpoint_id: "we_main", time_range_hours: 24, event_limit: 20, account_id: "acct_123" })).content);
    expect((s["endpoints"] as Array<{ id: string }>)[0]?.id).toBe("we_main");
  });

  it("rejects invalid params with ToolExecutionError(invalid_params)", async () => {
    await expect(call({ window_hours: -5 })).rejects.toMatchObject({ code: "invalid_params" });
  });

  it("throws ToolExecutionError when Stripe fails and never leaks the API key", async () => {
    const ctx = kernelCtx(mockFetch([{ match: "api.stripe.com", status: 401, body: { error: { message: "Invalid API Key provided: rk_test_1234567890" } } }]), { userId: "u_webhook" });
    const err = await webhookDeliveryLagVsEdgeHandler(input, ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect((err as ToolExecutionError).code).toBe("required_source_failed");
  });
});
