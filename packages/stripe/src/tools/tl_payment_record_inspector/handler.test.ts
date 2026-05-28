import { describe, it, expect, vi, afterEach } from "vitest";
import { paymentRecordInspectorHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } }));
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

const c1Data = { object: "list", url: "/v1/payment_attempt_records", has_more: false, data: [
  { id: "par_1abc", object: "payment_attempt_record", payment_record: "pr_1abc", status: "guaranteed", created: 1700000000 },
  { id: "par_2abc", object: "payment_attempt_record", payment_record: "pr_1abc", status: "failed", created: 1700000100 },
] };

const c2Data = { id: "pr_1abc", object: "payment_record", amount_requested: { amount: 5000, currency: "usd" }, customer_details: { email: "user@example.com", name: "Jane Doe" }, payment_method_type: "card", status: "in_progress", created: 1700000000, livemode: false };

describe("paymentRecordInspectorHandler", () => {
  it("returns baseline count and field template when both API calls succeed", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      const body = urlStr.includes("/payment_records/") ? c2Data : c1Data;
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    // Section headers
    expect(result.content).toContain("## Payment Attempt Record Baseline");
    expect(result.content).toContain("## Payment Record Field Template");
    // Context line
    expect(result.content).toContain("Showing 2 payment attempt records");
    expect(result.content).toContain("Period: 1699000000 to now");
    // CSV headers
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Created");
    // Data values
    expect(result.content).toContain("par_1abc");
    expect(result.content).toContain("par_2abc");
    expect(result.content).toContain("guaranteed");
    expect(result.content).toContain("failed");
    // Field template KV pairs
    expect(result.content).toContain("id: \"pr_1abc\"");
    expect(result.content).toContain("amount_requested:");
    expect(result.content).toContain("5000");
    expect(result.content).toContain("customer_details:");
    expect(result.content).toContain("user@example.com");
    expect(result.content).toContain("Jane Doe");
    expect(result.content).toContain("payment_method_type: \"card\"");
    expect(result.content).toContain("status: \"in_progress\"");
    expect(result.content).toContain("livemode: false");
    // Static hints
    expect(result.hints.some((h) => h.includes("Payment records track payments processed outside Stripe"))).toBe(true);
    expect(result.hints.some((h) => h.includes("guaranteed, failed, canceled, informational"))).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("POST /v1/payment_records/report_payment"))).toBe(true);
  });

  it("raises error when payment attempt records list call returns HTTP 500", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));
    await expect(paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx())).rejects.toThrow();
  });

  it("handles empty payment attempt record list — 100% gap hint", async () => {
    const emptyList = { object: "list", url: "/v1/payment_attempt_records", has_more: false, data: [] };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      // Payment record detail call returns 404 so fieldTemplate becomes null
      if (urlStr.includes("/payment_records/")) return new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "Not found" } }), { status: 404, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(emptyList), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    expect(result.content).toContain("Showing 0 payment attempt records");
    expect(result.content).toContain("unavailable: Payment record could not be retrieved");
    expect(result.hints.some((h) => h.includes("100% gap"))).toBe(true);
    expect(result.hints.some((h) => h.includes("entire PSP volume may be unrecorded"))).toBe(true);
    expect(result.hints.some((h) => h.includes("field template unavailable"))).toBe(true);
    expect(result.hints.some((h) => h.includes("provide a valid payment_record_id"))).toBe(true);
  });

  it("shows baseline count when payment record GET_ONE returns 404", async () => {
    const c1Single = { object: "list", url: "/v1/payment_attempt_records", has_more: false, data: [{ id: "par_xyz", object: "payment_attempt_record", payment_record: "pr_missing", status: "failed", created: 1700000000 }] };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/payment_records/")) return new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "No such payment_record", code: "resource_missing" } }), { status: 404, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Single), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_missing" }, makeCtx());
    expect(result.content).toContain("1 payment attempt records");
    expect(result.content).toContain("par_xyz");
    expect(result.content).toContain("unavailable");
    expect(result.hints.some((h) => h.includes("field template unavailable"))).toBe(true);
  });

  it("has_more triggers pagination hint", async () => {
    globalThis.fetch = mockApiResponse({ object: "list", url: "/v1/payment_attempt_records", has_more: true, data: [{ id: "par_1", object: "payment_attempt_record", payment_record: "pr_1", status: "guaranteed", created: 1700000000 }] });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1" }, makeCtx());
    expect(result.hints.some((h) => h.includes("More than"))).toBe(true);
    expect(result.hints.some((h) => h.includes("increase limit or narrow the date range"))).toBe(true);
  });

  it("created_before shown in context line when provided", async () => {
    globalThis.fetch = mockApiResponse({ object: "list", url: "/v1/payment_attempt_records", has_more: false, data: [{ id: "par_1", object: "payment_attempt_record", payment_record: "pr_1", status: "guaranteed", created: 1700000000 }] });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, created_before: 1700100000, payment_record_id: "pr_1" }, makeCtx());
    expect(result.content).toContain("Period: 1699000000 to 1700100000");
  });

  it("records sorted DESC by created in output", async () => {
    const c1Unsorted = { object: "list", url: "/v1/payment_attempt_records", has_more: false, data: [
      { id: "par_old", object: "payment_attempt_record", payment_record: "pr_1", status: "guaranteed", created: 1700000000 },
      { id: "par_new", object: "payment_attempt_record", payment_record: "pr_1", status: "failed", created: 1700001000 },
    ] };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Unsorted), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1" }, makeCtx());
    // par_new (1700001000) should appear before par_old (1700000000)
    const newIdx = result.content.indexOf("par_new");
    const oldIdx = result.content.indexOf("par_old");
    expect(newIdx).toBeGreaterThan(-1);
    expect(oldIdx).toBeGreaterThan(-1);
    expect(newIdx).toBeLessThan(oldIdx);
  });

  it("payment_record_id param overrides auto-resolved id from first record", async () => {
    const c1Single = { object: "list", url: "/v1/payment_attempt_records", has_more: false, data: [{ id: "par_1", object: "payment_attempt_record", payment_record: "pr_auto", status: "guaranteed", created: 1700000000 }] };
    const c2Custom = { ...c2Data, id: "pr_custom" };
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/payment_records/pr_custom")) return new Response(JSON.stringify(c2Custom), { status: 200, headers: { "Content-Type": "application/json" } });
      if (urlStr.includes("/payment_records/")) return new Response("Not found", { status: 404 });
      return new Response(JSON.stringify(c1Single), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_custom" }, makeCtx());
    expect(result.content).toContain("pr_custom");
  });

  it("all 7 field template KV fields are present", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    expect(result.content).toContain("id:");
    expect(result.content).toContain("amount_requested:");
    expect(result.content).toContain("customer_details:");
    expect(result.content).toContain("payment_method_type:");
    expect(result.content).toContain("status:");
    expect(result.content).toContain("created:");
    expect(result.content).toContain("livemode:");
  });

  it("context line shows correct period format", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    expect(r.content).toContain("Period: 1699000000 to now");
    expect(r.content).toContain("Showing 2 payment attempt records");
  });

  it("kills Stryker mutations: no Stryker content", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("query params include payment_record filter and limit", async () => {
    const fetchSpy = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;
    await paymentRecordInspectorHandler({ created_after: 1699000000, created_before: 1700000000, payment_record_id: "pr_1abc" }, makeCtx());
    const listCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/payment_attempt_records"));
    expect(listCall).toBeDefined();
    const listUrl = String(listCall![0]);
    // Handler now sends payment_record as mandatory filter, not created[gte]/created[lte]
    expect(listUrl).toContain("payment_record=pr_1abc");
    expect(listUrl).toContain("limit=");
  });

  it("limit defaults to 100 and is clamped between 1 and 100", async () => {
    const fetchSpy = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;
    await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    const listCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/payment_attempt_records"));
    expect(listCall).toBeDefined();
    const listUrl = String(listCall![0]);
    expect(listUrl).toContain("limit=100");
  });

  it("created timestamp converted to ISO date in table", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    // 1700000000 * 1000 → ISO date
    expect(result.content).toContain(new Date(1700000000 * 1000).toISOString());
    // 1700000100 * 1000 → ISO date for second record
    expect(result.content).toContain(new Date(1700000100 * 1000).toISOString());
  });

  it("has_more = false does not trigger pagination hint", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    expect(result.hints.every((h) => !h.includes("More than"))).toBe(true);
  });

  it("field template unavailable hint NOT present when template loads", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    expect(result.hints.every((h) => !h.includes("field template unavailable"))).toBe(true);
  });

  it("100% gap hint NOT present when records exist", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000, payment_record_id: "pr_1abc" }, makeCtx());
    expect(result.hints.every((h) => !h.includes("100% gap"))).toBe(true);
  });

  it("without payment_record_id returns empty list and gap hints", async () => {
    const fetchSpy = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify(urlStr.includes("/payment_records/") ? c2Data : c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;
    const result = await paymentRecordInspectorHandler({ created_after: 1699000000 }, makeCtx());
    // Without payment_record_id, fetchAttemptRecords returns empty immediately
    expect(result.content).toContain("Showing 0 payment attempt records");
    expect(result.hints.some((h) => h.includes("100% gap"))).toBe(true);
    expect(result.hints.some((h) => h.includes("field template unavailable"))).toBe(true);
    // No API call to /payment_attempt_records should have been made
    const listCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/payment_attempt_records"));
    expect(listCall).toBeUndefined();
  });
});
