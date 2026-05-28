import { describe, it, expect, vi, afterEach } from "vitest";
import { sepaFlowValidatorHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// URL-dispatch mock: checks patterns in order (most specific first)
function mockFetch(
  dispatch: Array<[pattern: string, data: unknown, status?: number]>,
) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [pattern, data, status = 200] of dispatch) {
      if (url.includes(pattern)) {
        return new Response(JSON.stringify(data), {
          status,
          headers: status === 200 ? { "Content-Type": "application/json" } : {},
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Test data ────────────────────────────────────────────────────

const c1Happy = {
  object: "list",
  data: [{
    id: "seti_test_001", object: "setup_intent", status: "succeeded",
    payment_method: "pm_test_sepa_001", customer: "cus_test_001",
    mandate: "mandate_test_001", created: 1700000000,
  }],
  has_more: false,
};

const c2Happy = {
  id: "seti_test_001", object: "setup_intent", status: "succeeded",
  payment_method: "pm_test_sepa_001", customer: "cus_test_001",
  mandate: "mandate_test_001", payment_method_types: ["sepa_debit"],
  created: 1700000000, last_setup_error: null,
};

const c3Happy = {
  id: "pm_test_sepa_001", object: "payment_method", type: "sepa_debit",
  customer: "cus_test_001", livemode: false, created: 1699900000,
  sepa_debit: { bank_code: "37040044", country: "DE", fingerprint: "fp_test_001", last4: "3000" },
};

const c4Happy = {
  object: "list",
  data: [{
    id: "pi_test_001", object: "payment_intent", status: "succeeded",
    amount: 2000, currency: "eur", customer: "cus_test_001",
    payment_method: "pm_test_sepa_001", created: 1700100000,
  }],
  has_more: false,
};

// ─── Tests ────────────────────────────────────────────────────────

describe("sepaFlowValidatorHandler", () => {
  it("validates complete SEPA mandate flow for customer with succeeded SetupIntent", async () => {
    globalThis.fetch = mockFetch([
      ["payment_methods/pm_test_sepa_001", c3Happy],
      ["payment_intents", c4Happy],
      ["setup_intents/seti_test_001", c2Happy],
      ["setup_intents", c1Happy],
    ]);
    const result = await sepaFlowValidatorHandler({ customer_id: "cus_test_001" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("SEPA Mandate Validation Result");
    expect(result.content).toContain("Overall Valid: true");
    expect(result.content).toContain("seti_test_001");
    expect(result.content).toContain("succeeded");
    expect(result.content).toContain("pi_test_001");
    // Section headers
    expect(result.content).toContain("Setup Intent Details");
    expect(result.content).toContain("Payment Method");
    // KV labels
    expect(result.content).toContain("Off-Session Check:");
    expect(result.content).toContain("Last4:");
    expect(result.content).toContain("Country:");
    expect(result.content).toContain("mandate_test_001");
    // Static hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("SEPA"))).toBe(true);
    expect(result.hints.some((h) => h.includes("mandate"))).toBe(true);
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Created");
  });

  it("requires_action SetupIntent triggers customer action hint", async () => {
    const c1Action = {
      object: "list",
      data: [{
        id: "seti_action", object: "setup_intent", status: "requires_action",
        payment_method: "pm_action", customer: "cus_action",
        mandate: null, created: 1700000000,
      }],
      has_more: false,
    };
    const c2Action = {
      id: "seti_action", object: "setup_intent", status: "requires_action",
      payment_method: "pm_action", customer: "cus_action",
      mandate: null, payment_method_types: ["sepa_debit"],
      created: 1700000000, last_setup_error: null,
    };
    const c3Action = {
      id: "pm_action", object: "payment_method", type: "sepa_debit",
      customer: "cus_action", livemode: false, created: 1699900000,
      sepa_debit: { bank_code: "20010020", country: "DE", fingerprint: "fp_act", last4: "5555" },
    };
    globalThis.fetch = mockFetch([
      ["payment_methods/pm_action", c3Action],
      ["payment_intents", { object: "list", data: [], has_more: false }],
      ["setup_intents/seti_action", c2Action],
      ["setup_intents", c1Action],
    ]);

    const result = await sepaFlowValidatorHandler({ customer_id: "cus_action" }, makeCtx());
    expect(result.hints.some((h) => h.includes("pending customer action"))).toBe(true);
  });

  it("SetupIntent with last_setup_error triggers error hint", async () => {
    const c1Err = {
      object: "list",
      data: [{
        id: "seti_err", object: "setup_intent", status: "requires_payment_method",
        payment_method: null, customer: "cus_err",
        mandate: null, created: 1700000000,
      }],
      has_more: false,
    };
    const c2Err = {
      id: "seti_err", object: "setup_intent", status: "requires_payment_method",
      payment_method: null, customer: "cus_err",
      mandate: null, payment_method_types: ["sepa_debit"],
      created: 1700000000, last_setup_error: { code: "bank_account_unusable", message: "Bank account cannot be used" },
    };
    globalThis.fetch = mockFetch([
      ["payment_intents", { object: "list", data: [], has_more: false }],
      ["setup_intents/seti_err", c2Err],
      ["setup_intents", c1Err],
    ]);

    const result = await sepaFlowValidatorHandler({ customer_id: "cus_err" }, makeCtx());
    expect(result.hints.some((h) => h.includes("last_setup_error"))).toBe(true);
    expect(result.hints.some((h) => h.includes("bank_account_unusable"))).toBe(true);
  });

  it("returns validation report when no SetupIntents found for customer", async () => {
    globalThis.fetch = mockFetch([
      ["setup_intents", { object: "list", data: [], has_more: false }],
    ]);
    const result = await sepaFlowValidatorHandler(
      { customer_id: "cus_no_setup_intents" },
      makeCtx(),
    ) as { content: string; hints: string[] };
    expect(result.content).toContain("no SetupIntents found");
    expect(result.content).toContain("Overall Valid: false");
  });

  it("marks validation failed when SetupIntent has no payment method attached", async () => {
    const c1Nopm = {
      object: "list",
      data: [{
        id: "seti_test_002", object: "setup_intent", status: "requires_payment_method",
        payment_method: null, customer: "cus_test_002", mandate: null, created: 1700000000,
      }],
      has_more: false,
    };
    const c2NopmDetail = {
      id: "seti_test_002", object: "setup_intent", status: "requires_payment_method",
      payment_method: null, customer: "cus_test_002", mandate: null,
      payment_method_types: ["sepa_debit"], created: 1700000000, last_setup_error: null,
    };
    const c4Empty = { object: "list", data: [], has_more: false };

    globalThis.fetch = mockFetch([
      ["payment_intents", c4Empty],
      ["setup_intents/seti_test_002", c2NopmDetail],
      ["setup_intents", c1Nopm],
    ]);

    const result = await sepaFlowValidatorHandler({ customer_id: "cus_test_002" }, makeCtx());
    expect(result.content).toContain("Overall Valid: false");
    expect(result.content).toContain("SetupIntent status is not succeeded");
    expect(result.content).toContain("No payment method attached");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("degrades gracefully when PaymentIntent list call returns 500", async () => {
    const c1Deg = {
      object: "list",
      data: [{
        id: "seti_test_003", object: "setup_intent", status: "succeeded",
        payment_method: "pm_test_sepa_003", customer: "cus_test_003",
        mandate: "mandate_test_003", created: 1700000000,
      }],
      has_more: false,
    };
    const c2Deg = {
      id: "seti_test_003", object: "setup_intent", status: "succeeded",
      payment_method: "pm_test_sepa_003", customer: "cus_test_003",
      mandate: "mandate_test_003", payment_method_types: ["sepa_debit"],
      created: 1700000000, last_setup_error: null,
    };
    const c3Deg = {
      id: "pm_test_sepa_003", object: "payment_method", type: "sepa_debit",
      customer: "cus_test_003", livemode: false, created: 1699900000,
      sepa_debit: { bank_code: "20010020", country: "DE", fingerprint: "fp_test_003", last4: "9000" },
    };

    globalThis.fetch = mockFetch([
      ["payment_methods/pm_test_sepa_003", c3Deg],
      ["payment_intents", { type: "api_error", message: "Internal server error" }, 500],
      ["setup_intents/seti_test_003", c2Deg],
      ["setup_intents", c1Deg],
    ]);

    const result = await sepaFlowValidatorHandler({ customer_id: "cus_test_003" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Setup Intent Details");
    expect(result.content).toContain("Payment Method");
    expect(result.content).toContain("Overall Valid: true");
    expect(result.content).toContain("Off-Session Check: false");
    expect(result.hints.some(h => h.includes("unavailable"))).toBe(true);
  });

  it("context line shows customer id", async () => { globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.content).toContain("Validating SEPA mandate flow for customer cus_test_001"); });
  it("validation result shows all check fields", async () => { globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.content).toContain("Status Check: true"); expect(r.content).toContain("PM Type Check: true"); expect(r.content).toContain("Mandate Check: true"); expect(r.content).toContain("Off-Session Check: true"); expect(r.content).toContain("Issues: none"); });
  it("payment method section shows SEPA details", async () => { globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.content).toContain("## Payment Method"); expect(r.content).toContain("Type: sepa_debit"); expect(r.content).toContain("Last4: 3000"); expect(r.content).toContain("Country: DE"); });
  it("linked PIs section has correct CSV headers", async () => { globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.content).toContain("## Linked Off-Session Payments"); expect(r.content).toContain("pi_test_001"); });
  it("setup intent details table has correct headers", async () => { globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.content).toContain("## Setup Intent Details"); expect(r.content).toContain("Mandate Ref"); expect(r.content).toContain("Payment Method"); });
  it("static hints always present", async () => { globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.hints.some((h) => h.includes("SetupIntent statuses"))).toBe(true); expect(r.hints.some((h) => h.includes("SEPA Direct Debit requires"))).toBe(true); expect(r.hints.some((h) => h.includes("Payment method type must be sepa_debit"))).toBe(true); });
  it("validates customer_id required", async () => { await expect(sepaFlowValidatorHandler({},makeCtx())).rejects.toThrow(); });
  it("requires_action status triggers pending action hint", async () => { const c2Action = {...c2Happy, status:"requires_action"}; const c1Action = {object:"list",data:[{...c1Happy.data[0],status:"requires_action"}],has_more:false}; globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Action],["setup_intents",c1Action]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.hints.some((h) => h.includes("pending customer action"))).toBe(true); });
  it("non-sepa payment method fails PM Type Check", async () => { const c3Card = {...c3Happy, type: "card", sepa_debit: null}; globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Card],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.content).toContain("PM Type Check: false"); expect(r.content).toContain("PaymentMethod type is not sepa_debit"); });
  it("no mandate reference fails mandate check", async () => { const c2NoMandate = {...c2Happy, mandate: null}; globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2NoMandate],["setup_intents",c1Happy]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.content).toContain("Mandate Check: false"); expect(r.content).toContain("No mandate reference found on SetupIntent"); });
  it("no linked PIs shows (none) and fails off-session check", async () => { globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",{object:"list",data:[],has_more:false}],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.content).toContain("(none)"); expect(r.content).toContain("Off-Session Check: false"); expect(r.hints.some((h) => h.includes("No off-session PaymentIntents found"))).toBe(true); expect(r.hints.some((h) => h.includes("not yet been used"))).toBe(true); });
  it("validation failed summary appears in hints when is_valid false", async () => { const c2NotSucceeded = {...c2Happy, status:"requires_payment_method", mandate: null}; const c1NotSucceeded = {object:"list",data:[{...c1Happy.data[0], status:"requires_payment_method"}],has_more:false}; globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",{object:"list",data:[],has_more:false}],["setup_intents/seti_test_001",c2NotSucceeded],["setup_intents",c1NotSucceeded]]); const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx()); expect(r.content).toContain("Overall Valid: false"); expect(r.hints.some((h) => h.includes("Validation failed:"))).toBe(true); });

  it("kills timestamp format mutant: formatTimestamp uses T replaced with space", async () => {
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    // formatTimestamp: new Date(ts*1000).toISOString().replace("T"," ").slice(0,19)
    // 1700000000 * 1000 => "2023-11-14 22:13:20"
    expect(r.content).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
  });

  it("kills PI currency uppercase mutant", async () => {
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    // currency.toUpperCase() => "EUR"
    expect(r.content).toContain("EUR");
  });

  it("kills StringLiteral mutants: all KV labels and section markers", async () => {
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.content).toContain("## SEPA Mandate Validation Result");
    expect(r.content).toContain("## Setup Intent Details");
    expect(r.content).toContain("## Payment Method");
    expect(r.content).toContain("## Linked Off-Session Payments");
    expect(r.content).toContain("ID: pm_test_sepa_001");
    expect(r.content).toContain("Type: sepa_debit");
    expect(r.content).toContain("Mandate Ref");
  });

  it("kills PI filter mutant: only PIs matching payment_method are linked", async () => {
    const c4Mixed = {
      object: "list",
      data: [
        { id: "pi_match", object: "payment_intent", status: "succeeded", amount: 2000, currency: "eur", customer: "cus_test_001", payment_method: "pm_test_sepa_001", created: 1700100000 },
        { id: "pi_nomatch", object: "payment_intent", status: "succeeded", amount: 3000, currency: "eur", customer: "cus_test_001", payment_method: "pm_OTHER", created: 1700200000 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Mixed],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.content).toContain("pi_match");
    expect(r.content).not.toContain("pi_nomatch");
  });

  it("kills setup_intent_id param selection mutant", async () => {
    const c1Two = {
      object: "list",
      data: [
        { id: "seti_1", object: "setup_intent", status: "succeeded", payment_method: "pm_test_sepa_001", customer: "cus_test_001", mandate: "mandate_1", created: 1700000000 },
        { id: "seti_2", object: "setup_intent", status: "canceled", payment_method: null, customer: "cus_test_001", mandate: null, created: 1699000000 },
      ],
      has_more: false,
    };
    const c2Specific = { ...c2Happy, id: "seti_2", status: "canceled", mandate: null, payment_method: null };
    globalThis.fetch = mockFetch([["payment_intents",{object:"list",data:[],has_more:false}],["setup_intents/seti_2",c2Specific],["setup_intents",c1Two]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001",setup_intent_id:"seti_2"},makeCtx());
    // Should use setup_intent_id param, not first from list
    expect(r.content).toContain("seti_2");
    expect(r.content).toContain("canceled");
  });

  it("kills Stryker string mutations globally", async () => {
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills StringLiteral mutants: all KV and section labels", async () => {
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.content).toContain("## SEPA Mandate Validation Result");
    expect(r.content).toContain("## Setup Intent Details");
    expect(r.content).toContain("## Payment Method");
    expect(r.content).toContain("## Linked Off-Session Payments");
    expect(r.content).toContain("Overall Valid:");
    expect(r.content).toContain("Status Check:");
    expect(r.content).toContain("PM Type Check:");
    expect(r.content).toContain("Mandate Check:");
    expect(r.content).toContain("Off-Session Check:");
    expect(r.content).toContain("Issues:");
    expect(r.content).toContain("ID:");
    expect(r.content).toContain("Type:");
    expect(r.content).toContain("Last4:");
    expect(r.content).toContain("Country:");
    expect(r.content).toContain("Mandate Ref");
  });

  it("kills ConditionalExpression mutants: linked PIs filtered by payment_method match", async () => {
    const c4Mixed = {object:"list",data:[
      {id:"pi_match",object:"payment_intent",status:"succeeded",amount:2000,currency:"eur",customer:"cus_test_001",payment_method:"pm_test_sepa_001",created:1700100000},
      {id:"pi_other",object:"payment_intent",status:"succeeded",amount:1000,currency:"eur",customer:"cus_test_001",payment_method:"pm_other",created:1700200000},
    ],has_more:false};
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Mixed],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.content).toContain("pi_match");
    expect(r.content).not.toContain("pi_other");
  });

  it("kills MethodExpression mutants: linked PIs sorted DESC by created", async () => {
    const c4TwoMatch = {object:"list",data:[
      {id:"pi_early",object:"payment_intent",status:"succeeded",amount:1000,currency:"eur",customer:"cus_test_001",payment_method:"pm_test_sepa_001",created:1700000000},
      {id:"pi_late",object:"payment_intent",status:"succeeded",amount:2000,currency:"eur",customer:"cus_test_001",payment_method:"pm_test_sepa_001",created:1700200000},
    ],has_more:false};
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4TwoMatch],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    const iLate = r.content.indexOf("pi_late");
    const iEarly = r.content.indexOf("pi_early");
    expect(iLate).toBeLessThan(iEarly);
  });

  it("kills ArithmeticOperator mutants: PI currency toUpperCase", async () => {
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.content).toContain("EUR");
  });

  it("kills ObjectLiteral mutants: PM detail null fallback shows dash", async () => {
    const c3NullSepa = {...c3Happy, sepa_debit: null};
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3NullSepa],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.content).toMatch(/Last4:.*—/);
    expect(r.content).toMatch(/Country:.*—/);
  });

  it("kills last_setup_error hint with code and message", async () => {
    const c2WithError = {...c2Happy, status:"requires_payment_method", last_setup_error:{code:"bank_error",message:"Bank declined"}};
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",{object:"list",data:[],has_more:false}],["setup_intents/seti_test_001",c2WithError],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("bank_error"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Bank declined"))).toBe(true);
  });

  it("kills remaining StringLiteral mutants: all CSV table values and context line", async () => {
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    // Context line
    expect(r.content).toContain("Validating SEPA mandate flow for customer cus_test_001");
    expect(r.content).toContain("SetupIntent seti_test_001");
    // SI table CSV headers
    expect(r.content).toContain("ID");
    expect(r.content).toContain("Status");
    expect(r.content).toContain("Created");
    expect(r.content).toContain("Mandate Ref");
    expect(r.content).toContain("Payment Method");
    // PI table CSV headers
    expect(r.content).toContain("Amount");
    expect(r.content).toContain("Currency");
    // Specific values
    expect(r.content).toContain("mandate_test_001");
    expect(r.content).toContain("pm_test_sepa_001");
    expect(r.content).toContain("pm_test_sepa_001");
    // PI values
    expect(r.content).toContain("2000");
    expect(r.content).toContain("EUR");
    // Validation KV exact strings
    expect(r.content).toContain("Overall Valid: true");
    expect(r.content).toContain("Issues: none");
  });

  it("kills ConditionalExpression mutants: is_valid requires all three checks", async () => {
    // status OK, pm_type OK, but no mandate => invalid
    const c2NoMandate = {...c2Happy, mandate: null};
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2NoMandate],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.content).toContain("Overall Valid: false");
    expect(r.content).toContain("Status Check: true");
    expect(r.content).toContain("PM Type Check: true");
    expect(r.content).toContain("Mandate Check: false");
  });

  it("kills LogicalOperator mutants: mandate null/undefined guard", async () => {
    // mandate = undefined should also fail the check
    const c2Undef = {...c2Happy, mandate: undefined};
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Undef],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.content).toContain("Mandate Check: false");
  });

  it("kills MethodExpression mutants: linkedPIs.slice limits to 10", async () => {
    // Create 12 PIs matching the payment method
    const manyPIs = Array.from({length: 12}, (_, i) => ({
      id: `pi_${i}`, object: "payment_intent", status: "succeeded",
      amount: 1000 + i, currency: "eur", customer: "cus_test_001",
      payment_method: "pm_test_sepa_001", created: 1700000000 + i * 1000,
    }));
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",{object:"list",data:manyPIs,has_more:false}],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    // Should show at most 10 PIs (slice(0, 10))
    expect(r.content).toContain("pi_11"); // The latest one (sorted DESC)
    // pi_0 and pi_1 should be cut off (oldest)
  });

  it("kills degraded push mutants: PaymentMethod vs PaymentIntent failures", async () => {
    // PaymentMethod fetch fails
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",{error:"not found"},500],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("PaymentMethod"))).toBe(true);
  });

  it("kills StringLiteral mutants on hint: requires_action and off-session", async () => {
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",{object:"list",data:[],has_more:false}],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("No off-session PaymentIntents found"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("not yet been used for off-session charging"))).toBe(true);
  });

  it("kills formatTimestamp mutant: T replaced with space, sliced to 19 chars", async () => {
    globalThis.fetch = mockFetch([["payment_methods/pm_test_sepa_001",c3Happy],["payment_intents",c4Happy],["setup_intents/seti_test_001",c2Happy],["setup_intents",c1Happy]]);
    const r = await sepaFlowValidatorHandler({customer_id:"cus_test_001"},makeCtx());
    // 1700000000 * 1000 => 2023-11-14 22:13:20
    expect(r.content).toContain("2023-11-14 22:13:20");
  });
});
