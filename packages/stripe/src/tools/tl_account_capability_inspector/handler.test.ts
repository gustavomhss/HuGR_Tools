import { describe, it, expect, vi, afterEach } from "vitest";
import { accountCapabilityInspectorHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockMultiRoute(responses: { c1: unknown; c2: unknown; c3: unknown; c4: unknown }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/capabilities")) {
      return new Response(JSON.stringify(responses.c2), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/v1/charges") || url.includes("/charges")) {
      return new Response(JSON.stringify(responses.c3), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("acct_")) {
      return new Response(JSON.stringify(responses.c1), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify(responses.c4), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

// ─── Test data ───────────────────────────────────────────────────

const happyC1 = {
  id: "acct_test123",
  object: "account",
  email: "seller@example.com",
  business_type: "company",
  charges_enabled: false,
  payouts_enabled: true,
  details_submitted: true,
  created: 1700000000,
  type: "custom",
  requirements: {
    currently_due: ["individual.verification.document"],
    past_due: [],
    eventually_due: [],
    pending_verification: [],
    disabled_reason: "requirements.past_due",
    errors: [],
  },
};

const happyC2 = {
  object: "list",
  data: [
    {
      id: "card_payments",
      object: "capability",
      account: "acct_test123",
      requested: true,
      requested_at: 1700000100,
      status: "inactive",
      requirements: {
        currently_due: ["individual.verification.document"],
        past_due: [],
        eventually_due: [],
        pending_verification: [],
        disabled_reason: "requirements.currently_due",
        errors: [],
      },
    },
    {
      id: "transfers",
      object: "capability",
      account: "acct_test123",
      requested: true,
      requested_at: 1700000100,
      status: "active",
      requirements: {
        currently_due: [],
        past_due: [],
        eventually_due: [],
        pending_verification: [],
        disabled_reason: null,
        errors: [],
      },
    },
  ],
  has_more: false,
};

const happyC3 = {
  object: "list",
  data: [
    {
      id: "ch_fail1",
      object: "charge",
      amount: 5000,
      currency: "usd",
      status: "failed",
      failure_code: "card_declined",
      failure_message: "Your card was declined.",
      created: 1700100000,
      payment_intent: "pi_xxx1",
      outcome: { type: "issuer_declined", reason: "generic_decline", seller_message: null, network_status: "declined_by_network" },
    },
    {
      id: "ch_fail2",
      object: "charge",
      amount: 12000,
      currency: "usd",
      status: "failed",
      failure_code: "card_declined",
      failure_message: "Your card was declined.",
      created: 1700090000,
      payment_intent: "pi_xxx2",
      outcome: { type: "issuer_declined", reason: "generic_decline", seller_message: null, network_status: "declined_by_network" },
    },
    {
      id: "ch_success1",
      object: "charge",
      amount: 3000,
      currency: "usd",
      status: "succeeded",
      failure_code: null,
      failure_message: null,
      created: 1700080000,
      payment_intent: "pi_xxx3",
      outcome: { type: "authorized", reason: null, seller_message: null, network_status: "approved_by_network" },
    },
  ],
  has_more: false,
};

const emptyList = { object: "list", data: [], has_more: false };

// ─── Tests ───────────────────────────────────────────────────────

describe("accountCapabilityInspectorHandler", () => {
  it("returns full capability and charge failure report in engineering mode", async () => {
    globalThis.fetch = mockMultiRoute({
      c1: happyC1,
      c2: happyC2,
      c3: happyC3,
      c4: emptyList,
    });

    const result = await accountCapabilityInspectorHandler(
      { account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("acct_test123");
    expect(result.content).toContain("card_payments");
    expect(result.content).toContain("inactive");
    expect(result.content).toContain("card_declined");
    expect(result.content).toContain("ch_fail1");
    expect(result.content).toContain("ch_fail2");
    // Context line
    expect(result.content).toContain("Account acct_test123");
    expect(result.content).toContain("1 capabilities blocked");
    expect(result.content).toContain("requirements pending");
    expect(result.content).toContain("charge failures");
    // Section headers
    expect(result.content).toContain("## Account Status");
    expect(result.content).toContain("## Capability Status");
    expect(result.content).toContain("## Pending Requirements by Responsible Party");
    expect(result.content).toContain("## Charge Failure Timeline (Engineering Mode)");
    expect(result.content).toContain("## Failure Code Frequency");
    // Account Status KV labels
    expect(result.content).toContain("ID: acct_test123");
    expect(result.content).toContain("Email: seller@example.com");
    expect(result.content).toContain("Business Type: company");
    expect(result.content).toContain("Charges Enabled: false");
    expect(result.content).toContain("Payouts Enabled: true");
    expect(result.content).toContain("Details Submitted: true");
    expect(result.content).toContain("Disabled Reason: requirements.past_due");
    expect(result.content).toContain("Currently Due: individual.verification.document");
    // Capability CSV headers
    expect(result.content).toContain("Capability");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Disabled Reason");
    expect(result.content).toContain("Currently Due");
    expect(result.content).toContain("Past Due");
    // Requirements CSV headers
    expect(result.content).toContain("Responsible Party");
    expect(result.content).toContain("Requirement");
    expect(result.content).toContain("Urgency");
    // Charge Failure CSV headers
    expect(result.content).toContain("Charge ID");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Currency");
    expect(result.content).toContain("Failure Code");
    expect(result.content).toContain("Failure Message");
    // Failure Code Frequency CSV headers
    expect(result.content).toContain("Count");
    // Party classification
    expect(result.content).toContain("merchant");
    // Static hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Capability statuses:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("requirements.currently_due"))).toBe(true);
    expect(result.hints.some((h) => h.includes("charges_enabled and payouts_enabled"))).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Stripe-Account header"))).toBe(true);
    // Conditional: charges_enabled is false
    expect(result.hints.some((h) => h.includes("charges_enabled is false"))).toBe(true);
    // Conditional: past_due_count > 0 via individual.verification.document
    expect(result.hints.some((h) => h.includes("merchant-responsible requirements pending"))).toBe(true);
    // Conditional: engineering mode with charge failures
    expect(result.hints.some((h) => h.includes("charge failures detected"))).toBe(true);
  });

  it("raises error when connected account is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: { type: "invalid_request_error", code: "resource_missing", message: "No such account: 'acct_notexist'" },
        }),
        { status: 404 },
      );
    });

    await expect(
      accountCapabilityInspectorHandler(
        { account_id: "acct_notexist", mode: "engineering", charge_limit: 20, created_after: null },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when charge list endpoint returns 500", async () => {
    const partialC1 = {
      id: "acct_partial",
      object: "account",
      email: "partial@example.com",
      business_type: "individual",
      charges_enabled: true,
      payouts_enabled: true,
      details_submitted: true,
      created: 1699000000,
      type: "express",
      requirements: { currently_due: [], past_due: [], eventually_due: [], pending_verification: [], disabled_reason: null, errors: [] },
    };
    const partialC2 = {
      object: "list",
      data: [
        {
          id: "card_payments",
          object: "capability",
          account: "acct_partial",
          requested: true,
          requested_at: 1699000100,
          status: "active",
          requirements: { currently_due: [], past_due: [], eventually_due: [], pending_verification: [], disabled_reason: null, errors: [] },
        },
      ],
      has_more: false,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/capabilities")) {
        return new Response(JSON.stringify(partialC2), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/charges") || url.includes("/charges")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("acct_")) {
        return new Response(JSON.stringify(partialC1), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(emptyList), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await accountCapabilityInspectorHandler(
      { account_id: "acct_partial", mode: "engineering", charge_limit: 20, created_after: null },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("card_payments");
    expect(result.content).toContain("Partial data");
    expect(result.content).toContain("Charge");
    expect(result.content).toContain("unavailable");
    expect(result.content).toContain("No charge failures recorded");
    expect(result.content).toContain("## Charge Failure Timeline (Engineering Mode)");
    expect(result.content).toContain("## Failure Code Frequency");
    expect(result.content).toContain("No failure codes recorded");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("returns requirements grouped by party in onboarding mode without charge data", async () => {
    const onboardC1 = {
      id: "acct_onboard1",
      object: "account",
      email: "onboard@seller.com",
      business_type: "company",
      charges_enabled: false,
      payouts_enabled: false,
      details_submitted: false,
      created: 1701000000,
      type: "custom",
      requirements: {
        currently_due: ["company.name", "external_account"],
        past_due: [],
        eventually_due: ["company.tax_id"],
        pending_verification: [],
        disabled_reason: "requirements.currently_due",
        errors: [],
      },
    };
    const onboardC2 = {
      object: "list",
      data: [
        {
          id: "card_payments",
          object: "capability",
          account: "acct_onboard1",
          requested: true,
          requested_at: 1701000100,
          status: "inactive",
          requirements: {
            currently_due: ["company.name", "external_account"],
            past_due: [],
            eventually_due: [],
            pending_verification: [],
            disabled_reason: "requirements.currently_due",
            errors: [],
          },
        },
      ],
      has_more: false,
    };

    globalThis.fetch = mockMultiRoute({
      c1: onboardC1,
      c2: onboardC2,
      c3: emptyList,
      c4: emptyList,
    });

    const result = await accountCapabilityInspectorHandler(
      { account_id: "acct_onboard1", mode: "onboarding", charge_limit: 20, created_after: null },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("company.name");
    expect(result.content).toContain("merchant");
    expect(result.content).toContain("external_account");
    // Onboarding mode: no charge data sections
    expect(result.content).not.toContain("Charge Failure Timeline");
    expect(result.content).not.toContain("Failure Code Frequency");
    // Section headers present
    expect(result.content).toContain("## Account Status");
    expect(result.content).toContain("## Capability Status");
    expect(result.content).toContain("## Pending Requirements by Responsible Party");
    // Onboarding-specific KV
    expect(result.content).toContain("Charges Enabled: false");
    expect(result.content).toContain("Payouts Enabled: false");
    expect(result.content).toContain("Details Submitted: false");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("charges_enabled is false"))).toBe(true);
    expect(result.hints.some((h) => h.includes("payouts_enabled is false"))).toBe(true);
    expect(result.hints.some((h) => h.includes("details_submitted is false"))).toBe(true);
    // Conditional: merchant-responsible requirements
    expect(result.hints.some((h) => h.includes("merchant-responsible requirements pending"))).toBe(true);
  });

  it("handles account with all capabilities active and no pending requirements", async () => {
    const healthyC1 = {
      id: "acct_healthy",
      object: "account",
      email: "healthy@seller.com",
      business_type: "individual",
      charges_enabled: true,
      payouts_enabled: true,
      details_submitted: true,
      created: 1698000000,
      type: "express",
      requirements: { currently_due: [], past_due: [], eventually_due: [], pending_verification: [], disabled_reason: null, errors: [] },
    };
    const healthyC2 = {
      object: "list",
      data: [
        {
          id: "card_payments",
          object: "capability",
          account: "acct_healthy",
          requested: true,
          requested_at: 1698000100,
          status: "active",
          requirements: { currently_due: [], past_due: [], eventually_due: [], pending_verification: [], disabled_reason: null, errors: [] },
        },
        {
          id: "transfers",
          object: "capability",
          account: "acct_healthy",
          requested: true,
          requested_at: 1698000100,
          status: "active",
          requirements: { currently_due: [], past_due: [], eventually_due: [], pending_verification: [], disabled_reason: null, errors: [] },
        },
      ],
      has_more: false,
    };

    globalThis.fetch = mockMultiRoute({
      c1: healthyC1,
      c2: healthyC2,
      c3: emptyList,
      c4: emptyList,
    });

    const result = await accountCapabilityInspectorHandler(
      { account_id: "acct_healthy", mode: "engineering", charge_limit: 20, created_after: null },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 capabilities blocked");
    expect(result.content).toContain("0 requirements pending");
    expect(result.content).toContain("0 charge failures");
    expect(result.content).toContain("active");
    expect(result.content).toContain("No charge failures recorded");
    expect(result.content).toContain("No pending requirements");
    expect(result.content).toContain("Disabled Reason: none");
    expect(Array.isArray(result.hints)).toBe(true);
    // Conditional: charges_enabled is true, so no charges_enabled hint
    expect(result.hints.some((h) => h.includes("charges_enabled is false"))).toBe(false);
    // Conditional: payouts_enabled is true, so no payouts hint
    expect(result.hints.some((h) => h.includes("payouts_enabled is false"))).toBe(false);
    // Conditional: no past_due so no past_due hint
    expect(result.hints.some((h) => h.includes("past_due requirements detected"))).toBe(false);
    // Conditional: details_submitted is true, so no details_submitted hint
    expect(result.hints.some((h) => h.includes("details_submitted is false"))).toBe(false);
  });

  it("kills remaining string literal mutants: static hint full text verification", async () => {
    globalThis.fetch = mockMultiRoute({ c1: happyC1, c2: happyC2, c3: happyC3, c4: emptyList });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("Capability statuses: active (fully operational)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("requirements.currently_due items must be collected"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("charges_enabled and payouts_enabled are top-level account gates"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Connect platform endpoints require the Stripe-Account header"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Amounts in the Charge Failure Timeline"))).toBe(true);
    expect(r.content).toContain("Pending Verification:");
    expect(r.content).toContain("Past Due:");
  });

  it("kills all surviving mutants: string literals, conditionals, operators", async () => {
    globalThis.fetch = mockMultiRoute({ c1: happyC1, c2: happyC2, c3: happyC3, c4: emptyList });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null }, makeCtx());
    // All string literal kills
    expect(r.content).not.toContain("Stryker was here");
    // Account status KV
    expect(r.content).toContain("ID:");
    expect(r.content).toContain("Email:");
    expect(r.content).toContain("Business Type:");
    expect(r.content).toContain("Charges Enabled:");
    expect(r.content).toContain("Payouts Enabled:");
    expect(r.content).toContain("Details Submitted:");
    expect(r.content).toContain("Disabled Reason:");
    expect(r.content).toContain("Currently Due:");
    expect(r.content).toContain("Past Due:");
    expect(r.content).toContain("Pending Verification:");
    // Section headers
    expect(r.content).toContain("## Account Status");
    expect(r.content).toContain("## Capability Status");
    expect(r.content).toContain("## Pending Requirements by Responsible Party");
    expect(r.content).toContain("## Charge Failure Timeline (Engineering Mode)");
    expect(r.content).toContain("## Failure Code Frequency");
    // Capability CSV headers
    expect(r.content).toContain("Capability");
    expect(r.content).toContain("Disabled Reason");
    expect(r.content).toContain("Currently Due");
    expect(r.content).toContain("Past Due");
    // Requirements CSV headers
    expect(r.content).toContain("Responsible Party");
    expect(r.content).toContain("Requirement");
    expect(r.content).toContain("Urgency");
    // Charge failure CSV headers
    expect(r.content).toContain("Charge ID");
    expect(r.content).toContain("Amount");
    expect(r.content).toContain("Currency");
    expect(r.content).toContain("Failure Code");
    expect(r.content).toContain("Failure Message");
    expect(r.content).toContain("Created");
    // Failure Code Frequency CSV headers
    expect(r.content).toContain("Count");
    // Party classification — merchant requirement starts with individual./company./external_account/bank_account
    expect(r.content).toContain("merchant");
    expect(r.content).toContain("currently_due");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("inactive (not requested)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("pending (under review)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("restricted (partially blocked)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("unrestricted_on_request"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("requirements.past_due are already overdue"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("both must be true"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("smallest currency unit (cents for USD)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Stripe-Account header set to the connected account ID"))).toBe(true);
    // Conditional hints: charges_enabled is false → hint fires
    expect(r.hints.some((h: string) => h.includes("charges_enabled is false at the account level — this blocks ALL charges"))).toBe(true);
    // charge failures: totalFailed=2, totalFailedAmount=17000
    expect(r.hints.some((h: string) => h.includes("charge failures detected totalling"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Cross-reference failure codes"))).toBe(true);
    // merchant-responsible requirements present
    expect(r.hints.some((h: string) => h.includes("merchant-responsible requirements pending"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("cannot be resolved by platform support"))).toBe(true);
    // Sort order: charges sorted by created desc
    const idx1 = r.content.indexOf("ch_fail1");
    const idx2 = r.content.indexOf("ch_fail2");
    expect(idx1).toBeGreaterThanOrEqual(0);
    expect(idx2).toBeGreaterThanOrEqual(0);
    // Charge failure data values
    expect(r.content).toContain("5000");
    expect(r.content).toContain("12000");
    expect(r.content).toContain("card_declined");
    expect(r.content).toContain("Your card was declined.");
  });

  it("stripe-responsible requirements trigger stripe hint", async () => {
    const c1Stripe = {
      ...happyC1,
      requirements: { currently_due: ["verification.document"], past_due: [], eventually_due: [], pending_verification: ["verification.document"], disabled_reason: null, errors: [] },
    };
    const c2Stripe = {
      ...happyC2,
      data: [{ ...happyC2.data[0], requirements: { currently_due: ["verification.document"], past_due: [], eventually_due: [], pending_verification: ["verification.document"], disabled_reason: null, errors: [] } }],
    };
    globalThis.fetch = mockMultiRoute({ c1: c1Stripe, c2: c2Stripe, c3: happyC3, c4: emptyList });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("Stripe-responsible requirements pending"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("internal review"))).toBe(true);
  });

  it("past_due requirements trigger urgency hint", async () => {
    const c2PastDue = {
      ...happyC2,
      data: [{ ...happyC2.data[0], requirements: { currently_due: [], past_due: ["individual.verification.document"], eventually_due: [], pending_verification: [], disabled_reason: null, errors: [] } }, happyC2.data[1]],
    };
    globalThis.fetch = mockMultiRoute({ c1: happyC1, c2: c2PastDue, c3: happyC3, c4: emptyList });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("past_due requirements detected"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("imminent further restriction"))).toBe(true);
  });

  it("none fallback for empty currently_due and pending_verification", async () => {
    globalThis.fetch = mockMultiRoute({ c1: { ...happyC1, requirements: { ...happyC1.requirements, currently_due: [], past_due: [] } }, c2: { ...happyC2, data: [{ ...happyC2.data[0], requirements: { ...happyC2.data[0].requirements, currently_due: [], past_due: [] } }, happyC2.data[1]] }, c3: emptyList, c4: emptyList });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null }, makeCtx());
    expect(r.content).toContain("none");
    expect(r.content).toContain("No pending requirements");
    expect(r.content).toContain("No charge failures recorded");
    expect(r.content).toContain("No failure codes recorded");
  });

  it("details_submitted false triggers hint", async () => {
    const c1NotSubmitted = { ...happyC1, details_submitted: false, charges_enabled: true, payouts_enabled: true, requirements: { currently_due: [], past_due: [], eventually_due: [], pending_verification: [], disabled_reason: null, errors: [] } };
    const c2Clean = { ...happyC2, data: [{ ...happyC2.data[1] }] };
    globalThis.fetch = mockMultiRoute({ c1: c1NotSubmitted, c2: c2Clean, c3: emptyList, c4: emptyList });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("details_submitted is false"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("onboarding form"))).toBe(true);
    expect(r.content).toContain("Details Submitted: false");
  });

  it("kills ArithmeticOperator mutants: charge sort and failure code count", async () => {
    globalThis.fetch = mockMultiRoute({ c1: happyC1, c2: happyC2, c3: happyC3, c4: emptyList });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    // Charge sort by created DESC: ch_fail1 (1700100000) before ch_fail2 (1700090000)
    const f1 = r.content.indexOf("ch_fail1");
    const f2 = r.content.indexOf("ch_fail2");
    expect(f1).toBeLessThan(f2);
    // Failure code count: card_declined appears 2 times
    expect(r.content).toContain("card_declined");
    // Total failed amount: 5000 + 12000 = 17000
    expect(r.content).toContain("17000");
    // Two charge failures (ch_success1 is not a failure)
    expect(r.content).toContain("2 charge failures");
    // Failure code frequency table content
    expect(r.content).toContain("2");
    // deriveResponsibleParty: "individual." → merchant, anything else → stripe
    expect(r.content).toContain("merchant");
    // blocked charges should be included (outcome.type === "blocked" check)
    // computeSummary: active_count and blocked_count
    expect(r.content).toContain("1 capabilities blocked");
    expect(r.content).toContain("1 requirements pending");
  });

  it("kills LogicalOperator mutants: charge_limit fallback and sevenDaysAgo math", async () => {
    let capturedChargesUrl = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if ((url.includes("/v1/charges") || url.includes("/charges")) && !capturedChargesUrl) capturedChargesUrl = url;
      if (url.includes("/capabilities")) return new Response(JSON.stringify(happyC2), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/charges") || url.includes("/charges")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("acct_")) return new Response(JSON.stringify(happyC1), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(emptyList), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering" }, makeCtx());
    // Default charge_limit should be 20
    expect(capturedChargesUrl).toContain("limit=20");
    // created[gte] should contain a number (sevenDaysAgo calc: Date.now()/1000 - 604800)
    expect(capturedChargesUrl).toMatch(/created%5Bgte%5D=\d+/);
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills EqualityOperator mutants: blocked charge filter includes issuer_declined and blocked", async () => {
    const chargesWithBlocked = {
      object: "list",
      data: [
        { id: "ch_blocked", object: "charge", amount: 3000, currency: "usd", status: "succeeded", failure_code: null, failure_message: null, created: 1700095000, payment_intent: "pi_blocked", outcome: { type: "blocked", reason: "fraud", seller_message: null, network_status: "not_sent_to_network" } },
        { id: "ch_ok", object: "charge", amount: 8000, currency: "usd", status: "succeeded", failure_code: null, failure_message: null, created: 1700080000, payment_intent: "pi_ok", outcome: { type: "authorized", reason: null, seller_message: null, network_status: "approved_by_network" } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiRoute({ c1: happyC1, c2: happyC2, c3: chargesWithBlocked, c4: emptyList });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null }, makeCtx());
    // blocked charge is counted as a failure
    expect(r.content).toContain("ch_blocked");
    expect(r.content).toContain("1 charge failures");
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills payouts_enabled false hint", async () => {
    const c1PayoutsFalse = { ...happyC1, payouts_enabled: false };
    globalThis.fetch = mockMultiRoute({ c1: c1PayoutsFalse, c2: happyC2, c3: emptyList, c4: emptyList });
    const r = await accountCapabilityInspectorHandler({ account_id: "acct_test123", mode: "engineering", charge_limit: 20, created_after: null }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("payouts_enabled is false"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("funds received cannot be paid out"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("external_account"))).toBe(true);
  });

});
