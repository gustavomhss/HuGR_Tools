import { describe, it, expect, vi, afterEach } from "vitest";
import { webhookHealthInvestigationHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Shared mock data ─────────────────────────────────────────────

const c2HappyData = {
  data: [
    {
      id: "we_1234567890",
      url: "https://example.com/webhooks",
      status: "enabled",
      enabled_events: ["payment_intent.succeeded", "charge.failed"],
      api_version: "2023-10-16",
      created: 1700000000,
      livemode: true,
    },
  ],
  has_more: false,
};

const c3HappyData = {
  id: "we_1234567890",
  url: "https://example.com/webhooks",
  status: "enabled",
  enabled_events: ["payment_intent.succeeded", "charge.failed"],
  api_version: "2023-10-16",
  created: 1700000000,
  livemode: true,
  description: "Production payment webhook",
  metadata: {},
};

const c4HappyData = {
  data: [
    {
      id: "evt_001abc",
      type: "payment_intent.succeeded",
      created: 1710000100,
      pending_webhooks: 0,
      livemode: true,
      request: { id: "req_001", idempotency_key: null },
      data: { object: { object: "payment_intent" } },
    },
    {
      id: "evt_002abc",
      type: "charge.failed",
      created: 1709999000,
      pending_webhooks: 0,
      livemode: true,
      request: { id: "req_002", idempotency_key: null },
      data: { object: { object: "charge" } },
    },
  ],
  has_more: false,
};

// ─── Tests ────────────────────────────────────────────────────────

describe("webhookHealthInvestigationHandler", () => {
  it("returns healthy endpoint summary with all events delivered", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/webhook_endpoints/we_1234567890")) {
        return jsonResponse(c3HappyData);
      }
      if (url.includes("/v1/webhook_endpoints")) {
        return jsonResponse(c2HappyData);
      }
      if (url.includes("/v1/events")) {
        return jsonResponse(c4HappyData);
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await webhookHealthInvestigationHandler(
      { webhook_endpoint_id: "we_1234567890", time_range_hours: 24, event_limit: 20 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("https://example.com/webhooks");
    expect(result.content).toContain("Endpoint Configuration");
    expect(result.content).toContain("Event Delivery Status");
    expect(result.content).toContain("DELIVERED");
    expect(result.content).toContain("evt_001abc");
    expect(result.content).toContain("evt_002abc");
    expect(result.content).toContain("0 pending deliveries");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    // CSV headers
    expect(result.content).toContain("Event ID");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Delivery Status");
    expect(result.content).toContain("Pending Webhooks");
    // Section headers
    expect(result.content).toContain("Event Delivery Status");
    // Static hints content
    expect(result.hints.some((h) => h.includes("Webhook endpoint status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("enabled"))).toBe(true);

    expect(result.hints.some((h) => h.includes("pending_webhooks"))).toBe(true);

  });

  it("raises error when specified webhook endpoint does not exist", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/webhook_endpoints/we_nonexistent")) {
        return new Response(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              code: "resource_missing",
              message: "No such webhook endpoint: we_nonexistent",
            },
          }),
          { status: 404 },
        );
      }
      return jsonResponse({ data: [], has_more: false });
    });

    await expect(
      webhookHealthInvestigationHandler(
        { webhook_endpoint_id: "we_nonexistent", time_range_hours: 24, event_limit: 20 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles disabled endpoint with empty event list in time range", async () => {
    const c2DisabledData = {
      data: [
        {
          id: "we_disabled999",
          url: "https://old.example.com/hooks",
          status: "disabled",
          enabled_events: ["*"],
          api_version: "2022-08-01",
          created: 1680000000,
          livemode: true,
        },
      ],
      has_more: false,
    };
    const c3DisabledData = {
      id: "we_disabled999",
      url: "https://old.example.com/hooks",
      status: "disabled",
      enabled_events: ["*"],
      api_version: "2022-08-01",
      created: 1680000000,
      livemode: true,
      description: null,
      metadata: {},
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/webhook_endpoints/we_disabled999")) {
        return jsonResponse(c3DisabledData);
      }
      if (url.includes("/v1/webhook_endpoints")) {
        return jsonResponse(c2DisabledData);
      }
      if (url.includes("/v1/events")) {
        return jsonResponse({ data: [], has_more: false });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await webhookHealthInvestigationHandler(
      { webhook_endpoint_id: "we_disabled999", time_range_hours: 24, event_limit: 20 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("disabled");
    expect(result.content).toContain("No events found");
    expect(result.content).toContain("0 pending deliveries");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("disabled"))).toBe(true);
    expect(result.hints.some((h) => h.includes("No events found"))).toBe(true);

  });

  it("degrades gracefully when Account GET_ONE fails but endpoint and event data succeed", async () => {
    const c2ConnectData = {
      data: [
        {
          id: "we_connect888",
          url: "https://connect.example.com/stripe-hooks",
          status: "enabled",
          enabled_events: ["account.updated", "payment_intent.payment_failed"],
          api_version: "2023-10-16",
          created: 1705000000,
          livemode: true,
        },
      ],
      has_more: false,
    };
    const c3ConnectData = {
      id: "we_connect888",
      url: "https://connect.example.com/stripe-hooks",
      status: "enabled",
      enabled_events: ["account.updated", "payment_intent.payment_failed"],
      api_version: "2023-10-16",
      created: 1705000000,
      livemode: true,
      description: "Connect platform webhook",
      metadata: {},
    };
    const c4ConnectData = {
      data: [
        {
          id: "evt_010xyz",
          type: "account.updated",
          created: 1710500000,
          pending_webhooks: 1,
          livemode: true,
          request: { id: "req_010", idempotency_key: null },
          data: { object: { object: "account" } },
        },
        {
          id: "evt_011xyz",
          type: "payment_intent.payment_failed",
          created: 1710499000,
          pending_webhooks: 0,
          livemode: true,
          request: { id: "req_011", idempotency_key: null },
          data: { object: { object: "payment_intent" } },
        },
      ],
      has_more: false,
    };
    const c5Event = {
      id: "evt_010xyz",
      type: "account.updated",
      created: 1710500000,
      pending_webhooks: 1,
      livemode: true,
      request: { id: "req_010", idempotency_key: null },
      data: { object: { object: "account" } },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/accounts/")) {
        return new Response(
          JSON.stringify({ error: { type: "invalid_request_error", code: "account_invalid", message: "Permission denied" } }),
          { status: 403 },
        );
      }
      if (url.includes("/v1/webhook_endpoints/we_connect888")) {
        return jsonResponse(c3ConnectData);
      }
      if (url.includes("/v1/webhook_endpoints")) {
        return jsonResponse(c2ConnectData);
      }
      if (url.includes("/v1/events/evt_010xyz")) {
        return jsonResponse(c5Event);
      }
      if (url.includes("/v1/events")) {
        return jsonResponse(c4ConnectData);
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await webhookHealthInvestigationHandler(
      {
        webhook_endpoint_id: "we_connect888",
        account_id: "acct_testConnect123",
        time_range_hours: 24,
        event_limit: 20,
      },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("evt_010xyz");
    expect(result.content).toContain("PENDING");
    expect(result.content).toContain("evt_011xyz");
    expect(result.content).toContain("DELIVERED");
    expect(result.content).toContain("1 pending deliveries");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("pending webhook deliveries"))).toBe(true);
  });

  it("validates webhook_endpoint_id is required", async () => {
    await expect(webhookHealthInvestigationHandler({}, makeCtx())).rejects.toThrow();
  });

  it("high failure rate triggers escalation hint", async () => {
    const c2Data = { data: [{ id: "we_fail999", url: "https://broken.example.com/hooks", status: "enabled", enabled_events: ["*"], api_version: "2023-10-16", created: 1700000000, livemode: true }], has_more: false };
    const c3Data = { id: "we_fail999", url: "https://broken.example.com/hooks", status: "enabled", enabled_events: ["*"], api_version: "2023-10-16", created: 1700000000, livemode: true, description: null, metadata: {} };
    const c4Data = { data: [
      { id: "evt_f1", type: "charge.succeeded", created: 1710000100, pending_webhooks: 1, livemode: true, request: { id: "req_f1", idempotency_key: null }, data: { object: { object: "charge" } } },
      { id: "evt_f2", type: "charge.succeeded", created: 1710000200, pending_webhooks: 1, livemode: true, request: { id: "req_f2", idempotency_key: null }, data: { object: { object: "charge" } } },
      { id: "evt_f3", type: "charge.succeeded", created: 1710000300, pending_webhooks: 1, livemode: true, request: { id: "req_f3", idempotency_key: null }, data: { object: { object: "charge" } } },
    ], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/webhook_endpoints/we_fail999")) return jsonResponse(c3Data);
      if (url.includes("/v1/webhook_endpoints")) return jsonResponse(c2Data);
      if (url.includes("/v1/events/")) return jsonResponse(c4Data.data[0]);
      if (url.includes("/v1/events")) return jsonResponse(c4Data);
      return new Response("Not Found", { status: 404 });
    });
    const r = await webhookHealthInvestigationHandler({ webhook_endpoint_id: "we_fail999", time_range_hours: 24, event_limit: 20 }, makeCtx());
    expect(r.content).toContain("3 pending deliveries");
    expect(r.content).toContain("failure rate: 100%");
    expect(r.hints.some((h: string) => h.includes("Failure rate is 100%"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Escalate to on-call"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("consistently failing"))).toBe(true);
    // Pending events hint
    expect(r.hints.some((h: string) => h.includes("events have pending webhook deliveries"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("non-2xx responses"))).toBe(true);
  });

  it("account_id provided shows account context section and hint", async () => {
    const accountData = { id: "acct_test001", object: "account", email: "owner@test.com", charges_enabled: true, payouts_enabled: false };
    const c2Data = { data: [{ id: "we_ctx", url: "https://ctx.example.com/hooks", status: "enabled", enabled_events: ["*"], api_version: "2023-10-16", created: 1700000000, livemode: true }], has_more: false };
    const c3Data = { id: "we_ctx", url: "https://ctx.example.com/hooks", status: "enabled", enabled_events: ["*"], api_version: "2023-10-16", created: 1700000000, livemode: true, description: null, metadata: {} };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/accounts/acct_test001")) return jsonResponse(accountData);
      if (url.includes("/v1/webhook_endpoints/we_ctx")) return jsonResponse(c3Data);
      if (url.includes("/v1/webhook_endpoints")) return jsonResponse(c2Data);
      if (url.includes("/v1/events")) return jsonResponse({ data: [], has_more: false });
      return new Response("Not Found", { status: 404 });
    });
    const r = await webhookHealthInvestigationHandler({ webhook_endpoint_id: "we_ctx", account_id: "acct_test001", time_range_hours: 24 }, makeCtx());
    expect(r.content).toContain("## Account Context");
    expect(r.content).toContain("Account ID: acct_test001");
    expect(r.content).toContain("Email: owner@test.com");
    expect(r.content).toContain("Charges Enabled: true");
    expect(r.content).toContain("Payouts Enabled: false");
    expect(r.hints.some((h: string) => h.includes("Connected account audit mode"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("owner@test.com"))).toBe(true);
  });

  it("endpoint config section shows all KV fields", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/webhook_endpoints/we_1234567890")) return jsonResponse(c3HappyData);
      if (url.includes("/v1/webhook_endpoints")) return jsonResponse(c2HappyData);
      if (url.includes("/v1/events")) return jsonResponse(c4HappyData);
      return new Response("Not Found", { status: 404 });
    });
    const r = await webhookHealthInvestigationHandler({ webhook_endpoint_id: "we_1234567890", time_range_hours: 24, event_limit: 20 }, makeCtx());
    expect(r.content).toContain("## Endpoint Configuration");
    expect(r.content).toContain("Endpoint ID: we_1234567890");
    expect(r.content).toContain("URL: https://example.com/webhooks");
    expect(r.content).toContain("Status: enabled");
    expect(r.content).toContain("API Version: 2023-10-16");
    expect(r.content).toContain("Livemode: true");
    expect(r.content).toContain("Age (days):");
    expect(r.content).toContain("Description: Production payment webhook");
    // Health Summary
    expect(r.content).toContain("## Health Summary");
    expect(r.content).toContain("Total Endpoints on Account: 1");
    expect(r.content).toContain("Total Events Inspected: 2");
    expect(r.content).toContain("Delivered: 2");
    expect(r.content).toContain("Pending: 0");
    expect(r.content).toContain("Failure Rate: 0%");
    expect(r.content).toContain("Oldest Pending: N/A");
    expect(r.content).toContain("Newest Event:");
    // Events scope with specific events
    expect(r.content).toContain("payment_intent.succeeded, charge.failed");
  });

  it("ALL_EVENTS scope when enabled_events is ['*']", async () => {
    const c3AllEvents = { ...c3HappyData, enabled_events: ["*"] };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/webhook_endpoints/we_1234567890")) return jsonResponse(c3AllEvents);
      if (url.includes("/v1/webhook_endpoints")) return jsonResponse({ data: [{ ...c2HappyData.data[0], enabled_events: ["*"] }], has_more: false });
      if (url.includes("/v1/events")) return jsonResponse(c4HappyData);
      return new Response("Not Found", { status: 404 });
    });
    const r = await webhookHealthInvestigationHandler({ webhook_endpoint_id: "we_1234567890", time_range_hours: 24, event_limit: 20 }, makeCtx());
    expect(r.content).toContain("Events Scope: ALL_EVENTS");
  });

  it("kills string literal mutants: table headers and static hints", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => { const u = String(input); if (u.includes("/v1/webhook_endpoints/")) return jsonResponse(c3HappyData); if (u.includes("/v1/webhook_endpoints")) return jsonResponse(c2HappyData); if (u.includes("/v1/events")) return jsonResponse(c4HappyData); return new Response("Not Found", { status: 404 }); });
    const r = await webhookHealthInvestigationHandler({ webhook_endpoint_id: "we_1234567890", time_range_hours: 24, event_limit: 20 }, makeCtx());
    // Table headers
    expect(r.content).toContain("Event ID");
    expect(r.content).toContain("Created (UTC)");
    expect(r.content).toContain("Delivery Status");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("pending_webhooks > 0 on an event"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Stripe retains events for 30 days"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("enabled_events containing"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Stripe Events API has no bulk delivery_status filter"))).toBe(true);
  });

});
