import { describe, it, expect, vi, afterEach } from "vitest";
import { cardProvisioningAuditHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("cardProvisioningAuditHandler", () => {
  it("returns full provisioning audit with all cards confirmed and no duplicates", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/accounts/")) {
        return jsonResponse({
          id: "acct_1234567890",
          capabilities: { card_issuing: "active" },
          charges_enabled: true,
          created: 1700000000,
        });
      }
      if (u.includes("cardholder=")) {
        return jsonResponse({ data: [], has_more: false });
      }
      if (u.includes("created")) {
        return jsonResponse({
          data: [
            { id: "ic_aaa", cardholder: "ich_emp1", status: "inactive", type: "virtual", last4: "1234", created: 1711000000, shipping: { status: "pending", tracking_number: null, carrier: null } },
            { id: "ic_bbb", cardholder: "ich_emp2", status: "inactive", type: "virtual", last4: "5678", created: 1711000100, shipping: { status: "pending", tracking_number: null, carrier: null } },
          ],
          has_more: false,
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await cardProvisioningAuditHandler(
      {
        account_id: "acct_1234567890",
        cardholder_ids: ["ich_emp1", "ich_emp2"],
        provisioning_after: 1710900000,
        expected_status: "inactive",
        card_limit: 100,
      },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Account Issuing Capacity");
    expect(result.content).toContain("active");
    expect(result.content).toContain("Confirmed Provisioning");
    expect(result.content).toContain("ic_aaa");
    expect(result.content).toContain("1234");
    expect(result.content).toContain("2 cards confirmed");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).toContain("Cardholder ID");
    expect(result.content).toContain("Existing Card Count");
    // CSV headers for Confirmed Provisioning
    expect(result.content).toContain("Card ID");
    expect(result.content).toContain("Last4");
    expect(result.content).toContain("Cardholder ID");
    expect(result.content).toContain("Shipping Status");
    // CSV headers for Duplicate Detection
    expect(result.content).toContain("Existing Card Count");
    expect(result.content).toContain("Existing Card IDs");
    expect(result.content).toContain("Duplicate Flag");
    // Section headers
    expect(result.content).toContain("## Confirmed Provisioning");
    expect(result.content).toContain("## Account Issuing Capacity");
    expect(result.content).toContain("## Duplicate Cardholder Detection");
    expect(result.content).toContain("## Provisioning Failures");
    // KV labels
    expect(result.content).toContain("Account ID: acct_1234567890");
    expect(result.content).toContain("Card Issuing Status: active");
    expect(result.content).toContain("Capable: true");
    // Context line
    expect(result.content).toContain("Card provisioning audit for account acct_1234567890");
    expect(result.content).toContain("2 cards confirmed");
    expect(result.content).toContain("0 failures");
    expect(result.content).toContain("0 duplicate");
    // Data values
    expect(result.content).toContain("ic_bbb");
    expect(result.content).toContain("5678");
    expect(result.content).toContain("NO");
    // Static hints
    expect(result.hints.some(h => h.includes("IssuingCard status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("Shipping status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("Issuing capability"))).toBe(true);
    expect(result.hints.some(h => h.includes("duplicate detection"))).toBe(true);
    // Conditional: no failures so no failure hint
    expect(result.hints.some(h => h.includes("did not reach the expected"))).toBe(false);
    // Conditional: no duplicates so no duplicate hint
    expect(result.hints.some(h => h.includes("already have existing cards"))).toBe(false);
    // Conditional: issuing is active so no inactive hint
    expect(result.hints.some(h => h.includes("all card provisioning will fail"))).toBe(false);
    // Conditional: cards found so no "No cards found" hint
    expect(result.hints.some(h => h.includes("No cards found"))).toBe(false);
  });

  it("raises error when connected account is not found", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/accounts/")) {
        return new Response(
          JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such account: 'acct_nonexistent'" } }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      cardProvisioningAuditHandler(
        {
          account_id: "acct_nonexistent",
          cardholder_ids: ["ich_emp1"],
          provisioning_after: 1710900000,
        },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns empty provisioning result when no cards found for cardholder IDs within the time window", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/accounts/")) {
        return jsonResponse({
          id: "acct_1234567890",
          capabilities: { card_issuing: "active" },
          charges_enabled: true,
          created: 1700000000,
        });
      }
      if (u.includes("cardholder=")) {
        return jsonResponse({ data: [], has_more: false });
      }
      if (u.includes("created")) {
        return jsonResponse({
          data: [
            { id: "ic_zzz", cardholder: "ich_other", status: "inactive", type: "virtual", last4: "9999", created: 1711000000, shipping: { status: "pending", tracking_number: null, carrier: null } },
          ],
          has_more: false,
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await cardProvisioningAuditHandler(
      {
        account_id: "acct_1234567890",
        cardholder_ids: ["ich_emp1", "ich_emp2"],
        provisioning_after: 1710900000,
      },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 cards confirmed");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("No cards found for the provided cardholder IDs"))).toBe(true);
  });

  it("degrades gracefully when card GET_ONE fails for individual failure drill-down", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/accounts/")) {
        return jsonResponse({
          id: "acct_1234567890",
          capabilities: { card_issuing: "active" },
          charges_enabled: true,
          created: 1700000000,
        });
      }
      if (u.includes("cardholder=")) {
        return jsonResponse({ data: [], has_more: false });
      }
      if (u.includes("/v1/issuing/cards/ic_")) {
        return new Response(
          JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such issuing card: 'ic_ccc'" } }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("created")) {
        return jsonResponse({
          data: [
            { id: "ic_aaa", cardholder: "ich_emp1", status: "inactive", type: "virtual", last4: "1234", created: 1711000000, shipping: { status: "pending", tracking_number: null, carrier: null } },
            { id: "ic_ccc", cardholder: "ich_emp2", status: "active", type: "virtual", last4: "4321", created: 1711000200, shipping: { status: "delivered", tracking_number: "TRK123", carrier: "usps" } },
          ],
          has_more: false,
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await cardProvisioningAuditHandler(
      {
        account_id: "acct_1234567890",
        cardholder_ids: ["ich_emp1", "ich_emp2"],
        provisioning_after: 1710900000,
        expected_status: "inactive",
      },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("1 cards confirmed");
    expect(result.content).toContain("1 failures");
    expect(result.content).toContain("ic_ccc");
    expect(result.content).toContain("4321");
    expect(result.content).toContain("unavailable");
    // Failure table CSV headers
    expect(result.content).toContain("Expected Status");
    expect(result.content).toContain("Actual Status");
    expect(result.content).toContain("Tracking Number");
    expect(result.content).toContain("Cancellation Reason");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("did not reach the expected"))).toBe(true);
    expect(result.hints.some(h => h.includes("end-of-business deadline"))).toBe(true);
  });

  it("inactive issuing capability triggers hint", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/accounts/")) {
        return jsonResponse({
          id: "acct_inactive",
          capabilities: { card_issuing: "pending" },
          charges_enabled: true,
          created: 1700000000,
        });
      }
      if (u.includes("cardholder=")) {
        return jsonResponse({ data: [], has_more: false });
      }
      if (u.includes("created")) {
        return jsonResponse({ data: [], has_more: false });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await cardProvisioningAuditHandler(
      {
        account_id: "acct_inactive",
        cardholder_ids: ["ich_emp1"],
        provisioning_after: 1710900000,
        expected_status: "inactive",
        card_limit: 100,
      },
      makeCtx(),
    );
    expect(result.content).toContain("Capable: false");
    expect(result.content).toContain("Card Issuing Status: pending");
    expect(result.hints.some(h => h.includes("all card provisioning will fail"))).toBe(true);
    expect(result.hints.some(h => h.includes("No cards found"))).toBe(true);
  });

  it("kills string literal mutants: table headers and static hints", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/accounts/")) return jsonResponse({ id: "acct_1234567890", capabilities: { card_issuing: "active" }, charges_enabled: true, created: 1700000000 }); if (u.includes("cardholder=")) return jsonResponse({ data: [], has_more: false }); if (u.includes("created")) return jsonResponse({ data: [{ id: "ic_aaa", cardholder: "ich_emp1", status: "inactive", type: "virtual", last4: "1234", created: 1711000000, shipping: { status: "pending", tracking_number: null, carrier: null } }], has_more: false }); return jsonResponse({ data: [], has_more: false }); });
    const r = await cardProvisioningAuditHandler({ cardholder_ids: ["ich_emp1"], account_id: "acct_1234567890" }, makeCtx());
    // Cardholder KV labels
    expect(r.content).toContain("Cardholder ID");
    expect(r.content).toContain("Existing Card Count");
    expect(r.content).toContain("Duplicate Flag");
    // Card table headers
    expect(r.content).toContain("Last4");
    expect(r.content).toContain("Shipping Status");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("Issuing capability on a connected account"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("IssuingCard LIST does not support filtering"))).toBe(true);
  });

  it("kills all surviving mutants: string literals, conditionals, operators", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/accounts/")) return jsonResponse({ id: "acct_test", capabilities: { card_issuing: "active" }, charges_enabled: true, created: 1700000000 });
      if (u.includes("cardholder=ich_emp1")) return jsonResponse({ data: [{ id: "ic_existing", cardholder: "ich_emp1", status: "active", type: "virtual", last4: "9999", created: 1710000000, shipping: null }], has_more: false });
      if (u.includes("cardholder=")) return jsonResponse({ data: [], has_more: false });
      if (u.includes("/v1/issuing/cards/ic_")) return jsonResponse({ id: "ic_bbb", cardholder: "ich_emp2", status: "active", type: "physical", last4: "4321", created: 1711000200, shipping: { status: "shipped", tracking_number: "TRK456", carrier: "usps" }, cancellation_reason: null });
      if (u.includes("created")) return jsonResponse({ data: [
        { id: "ic_aaa", cardholder: "ich_emp1", status: "inactive", type: "virtual", last4: "1234", created: 1711000000, shipping: { status: "pending", tracking_number: null, carrier: null } },
        { id: "ic_bbb", cardholder: "ich_emp2", status: "active", type: "physical", last4: "4321", created: 1711000200, shipping: { status: "shipped", tracking_number: "TRK456", carrier: "usps" } },
      ], has_more: false });
      return new Response("Not Found", { status: 404 });
    });
    const r = await cardProvisioningAuditHandler({ account_id: "acct_test", cardholder_ids: ["ich_emp1", "ich_emp2"], provisioning_after: 1710900000, expected_status: "inactive", card_limit: 100 }, makeCtx());
    // All string literal kills
    expect(r.content).not.toContain("Stryker was here");
    // Section headers
    expect(r.content).toContain("## Account Issuing Capacity");
    expect(r.content).toContain("## Duplicate Cardholder Detection");
    expect(r.content).toContain("## Confirmed Provisioning");
    expect(r.content).toContain("## Provisioning Failures");
    // Capacity KV
    expect(r.content).toContain("Account ID:");
    expect(r.content).toContain("Card Issuing Status:");
    expect(r.content).toContain("Capable:");
    // Duplicate table CSV
    expect(r.content).toContain("Cardholder ID");
    expect(r.content).toContain("Existing Card Count");
    expect(r.content).toContain("Existing Card IDs");
    expect(r.content).toContain("Duplicate Flag");
    // Confirmed table CSV
    expect(r.content).toContain("Card ID");
    expect(r.content).toContain("Last4");
    expect(r.content).toContain("Shipping Status");
    // Failure table CSV
    expect(r.content).toContain("Expected Status");
    expect(r.content).toContain("Actual Status");
    expect(r.content).toContain("Tracking Number");
    expect(r.content).toContain("Cancellation Reason");
    // Duplicate detection: ich_emp1 has existing card
    expect(r.content).toContain("YES");
    expect(r.content).toContain("ic_existing");
    // Context line
    expect(r.content).toContain("Card provisioning audit for account acct_test");
    expect(r.content).toContain("1 cards confirmed");
    expect(r.content).toContain("1 failures");
    expect(r.content).toContain("1 duplicate");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("IssuingCard status values after provisioning"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'inactive' = card created and ready"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'active' = card already activated"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Shipping status values: 'pending'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'shipped' = in transit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'delivered' = received"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'failure' = delivery failed"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Issuing capability on a connected account must be 'active'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("IssuingCard LIST does not support filtering by an array"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("duplicate detection is performed client-side"))).toBe(true);
    // Conditional: failure hint fires
    expect(r.hints.some((h: string) => h.includes("did not reach the expected 'inactive' status"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("end-of-business deadline"))).toBe(true);
    // Conditional: duplicate hint fires
    expect(r.hints.some((h: string) => h.includes("already have existing cards"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("intentional replacements or provisioning errors"))).toBe(true);
  });

  it("kills OptionalChaining mutant: capabilities?.card_issuing fallback", async () => {
    // Account without capabilities field → should default to "inactive"
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/accounts/")) return new Response(JSON.stringify({ id: "acct_nocap", capabilities: {}, charges_enabled: true, created: 1700000000 }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("cardholder=")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("created")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const r = await cardProvisioningAuditHandler({ account_id: "acct_nocap", cardholder_ids: ["ich_emp1"], provisioning_after: 1710900000, expected_status: "inactive", card_limit: 100 }, makeCtx());
    expect(r.content).toContain("Card Issuing Status: inactive");
    expect(r.content).toContain("Capable: false");
    expect(r.hints.some((h: string) => h.includes("all card provisioning will fail"))).toBe(true);
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills enrichFailures: fulfilled detail includes shipping data", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/accounts/")) return new Response(JSON.stringify({ id: "acct_test", capabilities: { card_issuing: "active" }, charges_enabled: true, created: 1700000000 }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("cardholder=")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/issuing/cards/ic_fail")) return new Response(JSON.stringify({ id: "ic_fail", cardholder: "ich_emp1", status: "canceled", type: "physical", last4: "8888", created: 1711000200, shipping: { status: "failure", tracking_number: "TRK999", carrier: "fedex" }, cancellation_reason: "stolen" }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("created")) return new Response(JSON.stringify({ data: [{ id: "ic_fail", cardholder: "ich_emp1", status: "canceled", type: "physical", last4: "8888", created: 1711000200, shipping: { status: "failure", tracking_number: "TRK999", carrier: "fedex" } }], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const r = await cardProvisioningAuditHandler({ account_id: "acct_test", cardholder_ids: ["ich_emp1"], provisioning_after: 1710900000, expected_status: "inactive", card_limit: 100 }, makeCtx());
    // Card is canceled, expected inactive → failure
    expect(r.content).toContain("1 failures");
    expect(r.content).toContain("ic_fail");
    expect(r.content).toContain("failure"); // shipping status
    expect(r.content).toContain("TRK999"); // tracking number
    expect(r.content).toContain("stolen"); // cancellation reason
    expect(r.content).not.toContain("Stryker was here");
  });

});
